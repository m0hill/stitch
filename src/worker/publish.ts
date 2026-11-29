import { DurableObject } from "cloudflare:workers"
import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { compile, lit, obj, opt, str, union, type Static } from "@earendil-works/pi-schema"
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

// A site is free, or held by one project with the build it serves. The holder and its build are
// written in one transaction, so one is never stored without the other.
type Held = { project: string; build: AppBuild }

export class SiteDO extends DurableObject<Env> {
  // What storage holds, once read; a free site is read again, since a publish may claim it.
  #cached: Held | undefined

  async serve(request: Request): Promise<Response | undefined> {
    const held = this.#held()

    if (held === undefined) return undefined
    const build: Build = { kind: "built", ...held.build }

    return await serveApp({ build, loader: this.env.LOADER, ...appRuntime(this.ctx, held.project, "site") }, request, new URL(request.url).pathname)
  }

  async publish(project: string, build: AppBuild): Promise<boolean> {
    const held = this.#held()

    if (held !== undefined && held.project !== project) return false
    this.#store({ project, build })

    return true
  }

  async release(project: string): Promise<void> {
    if (this.#held()?.project !== project) return
    await this.ctx.storage.deleteAll()
    this.#cached = undefined
  }

  #held(): Held | undefined {
    this.#cached ??= this.#load()

    return this.#cached
  }

  #store(held: Held): void {
    const { sql } = this.ctx.storage
    const { project, build } = held

    this.ctx.storage.transactionSync(() => {
      createTables(sql)
      sql.exec("DELETE FROM site_files")
      sql.exec("DELETE FROM site_build")
      sql.exec(
        "INSERT INTO site_build (id, project, version, server_version, main_module) VALUES (1, ?, ?, ?, ?)",
        project,
        build.version,
        build.server.version,
        build.server.mainModule,
      )

      for (const [path, data] of build.page) sql.exec("INSERT INTO site_files (side, path, data) VALUES ('page', ?, ?)", path, data)

      for (const [path, code] of Object.entries(build.server.modules)) sql.exec("INSERT INTO site_files (side, path, data) VALUES ('server', ?, ?)", path, code)
    })
    this.#cached = held
  }

  #load(): Held | undefined {
    const { sql } = this.ctx.storage
    createTables(sql)

    const [meta] = sql
      .exec<{ project: string; version: string; server_version: string; main_module: string }>("SELECT project, version, server_version, main_module FROM site_build")
      .toArray()

    if (meta === undefined) return undefined
    const page = new Map<string, string | Uint8Array<ArrayBuffer>>()
    const modules: Record<string, string> = {}

    for (const { side, path, data } of sql.exec<{ side: string; path: string; data: string | ArrayBuffer }>("SELECT side, path, data FROM site_files")) {
      if (data instanceof ArrayBuffer) page.set(path, new Uint8Array(data))
      else if (side === "server") modules[path] = data
      else page.set(path, data)
    }

    return { project: meta.project, build: { version: meta.version, page, server: { version: meta.server_version, mainModule: meta.main_module, modules } } }
  }
}

function createTables(sql: SqlStorage): void {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS site_build (id INTEGER PRIMARY KEY CHECK (id = 1), project TEXT NOT NULL, version TEXT NOT NULL, server_version TEXT NOT NULL, main_module TEXT NOT NULL)",
  )
  sql.exec("CREATE TABLE IF NOT EXISTS site_files (side TEXT NOT NULL, path TEXT NOT NULL, data NOT NULL, PRIMARY KEY (side, path))")
}

const LiveSchema = obj({ address: str(), source: str() })

// A project's site, kept as one row. A change across the two objects is written down before the site
// is asked, so one cut off halfway (an eviction, a failed call) is finished or undone on the next open:
// - claiming: asking the site at `address` to take this build; undone by releasing `address`.
// - releasing: letting go of `address`, then publishing `next` (a move) or nothing (an unpublish).
const SiteStateSchema = union([
  obj({ state: lit("live"), address: str(), source: str() }),
  obj({ state: lit("claiming"), address: str(), source: str(), previous: opt(LiveSchema) }),
  obj({ state: lit("releasing"), address: str(), next: opt(LiveSchema) }),
])

type SiteState = Static<typeof SiteStateSchema>

