import type { Context } from "@earendil-works/chord/context"
import type { SqliteExecutor } from "@earendil-works/chord/sqlite"
import {
  err,
  ExecutionError,
  FileError,
  LineScanner,
  ok,
  type BinaryReader,
  type DirReader,
  type ExecutionEnv,
  type FileInfo,
  type FileWatcher,
  type Result,
  type ShellExecResult,
  type TextLineReader,
} from "@earendil-works/pi-durable/env"

// A project's files, in its Durable Object's SQLite, under APP_ROOT. Outside this module paths are
// relative to the app ("index.html").
export const APP_ROOT = "/app"

const APP_PREFIX = `${APP_ROOT}/`
const encoder = new TextEncoder()
const decoder = new TextDecoder()

type Row = { path: string; data: ArrayBuffer; mtime: number }

function normalize(input: string, cwd: string): string {
  const joined = input.startsWith("/") ? input : `${cwd}/${input}`
  const parts: string[] = []

  for (const part of joined.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") parts.pop()
    else parts.push(part)
  }

  return `/${parts.join("/")}`
}

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1)
const notFound = (path: string) => new FileError("not_found", `No such file: ${path}`, path)
const isDirectory = (path: string) => new FileError("is_directory", `Is a directory: ${path}`, path)

export class SqliteFs implements ExecutionEnv {
  readonly id: string
  readonly cwd = APP_ROOT
  readonly #db: SqliteExecutor
  #temp = 0

  private constructor(id: string, db: SqliteExecutor) {
    this.id = id
    this.#db = db
  }

  // `db` must be the queued adapter Pi's storage shares, so file writes queue with its commits.
  static async open(id: string, db: SqliteExecutor): Promise<SqliteFs> {
    await db.exec(
      "CREATE TABLE IF NOT EXISTS vf_files (path TEXT PRIMARY KEY, data BLOB NOT NULL, mtime INTEGER NOT NULL)",
    )

    return new SqliteFs(id, db)
  }

  async appFiles(): Promise<{ path: string; size: number }[]> {
    const rows = await this.#db.all<{ path: string; size: number }>(
      "SELECT path, length(data) AS size FROM vf_files WHERE substr(path, 1, ?) = ? ORDER BY path",
      APP_PREFIX.length,
      APP_PREFIX,
    )

