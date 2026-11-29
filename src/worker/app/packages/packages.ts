import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { compile, map, obj, opt, str } from "@earendil-works/pi-schema"
import { maxSatisfying } from "semver"
import { importsOf, isBuiltIn, relativePath, rewrite } from "./modules"
import { DECLARATION, NODE_MODULES, packageName, TARGET, type Built, type Kind, type Side } from "./prebuilt"
import { readTar } from "./tar"
import TEMPLATE from "./template.json"

export type Mode = "development" | "production"

export const VENDOR = "_vendor"

export type Manifest = { dependencies: Record<string, string>; devDependencies: Record<string, string> }

type Vendor = {
  entries: ReadonlyMap<string, string>
  files: ReadonlyMap<string, string>
}

const KINDS = {
  "page-development": () => import("./generated/page-development.json"),
  "page-production": () => import("./generated/page-production.json"),
  server: () => import("./generated/server.json"),
} satisfies Record<Kind, () => Promise<{ default: Built }>>

const loadTypes = () => import("./generated/types.json").then((module) => module.default)

const kindOf = (side: Side, mode: Mode): Kind => (side === "server" ? "server" : `page-${mode}`)

const built = new Map<Kind, Promise<Built>>()

function loadKind(kind: Kind): Promise<Built> {
  const existing = built.get(kind)

  if (existing !== undefined) return existing
  const promise = KINDS[kind]().then((module) => module.default)
  built.set(kind, promise)

  return promise
}

const TEMPLATE_VERSIONS: ReadonlyMap<string, string> = new Map(Object.entries({ ...TEMPLATE.dependencies, ...TEMPLATE.devDependencies }))

const isTransient = (status: number) => status >= 500 || status === 429

export class PackageError extends Error {}

const ESM = "https://esm.sh"
const NPM = "https://registry.npmjs.org"

// WHY: Well under what the checker holds in memory beside a type check (and an RPC carries).
const MAX_TYPES = 20 * 1024 * 1024
const MAX_MODULE = 2_000_000

export class Packages {
  readonly #db: DurableObjectSqliteDatabase

  private constructor(db: DurableObjectSqliteDatabase) {
    this.#db = db
  }

  static async open(db: DurableObjectSqliteDatabase): Promise<Packages> {
    await db.exec("CREATE TABLE IF NOT EXISTS package_modules (url TEXT PRIMARY KEY, text TEXT NOT NULL)")
    await db.exec(
      "CREATE TABLE IF NOT EXISTS package_types (packages TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (packages, path))",
    )

    return new Packages(db)
  }

  async vendor(manifest: Manifest, side: Side, mode: Mode, specifiers: Iterable<string>): Promise<Vendor> {
    const kind = kindOf(side, mode)
    const template = await loadKind(kind)
    const dependencies = manifest.dependencies
    const entries = new Map<string, string>()
    const files = new Map<string, string>()
    const errors: string[] = []
    const queue = [...specifiers]
    const prebuilt = (name: string) => TEMPLATE_VERSIONS.get(name) === dependencies[name]
    const templatePath = (file: string) => `${VENDOR}/${template.id}/${kind}/${file}`

    for (let specifier = queue.shift(); specifier !== undefined; specifier = queue.shift()) {
      if (entries.has(specifier)) continue
      const name = packageName(specifier)

      if (dependencies[name] === undefined) {
        errors.push(`"${specifier}" is imported, but "${name}" isn't in package.json's dependencies: add it there.`)
        continue
      }

      if (prebuilt(name)) {
        const file = template.specifiers[specifier]

        if (file === undefined) {
          errors.push(`"${specifier}" isn't available in the ${side}.`)
          continue
        }

        entries.set(specifier, templatePath(file))
        continue
      }

      try {
        const range = dependencies[name]
        const externals = Object.keys(dependencies).filter((other) => other !== name && !other.startsWith("@types/")).sort()
        const query = new URLSearchParams({ target: side === "page" ? TARGET : "denonext" })

        if (externals.length > 0) query.set("external", externals.join(","))
        const url = `${ESM}/${name}@${range}${specifier.slice(name.length)}?bundle${mode === "development" && side === "page" ? "&dev" : ""}&${query}`
        entries.set(specifier, await this.#download(url, files, queue))
      } catch (error) {
        if (!(error instanceof PackageError)) throw error
        errors.push(`Couldn't get "${specifier}": ${error.message}`)
      }
    }

    if (errors.length > 0) throw new PackageError(errors.join("\n"))
    const used = new Set([...entries.values()].filter((path) => path.startsWith(`${VENDOR}/${template.id}/`)))

    if (used.size > 0) for (const [file, text] of Object.entries(template.files)) files.set(templatePath(file), text)

    for (const [path, text] of files) {
      if (!path.startsWith(`${VENDOR}/esm/`)) continue
      files.set(path, rewrite(text, (specifier) => {
        const entry = entries.get(specifier)

        return entry === undefined ? undefined : relativePath(path, entry)
      }))
    }

    return { entries, files }
  }

  async #download(url: string, files: Map<string, string>, queue: string[]): Promise<string> {
    const path = vendorPath(url)

    if (files.has(path)) return path
    const text = await this.#module(url)
    files.set(path, text)
    const local = new Map<string, string>()

    for (const specifier of importsOf(text)) {
      if (specifier.startsWith("/")) local.set(specifier, await this.#download(`${ESM}${specifier}`, files, queue))
      else if (!specifier.startsWith(".") && !isBuiltIn(specifier)) queue.push(specifier)
    }

    files.set(
      path,
      rewrite(text, (specifier) => {
        const target = local.get(specifier)

        return target === undefined ? undefined : relativePath(path, target)
      }),
    )

    return path
  }

  async #module(url: string): Promise<string> {
    const kept = await this.#db.get<{ text: string }>("SELECT text FROM package_modules WHERE url = ?", url)

    if (kept !== undefined) return kept.text
    const response = await fetch(url)

    if (!response.ok) {
      const problem = `${response.status} from esm.sh: ${(await response.text()).slice(0, 300)}`

      throw isTransient(response.status) ? new Error(problem) : new PackageError(problem)
    }

    const text = await response.text()

    // WHY: Durable Object SQLite rejects single column values over 2 MB.
    if (new TextEncoder().encode(text).length > MAX_MODULE) throw new PackageError(`${new URL(url).pathname} is too large (over 2 MB).`)
    await this.#db.run("INSERT OR REPLACE INTO package_modules (url, text) VALUES (?, ?)", url, text)

    return text
  }

