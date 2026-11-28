import {
  buildAssetManifest,
  createApp,
  createMemoryStorage,
  InMemoryFileSystem,
  installDependencies,
  type AssetStorage,
  type CreateAppResult,
} from "@cloudflare/worker-bundler"
import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { APP_ERROR, imageType } from "../../protocol"
import { APP_LAYOUT } from "./layout"

// Turns the app's files (laid out as APP_LAYOUT) into what the preview serves.
export type Build =
  | {
      ok: true
      version: string
      app: Bundle
      assets: AssetStorage
      /** Every text file it was made from by path (the page and stylesheets too), installed packages under node_modules/. */
      sources: ReadonlyMap<string, string>
    }
  | { ok: false; error: string }

/** The files an app is built from: the project's own (SqliteFs) or a published copy. */
export type AppSource = {
  /** Changes whenever any file does. */
  version(): Promise<string>
  appContents(): Promise<{ path: string; data: Uint8Array<ArrayBuffer> }[]>
}

/** What the preview serves from a build. */
type Bundle = Pick<CreateAppResult, "mainModule" | "modules" | "assets" | "assetManifest" | "assetConfig">

// A build's parts as rows: modules are text, an object (JSON) or bytes; assets text or bytes.
type BundleRow = { kind: "main" | "config" | "module" | "module-object" | "module-data" | "asset"; name: string; text: string | null; data: ArrayBuffer | null }

const decoder = new TextDecoder()

// Installed packages by package.json, shared by every project in this isolate.
const installed = new Map<string, Promise<Map<string, string>>>()

export class AppBuilder {
  readonly #source: AppSource
  readonly #db: DurableObjectSqliteDatabase
  readonly #owner: string
  #last: { version: string; build: Promise<Build> } | undefined

  private constructor(source: AppSource, db: DurableObjectSqliteDatabase, owner: string) {
    this.#source = source
    this.#db = db
    this.#owner = owner
  }

  /** `owner` names this builder among those sharing `db` (the preview, the published copy). */
  static async open(source: AppSource, db: DurableObjectSqliteDatabase, owner: "preview" | "published"): Promise<AppBuilder> {
    // The packages each builder uses, kept so a woken project needn't download them again.
    await db.exec(
      "CREATE TABLE IF NOT EXISTS app_packages (manifest TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (manifest, path))",
    )
    await db.exec("CREATE TABLE IF NOT EXISTS package_users (owner TEXT PRIMARY KEY, manifest TEXT NOT NULL)")
    // Each builder's latest build. Bundling takes over a second of CPU and leaves the bundler's
    // memory behind, enough to get the project reset (dropping its browsers' connections), so a
    // woken project serves what it built before.
    await db.exec(
      "CREATE TABLE IF NOT EXISTS app_builds (owner TEXT NOT NULL, version TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, text TEXT, data BLOB, PRIMARY KEY (owner, kind, name))",
    )

    return new AppBuilder(source, db, owner)
  }

