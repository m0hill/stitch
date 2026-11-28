import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { compile, map, obj, opt, str } from "@earendil-works/pi-schema"
import { parse as parseImports } from "es-module-lexer/js"
import { maxSatisfying, validRange } from "semver"
import { relativePath } from "./paths"
import { readTar } from "./tar"

// An app's packages as the browser and its server load them: ES modules under VENDOR, which the
// build points the app's imports at. The template's packages are built with Stitch
// (scripts/packages.ts); any other comes from esm.sh, built with the app's own packages left out,
// so an app has one React however many packages use it. Downloads are kept in the project's
// SQLite, so each happens once.

export type Side = "page" | "server"

export type Mode = "development" | "production"

/** Where package files are served from, in the page and among the server's modules. */
export const VENDOR = "_vendor"

/** The app's package.json, as far as packages go. */
export type Manifest = { dependencies: Record<string, string>; devDependencies: Record<string, string> }

/** What a build needs from its packages: a file to import for each package specifier, and the files. */
export type Vendor = {
  /** Vendor path (`_vendor/…`) of the module to import for each bare specifier the app uses. */
  entries: ReadonlyMap<string, string>
  /** Every file of those modules by vendor path, their imports already pointing at each other. */
  files: ReadonlyMap<string, string>
}

type Built = { id: string; specifiers: Record<string, string>; files: Record<string, string> }

type Kind = "page-development" | "page-production" | "server"

const KINDS = {
  "page-development": () => import("./generated/page-development.json"),
  "page-production": () => import("./generated/page-production.json"),
  server: () => import("./generated/server.json"),
} satisfies Record<Kind, () => Promise<{ default: Built }>>

const kindOf = (side: Side, mode: Mode): Kind => (side === "server" ? "server" : `page-${mode}`)

// Loaded once per isolate, when an app first needs them.
const built = new Map<Kind, Promise<Built>>()
const loadKind = (kind: Kind) => built.get(kind) ?? built.set(kind, KINDS[kind]().then((module) => module.default)).get(kind)!

// The template's packages by name, at the versions built.
const templateVersions = async (): Promise<ReadonlyMap<string, string>> =>
  new Map(Object.entries((await import("./generated/index.json")).default.packages))

/** "react-dom/client" → "react-dom", "@types/react/index" → "@types/react". */
export const packageName = (specifier: string) => specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/")

export class PackageError extends Error {}

const ESM = "https://esm.sh"
const NPM = "https://registry.npmjs.org"
const MAX_TYPES = 30 * 1024 * 1024
const MAX_MODULE = 2_000_000

export class Packages {
  readonly #db: DurableObjectSqliteDatabase

  private constructor(db: DurableObjectSqliteDatabase) {
    this.#db = db
  }

  static async open(db: DurableObjectSqliteDatabase): Promise<Packages> {
    // esm.sh's modules by URL, and the declarations of the packages Stitch doesn't build.
    await db.exec("CREATE TABLE IF NOT EXISTS package_modules (url TEXT PRIMARY KEY, text TEXT NOT NULL)")
    await db.exec(
      "CREATE TABLE IF NOT EXISTS package_types (packages TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (packages, path))",
    )
    // What builds kept before packages were built ahead.
    await db.exec("DROP TABLE IF EXISTS app_packages")
    await db.exec("DROP TABLE IF EXISTS package_users")
    await db.exec("DROP TABLE IF EXISTS app_builds")

    return new Packages(db)
  }

  /** The modules for `specifiers`, the bare imports of the app's code on one side. */
  async vendor(manifest: Manifest, side: Side, mode: Mode, specifiers: Iterable<string>): Promise<Vendor> {
    const kind = kindOf(side, mode)
    const template = await loadKind(kind)
    const versions = await templateVersions()
    const dependencies = manifest.dependencies
    const entries = new Map<string, string>()
    const files = new Map<string, string>()
    const errors: string[] = []
    const queue = [...specifiers]
    const prebuilt = (name: string) => versions.get(name) === dependencies[name]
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
          errors.push(`"${specifier}" isn't available in the ${side === "page" ? "page" : "server"}.`)
          continue
        }

