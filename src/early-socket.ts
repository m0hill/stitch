import { paths, PROJECT_ID } from "./protocol"

// WHY: Serialized into <head> via Function.prototype.toString(), so both functions must stay self-contained.
export function openSocket(path: string): WebSocket {
  return new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`)
}

type EarlySocket = { id: string; ws: WebSocket; messages: string[]; release: () => void }

declare global {
  interface Window {
    stitchEarlySocket?: EarlySocket
  }
}

function openEarlySocket(open: typeof openSocket, builder: string, projectId: string, socketPath: string) {
  const id = new RegExp(`^${builder.replace("{id}", `(${projectId})`)}$`).exec(location.pathname)?.[1]

  if (id === undefined) return
  const ws = open(socketPath.replace("{id}", id))
  const messages: string[] = []
  const keep = (event: MessageEvent<string>) => messages.push(event.data)
  ws.addEventListener("message", keep)
  window.stitchEarlySocket = { id, ws, messages, release: () => ws.removeEventListener("message", keep) }
}

const ARGUMENTS = [paths.builder("{id}"), PROJECT_ID.source.replace(/^\^|\$$/g, ""), paths.socket("{id}")].map((value) => JSON.stringify(value))

export const EARLY_SOCKET_SCRIPT = `(${openEarlySocket.toString()})(${openSocket.toString()}, ${ARGUMENTS.join(", ")})`

export function takeEarlySocket(id: string): { ws: WebSocket; messages: string[] } | undefined {
  const early = window.stitchEarlySocket
  window.stitchEarlySocket = undefined

  if (early === undefined) return undefined
  early.release()

  if (early.id === id && early.ws.readyState <= WebSocket.OPEN) return early

  if (early.ws.readyState <= WebSocket.OPEN) early.ws.close()

  return undefined
}
