import { hook, ToolTask, type HookRegistration } from "@earendil-works/pi-durable"
import { FILE_CHANGING_TOOLS } from "../tools"
import type { SqliteFs } from "../vfs"
import type { AppBuilder } from "./build"
import { loadChecker } from "./checker/load"
import type { LookProblem } from "./checker/look"
import { APP_LAYOUT } from "./layout"

const decoder = new TextDecoder()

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
  // TypeScript is large: loaded only once a build is checked.
  const { check } = await loadChecker()
  const sources = new Map(build.files.list().map((path) => [path, build.files.read(path) ?? ""]))

  // The page and stylesheets are served as they are, so the build keeps them out of its sources.
  for (const { path } of await fs.appFiles()) {
    if (path === APP_LAYOUT.page || (path.startsWith(APP_LAYOUT.public) && path.endsWith(".css"))) {
      sources.set(path, decoder.decode(await fs.appFile(path)))
    }
  }

  const { problems, look, fixed } = await check(sources)

  for (const [path, text] of fixed) await fs.writeAppFile(path, text)
  // The agent's copy of a fixed file is now out of date, so an edit to it could miss.
  const note = fixed.size === 0 ? "" : `\nSome things were fixed for you (spacing, dashes, small text) in ${[...fixed.keys()].join(", ")}: read before editing.`
  const looks = lookReport(look, told)
  const code = problems.length === 0 ? "The app builds, and its code checks out." : `The app builds, but its code has problems to fix:\n${problems.join("\n")}`

  return looks.length === 0 ? `${code}${note}` : `${code}\nIts look has problems to fix (each is told once):\n${looks.join("\n")}${note}`
}
