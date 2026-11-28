import { DurableObject } from "cloudflare:workers"
import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { compile, obj, str } from "@earendil-works/pi-schema"
import { ADDRESS, siteAddress } from "../protocol"
import { AppBuilder, type AppSource } from "./app/build"
import type { ProjectDO } from "./project"
import type { SqliteFs } from "./vfs"

// Publishing: a frozen copy of the app's files, served at its own address until the person
// publishes again. Visitors reach it through the address, never the project id, which lets anyone
// who has it change the app.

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
  const project = address === undefined ? undefined : await siteObject(env, address).project()

  return project === undefined || address === undefined
    ? undefined
    : await env.PROJECT.get(env.PROJECT.idFromString(project)).site(request, address)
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

/** One per address: which project holds it, so no two apps share one. */
export class SiteDO extends DurableObject<Env> {
  /** The project's object id, or undefined when the address is free. */
  async project(): Promise<string | undefined> {
    return await this.ctx.storage.get<string>("project")
  }

  /** Takes the address for `project`; false if another project holds it. */
  async claim(project: string): Promise<boolean> {
    const holder = await this.project()

    if (holder !== undefined && holder !== project) return false
    await this.ctx.storage.put("project", project)

    return true
  }

  async release(project: string): Promise<void> {
    if ((await this.project()) === project) await this.ctx.storage.delete("project")
  }
}

export type PublishResult = { ok: true } | { ok: false; error: string }

type Live = { address: string; copy: number; source: string }

/** A project's published copy, in the project's SQLite. */
export class Published {
  readonly #id: string
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: SqliteFs
  readonly #env: Env
  #live: (Live & { builder: Promise<AppBuilder> }) | undefined
  // Publishing waits on other objects, so two clicks could interleave; they take turns.
  #turn: Promise<unknown> = Promise.resolve()

  private constructor(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env, live: Live | undefined) {
    this.#id = id
    this.#db = db
    this.#fs = fs
    this.#env = env
    this.#live = live === undefined ? undefined : { ...live, builder: this.#builder(live.copy) }
  }

  static async open(id: string, db: DurableObjectSqliteDatabase, fs: SqliteFs, env: Env): Promise<Published> {
    // `copy` names each publish's files (its time), so a new copy is written whole before it goes
    // live, and no two copies share a name in the loader's cache.
    await db.exec(
      "CREATE TABLE IF NOT EXISTS published_files (copy INTEGER NOT NULL, path TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (copy, path))",
    )
    // `source`: the files' version the copy was made from.
    await db.exec("CREATE TABLE IF NOT EXISTS published (address TEXT NOT NULL, copy INTEGER NOT NULL, source TEXT NOT NULL)")
    const live = await db.get<Live>("SELECT address, copy, source FROM published")

    return new Published(id, db, fs, env, live)
  }

  /** What the builder page shows: undefined until published. */
  async state(): Promise<{ address: string; current: boolean } | undefined> {
    if (this.#live === undefined) return undefined

    return { address: this.#live.address, current: this.#live.source === (await this.#fs.version()) }
  }

  /** The live copy's builder, if `address` is this app's. */
  async site(address: string): Promise<AppBuilder | undefined> {
    return this.#live?.address === address ? await this.#live.builder : undefined
  }

  /** Publishes the app's files as they are now, at `address`. */
  publish(address: string): Promise<PublishResult> {
    return this.#inTurn(async () => {
      if (sites(this.#env) === undefined) return { ok: false, error: "Publishing isn't set up: SITE_URL isn't set." }

      if (!ADDRESS.test(address)) {
        return { ok: false, error: "Use lowercase letters, numbers and hyphens, up to 40." }
      }

      const live = this.#live
      const copy = Math.max(Date.now(), (live?.copy ?? 0) + 1)
      const source = await this.#fs.version()

      for (const { path, data } of await this.#fs.appContents()) {
        await this.#db.run("INSERT INTO published_files (copy, path, data) VALUES (?, ?, ?)", copy, path, data)
      }

      const builder = this.#builder(copy)
      // The copy holds the files the preview has at `source`: when the preview has built them, its
      // build serves, and bundling again (memory enough to get the project reset) is skipped.
      await AppBuilder.share(this.#db, { owner: "preview", version: source }, { owner: "published", version: String(copy) })
      const build = await (await builder).build()

      if (!build.ok) return await this.#drop(copy, "The app has a problem to fix first: ask the builder to fix it, then publish.")

      if (address !== live?.address && !(await siteObject(this.#env, address).claim(this.#id))) {
        return await this.#drop(copy, "That address is taken. Try another.")
      }

      await this.#db.run("DELETE FROM published")
      await this.#db.run("INSERT INTO published (address, copy, source) VALUES (?, ?, ?)", address, copy, source)
      this.#live = { address, copy, source, builder }
      await this.#db.run("DELETE FROM published_files WHERE copy != ?", copy)

      if (live !== undefined && live.address !== address) await siteObject(this.#env, live.address).release(this.#id)

      return { ok: true }
    })
  }

  unpublish(): Promise<void> {
    return this.#inTurn(async () => {
      const live = this.#live

      if (live === undefined) return
      this.#live = undefined
      await this.#db.run("DELETE FROM published")
      await this.#db.run("DELETE FROM published_files")
      await siteObject(this.#env, live.address).release(this.#id)
    })
  }

  async #drop(copy: number, error: string): Promise<PublishResult> {
    await this.#db.run("DELETE FROM published_files WHERE copy = ?", copy)

    return { ok: false, error }
  }

  #builder(copy: number): Promise<AppBuilder> {
    const source: AppSource = {
      version: async () => String(copy),
      appContents: async () =>
        await this.#db.all<{ path: string; data: Uint8Array<ArrayBuffer> }>(
          "SELECT path, data FROM published_files WHERE copy = ? ORDER BY path",
          copy,
        ),
    }

    return AppBuilder.open(source, this.#db, "published")
  }

  #inTurn<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#turn.then(action)
    this.#turn = result.catch(() => undefined)

    return result
  }
}
