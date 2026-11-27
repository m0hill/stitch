import { arr, bool, compile, lit, obj, oneOf, opt, str, union, type Static, type Validator } from "@earendil-works/pi-schema"

// What the browser and the Worker say to each other: the project URLs, and the messages over a
// project's WebSocket.

const PROJECT_ID = /^[0-9a-f]{20}$/

export function newProjectId(): string {
  // Not crypto.randomUUID: it only exists on https and localhost, and this is also opened over
  // plain http (a Tailscale address).
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const paths = {
  socket: (id: string) => `/api/projects/${id}/ws`,
  files: (id: string) => `/api/projects/${id}/files`,
  file: (id: string, path: string) => `/api/projects/${id}/file?path=${encodeURIComponent(path)}`,
  /** The app, served as it runs; its own paths go after it. */
  preview: (id: string) => `/p/${id}/`,
}

export type Route =
  | { kind: "socket" | "files" | "unknown"; id: string }
  | { kind: "file"; id: string; path: string }
  /** `path` is undefined for "/p/<id>", which lacks the slash apps' relative links need. */
  | { kind: "preview"; id: string; path: string | undefined }
  | { kind: "invalid"; reason: string }

/** The project route a URL names, the reverse of `paths`; undefined for any other URL. */
export function parseRoute(url: URL): Route | undefined {
  const [, area, ...rest] = url.pathname.split("/")
  const [id, ...after] = area === "api" && rest[0] === "projects" ? rest.slice(1) : area === "p" ? rest : []

  if (id === undefined) return undefined

  if (!PROJECT_ID.test(id)) return { kind: "invalid", reason: "Bad project id" }

  if (area === "p") {
    if (after.length === 0) return { kind: "preview", id, path: undefined }

    try {
      return { kind: "preview", id, path: `/${after.map(decodeURIComponent).join("/")}` }
    } catch {
      return { kind: "invalid", reason: "Bad path" }
    }
  }

  const route = after.join("/")

  if (route === "ws") return { kind: "socket", id }

  if (route === "files") return { kind: "files", id }

  if (route === "file") return { kind: "file", id, path: url.searchParams.get("path") ?? "" }

  return { kind: "unknown", id }
}

/** The type of the message an app's page posts to the builder window when it fails. */
export const APP_ERROR = "stitch:error"

// Posted by the scripts build.ts puts in the app's page.
const appErrors = compile(obj({ type: lit(APP_ERROR), message: str() }, { open: true }))

export const parseAppError = (event: MessageEvent): string | undefined => {
  const data: unknown = event.data

  return appErrors.check(data) ? data.message : undefined
}

const ClientMessageSchema = union([
  obj({ type: lit("prompt"), text: str() }),
  obj({ type: lit("stop") }),
  obj({ type: lit("continue") }),
])

export type ClientMessage = Static<typeof ClientMessageSchema>

const ChatItemSchema = obj({ kind: oneOf(["user", "builder"]), key: str(), text: str() })

export type ChatItem = Static<typeof ChatItemSchema>

const ChatStateSchema = obj({
  items: arr(ChatItemSchema),
  busy: bool(),
  /** Waiting to try the model again after an error. */
  retrying: bool(),
  /** How the last run ended, when it ended without an answer. */
  ended: opt(union([obj({ stopped: lit(true) }), obj({ stopped: lit(false), detail: opt(str()) })])),
})

export type ChatState = Static<typeof ChatStateSchema>

const ServerMessageSchema = obj({
  /** The first line of the first message; empty before one. */
  title: str(),
  chat: ChatStateSchema,
  /** The app's files' version: changes whenever any file does. */
  version: str(),
})

export type ServerMessage = Static<typeof ServerMessageSchema>

const clientMessages = compile(ClientMessageSchema)
const serverMessages = compile(ServerMessageSchema)

export const parseClientMessage = (text: string): ClientMessage | undefined => parseJson(text, clientMessages)

export const parseServerMessage = (text: string): ServerMessage | undefined => parseJson(text, serverMessages)

function parseJson<T>(text: string, validator: Validator<T>): T | undefined {
  try {
    const value: unknown = JSON.parse(text)

    return validator.check(value) ? value : undefined
  } catch {
    return undefined
  }
}
