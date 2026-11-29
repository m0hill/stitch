import { DurableObject } from "cloudflare:workers"
import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { ADDRESS, publishRequests, siteAddress } from "../protocol"
import { AppBuilder, type AppBuild, type Build } from "./app/build"
import { appRuntime } from "./app/database"
import { serveApp } from "./app/preview"
import { Turns } from "./turns"
import type { SqliteFs } from "./vfs"

export type PublishResult = { ok: true } | { ok: false; error: string }

type PublishTarget = {
  publish(address: string): Promise<PublishResult>
  unpublish(): Promise<void>
}

export const sites = (env: Env) => (env.SITE_URL === "" ? undefined : env.SITE_URL)

const siteObject = (env: Env, address: string) => env.SITES.get(env.SITES.idFromName(address))

const addressOf = (request: Request, env: Env) => {
  const pattern = sites(env)

  return pattern === undefined ? undefined : siteAddress(new URL(request.url), pattern)
}

export async function serveSite(request: Request, env: Env): Promise<Response | undefined> {
  const address = addressOf(request, env)

  return address === undefined ? undefined : await siteObject(env, address).serve(request)
}

export async function publishRoute(request: Request, env: Env, project: PublishTarget): Promise<Response> {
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

export class SiteDO extends DurableObject<Env> {
  #build: Build | undefined

  async #project(): Promise<string | undefined> {
    return await this.ctx.storage.get<string>("project")
  }

  async serve(request: Request): Promise<Response | undefined> {
    const project = await this.#project()

    if (project === undefined) return undefined
    this.#build ??= this.#load()
    const build = this.#build

    if (build === undefined) return new Response("Nothing is published here.", { status: 404 })

    return await serveApp({ build, loader: this.env.LOADER, ...appRuntime(this.ctx, project, "site") }, request, new URL(request.url).pathname)
  }

  async publish(project: string, build: AppBuild): Promise<boolean> {
    const holder = await this.#project()

    if (holder !== undefined && holder !== project) return false
    this.#store(build)
    await this.ctx.storage.put("project", project)
    this.#build = { ok: true, ...build }

    return true
  }

  async release(project: string): Promise<void> {
    if ((await this.#project()) !== project) return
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

  #load(): Build | undefined {
    const { sql } = this.ctx.storage
    createTables(sql)
    const [meta] = sql.exec<{ version: string; server_version: string; main_module: string }>("SELECT version, server_version, main_module FROM build").toArray()

    if (meta === undefined) return undefined
    const page = new Map<string, string | Uint8Array<ArrayBuffer>>()
    const modules: Record<string, string> = {}

    for (const { side, path, data } of sql.exec<{ side: string; path: string; data: string | ArrayBuffer }>("SELECT side, path, data FROM files")) {
      if (data instanceof ArrayBuffer) page.set(path, new Uint8Array(data))
      else if (side === "server") modules[path] = data
      else page.set(path, data)
    }

    return { ok: true, version: meta.version, page, server: { version: meta.server_version, mainModule: meta.main_module, modules } }
  }
}

function createTables(sql: SqlStorage): void {
  sql.exec("CREATE TABLE IF NOT EXISTS build (version TEXT NOT NULL, server_version TEXT NOT NULL, main_module TEXT NOT NULL)")
  sql.exec("CREATE TABLE IF NOT EXISTS files (side TEXT NOT NULL, path TEXT NOT NULL, data NOT NULL, PRIMARY KEY (side, path))")
}

type Live = { address: string; source: string }

export class Published {
  readonly #id: string
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: SqliteFs
  readonly #env: Env
  #live: Live | undefined
  #builder: Promise<AppBuilder> | undefined
  readonly #turns = new Turns()

  private constructor(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env, live: Live | undefined) {
    this.#id = id
    this.#db = db
    this.#fs = fs
    this.#env = env
    this.#live = live
  }

  static async open(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env): Promise<Published> {
    await db.exec("CREATE TABLE IF NOT EXISTS site (address TEXT NOT NULL, source TEXT NOT NULL)")
    const live = await db.get<Live>("SELECT address, source FROM site")

    return new Published(id, db, fs, env, live)
  }

  async state(): Promise<{ address: string; current: boolean } | undefined> {
    if (this.#live === undefined) return undefined

    return { address: this.#live.address, current: this.#live.source === (await this.#fs.version()) }
  }

  publish(address: string): Promise<PublishResult> {
    return this.#turns.take(async () => {
      if (sites(this.#env) === undefined) return { ok: false, error: "Publishing isn't set up: SITE_URL isn't set." }

      if (!ADDRESS.test(address)) {
        return { ok: false, error: "Use lowercase letters, numbers and hyphens, up to 40." }
      }

      this.#builder ??= AppBuilder.open(this.#fs, this.#db, "production")
      const build = await (await this.#builder).build()

      if (!build.ok) {
        return { ok: false, error: build.lasting ? "The app has a problem to fix first: ask the builder to fix it, then publish." : "The app couldn't be built just now. Try again in a moment." }
      }

      if (!(await siteObject(this.#env, address).publish(this.#id, build))) return { ok: false, error: "That address is taken. Try another." }
      const live = this.#live
      await this.#db.run("DELETE FROM site")
      await this.#db.run("INSERT INTO site (address, source) VALUES (?, ?)", address, build.version)
      this.#live = { address, source: build.version }

      if (live !== undefined && live.address !== address) await siteObject(this.#env, live.address).release(this.#id)

      return { ok: true }
    })
  }

  unpublish(): Promise<void> {
    return this.#turns.take(async () => {
      const live = this.#live

      if (live === undefined) return
      this.#live = undefined
      await this.#db.run("DELETE FROM site")
      await siteObject(this.#env, live.address).release(this.#id)
    })
  }
}
