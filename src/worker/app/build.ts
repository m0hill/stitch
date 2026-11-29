import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { compile, map, obj, opt, str } from "@earendil-works/pi-schema"
import { transform } from "sucrase"
import { APP_ERROR } from "../../protocol"
import { APP_LAYOUT, isAsset, isBinary, outputPath, publicUrl } from "./layout"
import { folderOf, importsOf, isBuiltIn, normalize, relativePath, rewrite, staticImportsOf } from "./packages/modules"
import { PackageError, Packages, VENDOR, type Manifest, type Mode } from "./packages/packages"
import type { Side } from "./packages/prebuilt"

// WHY: A failure is broken (the app's code must change) or unavailable (a fetch or a limit failed; trying again may work).
type Failure = { kind: "broken"; error: string } | { kind: "unavailable"; error: string }

export type Build = ({ kind: "built" } & AppBuild) | Failure

export type Sources = { kind: "loaded"; sources: Map<string, string> } | Failure

export type AppBuild = {
  version: string
  page: ReadonlyMap<string, string | Uint8Array<ArrayBuffer>>
  server: AppServer
}

type AppServer = {
  version: string
  mainModule: string
  modules: Record<string, string>
}

export type AppSource = {
  version(): Promise<string>
  appContents(): Promise<{ path: string; data: Uint8Array<ArrayBuffer> }[]>
}

type Module = { text: string; code: string }

type AppFiles = { texts: ReadonlyMap<string, string>; binaries: ReadonlyMap<string, Uint8Array<ArrayBuffer>> }

const decoder = new TextDecoder()

const SOURCE = /\.(tsx?|jsx?|json)$/
const RESOLVED = ["", ".ts", ".tsx", ".js", ".jsx", ".json", "/index.ts", "/index.tsx", "/index.js"]

class BuildError extends Error {}

export class AppBuilder {
  readonly #source: AppSource
  readonly #packages: Packages
  readonly #mode: Mode
  #last: { version: string; build: Promise<Build> } | undefined
  readonly #compiled = new Map<string, Module>()

  private constructor(source: AppSource, packages: Packages, mode: Mode) {
    this.#source = source
    this.#packages = packages
    this.#mode = mode
  }

  static async open(source: AppSource, db: DurableObjectSqliteDatabase, mode: Mode): Promise<AppBuilder> {
    return new AppBuilder(source, await Packages.open(db), mode)
  }

