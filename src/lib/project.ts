import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { openSocket, takeEarlySocket } from "../early-socket"
import {
  appFilesResponse,
  newProjectId,
  parseServerMessage,
  paths,
  SOCKET_DELETED,
  THUMBNAIL,
  type AppFiles,
  type Attachment,
  type ClientMessage,
  type ProjectState,
  type PublishRequest,
  type Settings,
} from "../protocol"
import { fetchJson, fetchRefusal } from "./http"
import { lookAtApp, thumbnailOf } from "./look"
import { reloadOutdated } from "./outdated"

const firstMessages = new Map<string, ClientMessage[]>()

export function startProject(text: string, images: Attachment[], settings: Settings | undefined): string {
  const id = newProjectId()
  const prompt: ClientMessage = { type: "prompt", text, images }
  firstMessages.set(id, settings === undefined ? [prompt] : [{ type: "settings", settings }, prompt])

  return id
}

/**
 * The builder's link to its project: connecting (until the project's first state arrives) → live → waiting to
 * reconnect after the socket closes → connecting again; deleted when the project is deleted, for good. While
 * connecting or waiting, `last` is the state heard before, now possibly out of date.
 */
export type Link =
  | { state: "connecting"; attempt: number; last: ProjectState | undefined }
  | { state: "live"; project: ProjectState }
  | { state: "waiting"; attempt: number; last: ProjectState | undefined }
  | { state: "deleted" }

type LinkEvent = { type: "state"; project: ProjectState } | { type: "closed"; deleted: boolean } | { type: "retry" }

function next(link: Link, event: LinkEvent): Link {
  if (link.state === "deleted") return link

  switch (event.type) {
    case "state":
      return { state: "live", project: event.project }
    case "closed":
      if (event.deleted) return { state: "deleted" }

      // Retrying counts up until a state arrives, so a server that accepts and then closes backs off too.
      return link.state === "live"
        ? { state: "waiting", attempt: 1, last: link.project }
        : { state: "waiting", attempt: link.state === "waiting" ? link.attempt : link.attempt + 1, last: link.last }
    case "retry":
      return link.state === "waiting" ? { state: "connecting", attempt: link.attempt, last: link.last } : link
  }
}

export const lastState = (link: Link): ProjectState | undefined =>
  link.state === "live" ? link.project : link.state === "deleted" ? undefined : link.last

const isDeleted = (event: CloseEvent) => event.code === SOCKET_DELETED.code && event.reason === SOCKET_DELETED.reason

class ProjectConnection {
  readonly #id: string
  #link: Link = { state: "connecting", attempt: 0, last: undefined }
  readonly #listeners = new Set<() => void>()
  // Prompts, settings and look answers wait here for the socket to open (the server may still be waiting on a look);
  // stop and continue only make sense while live.
  #queue: string[] = []
  #socket: WebSocket | undefined
  #timer: ReturnType<typeof setTimeout> | undefined

  constructor(id: string) {
    this.#id = id
  }

  readonly get = (): Link => this.#link

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener)

    return () => this.#listeners.delete(listener)
  }

  start(): void {
    const first = firstMessages.get(this.#id)

    if (first !== undefined) {
      firstMessages.delete(this.#id)
      this.#queue.push(...first.map((message) => JSON.stringify(message)))
    }

    this.#connect()
  }

  stop(): void {
    clearTimeout(this.#timer)
    const ws = this.#socket
    this.#socket = undefined

    if (ws === undefined) return
    ws.onopen = null
    ws.onmessage = null
    ws.onclose = null
    ws.close()
  }

  readonly send = (message: ClientMessage): void => {
    const text = JSON.stringify(message)
    const open = this.#socket?.readyState === WebSocket.OPEN

    if (message.type === "prompt" || message.type === "settings" || message.type === "looked") {
      if (open) this.#socket?.send(text)
      else if (this.#link.state !== "deleted") this.#queue.push(text)
    } else if (open && this.#link.state === "live") {
      this.#socket?.send(text)
    }
  }

  #dispatch(event: LinkEvent): void {
    this.#link = next(this.#link, event)

    for (const listener of this.#listeners) listener()
  }

  #connect(): void {
    const early = takeEarlySocket(this.#id)
    const ws = early?.ws ?? openSocket(paths.socket(this.#id))
    this.#socket = ws

    const opened = () => {
      for (const message of this.#queue.splice(0)) ws.send(message)
    }

    ws.onopen = opened
    ws.onmessage = (event: MessageEvent<string>) => this.#receive(event.data)
    ws.onclose = (event) => this.#closed(event)

    if (ws.readyState === WebSocket.OPEN) opened()

    for (const data of early?.messages ?? []) this.#receive(data)
  }

  #closed(event: CloseEvent): void {
    this.#socket = undefined
    this.#dispatch({ type: "closed", deleted: isDeleted(event) })
    const link = this.#link

    if (link.state !== "waiting") return
    this.#timer = setTimeout(() => {
      this.#dispatch({ type: "retry" })
      this.#connect()
    }, Math.min(500 * 2 ** link.attempt, 8000))
  }

  #receive(data: string): void {
    const message = parseServerMessage(data)

    if (message === undefined) return reloadOutdated()

    if (message.type === "state") return this.#dispatch({ type: "state", project: message })
    void lookAtApp(this.#id, message).then((looked) => this.send({ type: "looked", id: message.id, looked }))
  }
}

export function useProject(id: string) {
  const [connection] = useState(() => new ProjectConnection(id))

  useEffect(() => {
    connection.start()

    return () => connection.stop()
  }, [connection])

  const { send } = connection

  return {
    link: useSyncExternalStore(connection.subscribe, connection.get),
    prompt: useCallback((text: string, images: Attachment[]) => send({ type: "prompt", text, images }), [send]),
    stop: useCallback(() => send({ type: "stop" }), [send]),
    continueRun: useCallback(() => send({ type: "continue" }), [send]),
    configure: useCallback((settings: Settings) => send({ type: "settings", settings }), [send]),
  }
}

/**
 * Takes the home page's picture of the app once a version is done: while the builder is idle, the tab can draw and
 * the stored picture is of another version. Each version is tried once; a tab that can't draw yet tries when shown.
 */
export function useThumbnail(id: string, project: ProjectState | undefined): void {
  const tried = useRef<string>(undefined)
  const [visible, setVisible] = useState(() => document.visibilityState === "visible")
  const due = project !== undefined && project.chat.run.state !== "working" && project.thumbnail !== project.version ? project.version : undefined

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === "visible")
    document.addEventListener("visibilitychange", onVisibility)

    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [])

  useEffect(() => {
    if (due === undefined || !visible || tried.current === due) return
    tried.current = due

    void thumbnailOf(id).then(async (picture) => {
      if (picture === undefined) {
        if (tried.current === due) tried.current = undefined

        return
      }

      const response = await fetch(paths.thumbnail(id, due), { method: "PUT", headers: { "Content-Type": THUMBNAIL.type }, body: picture })

      // 409: the files moved on while drawing, or the app isn't listed yet; the next version tries again.
      if (!response.ok && response.status !== 409) console.error(`Saving the app's picture: ${response.status}`)
    })
  }, [id, due, visible])
}

export const appFiles = (id: string): Promise<AppFiles> => fetchJson(paths.files(id), appFilesResponse)

export const publish = (id: string, address: string) =>
  fetchRefusal(paths.publish(id), { method: "POST", body: JSON.stringify({ address } satisfies PublishRequest) })

export const unpublish = (id: string) => fetchRefusal(paths.publish(id), { method: "DELETE" })
