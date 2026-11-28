import type { ToolCall } from "@earendil-works/pi-ai"
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { compile, obj, oneOf, opt, str } from "@earendil-works/pi-schema"
import { LOOK_DEVICES, type LookDevice, type Looked, type Step } from "../protocol"
import { DATABASE_TOOL, databaseTool, type AppDataDO } from "./app/database"
import { SKILL_TOOL, skillTool } from "./skills"
import { APP_ROOT, type SqliteFs } from "./vfs"

const readTool = createReadTool()
const writeTool = createWriteTool()
const editTool = createEditTool()

export const LIST_FILES = "list_files"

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

type Named = { file: string; skill: string; device: string }

// How the chat shows each tool's calls.
const STEPS = new Map<string, (args: Named) => Step>([
  [readTool.name, ({ file }) => ({ action: "look", target: file })],
  [LIST_FILES, () => ({ action: "look", target: "" })],
  [writeTool.name, ({ file }) => ({ action: "write", target: file })],
  [editTool.name, ({ file }) => ({ action: "change", target: file })],
  [DATABASE_TOOL, () => ({ action: "data", target: "" })],
  [CALL_SERVER, ({ file }) => ({ action: "try", target: file })],
  [LOOK_AT_APP, ({ device }) => ({ action: "see", target: device })],
  [SKILL_TOOL, ({ skill }) => ({ action: "learn", target: skill })],
])

// Partial while the arguments stream in.
const named = compile(obj({ path: opt(str()), name: opt(str()), device: opt(str()) }, { open: true }))

/** A tool call as the chat shows it. */
export function stepOf(name: string, args: ToolCall["arguments"]): Step | undefined {
  const { path = "", name: skill = "", device = "" } = named.check(args) ? args : {}

  return STEPS.get(name)?.({ file: path.replace(new RegExp(`^${APP_ROOT}/`), ""), skill, device })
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

const MAX_REPLY = 4000

const callServerTool = (serve: (request: Request) => Promise<Response>) =>
  defineTool({
    name: CALL_SERVER,
    description:
      "Send a request to the app's server (src/server.ts) as its page would, and see the reply: its status and body. It runs on a scratch copy of the database that starts empty, so the person's data is never touched.",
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
      "See a page of the app the way the person sees it: a screenshot from a real browser (the whole page, up to three screens tall), with any errors the page reported while it loaded. It shows the person's real data.",
    parameters: obj(
      {
        device: oneOf(["desktop", "phone"], { description: `desktop is ${LOOK_DEVICES.desktop.width}px wide, phone ${LOOK_DEVICES.phone.width}px.` }),
        page: opt(str({ description: 'The page\'s path with its query, "/" by default.' })),
      },
      { open: true },
    ),
    execute: async ({ device, page = "/" }) => {
      const { image, errors, problem } = await look(page, device)
      const { width, height } = LOOK_DEVICES[device]

      const lines = [
        `${page} on ${device} (${width}×${height}).`,
        ...(problem === undefined ? [] : [problem]),
        errors.length === 0 ? "The page reported no errors." : `The page reported:\n${errors.map((error) => `- ${error}`).join("\n")}`,
      ]

      return {
        output: [
          { type: "text", text: lines.join("\n") },
          ...(image === undefined ? [] : [{ type: "image" as const, data: image, mimeType: "image/jpeg" }]),
        ],
      }
    },
  })
