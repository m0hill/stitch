import { DurableObject } from "cloudflare:workers"
import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { compile, obj, str } from "@earendil-works/pi-schema"
import { ADDRESS, siteAddress } from "../protocol"
import { AppBuilder, type AppBuild, type AppSource, type Build } from "./app/build"
import { appBindings } from "./app/database"
import { serveApp } from "./app/preview"
import type { ProjectDO } from "./project"
import type { SqliteFs } from "./vfs"

// Publishing: the app built from its files as they are then, kept and served at its own address
// until the person publishes again. Visitors reach it through the address, never the project id,
// which lets anyone who has it change the app.

/** Where published apps live ("https://*.example.com"), or undefined when publishing is off. */
export const sites = (env: Env) => {
  // Unset at runtime until someone types it in the dashboard, whatever its type says.
  const pattern = env.SITE_URL ?? ""

  return pattern === "" ? undefined : pattern
}

const siteObject = (env: Env, address: string) => env.SITES.get(env.SITES.idFromName(address))

const addressOf = (request: Request, env: Env) => {
  const pattern = sites(env)

  return pattern === undefined ? undefined : siteAddress(new URL(request.url), pattern)
}

/**
 * A published app's own host serves that app and nothing else: undefined for any other request.
 * A host where nothing is published is left to Stitch, which can live beside its apps
 * ("stitch.example.com" beside "https://*.example.com").
 */
export async function serveSite(request: Request, env: Env): Promise<Response | undefined> {
  const address = addressOf(request, env)

  return address === undefined ? undefined : await siteObject(env, address).serve(request)
}

const publishRequests = compile(obj({ address: str() }))

/** Answers paths.publish; a refusal says why, as text. */
export async function publishRoute(request: Request, env: Env, project: DurableObjectStub<ProjectDO>): Promise<Response> {
  if (request.method === "DELETE") {
    await project.unpublish()

    return new Response(null, { status: 204 })
  }

  if (request.method !== "POST") return new Response("Use POST or DELETE", { status: 405 })
  const body: unknown = await request.json().catch(() => undefined)

  if (!publishRequests.check(body)) return new Response("Send { address }", { status: 400 })

  if (body.address === addressOf(request, env)) return new Response("That's Stitch's own address.", { status: 409 })
  const result = await project.publish(body.address)

  return result.ok ? new Response(null, { status: 204 }) : new Response(result.error, { status: 409 })
}

/**
 * One per address: the app published there, as built when it was published. It serves the app's
 * visitors itself, so a visit never wakes the project (and never meets the builder's work there).
 */
export class SiteDO extends DurableObject<Env> {
  #build: Promise<Build | undefined> | undefined

  /** The project's object id, or undefined when the address is free. */
  async project(): Promise<string | undefined> {
    return await this.ctx.storage.get<string>("project")
  }

  /** The app published here, for a visitor; undefined when nothing is. */
  async serve(request: Request): Promise<Response | undefined> {
    const project = await this.project()

    if (project === undefined) return undefined
    this.#build ??= this.#load(project)
    const build = await this.#build

    if (build === undefined) return new Response("Nothing is published here.", { status: 404 })
    const app = { build, loader: this.env.LOADER, name: `${project}:site`, env: appBindings(this.ctx, project) }

    return await serveApp(app, request, new URL(request.url).pathname)
  }

  /** Takes the address for `project` and serves `build` there; false if another project holds it. */
  async publish(project: string, build: AppBuild): Promise<boolean> {
    const holder = await this.project()

    if (holder !== undefined && holder !== project) return false
    this.#store(build)
    await this.ctx.storage.put("project", project)
    this.#build = Promise.resolve({ ok: true, ...build })

    return true
  }

  async release(project: string): Promise<void> {
    if ((await this.project()) !== project) return
    await this.ctx.storage.deleteAll()
    this.#build = undefined
  }

  #store(build: AppBuild): void {
    const { sql } = this.ctx.storage

    this.ctx.storage.transactionSync(() => {
      createTables(sql)
      sql.exec("DELETE FROM files")
      sql.exec("DELETE FROM build")
      sql.exec("INSERT INTO build (version, server_version, main_module) VALUES (?, ?, ?)", build.version, build.server.version, build.server.mainModule)

      for (const [path, data] of build.page) sql.exec("INSERT INTO files (side, path, data) VALUES ('page', ?, ?)", path, data)

      for (const [path, code] of Object.entries(build.server.modules)) sql.exec("INSERT INTO files (side, path, data) VALUES ('server', ?, ?)", path, code)
    })
  }

  async #load(project: string): Promise<Build | undefined> {
    const { sql } = this.ctx.storage
    createTables(sql)
    const [meta] = sql.exec<{ version: string; server_version: string; main_module: string }>("SELECT version, server_version, main_module FROM build").toArray()

    if (meta === undefined) return await this.#moveFrom(project)
    const page = new Map<string, string | Uint8Array<ArrayBuffer>>()
    const modules: Record<string, string> = {}

    for (const { side, path, data } of sql.exec<{ side: string; path: string; data: string | ArrayBuffer }>("SELECT side, path, data FROM files")) {
      if (data instanceof ArrayBuffer) page.set(path, new Uint8Array(data))
      else if (side === "server") modules[path] = data
      else page.set(path, data)
    }

    return { ok: true, version: meta.version, page, server: { version: meta.server_version, mainModule: meta.main_module, modules } }
  }

  // MIGRATION (sites published before they kept their own build): the project builds the copy it
  // published, once. Remove once every published site has been visited.
  async #moveFrom(project: string): Promise<Build | undefined> {
    const build = await this.env.PROJECT.get(this.env.PROJECT.idFromString(project)).movePublished()

    if (build?.ok === true) this.#store(build)

    return build
  }
}

