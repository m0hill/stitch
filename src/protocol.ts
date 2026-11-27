import { arr, bool, compile, lit, num, obj, oneOf, opt, str, union, type Static, type Validator } from "@earendil-works/pi-schema"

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
  /** The `index`th image the person attached to chat entry `entry`. */
  image: (id: string, entry: number, index: number) => `/api/projects/${id}/image?entry=${entry}&index=${index}`,
  /** The app, served as it runs; its own paths go after it. */
  preview: (id: string) => `/p/${id}/`,
}

export type Route =
  | { kind: "socket" | "files" | "unknown"; id: string }
  | { kind: "file"; id: string; path: string }
  | { kind: "image"; id: string; entry: number; index: number }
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

  if (route === "image") {
    const entry = Number(url.searchParams.get("entry"))
    const index = Number(url.searchParams.get("index"))

    return Number.isSafeInteger(entry) && Number.isSafeInteger(index)
      ? { kind: "image", id, entry, index }
      : { kind: "invalid", reason: "Bad image" }
  }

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

/** Image files an app can hold, by extension. */
export const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as const

export const imageType = (path: string) => Object.entries(IMAGE_TYPES).find(([extension]) => path.endsWith(`.${extension}`))?.[1]

/**
 * Images the person attaches. Each is saved in the app as `file`, for the app to show, and the
 * builder looks at `view`, a smaller JPEG. The browser shrinks both to fit: a file stays under the
 * 2 MB a SQLite row holds, and the views of one message under the 2 MB its chat entry holds.
 */
export const IMAGE_LIMITS = { count: 4, file: { bytes: 1_500_000 }, view: { longestEdge: 1600, bytes: 300_000 } } as const

const base64 = (bytes: number) => str({ maxLength: Math.ceil(bytes / 3) * 4 })

const AttachmentSchema = obj({
  /** The name it had on the person's device; the saved file's name comes from it, shortened. */
  name: str(),
  file: obj({ mimeType: oneOf(Object.values(IMAGE_TYPES)), data: base64(IMAGE_LIMITS.file.bytes) }),
  view: obj({ mimeType: lit("image/jpeg"), data: base64(IMAGE_LIMITS.view.bytes) }),
})

export type Attachment = Static<typeof AttachmentSchema>

const ClientMessageSchema = union([
  obj({ type: lit("prompt"), text: str(), images: arr(AttachmentSchema, { maxItems: IMAGE_LIMITS.count }) }),
  obj({ type: lit("stop") }),
  obj({ type: lit("continue") }),
])

export type ClientMessage = Static<typeof ClientMessageSchema>

/**
 * Something the builder did, in the words the chat shows: which file it looked at, wrote or
 * changed, or that it worked on the app's data or read up on a skill (`target` its name).
 */
const StepSchema = obj({ action: oneOf(["look", "write", "change", "data", "learn"]), target: str() })

export type Step = Static<typeof StepSchema>

const ChatItemSchema = union([
  /** `images` counts the images attached; paths.image fetches each, by the entry's key. */
  obj({ kind: lit("user"), key: str(), text: str(), images: num() }),
  obj({ kind: lit("builder"), key: str(), text: str() }),
  obj({ kind: lit("steps"), key: str(), steps: arr(StepSchema) }),
])

export type ChatItem = Static<typeof ChatItemSchema>

const ChatStateSchema = obj({
  items: arr(ChatItemSchema),
  busy: bool(),
  /** Waiting to try the model again after an error. */
  retrying: bool(),
  /** How the last run ended, when it ended without an answer. */
  ended: opt(union([obj({ stopped: lit(true) }), obj({ stopped: lit(false), detail: opt(str()) })])),
  /** The step the builder is taking now, while its call streams in. */
  doing: opt(StepSchema),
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
