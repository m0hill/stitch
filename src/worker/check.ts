import { hook, ToolTask, type HookRegistration } from "@earendil-works/pi-durable"
import type { AppBuilder } from "./app/build"
import type { LookProblem } from "./app/checker/look"
import { FILE_CHANGING_TOOLS } from "./tools"
import type { SqliteFs } from "./vfs"

export const buildCheck = (builder: AppBuilder, fs: SqliteFs, loader: WorkerLoader): HookRegistration => {
  const told = new Set<string>()

  return hook(ToolTask, {
    afterTool: async (call, result) => {
      if (!FILE_CHANGING_TOOLS.has(call.name) || result.isError === true) return undefined
      const text = await report(builder, fs, loader, told)

      return { ...result, output: [...(result.output ?? []), { type: "text", text }] }
    },
  })
}

function lookReport(look: readonly LookProblem[], told: Set<string>): string[] {
  const places = new Map<string, string[]>()
  const before = new Set(told)

  for (const { path, line, message } of look) {
    const place = line === undefined ? path : `${path}:${line}`
    const key = `${path} ${message}`

    if (before.has(key)) continue
    told.add(key)
    places.set(message, [...(places.get(message) ?? []), place])
  }

  return [...places].map(([message, at]) => `${message} (${at.join(", ")})`)
}

async function report(builder: AppBuilder, fs: SqliteFs, loader: WorkerLoader, told: Set<string>): Promise<string> {
  const build = await builder.build()

  if (build.kind !== "built") return `The app doesn't build now (fine if files it needs are still to come):\n${build.error}`
  const loaded = await builder.checkSources()

  if (loaded.kind === "broken") return `The app builds, but its code can't be checked: ${loaded.error}`

  if (loaded.kind === "unavailable") return "The app builds; its code couldn't be checked just now."

  // WHY: Imported only to check, so a project that just serves never loads the checker's 2 MB of code.
  const { loadChecker } = await import("./app/checker/load")
  let checked

  try {
    checked = await loadChecker(loader).check(loaded.sources)
  } catch (error) {
    // WHY: The checker can run out of memory; in its own worker that fails only the check.
    console.error(error)

    return `The app builds, but checking its code failed: ${error instanceof Error ? error.message : String(error)}`
  }

  const { problems, look, fixed } = checked

  for (const [path, text] of fixed) await fs.writeAppFile(path, text)
  const note = fixed.size === 0 ? "" : `\nSome things were fixed for you (spacing, dashes, small text) in ${[...fixed.keys()].join(", ")}: read before editing.`
  const looks = lookReport(look, told)
  const code = problems.length === 0 ? "The app builds, and its code checks out." : `The app builds, but its code has problems to fix:\n${problems.join("\n")}`

  return looks.length === 0 ? `${code}${note}` : `${code}\nIts look has problems to fix (each is told once):\n${looks.join("\n")}${note}`
}
