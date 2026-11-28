import { DurableObject, WorkerEntrypoint } from "cloudflare:workers"

type SqlValue = string | number | null | ArrayBuffer

type QueryResult = { rows: Record<string, SqlValue>[]; changes: number }

// A generated app's data: its own SQLite, in its own Durable Object, so the app can never reach
// the project's files or conversation.
export class AppDataDO extends DurableObject<Env> {
  /** Deletes every table: the app it belongs to is being deleted. */
  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }

  query(sql: string, params: SqlValue[]): QueryResult {
    const totalChanges = () =>
      this.ctx.storage.sql.exec<{ n: number }>("SELECT total_changes() AS n").one().n

    const before = totalChanges()
    const rows = this.ctx.storage.sql.exec<Record<string, SqlValue>>(sql, ...params).toArray()

    return { rows, changes: totalChanges() - before }
  }

  schema(): { sql: string; rows: number }[] {
    const tables = this.ctx.storage.sql
      .exec<{ name: string; sql: string }>(
        // _cf_ tables are Cloudflare's own (_cf_KV).
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .toArray()

    return tables.map((table) => ({
      sql: table.sql,
      rows: this.ctx.storage.sql
        .exec<{ n: number }>(`SELECT count(*) AS n FROM "${table.name.replaceAll('"', '""')}"`)
        .one().n,
    }))
  }
}

/**
 * Where an app runs: the builder's preview, the builder's tries (call_server), or its published site.
 * The preview and the site share the person's data; tries get a scratch database that starts empty,
 * so trying a route never touches it.
 */
export type AppRuntime = "preview" | "try" | "site"

const databaseName = (project: string, runtime: AppRuntime) => (runtime === "try" ? `${project}:try` : project)

/** The database `runtime` reaches, for project `project` (its object id). */
export const appDatabase = (env: Env, project: string, runtime: AppRuntime): DurableObjectStub<AppDataDO> =>
  databaseObject(env, databaseName(project, runtime))

const databaseObject = (env: Env, name: string) => env.APP_DATA.get(env.APP_DATA.idFromName(name))

/** Deletes every database of project `project`. */
export async function destroyAppData(env: Env, project: string): Promise<void> {
  const names = new Set((["preview", "try", "site"] as const).map((runtime) => databaseName(project, runtime)))

  for (const name of names) await databaseObject(env, name).destroy()
}

// What a generated app's server gets as env.DB. Its props name the database, fixed when the app is
// loaded, so an app can only open its own.
export class AppDatabase extends WorkerEntrypoint<Env, { database: string }> {
  async query(sql: string, ...params: SqlValue[]): Promise<Record<string, SqlValue>[]> {
    return (await databaseObject(this.env, this.ctx.props.database).query(sql, params)).rows
  }

  async run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }> {
    const { changes } = await databaseObject(this.env, this.ctx.props.database).query(sql, params)

    return { changes }
  }
}

/** The app as `runtime` runs it: its name in the loader's cache and its env. */
export const appRuntime = (ctx: DurableObjectState, project: string, runtime: AppRuntime) => ({
  name: `${project}:${runtime}`,
  env: { DB: ctx.exports.AppDatabase({ props: { database: databaseName(project, runtime) } }) },
})

export type AppBindings = ReturnType<typeof appRuntime>["env"]
