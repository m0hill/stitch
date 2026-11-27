import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { obj } from "@earendil-works/pi-schema"
import { databaseTool, type AppDataDO } from "./app/database"
import { APP_ROOT, type SqliteFs } from "./vfs"

const readTool = createReadTool()
const writeTool = createWriteTool()
const editTool = createEditTool()

export const LIST_FILES = "list_files"

/** The builder's file tools by what they do, for the chat to say (steps.ts). */
export const FILE_TOOLS = { read: readTool.name, write: writeTool.name, edit: editTool.name, list: LIST_FILES } as const

/** The tools that change the app's files. */
export const FILE_CHANGING_TOOLS: ReadonlySet<string> = new Set([FILE_TOOLS.write, FILE_TOOLS.edit])

export const builderTools = (fs: SqliteFs, database: DurableObjectStub<AppDataDO>): ToolRegistration[] => [
  readTool,
  writeTool,
  editTool,
  listFilesTool(fs),
  databaseTool(database),
]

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
