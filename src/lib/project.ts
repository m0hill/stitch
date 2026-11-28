import { useCallback, useEffect, useRef, useState } from "react"
import { lookAtApp } from "./look"
import { openSocket, takeEarlySocket } from "../early-socket"
import { fetchJson, fetchRefusal } from "./http"
import { appFileTexts, parseServerMessage, paths, type AppFileText, type Attachment, type ClientMessage, type ProjectState, type PublishRequest, type Settings } from "../protocol"

// The first message of a project started on the home page, waiting for the builder page to send
// it. Kept in memory, so reloading the builder doesn't send it again.
const firstMessages = new Map<string, ClientMessage[]>()

function newProjectId(): string {
  // Not crypto.randomUUID: it only exists on https and localhost, and this is also opened over
  // plain http (a Tailscale address).
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Makes a project whose first message is `text`, for the builder page to open; `settings` undefined keeps the default. */
export function startProject(text: string, images: Attachment[], settings: Settings | undefined): string {
  const id = newProjectId()
  const prompt: ClientMessage = { type: "prompt", text, images }
  firstMessages.set(id, settings === undefined ? [prompt] : [{ type: "settings", settings }, prompt])

  return id
}

/**
 * Project `id`, live: `project` is undefined until the project first says how it is, and
 * `connected` says whether the socket is open now.
 */
export function useProject(id: string) {
  const [project, setProject] = useState<ProjectState>()
  const [connected, setConnected] = useState(false)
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

      // Our own server: anything else is a page older than the server, which reloads after deploys.
      if (message === undefined) return console.error(`Unexpected message from the project: ${data.slice(0, 200)}`)

      if (message.type === "state") return setProject(message)
      void lookAtApp(id, message).then((looked) => reply({ type: "looked", id: message.id, looked }))
    }

    const connect = () => {
      const early = takeEarlySocket(id)
      const ws = early?.ws ?? openSocket(paths.socket(id))
      socket.current = ws

      const opened = () => {
        attempt = 0
        setConnected(true)

        for (const message of queue.current.splice(0)) ws.send(message)
      }

      ws.onopen = opened
      ws.onmessage = (event: MessageEvent<string>) => receive(event.data)

      if (ws.readyState === WebSocket.OPEN) opened()

      for (const data of early?.messages ?? []) receive(data)

      ws.onclose = () => {
        if (closed) return
        setConnected(false)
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
    project,
    connected,
    prompt: useCallback((text: string, images: Attachment[]) => send({ type: "prompt", text, images }), [send]),
    stop: useCallback(() => send({ type: "stop" }), [send]),
    continueRun: useCallback(() => send({ type: "continue" }), [send]),
    configure: useCallback((settings: Settings) => send({ type: "settings", settings }), [send]),
  }
}

/** Every file of the app, with the text of each text file: one request for the whole code view. */
export const appFiles = (id: string): Promise<AppFileText[]> => fetchJson(paths.files(id), appFileTexts)

/** Publishes the app as it is now at `address`; resolves to the reason when it can't. */
export const publish = (id: string, address: string) =>
  fetchRefusal(paths.publish(id), { method: "POST", body: JSON.stringify({ address } satisfies PublishRequest) })

/** Unpublishes the app; resolves to the reason when it can't. */
export const unpublish = (id: string) => fetchRefusal(paths.publish(id), { method: "DELETE" })
