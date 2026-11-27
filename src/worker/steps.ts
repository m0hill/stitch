import type { ToolCall } from "@earendil-works/pi-ai"
import { compile, obj, opt, str } from "@earendil-works/pi-schema"
import type { Step } from "../protocol"
import { DATABASE_TOOL } from "./app/database"
import { SKILL_TOOL } from "./skills"
import { FILE_TOOLS } from "./tools"
import { APP_ROOT } from "./vfs"

// The arguments the chat names a step by; partial while they stream in.
const named = compile(obj({ path: opt(str()), name: opt(str()) }, { open: true }))

/** A tool call as the chat shows it. */
export function stepOf(name: string, args: ToolCall["arguments"]): Step | undefined {
  const { path = "", name: skill = "" } = named.check(args) ? args : {}
  const file = path.replace(new RegExp(`^${APP_ROOT}/`), "")

  switch (name) {
    case FILE_TOOLS.read:
      return { action: "look", target: file }
    case FILE_TOOLS.list:
      return { action: "look", target: "" }
    case FILE_TOOLS.write:
      return { action: "write", target: file }
    case FILE_TOOLS.edit:
      return { action: "change", target: file }
    case DATABASE_TOOL:
      return { action: "data", target: "" }
    case SKILL_TOOL:
      return { action: "learn", target: skill }
    default:
      return undefined
  }
}
