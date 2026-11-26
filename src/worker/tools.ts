import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { obj } from "@earendil-works/pi-schema"
import { databaseTool } from "./appdb"
import { APP_ROOT, type SqliteFs } from "./vfs"

export const builderTools = (fs: SqliteFs, env: Env, projectId: string): ToolRegistration[] => [
  createReadTool(),
  createWriteTool(),
  createEditTool(),
  listFilesTool(fs),
  databaseTool(env, projectId),
]

const listFilesTool = (fs: SqliteFs) =>
  defineTool({
    name: "list_files",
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
