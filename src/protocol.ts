// What the browser and the Worker say to each other: the project URLs, and the messages over a
// project's WebSocket.

// Older projects have longer ids; newProjectId makes 20 hex digits.
export const PROJECT_ID = /^[a-z0-9-]{1,64}$/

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

export type ClientMessage = { type: "prompt"; text: string } | { type: "stop" } | { type: "continue" }

export type ChatItem = { kind: "user" | "builder"; key: string; text: string }

export type ChatState = {
  items: ChatItem[]
  busy: boolean
  /** Waiting to try the model again after an error. */
  retrying: boolean
  /** How the last run ended, when it ended without an answer. */
  ended: { stopped: true } | { stopped: false; detail: string | undefined } | undefined
}

export type FilesState = {
  count: number
  /** Changes whenever any file does. */
  version: string
}

export type ServerMessage = {
  type: "state"
  /** The first line of the first message; empty before one. */
  title: string
  chat: ChatState
  files: FilesState
}