    return rows.map((row) => ({ ...row, path: row.path.slice(APP_PREFIX.length) }))
  }

  async appFile(path: string): Promise<ArrayBuffer | undefined> {
    // Resolved from "/", so ".." cannot leave the app.
    return (await this.#row(`${APP_ROOT}${normalize(path, "/")}`))?.data
  }

  async state(): Promise<{ count: number; version: string }> {
    const row = await this.#db.get<{ n: number; m: number | null }>(
      "SELECT count(*) AS n, max(mtime) AS m FROM vf_files WHERE substr(path, 1, ?) = ?",
      APP_PREFIX.length,
      APP_PREFIX,
    )
    const count = row?.n ?? 0

    return { count, version: `${count}-${row?.m ?? 0}` }
  }

  #row(path: string): Promise<Row | undefined> {
    return this.#db.get<Row>("SELECT path, data, mtime FROM vf_files WHERE path = ?", path)
  }

  async #put(path: string, bytes: Uint8Array) {
    await this.#db.run(
      "INSERT INTO vf_files (path, data, mtime) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, mtime = excluded.mtime",
      path,
      bytes,
      await this.#now(),
    )
  }

  // Later than every stored mtime, so two writes in one tick (Date.now() stands still while a
  // Worker computes) still change the version.
  async #now(): Promise<number> {
    const last = (await this.#db.get<{ m: number | null }>("SELECT max(mtime) AS m FROM vf_files"))?.m ?? 0

    return Math.max(Date.now(), last + 1)
  }

  async #isDir(path: string): Promise<boolean> {
    if (path === "/") return true
    const prefix = `${path}/`
    const row = await this.#db.get("SELECT 1 FROM vf_files WHERE substr(path, 1, ?) = ? LIMIT 1", prefix.length, prefix)

    return row !== undefined
  }

  async #info(path: string): Promise<FileInfo | undefined> {
    const row = await this.#row(path)
    if (row !== undefined) {
      return { name: base(path), path, kind: "file", size: row.data.byteLength, mtimeMs: row.mtime }
    }
    if (await this.#isDir(path)) return { name: base(path), path, kind: "directory", size: 0, mtimeMs: 0 }

    return undefined
  }

  async #bytes(abs: string): Promise<Result<Uint8Array, FileError>> {
    const row = await this.#row(abs)
    if (row !== undefined) return ok(new Uint8Array(row.data))

    return err((await this.#isDir(abs)) ? isDirectory(abs) : notFound(abs))
  }

  async #children(dir: string): Promise<FileInfo[]> {
    const prefix = dir === "/" ? "/" : `${dir}/`
    const rows = await this.#db.all<Row>(
      "SELECT path, data, mtime FROM vf_files WHERE substr(path, 1, ?) = ?",
      prefix.length,
      prefix,
    )
    const seen = new Map<string, FileInfo>()

    for (const row of rows) {
      const rest = row.path.slice(prefix.length)
      const slash = rest.indexOf("/")
      const name = slash === -1 ? rest : rest.slice(0, slash)
      if (seen.has(name)) continue

      seen.set(
        name,
        slash === -1
          ? { name, path: `${prefix}${name}`, kind: "file", size: row.data.byteLength, mtimeMs: row.mtime }
          : { name, path: `${prefix}${name}`, kind: "directory", size: 0, mtimeMs: 0 },
      )
    }

    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  async absolutePath(path: string, _context: Context) {
    return ok<string, FileError>(normalize(path, this.cwd))
  }

  async canonicalPath(path: string, _context: Context) {
    return ok<string, FileError>(normalize(path, this.cwd))
  }

  async joinPath(parts: string[], _context: Context) {
    return ok<string, FileError>(normalize(parts.join("/"), this.cwd))
  }

  async readTextFile(path: string, _context: Context): Promise<Result<string, FileError>> {
    const bytes = await this.#bytes(normalize(path, this.cwd))

    return bytes.ok ? ok(decoder.decode(bytes.value)) : bytes
  }

  async readTextLines(
    path: string,
    options: { maxLines?: number } | undefined,
    context: Context,
  ): Promise<Result<string[], FileError>> {
    const text = await this.readTextFile(path, context)
    if (!text.ok) return text
    const lines = text.value.split("\n")

    return ok(options?.maxLines === undefined ? lines : lines.slice(0, options.maxLines))
  }

  async openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
    const lines = await this.readTextLines(path, undefined, context)
    if (!lines.ok) return lines
    let index = 0

    return ok({
      readLine: async () => {
        if (index >= lines.value.length) return ok(undefined)
        const text = lines.value[index] ?? ""
        index += 1

        return ok({ text, terminated: index < lines.value.length })
      },
      close: async () => {},
    })
  }

  async readBinaryFile(path: string, _context: Context) {
    return await this.#bytes(normalize(path, this.cwd))
  }

  async openBinaryReader(
    path: string,
    _options: { noFollow?: boolean } | undefined,
    _context: Context,
  ): Promise<Result<BinaryReader, FileError>> {
    const abs = normalize(path, this.cwd)
    const row = await this.#row(abs)
    if (row === undefined) return err((await this.#isDir(abs)) ? isDirectory(abs) : notFound(abs))
    const data = new Uint8Array(row.data)
    const info: FileInfo = { name: base(abs), path: abs, kind: "file", size: data.byteLength, mtimeMs: row.mtime }

    return ok({
      info: async () => ok(info),
      read: async (offset, length) => ok(data.subarray(offset, offset + length)),
      scanLines: async ({ startLine, endLine }) => {
        const scanner = new LineScanner(startLine, endLine)
        scanner.push(data)

        return ok(scanner.finish())
      },
      close: async () => {},
    })
  }

  async writeFile(path: string, content: string | Uint8Array, _context: Context): Promise<Result<void, FileError>> {
    const abs = normalize(path, this.cwd)
    if (await this.#isDir(abs)) return err(isDirectory(abs))
    await this.#put(abs, typeof content === "string" ? encoder.encode(content) : content)

    return ok(undefined)
  }

  async appendFile(path: string, content: string | Uint8Array, _context: Context): Promise<Result<void, FileError>> {
    const abs = normalize(path, this.cwd)
    if (await this.#isDir(abs)) return err(isDirectory(abs))
    const current = await this.#row(abs)
    const extra = typeof content === "string" ? encoder.encode(content) : content
    const before = current === undefined ? new Uint8Array() : new Uint8Array(current.data)
    const next = new Uint8Array(before.byteLength + extra.byteLength)
    next.set(before)
    next.set(extra, before.byteLength)
    await this.#put(abs, next)

    return ok(undefined)
  }

  async truncateFile(path: string, size: number, _context: Context): Promise<Result<void, FileError>> {
    const abs = normalize(path, this.cwd)
    const bytes = await this.#bytes(abs)
    if (!bytes.ok) return bytes
    const next = new Uint8Array(size)
    next.set(bytes.value.subarray(0, size))
    await this.#put(abs, next)

    return ok(undefined)
  }

  async flushFile(_path: string, _context: Context) {
    return ok<void, FileError>(undefined)
  }

  async renameFile(from: string, to: string, _context: Context): Promise<Result<void, FileError>> {
    const source = normalize(from, this.cwd)
    const target = normalize(to, this.cwd)
    if ((await this.#row(source)) === undefined) return err(notFound(source))
    const mtime = await this.#now()
    await this.#db.run("DELETE FROM vf_files WHERE path = ?", target)
    await this.#db.run("UPDATE vf_files SET path = ?, mtime = ? WHERE path = ?", target, mtime, source)

    return ok(undefined)
  }

  async fileInfo(path: string, _context: Context): Promise<Result<FileInfo, FileError>> {
    const abs = normalize(path, this.cwd)
    const info = await this.#info(abs)

    return info === undefined ? err(notFound(abs)) : ok(info)
  }

  async listDir(path: string, _context: Context): Promise<Result<FileInfo[], FileError>> {
    const abs = normalize(path, this.cwd)
    if ((await this.#row(abs)) !== undefined) {
      return err(new FileError("not_directory", `Not a directory: ${abs}`, abs))
    }
    if (!(await this.#isDir(abs))) return err(notFound(abs))

    return ok(await this.#children(abs))
  }

  async openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
    const listed = await this.listDir(path, context)
    if (!listed.ok) return listed
    let index = 0

    return ok({
      next: async (maxEntries) => {
        const entries = listed.value.slice(index, index + maxEntries)
        index += entries.length

        return ok({ entries, done: index >= listed.value.length })
      },
      close: async () => {},
    })
  }

  async watch(): Promise<Result<FileWatcher, FileError>> {
    return err(new FileError("not_supported", "Watching is not supported"))
  }

  async exists(path: string, _context: Context) {
    return ok<boolean, FileError>((await this.#info(normalize(path, this.cwd))) !== undefined)
  }

  async createDir() {
    return ok<void, FileError>(undefined)
  }

  async remove(
    path: string,
    options: { recursive?: boolean; force?: boolean } | undefined,
    _context: Context,
  ): Promise<Result<void, FileError>> {
    const abs = normalize(path, this.cwd)

    if (await this.#isDir(abs)) {
      if (options?.recursive !== true) return err(isDirectory(abs))
      const prefix = `${abs}/`
      await this.#db.run("DELETE FROM vf_files WHERE substr(path, 1, ?) = ?", prefix.length, prefix)

      return ok(undefined)
    }

    if ((await this.#row(abs)) === undefined && options?.force !== true) return err(notFound(abs))
    await this.#db.run("DELETE FROM vf_files WHERE path = ?", abs)

    return ok(undefined)
  }

  async createTempDir(prefix: string | undefined, _context: Context) {
    this.#temp += 1

    return ok<string, FileError>(`/tmp/${prefix ?? "tmp"}${Date.now()}-${this.#temp}`)
  }

  async createTempFile(options: { prefix?: string; suffix?: string } | undefined, _context: Context) {
    this.#temp += 1

    return ok<string, FileError>(`/tmp/${options?.prefix ?? "tmp"}${Date.now()}-${this.#temp}${options?.suffix ?? ""}`)
  }

  async exec(): Promise<Result<ShellExecResult, ExecutionError>> {
    return err(new ExecutionError("shell_unavailable", "There is no shell in this workspace."))
  }

  async cleanup() {}
}
