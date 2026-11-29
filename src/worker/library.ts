import { DurableObject } from "cloudflare:workers"
import type { AppEntry } from "../protocol"

type Thumbnail = { version: string; data: ArrayBuffer }

export class LibraryDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const sql = ctx.storage.sql
    sql.exec("CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL)")
    const columns = new Set(sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('apps')").toArray().map((column) => column.name))

    if (!columns.has("thumbnail")) sql.exec("ALTER TABLE apps ADD COLUMN thumbnail BLOB")

    if (!columns.has("thumbnail_version")) sql.exec("ALTER TABLE apps ADD COLUMN thumbnail_version TEXT")
  }

  touch(id: string, title: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO apps (id, title, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END, updated_at = excluded.updated_at`,
      id,
      title,
      Date.now(),
    )
  }

  list(): AppEntry[] {
    return this.ctx.storage.sql
      .exec<{ id: string; title: string; updated_at: number; thumbnail_version: string | null }>(
        "SELECT id, title, updated_at, thumbnail_version FROM apps ORDER BY updated_at DESC",
      )
      .toArray()
      .map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at, thumbnail: row.thumbnail_version ?? undefined }))
  }

  /** Keeps the picture of an app that's listed; false for one that isn't (not prompted yet, or deleted). */
  setThumbnail(id: string, version: string, data: ArrayBuffer): boolean {
    return this.ctx.storage.sql.exec("UPDATE apps SET thumbnail = ?, thumbnail_version = ? WHERE id = ?", data, version, id).rowsWritten > 0
  }

  thumbnail(id: string): Thumbnail | undefined {
    const row = this.ctx.storage.sql
      .exec<{ thumbnail: ArrayBuffer | null; thumbnail_version: string | null }>("SELECT thumbnail, thumbnail_version FROM apps WHERE id = ?", id)
      .toArray()[0]

    return row === undefined || row.thumbnail === null || row.thumbnail_version === null ? undefined : { version: row.thumbnail_version, data: row.thumbnail }
  }

  remove(id: string): void {
    this.ctx.storage.sql.exec("DELETE FROM apps WHERE id = ?", id)
  }
}

export const library = (env: Env) => env.LIBRARY.get(env.LIBRARY.idFromName("global"))
