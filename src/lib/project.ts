import { useCallback, useEffect, useRef, useState } from "react"
import { openSocket, takeEarlySocket } from "../early-socket"
import {
  appFilesResponse,
  newProjectId,
  parseServerMessage,
  paths,
  SOCKET_DELETED,
  type AppFiles,
  type Attachment,
  type ClientMessage,
  type ProjectState,
  type PublishRequest,
  type Settings,
} from "../protocol"
import { fetchJson, fetchRefusal } from "./http"
import { lookAtApp } from "./look"
import { reloadOutdated } from "./outdated"

const firstMessages = new Map<string, ClientMessage[]>()

export function startProject(text: string, images: Attachment[], settings: Settings | undefined): string {
  const id = newProjectId()
  const prompt: ClientMessage = { type: "prompt", text, images }
  firstMessages.set(id, settings === undefined ? [prompt] : [{ type: "settings", settings }, prompt])

  return id
}

export function useProject(id: string) {
  const [project, setProject] = useState<ProjectState>()
  const [connected, setConnected] = useState(false)
  const socket = useRef<WebSocket | null>(null)
  const queue = useRef<string[]>([])

  const send = useCallback((message: ClientMessage) => {
    const text = JSON.stringify(message)

    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(text)
    else queue.current.push(text)
  }, [])

  useEffect(() => {
    const first = firstMessages.get(id)

    if (first !== undefined) {
      firstMessages.delete(id)
      queue.current = first.map((message) => JSON.stringify(message))
    }

    let closed = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const receive = (data: string) => {
      if (closed) return
      const message = parseServerMessage(data)

      if (message === undefined) return reloadOutdated()

      if (message.type === "state") return setProject(message)
      void lookAtApp(id, message).then((looked) => {
        if (!closed) send({ type: "looked", id: message.id, looked })
      })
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

      ws.onclose = (event) => {
        if (closed) return
        setConnected(false)

        if (event.code === SOCKET_DELETED.code && event.reason === SOCKET_DELETED.reason) return
        attempt += 1
        timer = setTimeout(connect, Math.min(500 * 2 ** attempt, 8000))
      }
    }

    connect()

    return () => {
      closed = true
      clearTimeout(timer)
      const ws = socket.current
      socket.current = null

      if (ws !== null) {
        ws.onopen = null
        ws.onmessage = null
        ws.onclose = null
        ws.close()
      }
    }
  }, [id, send])

  return {
    project,
    connected,
    prompt: useCallback((text: string, images: Attachment[]) => send({ type: "prompt", text, images }), [send]),
    stop: useCallback(() => send({ type: "stop" }), [send]),
    continueRun: useCallback(() => send({ type: "continue" }), [send]),
    configure: useCallback((settings: Settings) => send({ type: "settings", settings }), [send]),
  }
}

export const appFiles = (id: string): Promise<AppFiles> => fetchJson(paths.files(id), appFilesResponse)

export const publish = (id: string, address: string) =>
  fetchRefusal(paths.publish(id), { method: "POST", body: JSON.stringify({ address } satisfies PublishRequest) })

export const unpublish = (id: string) => fetchRefusal(paths.publish(id), { method: "DELETE" })
