import { DurableObject } from "cloudflare:workers"
import type { AppEntry } from "../protocol"

// Every app made in this Stitch, for the home page on any device. Each project keeps its own entry
// current: it adds itself when first asked for something and updates its title and time after.

export class LibraryDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL)")
  }

  /** Adds the app or moves it to the top; an empty `title` keeps the one it has. */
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
      .exec<{ id: string; title: string; updated_at: number }>("SELECT id, title, updated_at FROM apps ORDER BY updated_at DESC")
      .toArray()
      .map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at }))
  }

  remove(id: string): void {
    this.ctx.storage.sql.exec("DELETE FROM apps WHERE id = ?", id)
  }
}

/** The one library. */
export const library = (env: Env) => env.LIBRARY.get(env.LIBRARY.idFromName("global"))
