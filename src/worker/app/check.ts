import { hook, ToolTask, type HookRegistration } from "@earendil-works/pi-durable"
import { FILE_CHANGING_TOOLS } from "../tools"
import type { SqliteFs } from "../vfs"
import type { AppBuilder } from "./build"
import { loadChecker } from "./checker/load"

// After each change to the files, the agent learns whether the app still builds and whether its
// code checks out (types and lint rules), so it fixes both before it calls the app done.
export const buildCheck = (builder: AppBuilder, fs: SqliteFs): HookRegistration =>
  hook(ToolTask, {
    afterTool: async (call, result) => {
      if (!FILE_CHANGING_TOOLS.has(call.name) || result.isError === true) return undefined
      const text = await report(builder, fs)

      return { ...result, output: [...(result.output ?? []), { type: "text", text }] }
    },
  })

async function report(builder: AppBuilder, fs: SqliteFs): Promise<string> {
  const build = await builder.build()

  if (!build.ok) return `The app doesn't build now (fine if files it needs are still to come):\n${build.error}`
  // TypeScript is large: loaded only once a build is checked.
  const { check } = await loadChecker()
  const { problems, fixed } = await check(new Map(build.files.list().map((path) => [path, build.files.read(path) ?? ""])))

  for (const [path, text] of fixed) await fs.writeAppFile(path, text)
  // The agent's copy of a fixed file is now out of date, so an edit to it could miss.
  const note = fixed.size === 0 ? "" : `\nSpacing was fixed for you in ${[...fixed.keys()].join(", ")}: read before editing.`

  return problems.length === 0
    ? `The app builds, and its code checks out.${note}`
    : `The app builds, but its code has problems to fix:\n${problems.join("\n")}${note}`
}