  async types(manifest: Manifest): Promise<Map<string, string>> {
    const wanted = { ...manifest.devDependencies, ...manifest.dependencies }
    const fromTemplate = new Set(Object.keys(wanted).filter((name) => TEMPLATE_VERSIONS.get(name) === wanted[name]))
    const others = Object.entries(wanted).filter(([name]) => !fromTemplate.has(name)).sort(([a], [b]) => a.localeCompare(b))
    const types = new Map<string, string>()

    for (const [path, text] of Object.entries(await loadTypes())) {
      const name = packageName(path.slice(NODE_MODULES.length))

      if (wanted[name] === undefined || fromTemplate.has(name)) types.set(path, text)
    }

    if (others.length === 0) return types
    const key = JSON.stringify(others)
    const kept = await this.#db.all<{ path: string; text: string }>("SELECT path, text FROM package_types WHERE packages = ?", key)

    if (kept.length === 0) {
      const installed = await installTypes(others, new Set(fromTemplate))
      await this.#db.transaction(async (tx) => {
        await tx.run("DELETE FROM package_types")

        for (const [path, text] of installed) await tx.run("INSERT INTO package_types (packages, path, text) VALUES (?, ?, ?)", key, path, text)
      })

      for (const [path, text] of installed) types.set(path, text)
    } else {
      for (const { path, text } of kept) types.set(path, text)
    }

    return types
  }
}

function vendorPath(url: string): string {
  const { pathname, search } = new URL(url)
  const name = `${pathname}${search === "" ? "" : `~${search.slice(1)}`}`.replace(/[^\w@./~=,-]/g, "_")

  return `${VENDOR}/esm${name}${/\.m?js$/.test(name) ? "" : ".mjs"}`
}

const packuments = compile(
  obj(
    {
      "dist-tags": map(str()),
      versions: map(obj({ dist: obj({ tarball: str() }, { open: true }), dependencies: opt(map(str())) }, { open: true })),
    },
    { open: true },
  ),
)

async function installTypes(wanted: [string, string][], skip: Set<string>): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const queue = [...wanted]
  let size = 0

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [name, range] = next

    if (skip.has(name)) continue
    skip.add(name)
    const response = await fetch(`${NPM}/${name.replace("/", "%2F")}`, { headers: { Accept: "application/vnd.npm.install-v1+json" } })

    if (!response.ok) {
      const problem = `"${name}" isn't on npm (${response.status}).`

      throw isTransient(response.status) ? new Error(problem) : new PackageError(problem)
    }

    const packument: unknown = await response.json()

    if (!packuments.check(packument)) throw new PackageError(`npm's answer for "${name}" wasn't understood.`)

    const version = packument["dist-tags"][range] ?? maxSatisfying(Object.keys(packument.versions), range)
    const release = version === null ? undefined : packument.versions[version]

    if (release === undefined) throw new PackageError(`"${name}" has no version matching "${range}".`)
    const tarball = await fetch(release.dist.tarball)

    if (!tarball.ok || tarball.body === null) {
      const problem = `Couldn't download "${name}" (${tarball.status}).`

      throw isTransient(tarball.status) ? new Error(problem) : new PackageError(problem)
    }

    for await (const { path, text } of readTar(tarball.body.pipeThrough(new DecompressionStream("gzip")), (path) => DECLARATION.test(path))) {
      // WHY: npm tarballs wrap all entries under a single top-level directory (usually "package/").
      const inside = path.slice(path.indexOf("/") + 1)

      // WHY: Durable Object SQLite rejects single column values over 2 MB.
      if (new TextEncoder().encode(text).length > MAX_MODULE) throw new PackageError(`"${name}" has a declaration file over 2 MB.`)
      size += text.length

      if (size > MAX_TYPES) throw new PackageError("These packages' declarations are too large to check.")
      files.set(`${NODE_MODULES}${name}/${inside}`, text)
    }

    for (const dependency of Object.entries(release.dependencies ?? {})) queue.push(dependency)
  }

  return files
}
