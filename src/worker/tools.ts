import type { ToolCall } from "@earendil-works/pi-ai"
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { compile, obj, opt, str } from "@earendil-works/pi-schema"
import type { Step } from "../protocol"
import { DATABASE_TOOL, databaseTool, type AppDataDO } from "./app/database"
import { SKILL_TOOL, skillTool } from "./skills"
import { APP_ROOT, type SqliteFs } from "./vfs"

const readTool = createReadTool()
const writeTool = createWriteTool()
const editTool = createEditTool()

export const LIST_FILES = "list_files"

/** The tools that change the app's files. */
export const FILE_CHANGING_TOOLS: ReadonlySet<string> = new Set([writeTool.name, editTool.name])

export const builderTools = (fs: SqliteFs, database: DurableObjectStub<AppDataDO>): ToolRegistration[] => [
  readTool,
  writeTool,
  editTool,
  listFilesTool(fs),
  databaseTool(database),
  skillTool,
]

type Named = { file: string; skill: string }

// How the chat shows each tool's calls.
const STEPS = new Map<string, (args: Named) => Step>([
  [readTool.name, ({ file }) => ({ action: "look", target: file })],
  [LIST_FILES, () => ({ action: "look", target: "" })],
  [writeTool.name, ({ file }) => ({ action: "write", target: file })],
  [editTool.name, ({ file }) => ({ action: "change", target: file })],
  [DATABASE_TOOL, () => ({ action: "data", target: "" })],
  [SKILL_TOOL, ({ skill }) => ({ action: "learn", target: skill })],
])

// Partial while the arguments stream in.
const named = compile(obj({ path: opt(str()), name: opt(str()) }, { open: true }))

/** A tool call as the chat shows it. */
export function stepOf(name: string, args: ToolCall["arguments"]): Step | undefined {
  const { path = "", name: skill = "" } = named.check(args) ? args : {}

  return STEPS.get(name)?.({ file: path.replace(new RegExp(`^${APP_ROOT}/`), ""), skill })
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
