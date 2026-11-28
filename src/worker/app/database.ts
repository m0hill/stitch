import { DurableObject, WorkerEntrypoint } from "cloudflare:workers"
import { defineTool } from "@earendil-works/pi-durable"
import { arr, nul, num, obj, opt, str, union } from "@earendil-works/pi-schema"
import { APP_LAYOUT } from "./layout"

type SqlValue = string | number | null | ArrayBuffer

type QueryResult = { rows: Record<string, SqlValue>[]; changes: number }

// A generated app's data: its own SQLite, in its own Durable Object, so the app can never reach
// the project's files or conversation. One per project, named by the project's object id.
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

export const appDatabase = (env: Env, projectId: string): DurableObjectStub<AppDataDO> =>
  env.APP_DATA.get(env.APP_DATA.idFromName(projectId))

// What a generated app's server gets as env.DB. Its props name the project, fixed by the
// builder when it loads the app, so an app can only open its own database.
export class AppDatabase extends WorkerEntrypoint<Env, { projectId: string }> {
  async query(sql: string, ...params: SqlValue[]): Promise<Record<string, SqlValue>[]> {
    return (await appDatabase(this.env, this.ctx.props.projectId).query(sql, params)).rows
  }

  async run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }> {
    const { changes } = await appDatabase(this.env, this.ctx.props.projectId).query(sql, params)

    return { changes }
  }
}

/** The database the builder's tries reach (call_server): the project's, kept apart from the person's data. */
export const scratchDatabase = (projectId: string) => `${projectId}:try`

export const appBindings = (ctx: DurableObjectState, projectId: string) => ({
  DB: ctx.exports.AppDatabase({ props: { projectId } }),
})

export type AppBindings = ReturnType<typeof appBindings>

export const DATABASE_TOOL = "database"

export const DATABASE_PROMPT = `Data:

- Whatever the person keeps goes in the app's database, through ${APP_LAYOUT.server}: a to-do list, notes, posts, sign-ups, scores, an inventory. People expect it on every device they open the app on, and the browser loses it.
- The browser (localStorage) holds only how the app looks and what's on screen: a theme, a chosen tab, a game in progress.
- When you finish, say in plain words where the app keeps things ("your list is saved, so it's there on your phone too").
- The database is SQLite, the server's c.env.DB, reached through database() from ${APP_LAYOUT.lib.db}. Write SQL as tagged templates with the values right in the text; each becomes a ? parameter, so never build SQL any other way:
  const db = database(c.env.DB)
  const todos = await db.all(todo)\`SELECT * FROM todos WHERE done = \${false} ORDER BY created\`
  const one = await db.one(todo)\`SELECT * FROM todos WHERE id = \${id}\`
  const changed = await db.run\`UPDATE todos SET done = \${true} WHERE id = \${id}\`
  Rows are checked against the zod schema you pass. SQLite gives 0 and 1 for true and false: read those columns with z.coerce.boolean().
- Create tables with the database tool before the server uses them, and check them there too (call it without sql to see every table). Also run each table's CREATE TABLE IF NOT EXISTS in the server (db.run) before using it, so the app still works on an empty database.
- Data in the database is real: never drop a table or delete rows the person didn't ask to remove. Change tables with ALTER TABLE.`

export const databaseTool = (db: DurableObjectStub<AppDataDO>) =>
  defineTool({
    name: DATABASE_TOOL,
    description:
      `Run SQL (SQLite) on the app's database, the one ${APP_LAYOUT.server} reaches as c.env.DB. Use it to create or change tables and to check data. Without sql, lists the tables with their columns and row counts.`,
    parameters: obj(
      {
        sql: opt(str({ description: "One SQL statement. Use ? for values." })),
        params: opt(arr(union([str(), num(), nul()]), { description: "Values for the ?s, in order." })),
      },
      { open: true },
    ),
    execute: async ({ sql, params }) => {
      if (sql === undefined) {
        const tables = await db.schema()

        const text =
          tables.length === 0
            ? "The database has no tables yet."
            : tables.map((table) => `${table.sql};  -- ${table.rows} rows`).join("\n")

        return { output: [{ type: "text", text }] }
      }

      const { rows, changes } = await db.query(sql, params ?? [])
      const shown = rows.slice(0, 50)

      const text =
        rows.length === 0
          ? `OK. ${changes} rows changed.`
          : `${JSON.stringify(shown, null, 1)}${rows.length > shown.length ? `\n(${rows.length - shown.length} more rows)` : ""}`

      return { output: [{ type: "text", text }] }
    },
  })
