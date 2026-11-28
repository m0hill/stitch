import type { ToolCall } from "@earendil-works/pi-ai"
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { arr, compile, nul, num, obj, oneOf, opt, str, union } from "@earendil-works/pi-schema"
import { LOOK, LOOK_DEVICES, type LookDevice, type Looked, type Step } from "../protocol"
import type { AppDataDO } from "./app/database"
import { APP_LAYOUT } from "./app/layout"
import { SKILL_TOOL, skillTool } from "./skills"
import { APP_ROOT, type SqliteFs } from "./vfs"

const readTool = createReadTool()
const writeTool = createWriteTool()
const editTool = createEditTool()

export const LIST_FILES = "list_files"

export const DATABASE_TOOL = "database"

export const CALL_SERVER = "call_server"

export const LOOK_AT_APP = "look_at_app"

/** The tools that change the app's files. */
export const FILE_CHANGING_TOOLS: ReadonlySet<string> = new Set([writeTool.name, editTool.name])

/**
 * `serve` answers a request the way the app's server does, on the scratch database; `look` shows a
 * page of the app as a browser draws it.
 */
export const builderTools = (
  fs: SqliteFs,
  database: DurableObjectStub<AppDataDO>,
  serve: (request: Request) => Promise<Response>,
  look: (page: string, device: LookDevice) => Promise<Looked>,
): ToolRegistration[] => [readTool, writeTool, editTool, listFilesTool(fs), databaseTool(database), callServerTool(serve), lookTool(look), skillTool]

// The arguments the chat names a step by. They stream in, so until one is whole it may be missing
// or empty, and the step shows without its target.
const filled = opt(str({ minLength: 1 }))
const named = compile(obj({ path: filled, name: filled, device: filled }, { open: true }))

type Named = { path?: string | undefined; name?: string | undefined; device?: string | undefined }

const inApp = (path: string | undefined) => path?.replace(new RegExp(`^${APP_ROOT}/`), "")

// How the chat shows each tool's calls (steps.ts).
const STEP_OF_TOOL = new Map<string, (args: Named) => Step>([
  [readTool.name, ({ path }) => ({ action: "look", target: inApp(path) })],
  [LIST_FILES, () => ({ action: "look" })],
  [writeTool.name, ({ path }) => ({ action: "write", target: inApp(path) })],
  [editTool.name, ({ path }) => ({ action: "change", target: inApp(path) })],
  [DATABASE_TOOL, () => ({ action: "data" })],
  [CALL_SERVER, ({ path }) => ({ action: "try", target: path })],
  [LOOK_AT_APP, ({ device }) => ({ action: "see", target: device })],
  [SKILL_TOOL, ({ name }) => ({ action: "learn", target: name })],
])

/** A tool call as the chat shows it. */
export function stepOf(name: string, args: ToolCall["arguments"]): Step | undefined {
  return STEP_OF_TOOL.get(name)?.(named.check(args) ? args : {})
}

const listFilesTool = (fs: SqliteFs) =>
  defineTool({
    name: LIST_FILES,
    description: `List every file in ${APP_ROOT} with its size in bytes.`,
    parameters: obj({}, { open: true }),
    execute: async () => {
      const files = await fs.appFiles()

      const text =
        files.length === 0
          ? `${APP_ROOT} is empty.`
          : files.map((file) => `${APP_ROOT}/${file.path} (${file.size} bytes)`).join("\n")

      return { output: [{ type: "text", text }] }
    },
  })

const MAX_ROWS = 50

const databaseTool = (db: DurableObjectStub<AppDataDO>) =>
  defineTool({
    name: DATABASE_TOOL,
    description: `Run SQL (SQLite) on the app's database, the one ${APP_LAYOUT.server} reaches as c.env.DB. Use it to create or change tables and to check data. Without sql, lists the tables with their columns and row counts.`,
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
      const shown = rows.slice(0, MAX_ROWS)

      const text =
        rows.length === 0
          ? `OK. ${changes} rows changed.`
          : `${JSON.stringify(shown, null, 1)}${rows.length > shown.length ? `\n(${rows.length - shown.length} more rows)` : ""}`

      return { output: [{ type: "text", text }] }
    },
  })

const MAX_REPLY = 4000

const callServerTool = (serve: (request: Request) => Promise<Response>) =>
  defineTool({
    name: CALL_SERVER,
    description:
      `Send a request to the app's server (${APP_LAYOUT.server}) as its page would, and see the reply: its status and body. It runs on a scratch copy of the database that starts empty, so the person's data is never touched.`,
    parameters: obj(
      {
        method: opt(oneOf(["GET", "POST", "PUT", "PATCH", "DELETE"])),
        path: str({ description: 'The route with its query, like "/api/todos" or "/api/todos/3?full=1".' }),
        body: opt(str({ description: "The JSON body to send, as text." })),
      },
      { open: true },
    ),
    execute: async ({ method = "GET", path, body }) => {
      // A GET carries no body.
      const sent: RequestInit =
        body === undefined || method === "GET" ? { method } : { method, headers: { "Content-Type": "application/json" }, body }

      const response = await serve(new Request(new URL(path, "https://app.invalid"), sent))
      const text = await response.text()
      const shown = text.length > MAX_REPLY ? `${text.slice(0, MAX_REPLY)}\n(${text.length - MAX_REPLY} more characters)` : text

      return { output: [{ type: "text", text: `${response.status} ${response.statusText}\n${shown}` }] }
    },
  })

const lookTool = (look: (page: string, device: LookDevice) => Promise<Looked>) =>
  defineTool({
    name: LOOK_AT_APP,
    description:
      `See a page of the app the way the person sees it: a screenshot from a real browser (the whole page, up to ${LOOK.screens} screens tall), with any errors the page reported while it loaded. It shows the person's real data.`,
    parameters: obj(
      {
        device: oneOf(LOOK_DEVICES, { description: LOOK_DEVICES.map((device) => `${device} is ${LOOK.devices[device].width}px wide`).join(", ") }),
        page: opt(str({ description: 'The page\'s path with its query, "/" by default.' })),
      },
      { open: true },
    ),
    execute: async ({ device, page = "/" }) => {
      const looked = await look(page, device)
      const { errors } = looked
      const { width, height } = LOOK.devices[device]

      const lines = [
        `${page} on ${device} (${width}×${height}).`,
        ...("problem" in looked ? [looked.problem] : []),
        errors.length === 0 ? "The page reported no errors." : `The page reported:\n${errors.map((error) => `- ${error}`).join("\n")}`,
      ]

      return {
        output: [
          { type: "text", text: lines.join("\n") },
          ...("image" in looked ? [{ type: "image" as const, data: looked.image, mimeType: LOOK.image.type }] : []),
        ],
      }
    },
  })
