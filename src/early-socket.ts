import { paths, PROJECT_ID } from "./protocol"

// Opening a project's socket takes a new connection (a few round trips), and Stitch's code loads
// first, so the builder page would wait for one after the other. The Worker puts EARLY_SOCKET_SCRIPT
// at the top of every page's head instead: on the builder page it opens the socket at once and
// keeps what arrives until useProject takes the socket over (takeEarlySocket).

/** A WebSocket to `path` on this host. Self-contained: the early script carries it as text. */
export function openSocket(path: string): WebSocket {
  return new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`)
}

type EarlySocket = { id: string; ws: WebSocket; messages: string[]; release: () => void }

declare global {
  interface Window {
    stitchEarlySocket?: EarlySocket
  }
}

// Self-contained: it runs as its own text, with openSocket passed in.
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

/** The early socket and what it brought, if it's for project `id`; once, later connections open their own. */
export function takeEarlySocket(id: string): { ws: WebSocket; messages: string[] } | undefined {
  const early = window.stitchEarlySocket
  window.stitchEarlySocket = undefined
  early?.release()

  return early?.id === id && early.ws.readyState <= WebSocket.OPEN ? early : undefined
}
