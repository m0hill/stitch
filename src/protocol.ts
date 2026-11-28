import type { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models"
import { arr, bool, compile, lit, num, obj, oneOf, opt, str, union, type Static, type Validator } from "@earendil-works/pi-schema"

// What the browser and the Worker share: URLs, the messages over a project's WebSocket, and the
// formats both sides read (addresses, images, the ChatGPT login's state).

export const PROJECT_ID = /^[0-9a-f]{20}$/

export function newProjectId(): string {
  // Not crypto.randomUUID: it only exists on https and localhost, and this is also opened over
  // plain http (a Tailscale address).
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const paths = {
  /** Every app (AppEntry[]), newest first. */
  projects: "/api/projects",
  /** DELETE deletes the app: its chat, files, data and published copy. */
  project: (id: string) => `/api/projects/${id}`,
  socket: (id: string) => `/api/projects/${id}/ws`,
  /** GET: every file of the app, as AppFileText. */
  files: (id: string) => `/api/projects/${id}/files`,
  /** `version` (the files' version) keeps a browser from showing a cached older copy. */
  file: (id: string, path: string, version?: string) =>
    `/api/projects/${id}/file?path=${encodeURIComponent(path)}${version === undefined ? "" : `&v=${version}`}`,
  /** The `index`th image the person attached to chat entry `entry`. */
  image: (id: string, entry: number, index: number) => `/api/projects/${id}/image?entry=${entry}&index=${index}`,
  /** The app, served as it runs; its own paths go after it. */
  preview: (id: string) => `/p/${id}/`,
  /** The ChatGPT login (ChatGptState): GET reads it, POST starts signing in, or finishes it given
   * `{ callback }`, the address the browser ended on. */
  chatgpt: "/api/chatgpt",
  /** The models on offer (modelOptions). */
  models: "/api/models",
  /** POST `{ address }` publishes the app as it is now; DELETE unpublishes it. */
  publish: (id: string) => `/api/projects/${id}/publish`,
}

/**
 * A published app's address: the name in front of the sites domain, as in "crumb-and-co" in
 * crumb-and-co.example.com. One DNS label, so lowercase letters, digits and inner hyphens.
 */
export const ADDRESS = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

/** An address made from the app's title, for the person to change if they like. */
export function addressFrom(title: string): string {
  const address = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "")

  return address === "" ? "my-app" : address
}

/** Where the app published at `address` lives, from the sites pattern ("https://*.example.com"). */
export const siteUrl = (sites: string, address: string) => `${sites.replace("*", address)}/`

/** What follows a published app's address in its host: ".example.com" for "https://*.example.com". */
export const siteSuffix = (sites: string) => new URL(sites.replace("*", "x")).host.slice(1)

/** The address a request to a published app names, or undefined for any other request. */
export function siteAddress(url: URL, sites: string): string | undefined {
  const suffix = siteSuffix(sites)

  if (!url.host.endsWith(suffix)) return undefined
  const address = url.host.slice(0, -suffix.length)

  return ADDRESS.test(address) ? address : undefined
}

export type Route =
  | { kind: "project" | "socket" | "files" | "publish" | "unknown"; id: string }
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

  if (route === "") return { kind: "project", id }

  if (route === "ws") return { kind: "socket", id }

  if (route === "files") return { kind: "files", id }

  if (route === "publish") return { kind: "publish", id }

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

const AppEntrySchema = obj({ id: str(), title: str(), updatedAt: num() })

/** An app in the list on the home page: `title` is empty until it has one. */
export type AppEntry = Static<typeof AppEntrySchema>

export const appEntries = compile(arr(AppEntrySchema))

const ChatGptStateSchema = obj({
  connected: bool(),
  /** A sign-in going on: OpenAI's page for it once ready, or why it stopped. */
  signIn: opt(obj({ url: opt(str()), error: opt(str()) })),
})

export type ChatGptState = Static<typeof ChatGptStateSchema>

export const chatGptStates = compile(ChatGptStateSchema)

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

/** Every thinking level, least first, by the names the picker shows. */
/** A thinking level, as pi-ai names them. */
type ModelThinkingLevel = ReturnType<typeof getSupportedThinkingLevels>[number]

export const THINKING = {
  off: "No thinking",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
} as const satisfies Record<ModelThinkingLevel, string>

export type Thinking = keyof typeof THINKING

// SAFETY: Object.keys of a const object lists exactly its keys.
const THINKING_LEVELS = Object.keys(THINKING) as Thinking[]

const ThinkingSchema = oneOf(THINKING_LEVELS)

/** A model on offer: the thinking levels it offers, least first, and the one new projects start at. */
const ModelOptionSchema = obj({ id: str(), name: str(), levels: arr(ThinkingSchema, { minItems: 1 }), thinking: ThinkingSchema })

/** A model the builder can use, with the thinking levels it supports, least first. */
export type ModelOption = Static<typeof ModelOptionSchema>

/** The models on offer (paths.models); the first is the default. */
export const modelOptions = compile(arr(ModelOptionSchema, { minItems: 1 }))

const SettingsSchema = obj({ model: str(), thinking: ThinkingSchema })

/** Which model builds a project, and how hard it thinks. */
export type Settings = Static<typeof SettingsSchema>

/** Of `levels`, the one nearest `target`. */
export function nearest(levels: readonly Thinking[], target: Thinking): Thinking {
  const distance = (level: Thinking) => Math.abs(THINKING_LEVELS.indexOf(level) - THINKING_LEVELS.indexOf(target))

  return levels.reduce((best, level) => (distance(level) < distance(best) ? level : best), levels[0] ?? target)
}

/**
 * `model` at `thinking`, fitted to what's on offer: a model not on offer gives way to the first
 * one, and a level the model lacks to its nearest. Undefined asks for the default: the first model,
 * and the model's own default level.
 */
export function settingsFor(options: readonly ModelOption[], wanted?: Partial<Settings>): Settings {
  const option = options.find((candidate) => candidate.id === wanted?.model) ?? options[0]

  if (option === undefined) throw new Error("No models on offer")

  return { model: option.id, thinking: nearest(option.levels, wanted?.thinking ?? option.thinking) }
}

/** The sizes the builder looks at the app in (look_at_app), as CSS pixels. */
export const LOOK_DEVICES = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const

const LookDeviceSchema = oneOf(["desktop", "phone"])

export type LookDevice = Static<typeof LookDeviceSchema>

/**
 * What the builder saw of the app: a JPEG (base64), the errors the page reported while it loaded,
 * and why there's no picture when there isn't one.
 */
const LookedSchema = obj({
  image: opt(str({ maxLength: 8_000_000 })),
  errors: arr(str(), { maxItems: 20 }),
  problem: opt(str()),
})

export type Looked = Static<typeof LookedSchema>

/** The project asking an open builder page to look at the app (lib/look.ts); it answers "looked". */
const LookRequestSchema = obj({ type: lit("look"), id: str(), page: str(), device: LookDeviceSchema })

export type LookRequest = Static<typeof LookRequestSchema>

const ClientMessageSchema = union([
  obj({ type: lit("prompt"), text: str(), images: arr(AttachmentSchema, { maxItems: IMAGE_LIMITS.count }) }),
  obj({ type: lit("stop") }),
  obj({ type: lit("continue") }),
  obj({ type: lit("settings"), settings: SettingsSchema }),
  obj({ type: lit("looked"), id: str(), looked: LookedSchema }),
])

export type ClientMessage = Static<typeof ClientMessageSchema>

/**
 * Something the builder did, in the words the chat shows: which file it looked at, wrote or
 * changed, or that it worked on the app's data, looked at the app (`target` the device) or read up
 * on a skill (`target` its name).
 */
const StepSchema = obj({ action: oneOf(["look", "write", "change", "data", "try", "see", "learn"]), target: str() })

export type Step = Static<typeof StepSchema>

const ChatItemSchema = union([
  /** `entry`: the chat entry, once saved (paths.image fetches its `images` from it). */
  obj({ kind: lit("user"), key: str(), text: str(), entry: opt(num()), images: num() }),
  /** `live`: still streaming in. */
  obj({ kind: lit("builder"), key: str(), text: str(), live: bool() }),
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
  settings: SettingsSchema,
  chat: ChatStateSchema,
  /** The app's files' version: changes whenever any file does. */
  version: str(),
  /** Where published apps live, "*" standing for the address: "https://*.example.com". Undefined
   * when publishing isn't set up (SITE_URL isn't set). */
  sites: opt(str()),
  /** Undefined until the app is published. `current`: it holds the app's latest files. */
  published: opt(obj({ address: str(), current: bool() })),
})

export type ServerMessage = Static<typeof ServerMessageSchema>

const clientMessages = compile(ClientMessageSchema)
const serverMessages = compile(ServerMessageSchema)

export const parseClientMessage = (text: string): ClientMessage | undefined => parseJson(text, clientMessages)

export const parseServerMessage = (text: string): ServerMessage | undefined => parseJson(text, serverMessages)

const lookRequests = compile(LookRequestSchema)

export const parseLookRequest = (text: string): LookRequest | undefined => parseJson(text, lookRequests)

function parseJson<T>(text: string, validator: Validator<T>): T | undefined {
  try {
    const value: unknown = JSON.parse(text)

    return validator.check(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** An app's file in the code view: its text, or null for a picture (shown from paths.file). */
export type AppFileText = { path: string; text: string | null }