  /**
   * Gives `owner` the build another builder sharing `db` stored for the same files, so it needn't
   * bundle them again: publishing reuses the preview's build.
   */
  static async share(db: DurableObjectSqliteDatabase, from: { owner: string; version: string }, to: { owner: string; version: string }): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.run("DELETE FROM app_builds WHERE owner = ?", to.owner)
      await tx.run(
        "INSERT INTO app_builds (owner, version, kind, name, text, data) SELECT ?, ?, kind, name, text, data FROM app_builds WHERE owner = ? AND version = ?",
        to.owner,
        to.version,
        from.owner,
        from.version,
      )
    })
  }

  /** The build of the source's current files, made once per version. */
  async build(): Promise<Build> {
    // The version first: files changed after it are built under this older version, which no
    // later call asks for.
    const version = await this.#source.version()

    if (this.#last?.version !== version) this.#last = { version, build: this.#make(version) }

    return await this.#last.build
  }

  async #make(version: string): Promise<Build> {
    try {
      const files = new InMemoryFileSystem()
      const assets: Record<string, string | ArrayBuffer> = {}
      const sources = new Map<string, string>()

      for (const { path, data } of await this.#source.appContents()) {
        if (imageType(path) === undefined) sources.set(path, decoder.decode(data))

        if (path === APP_LAYOUT.page) assets[`/${path}`] = withErrorReporting(decoder.decode(data))
        else if (path.startsWith(APP_LAYOUT.public)) assets[`/${path.slice(APP_LAYOUT.public.length)}`] = data.buffer
        else files.write(path, decoder.decode(data))
      }

      const manifest = files.read("package.json")

      if (manifest === null) throw new Error("package.json is missing.")
      await this.#db.run(
        "INSERT INTO package_users (owner, manifest) VALUES (?, ?) ON CONFLICT (owner) DO UPDATE SET manifest = excluded.manifest",
        this.#owner,
        manifest,
      )

      for (const [path, text] of await this.#packages(manifest)) {
        files.write(path, text)
        sources.set(path, text)
      }

      checkImports(files)

      const app = (await this.#stored(version)) ?? (await this.#bundle(version, files, assets))

      return { ok: true, version, app, assets: createMemoryStorage(app.assets), sources }
    } catch (error) {
      return { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR) }
    }
  }

  async #bundle(version: string, files: InMemoryFileSystem, assets: Record<string, string | ArrayBuffer>): Promise<Bundle> {
    const app = await createApp({
      files,
      server: APP_LAYOUT.server,
      client: APP_LAYOUT.client,
      jsx: "automatic",
      jsxImportSource: "react",
      assets,
    })

    const rows: BundleRow[] = [
      { kind: "main", name: "", text: app.mainModule, data: null },
      { kind: "config", name: "", text: JSON.stringify(app.assetConfig ?? null), data: null },
      ...Object.entries(app.modules).map(([name, module]): BundleRow =>
        !(module instanceof Object)
          ? { kind: "module", name, text: module, data: null }
          : module.data === undefined
            ? { kind: "module-object", name, text: JSON.stringify(module), data: null }
            : { kind: "module-data", name, text: null, data: module.data },
      ),
      ...Object.entries(app.assets).map(([name, asset]): BundleRow =>
        asset instanceof ArrayBuffer ? { kind: "asset", name, text: null, data: asset } : { kind: "asset", name, text: asset, data: null },
      ),
    ]

    await this.#db.transaction(async (tx) => {
      await tx.run("DELETE FROM app_builds WHERE owner = ?", this.#owner)

      for (const row of rows) {
        await tx.run(
          "INSERT INTO app_builds (owner, version, kind, name, text, data) VALUES (?, ?, ?, ?, ?, ?)",
          this.#owner,
          version,
          row.kind,
          row.name,
          row.text,
          row.data === null ? null : new Uint8Array(row.data),
        )
      }
    })

    return app
  }

  async #stored(version: string): Promise<Bundle | undefined> {
    const rows = await this.#db.all<BundleRow>(
      "SELECT kind, name, text, data FROM app_builds WHERE owner = ? AND version = ?",
      this.#owner,
      version,
    )

    const main = rows.find((row) => row.kind === "main")?.text

    if (main === undefined || main === null) return undefined
    const modules: Bundle["modules"] = {}
    const assets: Bundle["assets"] = {}
    let config: Bundle["assetConfig"]

    for (const { kind, name, text, data } of rows) {
      if (kind === "config") config = JSON.parse(text ?? "null") ?? undefined
      else if (kind === "module") modules[name] = text ?? ""
      else if (kind === "module-object") modules[name] = JSON.parse(text ?? "{}")
      else if (kind === "module-data") modules[name] = { data: data ?? new ArrayBuffer(0) }
      else if (kind === "asset") assets[name] = text ?? data ?? ""
    }

    return { mainModule: main, modules, assets, assetManifest: await buildAssetManifest(assets), assetConfig: config }
  }

  #packages(manifest: string): Promise<Map<string, string>> {
    let packages = installed.get(manifest)

    if (packages === undefined) {
      packages = this.#load(manifest)
      installed.set(manifest, packages)
      packages.catch(() => installed.delete(manifest))
    }

    return packages
  }

  async #load(manifest: string): Promise<Map<string, string>> {
    const stored = await this.#db.all<{ path: string; text: string }>(
      "SELECT path, text FROM app_packages WHERE manifest = ?",
      manifest,
    )

    if (stored.length > 0) return new Map(stored.map((row) => [row.path, row.text]))

    const files = new InMemoryFileSystem({ "package.json": manifest })
    // devDependencies too: the checker needs their types (@types/react).
    const { warnings } = await installDependencies(files, { dev: true })

    if (warnings.length > 0) throw new Error(`Some packages couldn't be installed:\n${warnings.join("\n")}`)
    const packages = new Map(files.list("node_modules/").map((path) => [path, files.read(path) ?? ""]))
    await this.#db.run("DELETE FROM app_packages WHERE manifest NOT IN (SELECT manifest FROM package_users)")

    for (const [path, text] of packages) {
      await this.#db.run("INSERT INTO app_packages (manifest, path, text) VALUES (?, ?, ?)", manifest, path, text)
    }

    return packages
  }
}

// The bundler leaves an import it can't find for the browser, which then fails to load the app.
function checkImports(files: InMemoryFileSystem): void {
  const missing: string[] = []

  for (const path of files.list(APP_LAYOUT.sources)) {
    const code = files.read(path) ?? ""

    for (const [, specifier = ""] of code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"'./][^"']*)["']/g)) {
      if (specifier.includes(":")) continue
      const name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/")

      if (files.read(`node_modules/${name}/package.json`) === null) {
        missing.push(`${path} imports "${specifier}", which isn't installed: add "${name}" to package.json.`)
      }
    }
  }

  if (missing.length > 0) throw new Error(missing.join("\n"))
}

const MAX_ERROR = 4000

// Posts an error to the builder window (parseAppError there), so the person can ask for a fix.
// `error` is a JavaScript expression in the page.
const reportScript = (error: string) =>
  `parent !== window && parent.postMessage({ type: "${APP_ERROR}", message: String(${error}).slice(0, ${MAX_ERROR}) }, "*")`

const ERROR_REPORTING = `<script>(() => {
  const send = (error) => ${reportScript("error")};
  addEventListener("error", (event) => send(event.error?.stack ?? event.message));
  addEventListener("unhandledrejection", (event) => send(event.reason?.stack ?? event.reason));
})()</script>`

function withErrorReporting(html: string): string {
  const head = html.search(/<head[^>]*>/i)

  if (head === -1) return `${ERROR_REPORTING}${html}`
  const end = html.indexOf(">", head) + 1

  return `${html.slice(0, end)}${ERROR_REPORTING}${html.slice(end)}`
}

/** Shown in the preview when the app doesn't build; it reports the build error like a crash. */
export function brokenPage(error: string): string {
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<script>${reportScript(JSON.stringify(error).replaceAll("<", "\\u003c"))}</script>
<body style="margin:0;height:100vh;display:grid;place-items:center;font:15px system-ui,sans-serif;color-scheme:light dark;color:GrayText;background:Canvas">
Something in the app needs fixing.</body>`
}
