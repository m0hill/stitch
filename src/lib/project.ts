import { useCallback, useEffect, useRef, useState } from "react"
import { paths, type ChatState, type ClientMessage, type FilesState, type ServerMessage } from "../protocol"

type ProjectState = { connected: boolean; title: string; chat: ChatState; files: FilesState }

const INITIAL: ProjectState = {
  connected: false,
  title: "",
  chat: { items: [], busy: false, retrying: false, ended: undefined },
  files: { count: 0, version: "" },
}

export function useProject(id: string) {
  const [state, setState] = useState<ProjectState>(INITIAL)
  const socket = useRef<WebSocket | null>(null)
  const queue = useRef<string[]>([])

  useEffect(() => {
    let closed = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const connect = () => {
      const scheme = location.protocol === "https:" ? "wss" : "ws"
      const ws = new WebSocket(`${scheme}://${location.host}${paths.socket(id)}`)
      socket.current = ws

      ws.onopen = () => {
        attempt = 0
        setState((current) => ({ ...current, connected: true }))
        for (const message of queue.current.splice(0)) ws.send(message)
      }
      ws.onmessage = (event: MessageEvent<string>) => {
        const message = JSON.parse(event.data) as ServerMessage
        setState({ connected: true, title: message.title, chat: message.chat, files: message.files })
      }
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
    prompt: useCallback((text: string) => send({ type: "prompt", text }), [send]),
    stop: useCallback(() => send({ type: "stop" }), [send]),
    continueRun: useCallback(() => send({ type: "continue" }), [send]),
  }
}

export async function listFiles(id: string): Promise<string[]> {
  return (await (await fetch(paths.files(id))).json()) as string[]
}

export async function readFile(id: string, path: string): Promise<string> {
  return await (await fetch(paths.file(id, path))).text()
}
