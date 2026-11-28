import { hook, ToolTask, type HookRegistration } from "@earendil-works/pi-durable"
import type { AppBuilder } from "./app/build"
import { PackageError } from "./app/packages/packages"
import type { LookProblem } from "./app/checker/look"
import { FILE_CHANGING_TOOLS } from "./tools"
import type { SqliteFs } from "./vfs"

// After each change to the files, the agent learns whether the app still builds and whether its
// code checks out (types and lint rules), so it fixes both before it calls the app done. Problems
// with the look are told once each: they're judgement, and repeating them drags the agent into
// fix loops that cost more than they're worth.
export const buildCheck = (builder: AppBuilder, fs: SqliteFs): HookRegistration => {
  const told = new Set<string>()

  return hook(ToolTask, {
    afterTool: async (call, result) => {
      if (!FILE_CHANGING_TOOLS.has(call.name) || result.isError === true) return undefined
      const text = await report(builder, fs, told)

      return { ...result, output: [...(result.output ?? []), { type: "text", text }] }
    },
  })
}

// The look's problems not yet told, one line per message with every place it applies.
function lookReport(look: readonly LookProblem[], told: Set<string>): string[] {
  const places = new Map<string, string[]>()
  const before = new Set(told)

  for (const { path, line, message } of look) {
    const place = line === undefined ? path : `${path}:${line}`
    // By file, not line: edits move lines, and a problem moved is not a new one.
    const key = `${path} ${message}`

    if (before.has(key)) continue
    told.add(key)
    places.set(message, [...(places.get(message) ?? []), place])
  }

  return [...places].map(([message, at]) => `${message} (${at.join(", ")})`)
}

async function report(builder: AppBuilder, fs: SqliteFs, told: Set<string>): Promise<string> {
  const build = await builder.build()

  if (!build.ok) return `The app doesn't build now (fine if files it needs are still to come):\n${build.error}`
  // Loaded once something is checked: serving an app never needs it.
  const { check } = await import("./app/checker/index")
  let sources: Map<string, string>

  try {
    sources = await builder.checkSources()
  } catch (error) {
    // A package whose declarations can't be had is the agent's to fix; npm failing isn't, and
    // the next write checks again.
    if (error instanceof PackageError) return `The app builds, but its code can't be checked: ${error.message}`
    console.error(error)

    return "The app builds; its code couldn't be checked just now."
  }

  const { problems, look, fixed } = check(sources)

  for (const [path, text] of fixed) await fs.writeAppFile(path, text)
  // The agent's copy of a fixed file is now out of date, so an edit to it could miss.
  const note = fixed.size === 0 ? "" : `\nSome things were fixed for you (spacing, dashes, small text) in ${[...fixed.keys()].join(", ")}: read before editing.`
  const looks = lookReport(look, told)
  const code = problems.length === 0 ? "The app builds, and its code checks out." : `The app builds, but its code has problems to fix:\n${problems.join("\n")}`

  return looks.length === 0 ? `${code}${note}` : `${code}\nIts look has problems to fix (each is told once):\n${looks.join("\n")}${note}`
}
