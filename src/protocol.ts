import type { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models"
import { arr, bool, compile, lit, num, obj, oneOf, opt, str, union, type Static, type Validator } from "@earendil-works/pi-schema"
import { STEP_ACTIONS } from "./steps"

export const API_PREFIX = "/api/"

const PROJECT_ID_BYTES = 10

export const PROJECT_ID = new RegExp(`^[0-9a-f]{${PROJECT_ID_BYTES * 2}}$`)

export function newProjectId(): string {
  // crypto.randomUUID requires a secure context, and Stitch is also opened over plain HTTP (e.g. Tailscale).
  return Array.from(crypto.getRandomValues(new Uint8Array(PROJECT_ID_BYTES)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const paths = {
  builder: (id: string) => `/project/${id}`,
  projects: `${API_PREFIX}projects`,
  project: (id: string) => `${API_PREFIX}projects/${id}`,
  socket: (id: string) => `${API_PREFIX}projects/${id}/ws`,
  files: (id: string) => `${API_PREFIX}projects/${id}/files`,
  file: (id: string, path: string, version: string) => `${API_PREFIX}projects/${id}/file?path=${encodeURIComponent(path)}&v=${version}`,
  image: (id: string, entry: number, index: number) => `${API_PREFIX}projects/${id}/image?entry=${entry}&index=${index}`,
  thumbnail: (id: string, version: string) => `${API_PREFIX}projects/${id}/thumbnail?v=${encodeURIComponent(version)}`,
  preview: (id: string) => `/p/${id}/`,
  chatgpt: `${API_PREFIX}chatgpt`,
  models: `${API_PREFIX}models`,
  publish: (id: string) => `${API_PREFIX}projects/${id}/publish`,
}

export const ADDRESS = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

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

export const siteUrl = (sites: string, address: string) => `${sites.replace("*", address)}/`

export const siteSuffix = (sites: string) => new URL(sites.replace("*", "x")).host.slice(1)

export function siteAddress(url: URL, sites: string): string | undefined {
  const suffix = siteSuffix(sites)

  if (!url.host.endsWith(suffix)) return undefined
  const address = url.host.slice(0, -suffix.length)

  return ADDRESS.test(address) ? address : undefined
}

type Route =
  | { kind: "chatgpt" }
  | { kind: "models" }
  | { kind: "projects" }
  | { kind: "project" | "socket" | "files" | "publish" | "unknown"; id: string }
  | { kind: "thumbnail"; id: string; version: string }
  | { kind: "file"; id: string; path: string }
  | { kind: "image"; id: string; entry: number; index: number }
  | { kind: "preview"; id: string; path: string | undefined }
  | { kind: "invalid"; reason: string }

export function parseRoute(url: URL): Route | undefined {
  if (url.pathname === paths.chatgpt) return { kind: "chatgpt" }

  if (url.pathname === paths.models) return { kind: "models" }

  if (url.pathname === paths.projects) return { kind: "projects" }

  const [, area, ...rest] = url.pathname.split("/")
  const [id, ...after] = area === "api" && rest[0] === "projects" ? rest.slice(1) : area === "p" ? rest : []

  if (id === undefined) return undefined

  if (!PROJECT_ID.test(id)) return { kind: "invalid", reason: "Bad project id" }

  if (area === "p") {
    return { kind: "preview", id, path: after.length === 0 ? undefined : `/${after.join("/")}` }
  }

  const route = after.join("/")

  if (route === "") return { kind: "project", id }

  if (route === "ws") return { kind: "socket", id }

  if (route === "files") return { kind: "files", id }

  if (route === "publish") return { kind: "publish", id }

  if (route === "thumbnail") return { kind: "thumbnail", id, version: url.searchParams.get("v") ?? "" }

  if (route === "file") return { kind: "file", id, path: url.searchParams.get("path") ?? "" }

  if (route === "image") {
    const rawEntry = url.searchParams.get("entry")
    const rawIndex = url.searchParams.get("index")

    if (rawEntry === null || rawIndex === null || !/^\d+$/.test(rawEntry) || !/^\d+$/.test(rawIndex)) {
      return { kind: "invalid", reason: "Bad image" }
    }

    const entry = Number(rawEntry)
    const index = Number(rawIndex)

    return Number.isSafeInteger(entry) && Number.isSafeInteger(index)
      ? { kind: "image", id, entry, index }
      : { kind: "invalid", reason: "Bad image" }
  }

  return { kind: "unknown", id }
}

// The home page shows each app as a picture the builder page took of its latest version (`thumbnail`, that version),
// so listing apps never runs them.
export const THUMBNAIL = { width: 800, height: 600, viewport: { width: 1280, height: 960 }, type: "image/jpeg", bytes: 400_000 } as const

const AppEntrySchema = obj({ id: str(), title: str(), updatedAt: num(), thumbnail: opt(str()) })

export type AppEntry = Static<typeof AppEntrySchema>

export const appEntries = compile(arr(AppEntrySchema))

const PublishRequestSchema = obj({ address: str() })

export type PublishRequest = Static<typeof PublishRequestSchema>

export const publishRequests = compile(PublishRequestSchema)

const FinishSignInSchema = obj({ callback: str() })

export type FinishSignIn = Static<typeof FinishSignInSchema>

export const finishSignIns = compile(FinishSignInSchema)

// Signed out → signing in (ChatGPT's page is open, the paste is awaited) → connected. A failed sign-in goes back to
// signed out with its error; a bad paste stays signing in with its error.
const ChatGptStateSchema = union([
  obj({ status: lit("connected") }),
  obj({ status: lit("signedOut"), error: opt(str()) }),
  obj({ status: lit("signingIn"), url: str(), error: opt(str()) }),
])

export type ChatGptState = Static<typeof ChatGptStateSchema>

export const chatGptStates = compile(ChatGptStateSchema)

export const APP_ERROR = "stitch:error"

export const SOCKET_DELETED = { code: 1000, reason: "Deleted" } as const

const appErrors = compile(obj({ type: lit(APP_ERROR), message: str() }, { open: true }))

export const parseAppError = (event: MessageEvent): string | undefined => {
  const data: unknown = event.data

  return appErrors.check(data) ? data.message : undefined
}

export const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as const

// Sized to stay under Durable Object SQLite's 2 MB per-row limit (one file row, or up to 4 views in one chat entry).
export const IMAGE_LIMITS = {
  count: 4,
  file: { longestEdge: 2400, bytes: 1_500_000 },
  view: { longestEdge: 1600, bytes: 300_000 },
} as const

const base64 = (bytes: number) => str({ maxLength: Math.ceil(bytes / 3) * 4 })

const AttachmentSchema = obj({
  name: str(),
  file: obj({ mimeType: oneOf(Object.values(IMAGE_TYPES)), data: base64(IMAGE_LIMITS.file.bytes) }),
  view: obj({ mimeType: lit("image/jpeg"), data: base64(IMAGE_LIMITS.view.bytes) }),
})

export type Attachment = Static<typeof AttachmentSchema>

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
export const THINKING_LEVELS = Object.keys(THINKING) as Thinking[]

const ThinkingSchema = oneOf(THINKING_LEVELS)

const ModelOptionSchema = obj({ id: str(), name: str(), levels: arr(ThinkingSchema, { minItems: 1 }), thinking: ThinkingSchema })

export type ModelOption = Static<typeof ModelOptionSchema>

export const modelOptions = compile(arr(ModelOptionSchema, { minItems: 1 }))

const SettingsSchema = obj({ model: str(), thinking: ThinkingSchema })

export type Settings = Static<typeof SettingsSchema>

export function nearest(levels: readonly Thinking[], target: Thinking): Thinking {
  const distance = (level: Thinking) => Math.abs(THINKING_LEVELS.indexOf(level) - THINKING_LEVELS.indexOf(target))

  return levels.reduce((best, level) => (distance(level) < distance(best) ? level : best), levels[0] ?? target)
}

export function settingsFor(options: readonly ModelOption[], wanted?: Partial<Settings>): Settings {
  const option = options.find((candidate) => candidate.id === wanted?.model) ?? options[0]

  if (option === undefined) throw new Error("No models on offer")

  return { model: option.id, thinking: nearest(option.levels, wanted?.thinking ?? option.thinking) }
}

export const LOOK = {
  devices: { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } },
  screens: 3,
  errors: 20,
  image: { type: "image/jpeg", chars: 8_000_000 },
  loadMs: 15_000,
  settleMs: 8_000,
  answerMs: 30_000,
} as const

export type LookDevice = keyof typeof LOOK.devices

// SAFETY: Object.keys of a const object lists exactly its keys.
export const LOOK_DEVICES = Object.keys(LOOK.devices) as LookDevice[]

const LookDeviceSchema = oneOf(LOOK_DEVICES)

const lookErrors = arr(str(), { maxItems: LOOK.errors })

const LookedSchema = union([
  obj({ image: str({ maxLength: LOOK.image.chars }), errors: lookErrors }),
  obj({ problem: str(), errors: lookErrors }),
])

export type Looked = Static<typeof LookedSchema>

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

const StepSchema = obj({ action: oneOf(STEP_ACTIONS), target: opt(str()) })

export type Step = Static<typeof StepSchema>

const ChatItemSchema = union([
  obj({ kind: lit("user"), key: str(), text: str(), entry: opt(num()), images: num() }),
  obj({ kind: lit("builder"), key: str(), text: str(), live: bool() }),
  obj({ kind: lit("steps"), key: str(), steps: arr(StepSchema) }),
])

export type ChatItem = Static<typeof ChatItemSchema>

// What the builder is doing now: working, or idle after its last run (which may have been stopped or have failed).
const RunSchema = union([
  obj({ state: lit("idle") }),
  obj({ state: lit("working"), activity: union([obj({ kind: lit("thinking") }), obj({ kind: lit("step"), step: StepSchema }), obj({ kind: lit("retrying") })]) }),
  obj({ state: lit("stopped") }),
  obj({ state: lit("failed"), detail: opt(str()) }),
])

export type Run = Static<typeof RunSchema>

const ChatStateSchema = obj({ items: arr(ChatItemSchema), run: RunSchema })

export type ChatState = Static<typeof ChatStateSchema>

const ProjectStateSchema = obj({
  type: lit("state"),
  title: str(),
  settings: SettingsSchema,
  chat: ChatStateSchema,
  version: str(),
  sites: opt(str()),
  published: opt(obj({ address: str(), current: bool() })),
  thumbnail: opt(str()),
})

export type ProjectState = Static<typeof ProjectStateSchema>

const ServerMessageSchema = union([ProjectStateSchema, LookRequestSchema])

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

const AppFileSchema = union([
  obj({ path: str(), kind: lit("text"), text: str() }),
  obj({ path: str(), kind: oneOf(["image", "binary"]) }),
])

const AppFilesSchema = obj({ main: str(), files: arr(AppFileSchema) })

export type AppFiles = Static<typeof AppFilesSchema>

export const appFilesResponse = compile(AppFilesSchema)