function createTables(sql: SqlStorage): void {
  sql.exec("CREATE TABLE IF NOT EXISTS build (version TEXT NOT NULL, server_version TEXT NOT NULL, main_module TEXT NOT NULL)")
  // `data`: text, or a picture's bytes.
  sql.exec("CREATE TABLE IF NOT EXISTS files (side TEXT NOT NULL, path TEXT NOT NULL, data NOT NULL, PRIMARY KEY (side, path))")
}

export type PublishResult = { ok: true } | { ok: false; error: string }

type Live = { address: string; source: string }

/** Where a project's app is published, in the project's SQLite; the build itself lives in its SiteDO. */
export class Published {
  readonly #id: string
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: SqliteFs
  readonly #env: Env
  #live: Live | undefined
  #builder: Promise<AppBuilder> | undefined
  // Publishing waits on other objects, so two clicks could interleave; they take turns.
  #turn: Promise<unknown> = Promise.resolve()

  private constructor(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env, live: Live | undefined) {
    this.#id = id
    this.#db = db
    this.#fs = fs
    this.#env = env
    this.#live = live
  }

  static async open(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env): Promise<Published> {
    // `source`: the files' version it was built from.
    await db.exec("CREATE TABLE IF NOT EXISTS site (address TEXT NOT NULL, source TEXT NOT NULL)")

    // MIGRATION: where the app was published before sites kept their own build.
    if (await hasOldCopy(db)) {
      await db.run("INSERT INTO site (address, source) SELECT address, source FROM published WHERE NOT EXISTS (SELECT 1 FROM site)")

      // Never published: nothing for a site to move.
      if ((await db.get("SELECT 1 AS found FROM published")) === undefined) await dropOldCopy(db)
    }

    const live = await db.get<Live>("SELECT address, source FROM site")

    return new Published(id, db, fs, env, live)
  }

  /** What the builder page shows: undefined until published. */
  async state(): Promise<{ address: string; current: boolean } | undefined> {
    if (this.#live === undefined) return undefined

    return { address: this.#live.address, current: this.#live.source === (await this.#fs.version()) }
  }

  /** Publishes the app's files as they are now, at `address`. */
  publish(address: string): Promise<PublishResult> {
    return this.#inTurn(async () => {
      if (sites(this.#env) === undefined) return { ok: false, error: "Publishing isn't set up: SITE_URL isn't set." }

      if (!ADDRESS.test(address)) {
        return { ok: false, error: "Use lowercase letters, numbers and hyphens, up to 40." }
      }

      this.#builder ??= AppBuilder.open(this.#fs, this.#db, "production")
      const build = await (await this.#builder).build()

      if (!build.ok) return { ok: false, error: "The app has a problem to fix first: ask the builder to fix it, then publish." }

      if (!(await siteObject(this.#env, address).publish(this.#id, build))) return { ok: false, error: "That address is taken. Try another." }
      const live = this.#live
      await this.#db.run("DELETE FROM site")
      await this.#db.run("INSERT INTO site (address, source) VALUES (?, ?)", address, build.version)
      this.#live = { address, source: build.version }
      await dropOldCopy(this.#db)

      if (live !== undefined && live.address !== address) await siteObject(this.#env, live.address).release(this.#id)

      return { ok: true }
    })
  }

  unpublish(): Promise<void> {
    return this.#inTurn(async () => {
      const live = this.#live

      if (live === undefined) return
      this.#live = undefined
      await this.#db.run("DELETE FROM site")
      await dropOldCopy(this.#db)
      await siteObject(this.#env, live.address).release(this.#id)
    })
  }

  // MIGRATION: the copy published before sites kept their own build, built for its site to keep.
  // Remove with SiteDO's #moveFrom.
  movePublished(): Promise<Build | undefined> {
    return this.#inTurn(async () => {
      if (!(await hasOldCopy(this.#db))) return undefined
      const old = await this.#db.get<{ copy: number }>("SELECT copy FROM published")

      if (old === undefined) return undefined

      const source: AppSource = {
        version: async () => String(old.copy),
        appContents: async () =>
          await this.#db.all<{ path: string; data: Uint8Array<ArrayBuffer> }>("SELECT path, data FROM published_files WHERE copy = ? ORDER BY path", old.copy),
      }

      const build = await (await AppBuilder.open(source, this.#db, "production")).build()

      if (build.ok) await dropOldCopy(this.#db)

      return build
    })
  }

  #inTurn<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#turn.then(action)
    this.#turn = result.catch(() => undefined)

    return result
  }
}

// MIGRATION: the tables a published copy was kept in before sites kept their own build.
async function hasOldCopy(db: DurableObjectSqliteDatabase): Promise<boolean> {
  return (await db.get("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'published'")) !== undefined
}

async function dropOldCopy(db: DurableObjectSqliteDatabase): Promise<void> {
  await db.exec("DROP TABLE IF EXISTS published_files")
  await db.exec("DROP TABLE IF EXISTS published")
}