  async build(): Promise<Build> {
    const version = await this.#source.version()

    if (this.#last?.version !== version) this.#last = { version, build: this.#make(version) }
    const last = this.#last
    const build = await last.build

    if (build.kind === "unavailable" && this.#last === last) this.#last = undefined

    return build
  }

  async checkSources(): Promise<Sources> {
    try {
      const { texts } = await this.#files()

      return { kind: "loaded", sources: new Map([...texts, ...(await this.#packages.types(manifestOf(texts)))]) }
    } catch (error) {
      return failure(error instanceof Error ? error : new Error(String(error)))
    }
  }

  async #files(): Promise<AppFiles> {
    const texts = new Map<string, string>()
    const binaries = new Map<string, Uint8Array<ArrayBuffer>>()

    for (const { path, data } of await this.#source.appContents()) {
      if (isBinary(path)) binaries.set(path, data)
      else texts.set(path, decoder.decode(data))
    }

    return { texts, binaries }
  }

  async #make(version: string): Promise<Build> {
    try {
      const { texts, binaries } = await this.#files()
      const manifest = manifestOf(texts)
      const page = await this.#side(texts, manifest, "page")
      const server = await this.#side(texts, manifest, "server")
      const served = new Map<string, string | Uint8Array<ArrayBuffer>>()
      const preloads = loadedWith(page, outputPath(APP_LAYOUT.client))

      for (const [path, text] of texts) {
        if (path === APP_LAYOUT.page) served.set(`/${path}`, withPageHead(text, preloads))
        else if (path.startsWith(APP_LAYOUT.public)) served.set(publicUrl(path), text)
      }

      for (const [path, data] of binaries) if (path.startsWith(APP_LAYOUT.public)) served.set(publicUrl(path), data)

      for (const [path, code] of page) served.set(`/${path}`, code)
      const main = outputPath(APP_LAYOUT.server)
      const modules = Object.fromEntries(server)

      return { kind: "built", version, page: served, server: { version: await digest(modules), mainModule: main, modules } }
    } catch (error) {
      const failed = failure(error instanceof Error ? error : new Error(String(error)), "The app couldn't be built just now: ")

      return { ...failed, error: failed.error.slice(0, MAX_ERROR) }
    }
  }

  async #side(texts: ReadonlyMap<string, string>, manifest: Manifest, side: Side): Promise<Map<string, string>> {
    const entry = side === "page" ? APP_LAYOUT.client : APP_LAYOUT.server
    const compiled = new Map<string, { code: string; targets: Map<string, string> }>()
    const packages = new Set<string>()
    const errors: string[] = []
    const queue: string[] = [entry]

    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      if (compiled.has(path)) continue
      const module = this.#compile(path, texts.get(path))
      const targets = new Map<string, string>()
      compiled.set(path, { code: module.code, targets })

      for (const specifier of importsOf(module.code)) {
        const problem = specifierProblem(specifier, side)

        if (problem !== undefined) {
          errors.push(`${path} imports "${specifier}": ${problem}`)
          continue
        }

        if (isBuiltIn(specifier)) continue

        if (!specifier.startsWith(".")) {
          packages.add(specifier)
          continue
        }

        const found = resolve(texts, folderOf(path), specifier)

        if (found === undefined) errors.push(`${path} imports "${specifier}", which doesn't exist.`)
        else {
          targets.set(specifier, found)
          queue.push(found)
        }
      }
    }

    if (errors.length > 0) throw new BuildError(errors.join("\n"))
    const vendor = await this.#packages.vendor(manifest, side, this.#mode, packages)
    const output = new Map(vendor.files)

    for (const [path, { code, targets }] of compiled) {
      const out = outputPath(path)
      output.set(
        out,
        rewrite(code, (specifier) => {
          const local = targets.get(specifier)

          if (local !== undefined) return relativePath(out, outputPath(local))
          const packaged = vendor.entries.get(specifier)

          return packaged === undefined ? undefined : relativePath(out, packaged)
        }),
      )
    }

    return output
  }

  #compile(path: string, data: string | undefined): Module {
    if (data === undefined) throw new BuildError(`${path} is missing.`)
    const kept = this.#compiled.get(path)

    if (kept?.text === data) return kept
    let code: string

    try {
      if (path.endsWith(".json")) code = `export default ${JSON.stringify(JSON.parse(data))}\n`
      else {
        const transforms: ("typescript" | "jsx")[] = [...(/\.tsx?$/.test(path) ? ["typescript" as const] : []), ...(path.endsWith("x") ? ["jsx" as const] : [])]
        code = transform(data, { transforms, jsxRuntime: "automatic", production: this.#mode === "production", filePath: path }).code
      }
    } catch (error) {
      throw new BuildError(`${path}: ${error instanceof Error ? error.message : String(error)}`)
    }

    const module = { text: data, code }
    this.#compiled.set(path, module)

    return module
  }
}

const manifests = compile(obj({ dependencies: opt(map(str())), devDependencies: opt(map(str())) }, { open: true }))

function manifestOf(texts: ReadonlyMap<string, string>): Manifest {
  const text = texts.get(APP_LAYOUT.manifest)

  if (text === undefined) throw new BuildError(`${APP_LAYOUT.manifest} is missing.`)
  let parsed: unknown

  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new BuildError(`${APP_LAYOUT.manifest} isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }

  if (!manifests.check(parsed)) throw new BuildError(`${APP_LAYOUT.manifest}'s dependencies should map package names to versions.`)

  return { dependencies: parsed.dependencies ?? {}, devDependencies: parsed.devDependencies ?? {} }
}

function specifierProblem(specifier: string, side: Side): string | undefined {
  if (/\.(css|scss|sass|less)$/.test(specifier)) {
    return `stylesheets can't be imported: put the CSS in ${APP_LAYOUT.stylesheet} (${APP_LAYOUT.page} links it).`
  }

  if (isAsset(specifier)) {
    return `files can't be imported: put it in ${APP_LAYOUT.public} and use its path ("./name.svg").`
  }

  if (isBuiltIn(specifier) && side === "page") return "that only exists on the server."

  return undefined
}

function resolve(files: ReadonlyMap<string, unknown>, folder: string, specifier: string): string | undefined {
  const base = normalize(folder + specifier)

  if (base === null) return undefined

  for (const candidate of [...RESOLVED.map((suffix) => base + suffix), base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx")]) {
    if (SOURCE.test(candidate) && files.has(candidate)) return candidate
  }

  return undefined
}

async function digest(modules: Record<string, string>): Promise<string> {
  const text = JSON.stringify(Object.entries(modules).sort(([a], [b]) => a.localeCompare(b)))
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))

  return [...new Uint8Array(hash).slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const isVendored = (path: string) => path.startsWith(`/${VENDOR}/`)

const MAX_ERROR = 4000

const reportScript = (error: string) =>
  `parent !== window && parent.postMessage({ type: "${APP_ERROR}", message: String(${error}).slice(0, ${MAX_ERROR}) }, "*")`

const ERROR_REPORTING = `<script>(() => {
  const send = (error) => ${reportScript("error")};
  addEventListener("error", (event) => send(event.error?.stack ?? event.message));
  addEventListener("unhandledrejection", (event) => send(event.reason?.stack ?? event.reason));
})()</script>`

function withPageHead(html: string, preloads: string[]): string {
  const added = `${ERROR_REPORTING}${preloads.map((path) => `<link rel="modulepreload" href="./${path}">`).join("")}`
  const head = html.search(/<head[^>]*>/i)

  if (head === -1) return `${added}${html}`
  const end = html.indexOf(">", head) + 1

  return `${html.slice(0, end)}${added}${html.slice(end)}`
}

function loadedWith(modules: ReadonlyMap<string, string>, entry: string): string[] {
  const found = new Set<string>()
  const queue = [entry]

  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    const code = modules.get(path)

    if (found.has(path) || code === undefined) continue
    found.add(path)

    for (const specifier of staticImportsOf(code)) {
      const target = specifier.startsWith(".") ? normalize(folderOf(path) + specifier) : null

      if (target !== null) queue.push(target)
    }
  }

  return [...found]
}

function failure(error: Error, unavailablePrefix = ""): Failure {
  const { message } = error

  if (error instanceof BuildError || error instanceof PackageError) return { kind: "broken", error: message }
  console.error(error)

  return { kind: "unavailable", error: unavailablePrefix + message }
}

export function brokenPage(error: string): string {
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<script>${reportScript(JSON.stringify(error).replaceAll("<", "\\u003c"))}</script>
<body style="margin:0;height:100vh;display:grid;place-items:center;font:15px system-ui,sans-serif;color-scheme:light dark;color:GrayText;background:Canvas">
Something in the app needs fixing.</body>`
}
