import { DurableObject, WorkerEntrypoint } from "cloudflare:workers"

type SqlValue = string | number | null | ArrayBuffer

type QueryResult = { rows: Record<string, SqlValue>[]; changes: number }

export class AppDataDO extends DurableObject<Env> {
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
        // WHY: _cf_* are Cloudflare's internal DO tables.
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

export type AppRuntime = "preview" | "try" | "site"

const databaseName = (project: string, runtime: AppRuntime) => (runtime === "try" ? `${project}:try` : project)

export const appDatabase = (env: Env, project: string, runtime: AppRuntime): DurableObjectStub<AppDataDO> =>
  databaseObject(env, databaseName(project, runtime))

const databaseObject = (env: Env, name: string) => env.APP_DATA.get(env.APP_DATA.idFromName(name))

export async function destroyAppData(env: Env, project: string): Promise<void> {
  const names = new Set((["preview", "try", "site"] as const).map((runtime) => databaseName(project, runtime)))

  for (const name of names) await databaseObject(env, name).destroy()
}

export class AppDatabase extends WorkerEntrypoint<Env, { database: string }> {
  async query(sql: string, ...params: SqlValue[]): Promise<Record<string, SqlValue>[]> {
    return (await databaseObject(this.env, this.ctx.props.database).query(sql, params)).rows
  }

  async run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }> {
    const { changes } = await databaseObject(this.env, this.ctx.props.database).query(sql, params)

    return { changes }
  }
}

export const appRuntime = (ctx: DurableObjectState, project: string, runtime: AppRuntime) => ({
  name: `${project}:${runtime}`,
  env: { DB: ctx.exports.AppDatabase({ props: { database: databaseName(project, runtime) } }) },
})

export type AppBindings = ReturnType<typeof appRuntime>["env"]
