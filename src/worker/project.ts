import { DurableObject } from "cloudflare:workers"
import { compile, str } from "@earendil-works/pi-schema"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import type { Models } from "@earendil-works/pi-ai/models"
import {
  AgentDoc,
  configure,
  ConversationBusy,
  createRegistry,
  defineExtension,
  Harness,
  section,
  type Conversation,
  type ConversationView,
  type ConversationWatch,
  type EntryId,
  type Wake,
} from "@earendil-works/pi-durable"
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite"
import { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { parseClientMessage, parseRoute, settingsFor, SOCKET_DELETED, type AppFiles, type ClientMessage, type ProjectState, type ServerMessage } from "../protocol"
import { AppBuilder } from "./app/build"
import { appDatabase, appRuntime, destroyAppData, type AppRuntime } from "./app/database"
import { APP_LAYOUT, APP_ROOT, contentType, isBinary } from "./app/layout"
import { serveApp } from "./app/preview"
import { appTemplate } from "./app/template"
import { fromBase64, saveAttachments } from "./attachments"
import { credentials } from "./auth"
import { ChatHistory, imagesOf, userContent, viewDoc } from "./chat"
import { buildCheck } from "./check"
import { library } from "./library"
import { LookRequests } from "./look"
import { agentChange, catalogue, defaultSettings, modelRef, providerModels, STREAM } from "./models"
import { SYSTEM_PROMPT } from "./prompt"
import { Published, sites, type PublishResult } from "./publish"
import { skillsSection } from "./skills"
import { Timing } from "./timing"
import { ProjectTitle } from "./title"
import { builderTools } from "./tools"
import { Turns } from "./turns"
import { SqliteFs } from "./vfs"

const context = BACKGROUND_CONTEXT
const projectIds = compile(str())
const HEARTBEAT_MS = 60_000

type Agent = { harness: Harness; root: Conversation; models: Models }

// cold → live (the agent opens on first use) → deleting → deleted. A delete is written down before it starts, so an
// object cut off halfway refuses work and the next delete (or its alarm) finishes it; once done, "deleted" is kept, so
// the project's id never opens again.
type Life =
  | { phase: "cold" }
  | { phase: "live"; agent: Promise<Agent> }
  | { phase: "deleting"; projectId: string; agent?: Promise<Agent> }
  | { phase: "deleted" }

// The chat is watched while sockets are open; its last rendering is kept to send and to merge changes into.
type Watch =
  | { state: "off" }
  | { state: "starting"; ready: Promise<ConversationWatch> }
  | { state: "live"; watch: ConversationWatch; last: ProjectState }

type Ended = Extract<Life, { phase: "deleting" | "deleted" }>

const ENDED_KEY = "ended"

// Workers RPC keeps only an error's message, so callers recognise a deleted project by it.
export const PROJECT_DELETED = "This project was deleted."

type Stores = { fs: SqliteFs; builder: AppBuilder; published: Published; title: ProjectTitle }

type Command = Exclude<ClientMessage, { type: "looked" }>

export class ProjectDO extends DurableObject<Env> {
  readonly #id: string
  // Shared with pi-durable's SqliteStorage queue so Pi transactions cannot roll back host writes.
  readonly #db: DurableObjectSqliteDatabase
  #opened: Promise<Stores> | undefined
  #life: Life = { phase: "cold" }
  #watch: Watch = { state: "off" }
  // Work in flight keeps a heartbeat alarm, so an eviction mid-turn is resumed.
  #working = 0
  readonly #looks = new LookRequests()
  readonly #messages = new Turns()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const id = ctx.id.toString()
    this.#id = id
    const db = new DurableObjectSqliteDatabase(ctx.storage)
    this.#db = db
    void ctx.blockConcurrencyWhile(async () => {
      const ended = await ctx.storage.get<Ended>(ENDED_KEY)

      if (ended !== undefined) this.#life = ended
    })
  }

  #alive(): void {
    if (this.#life.phase === "deleting" || this.#life.phase === "deleted") throw new Error(PROJECT_DELETED)
  }

  // Opened on first use, so a deleted project's id never gets its template written again. A delete still reaches them.
  #stores(): Promise<Stores> {
    if (this.#life.phase === "deleted") throw new Error(PROJECT_DELETED)

    this.#opened ??= (async () => {
      const fs = await SqliteFs.open(`project:${this.#id}`, this.#db)
      await fs.seed(appTemplate())

      await this.#db.exec("CREATE TABLE IF NOT EXISTS thumbnail (id INTEGER PRIMARY KEY CHECK (id = 1), version TEXT NOT NULL)")

      return {
        fs,
        builder: await AppBuilder.open(fs, this.#db, "development"),
        published: await Published.open(this.#id, this.#db, fs, this.env),
        title: await ProjectTitle.open(this.#db),
      }
    })()
    const opened = this.#opened
    opened.catch(() => {
      if (this.#opened === opened) this.#opened = undefined
    })

    return opened
  }

  #open(): Promise<Agent> {
    this.#alive()

    if (this.#life.phase === "live") return this.#life.agent

    const agent = this.ctx.blockConcurrencyWhile(async () => {
      const fallback = Date.now() + HEARTBEAT_MS
      const current = await this.ctx.storage.getAlarm()

      if (current === null || current > fallback) await this.ctx.storage.setAlarm(fallback)

      const models = providerModels(credentials(this.env))
      const fs = (await this.#stores()).fs
      const registry = createRegistry()
      registry.install(
        defineExtension({
          name: "builder",
          tools: builderTools(
            fs,
            appDatabase(this.env, this.#id, "preview"),
            async (request) => this.#serve(request, new URL(request.url).pathname, "try"),
            (page, device) => this.#looks.ask((message) => broadcast(this.ctx.getWebSockets(), message), page, device),
          ),
          hooks: [buildCheck((await this.#stores()).builder, fs, this.env.LOADER)],
          sections: [section("preamble", () => SYSTEM_PROMPT, { tag: false }), skillsSection],
        }),
      )

      const harness = await Harness.open(
        await SqliteStorage.open(this.#db),
        {
          models,
          registry,
          conversationCreated: (tx, conversation) =>
            configure(tx, conversation.id, { ...agentChange(defaultSettings(this.env)), cwd: APP_ROOT }),
          env: () => fs,
          onWake: (wake) => void this.#arm(wake).catch(() => this.ctx.abort("Alarm write failed")),
          onReport: (report) => console.error("harness report", report.kind, report.error),
          settings: {
            afterFailedRun: "continue",
            stream: STREAM,
          },
        },
        context,
      )

      // Abort the DO when the harness closes unexpectedly so Cloudflare spins up a fresh instance on the next request.
      void harness.closed.then(() => {
        if (this.#life.phase === "live") this.ctx.abort("Harness closed")
      })
      const root = await harness.root(context)
      await this.#arm(harness.wake())
      harness.resume()

      return { harness, root, models }
    })

    // A failed open resets the object (blockConcurrencyWhile), so "live" never holds a rejected agent for long.
    this.#life = { phase: "live", agent }

    return agent
  }

  override async alarm(): Promise<void> {
    if (this.#life.phase === "deleting") return await this.destroy(this.#life.projectId)

    if (this.#life.phase === "deleted") return
    await this.#work(async ({ harness }) => harness.resume())
  }

  async #work(action: (agent: Agent) => Promise<void>): Promise<void> {
    const agent = await this.#open()
    this.#follow()
    this.#working += 1

    try {
      await this.#arm(agent.harness.wake())
      await action(agent)
    } finally {
      this.#working -= 1
      await this.#arm(agent.harness.wake())
    }
  }

  // Sets the alarm while the project lives (#open only sets a first fallback).
  async #arm(wake: Wake): Promise<void> {
    if (this.#life.phase !== "live") return
    const heartbeat = wake.active || this.#working > 0 ? Date.now() + HEARTBEAT_MS : undefined

    const at =
      heartbeat === undefined || wake.at === undefined
        ? (heartbeat ?? wake.at)
        : Math.min(heartbeat, wake.at)

    if (at === undefined) await this.ctx.storage.deleteAlarm()
    else await this.ctx.storage.setAlarm(at)
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 })
    }

    const route = parseRoute(new URL(request.url))

    if (route?.kind !== "socket") return new Response("Not a project's socket", { status: 400 })
    const { 0: client, 1: server } = new WebSocketPair()

    if (this.#life.phase === "deleting" || this.#life.phase === "deleted") {
      server.accept()
      server.close(SOCKET_DELETED.code, SOCKET_DELETED.reason)

      return new Response(null, { status: 101, webSocket: client })
    }

    this.ctx.acceptWebSocket(server)
    // Durable Objects cannot read their own name after hibernation, so store the URL project id on the socket.
    server.serializeAttachment(route.id)

    try {
      await this.#watchChat()
    } catch (error) {
      server.close(1011, "Could not open the chat")
      throw error
    }

    this.#send([server])

    return new Response(null, { status: 101, webSocket: client })
  }

  async files(): Promise<AppFiles> {
    this.#alive()
    const decoder = new TextDecoder()

    return {
      main: APP_LAYOUT.main,
      files: (await (await this.#stores()).fs.appContents()).map(({ path, data }) =>
        isBinary(path)
          ? { path, kind: contentType(path).startsWith("image/") ? "image" : "binary" }
          : { path, kind: "text", text: decoder.decode(data) },
      ),
    }
  }

  /** Keeps the builder page's picture of the app for the home page, if it shows the current files and the app is listed. */
  async thumbnail(projectId: string, version: string, data: ArrayBuffer): Promise<boolean> {
    this.#alive()
    const { fs } = await this.#stores()

    if (version !== (await fs.version()) || !(await library(this.env).setThumbnail(projectId, version, data))) return false
    await this.#db.run("INSERT INTO thumbnail (id, version) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version", version)
    this.#update({ thumbnail: version })

    return true
  }

  async image(entry: number, index: number): Promise<Response> {
    const { root } = await this.#open()
    // SAFETY: entry ids are numbers; an unknown number simply yields no matching entry.
    const id = entry as EntryId
    const page = await root.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, context)
    const content = page.items[0]?.model?.[0]?.content
    const image = content === undefined ? undefined : imagesOf(content)[index]

    if (image === undefined) return new Response("Not found", { status: 404 })

    return new Response(fromBase64(image.data), {
      headers: { "Content-Type": image.mimeType, "Cache-Control": "private, max-age=31536000, immutable" },
    })
  }

  async file(path: string): Promise<Response> {
    this.#alive()
    const data = isBinary(path) ? await (await this.#stores()).fs.appFile(path) : undefined

    return data === undefined ? new Response("Not found", { status: 404 }) : new Response(data, { headers: { "Content-Type": contentType(path) } })
  }

  async preview(request: Request, path: string): Promise<Response> {
    this.#alive()
    const timing = new Timing()
    const response = await this.#serve(request, path, "preview")
    timing.step("project")

    return timing.apply(response)
  }

  async publish(address: string): Promise<PublishResult> {
    this.#alive()
    const result = await (await this.#stores()).published.publish(address)
    await this.#sendPublished()

    return result
  }

  async unpublish(): Promise<void> {
    this.#alive()
    await (await this.#stores()).published.unpublish()
    await this.#sendPublished()
  }

  // Each step may already have run, when a cut-off delete is finished.
  async destroy(projectId: string): Promise<void> {
    if (this.#life.phase === "deleted") return
    const agent = this.#life.phase === "live" || this.#life.phase === "deleting" ? this.#life.agent : undefined
    this.#life = { phase: "deleting", projectId, agent }
    await this.ctx.storage.put(ENDED_KEY, { phase: "deleting", projectId } satisfies Ended)
    // An alarm finishes the delete if this one is cut off.
    await this.ctx.storage.setAlarm(Date.now() + HEARTBEAT_MS)

    for (const socket of this.ctx.getWebSockets()) socket.close(SOCKET_DELETED.code, SOCKET_DELETED.reason)
    const opened = await agent?.catch(() => undefined)

    if (opened !== undefined) {
      // Its storage is deleted below either way; a retry must not stop at a harness that can't close.
      await opened.root
        .abort(context)
        .then(() => opened.harness.close(context))
        .catch(console.error)
      this.#life = { phase: "deleting", projectId }
    }

    try {
      await (await this.#stores()).published.unpublish()
      await destroyAppData(this.env, this.#id)
      await library(this.env).remove(projectId)
    } catch (error) {
      // The delete is written down and its alarm retries these, so the project counts as deleted already.
      console.error(error)

      return
    }

    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    this.#opened = undefined
    await this.ctx.storage.put(ENDED_KEY, { phase: "deleted" } satisfies Ended)
    this.#life = { phase: "deleted" }
  }

  async #serve(request: Request, path: string, runtime: Exclude<AppRuntime, "site">): Promise<Response> {
    const build = await (await this.#stores()).builder.build()

    return await serveApp({ build, loader: this.env.LOADER, ...appRuntime(this.ctx, this.#id, runtime) }, request, path)
  }

  async #sendPublished(): Promise<void> {
    this.#update({ published: await (await this.#stores()).published.state() })
  }

  #update(change: Partial<ProjectState>): void {
    if (this.#watch.state !== "live") return this.#follow()
    this.#watch.last = { ...this.#watch.last, ...change }
    this.#send(this.ctx.getWebSockets())
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = data instanceof ArrayBuffer ? undefined : parseClientMessage(data)
    const project: unknown = socket.deserializeAttachment()

    if (message === undefined || !projectIds.check(project)) return

    if (this.#life.phase === "deleting" || this.#life.phase === "deleted") return socket.close(SOCKET_DELETED.code, SOCKET_DELETED.reason)

    if (message.type === "looked") return this.#looks.answer(message.id, message.looked)
    await this.#messages.take(() => this.#handle(message, project))
  }

  async #handle(message: Command, project: string): Promise<void> {
    await this.#work(async ({ root, models }) => {
      switch (message.type) {
        case "stop":
          await root.abort(context)
          break
        case "prompt": {
          const title = (await this.#stores()).title

          const touch = async () => {
            // A delete may have started while this prompt waited its turn.
            this.#alive()
            await library(this.env).touch(project, title.value)
          }

          const { naming } = await title.nameFrom(message.text, models, modelRef(defaultSettings(this.env).model), async () => {
            this.#update({ title: title.value })
            await touch()
          })

          if (naming !== undefined) this.ctx.waitUntil(naming)
          await touch()

          await root.submit(
            {
              type: "input",
              content: userContent(message.text, await saveAttachments((await this.#stores()).fs, message.images)),
              requestId: crypto.randomUUID(),
              whenBusy: "steer",
              onAbort: "keep",
            },
            context,
          )
          break
        }

        case "settings":
          await root.configure(agentChange(settingsFor(catalogue(this.env), message.settings)), context)
          break
        case "continue":
          try {
            await root.submit({ type: "continue" }, context)
          } catch (error) {
            if (!(error instanceof ConversationBusy)) throw error
          }

          break
      }
    })
  }

  override async webSocketClose(socket: WebSocket): Promise<void> {
    socket.close()
    await this.#dropSocket(socket)
  }

  override async webSocketError(socket: WebSocket): Promise<void> {
    await this.#dropSocket(socket)
  }

  async #dropSocket(closing: WebSocket): Promise<void> {
    // getWebSockets() can still include the closing socket while its close handler runs.
    const open = this.ctx.getWebSockets().filter((socket) => socket !== closing)
    const watch = this.#watch

    if (open.length > 0 || watch.state === "off") return
    this.#watch = { state: "off" }

    // A starting watch sees it was replaced and stops itself.
    if (watch.state === "live") await watch.watch.stop()
  }

  #follow(): void {
    if (this.#watch.state !== "off" || this.ctx.getWebSockets().length === 0) return
    void this.#watchChat().then(
      () => this.#send(this.ctx.getWebSockets()),
      () => this.#closeSockets(),
    )
  }

  // Resolves once the chat's first rendering is kept. Only the current watch replaces it, so one being stopped
  // can't bring back an old rendering.
  #watchChat(): Promise<ConversationWatch> {
    if (this.#watch.state === "live") return Promise.resolve(this.#watch.watch)

    if (this.#watch.state === "starting") return this.#watch.ready

    // Compared by identity below, to tell whether this start is still the current one.
    let ready!: Promise<ConversationWatch>
    ready = (async () => {
      const { root } = await this.#open()
      const watch = await root.watch(context)
      const history = new ChatHistory(root)
      let first

      try {
        first = await this.#render(history, watch.value)
      } catch (error) {
        await watch.stop()
        throw error
      }

      if (this.#watch.state !== "starting" || this.#watch.ready !== ready) {
        await watch.stop()

        return watch
      }

      this.#watch = { state: "live", watch, last: first }
      watch.start(async (call) => {
        if (call.kind !== "value") return
        const last = await this.#render(history, call.value)

        if (this.#watch.state === "live" && this.#watch.watch === watch) {
          this.#watch.last = last
          this.#send(this.ctx.getWebSockets())
        }
      })
      void watch.closed.then(() => {
        if (this.#watch.state !== "live" || this.#watch.watch !== watch) return
        this.#watch = { state: "off" }

        if (this.#life.phase === "live") this.#closeSockets()
      })

      return watch
    })()

    this.#watch = { state: "starting", ready }
    ready.catch(() => {
      if (this.#watch.state === "starting" && this.#watch.ready === ready) this.#watch = { state: "off" }
    })

    return ready
  }

  async #render(history: ChatHistory, view: ConversationView): Promise<ProjectState> {
    const agent = viewDoc(view, AgentDoc)

    return {
      type: "state",
      title: (await this.#stores()).title.value,
      settings: settingsFor(catalogue(this.env), { model: agent?.model?.modelId, thinking: agent?.thinkingLevel }),
      chat: await history.state(view, context),
      version: await (await this.#stores()).fs.version(),
      sites: sites(this.env),
      published: await (await this.#stores()).published.state(),
      thumbnail: (await this.#db.get<{ version: string }>("SELECT version FROM thumbnail"))?.version,
    }
  }

  #send(sockets: WebSocket[]): void {
    if (this.#watch.state === "live") broadcast(sockets, this.#watch.last)
  }

  #closeSockets(): void {
    for (const socket of this.ctx.getWebSockets()) socket.close(1012, "Restarting")
  }
}

function broadcast(sockets: WebSocket[], message: ServerMessage): number {
  const text = JSON.stringify(message)
  let sent = 0

  for (const socket of sockets) {
    try {
      socket.send(text)
      sent += 1
    } catch {
      // Closing sockets clean up in webSocketClose.
    }
  }

  return sent
}