        entries.set(specifier, templatePath(file))
        continue
      }

      try {
        const range = dependencies[name]
        // Declarations-only packages (@types/…) never load at runtime, wherever package.json lists them.
        const externals = Object.keys(dependencies).filter((other) => other !== name && !other.startsWith("@types/")).sort()
        const query = new URLSearchParams({ target: side === "page" ? "es2022" : "denonext" })

        if (externals.length > 0) query.set("external", externals.join(","))
        const url = `${ESM}/${name}@${range}${specifier.slice(name.length)}?bundle${mode === "development" && side === "page" ? "&dev" : ""}&${query}`
        entries.set(specifier, await this.#download(url, files, queue))
      } catch (error) {
        errors.push(`Couldn't get "${specifier}": ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (errors.length > 0) throw new PackageError(errors.join("\n"))
    const used = new Set([...entries.values()].filter((path) => path.startsWith(`${VENDOR}/${template.id}/`)))

    // The template's modules import each other (shared chunks), so all of its kind goes along.
    if (used.size > 0) for (const [file, text] of Object.entries(template.files)) files.set(templatePath(file), text)

    // esm.sh's modules import packages by name: point them at the files chosen above.
    for (const [path, text] of files) {
      if (!path.startsWith(`${VENDOR}/esm/`)) continue
      files.set(path, rewrite(text, (specifier) => {
        const entry = entries.get(specifier)

        return entry === undefined ? undefined : relativePath(path, entry)
      }))
    }

    return { entries, files }
  }

  // One esm.sh module and every module it imports from esm.sh, into `files`; the packages it
  // imports by name go on `queue`. Returns its vendor path.
  async #download(url: string, files: Map<string, string>, queue: string[]): Promise<string> {
    const path = vendorPath(url)

    if (files.has(path)) return path
    const text = await this.#module(url)
    files.set(path, text)
    const local = new Map<string, string>()

    for (const specifier of importsOf(text)) {
      if (specifier.startsWith("/")) local.set(specifier, await this.#download(`${ESM}${specifier}`, files, queue))
      else if (!specifier.startsWith(".") && !specifier.startsWith("node:")) queue.push(specifier)
    }

    files.set(path, rewrite(text, (specifier) => (local.has(specifier) ? relativePath(path, local.get(specifier)!) : undefined)))

    return path
  }

  async #module(url: string): Promise<string> {
    const kept = await this.#db.get<{ text: string }>("SELECT text FROM package_modules WHERE url = ?", url)

    if (kept !== undefined) return kept.text
    const response = await fetch(url)

    if (!response.ok) throw new Error(`${response.status} from esm.sh: ${(await response.text()).slice(0, 300)}`)
    const text = await response.text()

    // A Durable Object's SQLite holds at most 2 MB in one value.
    if (new TextEncoder().encode(text).length > MAX_MODULE) throw new PackageError(`${new URL(url).pathname} is too large (over 2 MB).`)
    await this.#db.run("INSERT OR REPLACE INTO package_modules (url, text) VALUES (?, ?)", url, text)

    return text
  }

  /** The declarations the checker reads ("node_modules/react/index.d.ts" → text). */
  async types(manifest: Manifest): Promise<Map<string, string>> {
    const versions = await templateVersions()
    const wanted = { ...manifest.devDependencies, ...manifest.dependencies }
    const fromTemplate = new Set(Object.keys(wanted).filter((name) => versions.get(name) === wanted[name]))
    const others = Object.entries(wanted).filter(([name]) => !fromTemplate.has(name)).sort(([a], [b]) => a.localeCompare(b))
    const types = new Map<string, string>()

    // The template's packages and theirs (csstype under @types/react), except a package the app
    // asks for another version of.
    for (const [path, text] of Object.entries((await import("./generated/types.json")).default)) {
      const name = packageName(path.slice("node_modules/".length))

      if (wanted[name] === undefined || fromTemplate.has(name)) types.set(path, text)
    }

    if (others.length === 0) return types
    const key = JSON.stringify(others)
    const kept = await this.#db.all<{ path: string; text: string }>("SELECT path, text FROM package_types WHERE packages = ?", key)

    if (kept.length === 0) {
      const installed = await installTypes(others, new Set(fromTemplate))
      await this.#db.run("DELETE FROM package_types")

      for (const [path, text] of installed) await this.#db.run("INSERT INTO package_types (packages, path, text) VALUES (?, ?, ?)", key, path, text)

      for (const [path, text] of installed) types.set(path, text)
    } else {
      for (const { path, text } of kept) types.set(path, text)
    }

    return types
  }
}

/** The specifiers a module imports (statically or with a literal import()). */
export function importsOf(code: string): string[] {
  const [imports] = parseImports(code)

  return imports.flatMap((entry) => (entry.n === undefined || entry.d === -2 ? [] : [entry.n]))
}

/** What `code` imports as it loads (not its import() calls, which load later if at all). */
export function staticImportsOf(code: string): string[] {
  const [imports] = parseImports(code)

  return imports.flatMap((entry) => (entry.n === undefined || entry.d !== -1 ? [] : [entry.n]))
}

/** `code` with each import `to` maps replaced (left as it is where `to` gives undefined). */
export function rewrite(code: string, to: (specifier: string) => string | undefined): string {
  const [imports] = parseImports(code)
  let result = code

  // From the end, so earlier positions stay put.
  for (const entry of [...imports].reverse()) {
    if (entry.n === undefined || entry.d === -2) continue
    const target = to(entry.n)

    if (target === undefined) continue
    // A dynamic import's range is the whole argument, quotes included.
    const replacement = entry.d > -1 ? JSON.stringify(target) : target
    result = result.slice(0, entry.s) + replacement + result.slice(entry.e)
  }

  return result
}

// "https://esm.sh/@emotion/is-prop-valid?target=es2022" → "_vendor/esm/@emotion/is-prop-valid~target=es2022.mjs"
function vendorPath(url: string): string {
  const { pathname, search } = new URL(url)
  const name = `${pathname}${search === "" ? "" : `~${search.slice(1)}`}`.replace(/[^\w@./~=,-]/g, "_")

  return `${VENDOR}/esm${name}${/\.m?js$/.test(name) ? "" : ".mjs"}`
}

// npm's abbreviated metadata, as far as installing goes.
const packuments = compile(
  obj(
    {
      "dist-tags": map(str()),
      versions: map(obj({ dist: obj({ tarball: str() }, { open: true }), dependencies: opt(map(str())) }, { open: true })),
    },
    { open: true },
  ),
)

// npm's declarations for `wanted` and what they depend on, as node_modules/<name>/… paths: only
// .d.ts files and package.json, read from each tarball as it downloads. One version per package.
async function installTypes(wanted: [string, string][], skip: Set<string>): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const queue = [...wanted]
  let size = 0

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [name, range] = next

    if (skip.has(name)) continue
    skip.add(name)
    const response = await fetch(`${NPM}/${name.replace("/", "%2F")}`, { headers: { Accept: "application/vnd.npm.install-v1+json" } })

    if (!response.ok) throw new PackageError(`"${name}" isn't on npm (${response.status}).`)
    const packument: unknown = await response.json()

    if (!packuments.check(packument)) throw new PackageError(`npm's answer for "${name}" wasn't understood.`)

    const version =
      packument["dist-tags"][range] ?? (validRange(range) === null ? undefined : maxSatisfying(Object.keys(packument.versions), range))

    const release = version === undefined || version === null ? undefined : packument.versions[version]

    if (release === undefined) throw new PackageError(`"${name}" has no version matching "${range}".`)
    const tarball = await fetch(release.dist.tarball)

    if (!tarball.ok || tarball.body === null) throw new PackageError(`Couldn't download "${name}" (${tarball.status}).`)

    for await (const { path, text } of readTar(tarball.body.pipeThrough(new DecompressionStream("gzip")), (path) => /\.d\.[cm]?ts$|(^|\/)package\.json$/.test(path))) {
      // Inside the tarball everything is under one folder ("package/").
      const inside = path.slice(path.indexOf("/") + 1)
      size += text.length

      if (size > MAX_TYPES) throw new PackageError("These packages' declarations are too large to check.")
      files.set(`node_modules/${name}/${inside}`, text)
    }

    for (const dependency of Object.entries(release.dependencies ?? {})) queue.push(dependency)
  }

  return files
}
