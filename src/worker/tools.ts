import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { obj } from "@earendil-works/pi-schema"
import { databaseTool, type AppDataDO } from "./app/database"
import { APP_ROOT, type SqliteFs } from "./vfs"

const writeTool = createWriteTool()
const editTool = createEditTool()

/** The tools that change the app's files. */
export const FILE_CHANGING_TOOLS: ReadonlySet<string> = new Set([writeTool.name, editTool.name])

export const LIST_FILES = "list_files"

export const builderTools = (fs: SqliteFs, database: DurableObjectStub<AppDataDO>): ToolRegistration[] => [
  createReadTool(),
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
