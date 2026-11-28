import { useCallback, useEffect, useRef, useState } from "react"
import { arr, compile, nullable, obj, str } from "@earendil-works/pi-schema"
import { lookAtApp } from "./look"
import { newProjectId, parseLookRequest, parseServerMessage, paths, PROJECT_ID, type AppFileText, type Attachment, type ClientMessage, type ServerMessage, type Settings } from "../protocol"

type ProjectState = Omit<ServerMessage, "settings"> & { settings: Settings | undefined; connected: boolean }

const INITIAL: ProjectState = {
  connected: false,
  title: "",
  settings: undefined,
  chat: { items: [], busy: false, retrying: false, ended: undefined },
  version: "",
  sites: undefined,
  published: undefined,
}

// The first message of a project started on the home page, waiting for the builder page to send
// it. Kept in memory, so reloading the builder doesn't send it again.
const firstMessages = new Map<string, ClientMessage[]>()

/** Makes a project whose first message is `text`, for the builder page to open; `settings` undefined keeps the default. */
export function startProject(text: string, images: Attachment[], settings: Settings | undefined): string {
  const id = newProjectId()
  const prompt: ClientMessage = { type: "prompt", text, images }
  firstMessages.set(id, settings === undefined ? [prompt] : [{ type: "settings", settings }, prompt])

  return id
}

/** What the early socket script leaves for useProject: the socket, and the messages it brought. */
type EarlySocket = { id: string; ws: WebSocket; messages: string[]; release: () => void }

declare global {
  interface Window {
    stitchEarlySocket?: EarlySocket
  }
}

// Opening a project's socket takes a new connection (a few round trips) and Stitch's code loads
// first, so the page would wait for both one after the other. This runs in the page's head instead:
// the builder page opens its socket at once and keeps what arrives until useProject takes the socket
// over. Self-contained: it runs as its own text.
function openEarlySocket(page: string, socketPath: string) {
  const id = new RegExp(page).exec(location.pathname)?.[1]

  if (id === undefined) return
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${socketPath.replace("{id}", id)}`)
  const messages: string[] = []
  const keep = (event: MessageEvent<string>) => messages.push(event.data)
  ws.addEventListener("message", keep)
  const early: EarlySocket = { id, ws, messages, release: () => ws.removeEventListener("message", keep) }
  window.stitchEarlySocket = early
}

// The builder page's path (routes/project.$id.tsx) with the project id captured.
const BUILDER_PAGE = `^/project/(${PROJECT_ID.source.slice(1, -1)})$`

export const EARLY_SOCKET_SCRIPT = `(${openEarlySocket.toString()})(${JSON.stringify(BUILDER_PAGE)}, ${JSON.stringify(paths.socket("{id}"))})`

// The early socket for project `id`, once: later connections open their own.
function takeEarlySocket(id: string): EarlySocket | undefined {
  const early = window.stitchEarlySocket
  window.stitchEarlySocket = undefined
  early?.release()

  return early?.id === id && early.ws.readyState <= WebSocket.OPEN ? early : undefined
}

export function useProject(id: string) {
  const [state, setState] = useState<ProjectState>(INITIAL)
  const socket = useRef<WebSocket | null>(null)
  const queue = useRef<string[]>([])

  useEffect(() => {
    const first = firstMessages.get(id)

    if (first !== undefined) {
      firstMessages.delete(id)
      queue.current.push(...first.map((message) => JSON.stringify(message)))
    }

    let closed = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const reply = (message: ClientMessage) => {
      if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message))
    }

    const receive = (data: string) => {
      const message = parseServerMessage(data)

      if (message !== undefined) return setState({ connected: true, ...message })
      const look = parseLookRequest(data)

      // Our own server: anything else is a bug, or a page older than the server.
      if (look === undefined) throw new Error(`Unexpected message from the project: ${data.slice(0, 200)}`)
      void lookAtApp(id, look).then((looked) => reply({ type: "looked", id: look.id, looked }))
    }

    const connect = () => {
      const early = takeEarlySocket(id)
      const scheme = location.protocol === "https:" ? "wss" : "ws"
      const ws = early?.ws ?? new WebSocket(`${scheme}://${location.host}${paths.socket(id)}`)
      socket.current = ws

      const opened = () => {
        attempt = 0
        setState((current) => ({ ...current, connected: true }))

        for (const message of queue.current.splice(0)) ws.send(message)
      }

      ws.onopen = opened
      ws.onmessage = (event: MessageEvent<string>) => receive(event.data)

      if (ws.readyState === WebSocket.OPEN) opened()

      for (const data of early?.messages ?? []) receive(data)

      ws.onclose = () => {
        if (closed) return
        setState((current) => ({ ...current, connected: false }))
        attempt += 1
        timer = setTimeout(connect, Math.min(500 * 2 ** attempt, 8000))
      }
    }

    connect()

    return () => {
      closed = true
      clearTimeout(timer)
      socket.current?.close()
    }
  }, [id])

  const send = useCallback((message: ClientMessage) => {
    const text = JSON.stringify(message)

    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(text)
    else queue.current.push(text)
  }, [])

  return {
    state,
    prompt: useCallback((text: string, images: Attachment[]) => send({ type: "prompt", text, images }), [send]),
    stop: useCallback(() => send({ type: "stop" }), [send]),
    continueRun: useCallback(() => send({ type: "continue" }), [send]),
    configure: useCallback((settings: Settings) => send({ type: "settings", settings }), [send]),
  }
}

const fileTexts = compile(arr(obj({ path: str(), text: nullable(str()) })))

/** Every file of the app, with the text of each text file: one request for the whole code view. */
export async function appFiles(id: string): Promise<AppFileText[]> {
  const files: unknown = await ok(await fetch(paths.files(id))).json()

  if (!fileTexts.check(files)) throw new Error("The file list isn't a list of files.")

  return files
}

function ok(response: Response): Response {
  if (!response.ok) throw new Error(`${response.url}: ${response.status}`)

  return response
}

/** Publishes the app as it is now at `address`; resolves to the reason when it can't. */
export async function publish(id: string, address: string): Promise<string | undefined> {
  const response = await fetch(paths.publish(id), { method: "POST", body: JSON.stringify({ address }) })

  return response.ok ? undefined : await response.text()
}

export async function unpublish(id: string): Promise<void> {
  ok(await fetch(paths.publish(id), { method: "DELETE" }))
}
