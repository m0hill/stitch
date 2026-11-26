import { defineTool, hook, ToolTask, type HookRegistration, type ToolRegistration } from "@earendil-works/pi-durable"
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools"
import { obj } from "@earendil-works/pi-schema"
import { databaseTool } from "./appdb"
import { loadChecker } from "../checker/load"
import type { AppBuilder } from "./build"
import { APP_ROOT, type SqliteFs } from "./vfs"

export const builderTools = (fs: SqliteFs, env: Env, projectId: string): ToolRegistration[] => [
  createReadTool(),
  createWriteTool(),
  createEditTool(),
  listFilesTool(fs),
  databaseTool(env, projectId),
]

// After each change to the files, the agent learns whether the app still builds and whether its
// code checks out (types and lint rules), so it fixes both before it calls the app done.
export const buildCheck = (builder: AppBuilder): HookRegistration =>
  hook(ToolTask, {
    afterTool: async (call, result) => {
      if ((call.name !== "write" && call.name !== "edit") || result.isError === true) return undefined
      const text = await report(builder)

      return { ...result, output: [...(result.output ?? []), { type: "text", text }] }
    },
  })

async function report(builder: AppBuilder): Promise<string> {
  const build = await builder.build()

  if (!build.ok) return `The app doesn't build now (fine if files it needs are still to come):\n${build.error}`
  // TypeScript is large: loaded only once a build is checked.
  const { check } = await loadChecker()
  const problems = await check(new Map(build.files.list().map((path) => [path, build.files.read(path) ?? ""])))

  return problems.length === 0
    ? "The app builds, and its code checks out."
    : `The app builds, but its code has problems to fix:\n${problems.join("\n")}`
}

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