type Live = Static<typeof LiveSchema>

const siteStates = compile(SiteStateSchema)

export class Published {
  readonly #id: string
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: SqliteFs
  readonly #env: Env
  #site: SiteState | undefined
  #builder: Promise<AppBuilder> | undefined
  readonly #turns = new Turns()

  private constructor(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env, site: SiteState | undefined) {
    this.#id = id
    this.#db = db
    this.#fs = fs
    this.#env = env
    this.#site = site
  }

  static async open(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env): Promise<Published> {
    await db.exec("CREATE TABLE IF NOT EXISTS published_site (id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL)")
    const row = await db.get<{ record: string }>("SELECT record FROM published_site")
    const site: unknown = row === undefined ? undefined : JSON.parse(row.record)
    const published = new Published(id, db, fs, env, siteStates.check(site) ? site : undefined)
    // Settled in the background: opening must not wait on another object. A failure is settled again before the
    // next publish or unpublish.
    void published.#turns.take(() => published.#settle()).catch(console.error)

    return published
  }

  async state(): Promise<{ address: string; current: boolean } | undefined> {
    const live = liveOf(this.#site)

    return live === undefined ? undefined : { address: live.address, current: live.source === (await this.#fs.version()) }
  }

  publish(address: string): Promise<PublishResult> {
    return this.#turns.take(async () => {
      if (sites(this.#env) === undefined) return { ok: false, error: "Publishing isn't set up: SITE_URL isn't set." }

      if (!ADDRESS.test(address)) {
        return { ok: false, error: "Use lowercase letters, numbers and hyphens, up to 40." }
      }

      this.#builder ??= AppBuilder.open(this.#fs, this.#db, "production")
      const build = await (await this.#builder).build()

      if (build.kind === "broken") return { ok: false, error: "The app has a problem to fix first: ask the builder to fix it, then publish." }

      if (build.kind === "unavailable") return { ok: false, error: "The app couldn't be built just now. Try again in a moment." }
      await this.#settle()
      const previous = liveOf(this.#site)
      await this.#write({ state: "claiming", address, source: build.version, previous })
      let taken

      try {
        taken = !(await siteObject(this.#env, address).publish(this.#id, build))
      } catch (error) {
        await this.#settle()
        throw error
      }

      if (taken) {
        await this.#write(previous === undefined ? undefined : { state: "live", ...previous })

        return { ok: false, error: "That address is taken. Try another." }
      }

      const live = { address, source: build.version }

      if (previous === undefined || previous.address === address) await this.#write({ state: "live", ...live })
      // The move is done once the new site is held; an old address that can't be released now is settled later.
      else await this.#release(previous.address, live).catch(console.error)

      return { ok: true }
    })
  }

  unpublish(): Promise<void> {
    return this.#turns.take(async () => {
      await this.#settle()
      const live = liveOf(this.#site)

      if (live !== undefined) await this.#release(live.address, undefined)
    })
  }

  async #release(address: string, next: Live | undefined): Promise<void> {
    await this.#write({ state: "releasing", address, next })
    await siteObject(this.#env, address).release(this.#id)
    await this.#write(next === undefined ? undefined : { state: "live", ...next })
  }

  // Finishes or undoes a change that was cut off.
  async #settle(): Promise<void> {
    const site = this.#site

    if (site?.state === "claiming") {
      // Republishing to the live address: the site stays held, with the old build or the new one.
      if (site.previous?.address !== site.address) await siteObject(this.#env, site.address).release(this.#id)
      await this.#write(site.previous === undefined ? undefined : { state: "live", ...site.previous })
    }

    if (site?.state === "releasing") await this.#release(site.address, site.next)
  }

  async #write(site: SiteState | undefined): Promise<void> {
    if (site === undefined) await this.#db.run("DELETE FROM published_site")
    else await this.#db.run("INSERT OR REPLACE INTO published_site (id, record) VALUES (1, ?)", JSON.stringify(site))
    this.#site = site
  }
}

// The site shown as published: during a claim the one before it, during a release the one after it.
function liveOf(site: SiteState | undefined): Live | undefined {
  if (site === undefined) return undefined

  if (site.state === "live") return { address: site.address, source: site.source }

  return site.state === "claiming" ? site.previous : site.next
}
