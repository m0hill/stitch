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

type Command = Exclude<ClientMessage, { type: "looked" }>

export class ProjectDO extends DurableObject<Env> {
  readonly #id: string
  // Shared with pi-durable's SqliteStorage queue so Pi transactions cannot roll back host writes.
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: Promise<SqliteFs>
  readonly #builder: Promise<AppBuilder>
  readonly #title: Promise<ProjectTitle>
  readonly #published: Promise<Published>
  #agent: Promise<Agent> | undefined
  #watching: Promise<ConversationWatch> | undefined
  #last: ProjectState | undefined
  #destroying = false
  readonly #looks = new LookRequests()
  readonly #messages = new Turns()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const id = ctx.id.toString()
    this.#id = id
    const db = new DurableObjectSqliteDatabase(ctx.storage)
    this.#db = db
    this.#fs = (async () => {
      const fs = await SqliteFs.open(`project:${id}`, db)
      await fs.seed(appTemplate())

      return fs
    })()
    this.#builder = this.#fs.then((fs) => AppBuilder.open(fs, db, "development"))
    this.#published = this.#fs.then((fs) => Published.open(id, db, fs, env))
    this.#title = ProjectTitle.open(db)
  }

  #open(): Promise<Agent> {
    this.#agent ??= this.ctx.blockConcurrencyWhile(async () => {
      const fallback = Date.now() + HEARTBEAT_MS
      const current = await this.ctx.storage.getAlarm()

      if (current === null || current > fallback) await this.ctx.storage.setAlarm(fallback)

      const models = providerModels(credentials(this.env))
      const fs = await this.#fs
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
          hooks: [buildCheck(await this.#builder, fs, this.env.LOADER)],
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
          onWake: (wake) => {
            if (!this.#destroying) void this.#arm(wake).catch(() => this.ctx.abort("Alarm write failed"))
          },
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
        if (!this.#destroying) this.ctx.abort("Harness closed")
      })
      const root = await harness.root(context)
      await this.#arm(harness.wake())
      harness.resume()

      return { harness, root, models }
    })

    return this.#agent
  }

  override async alarm(): Promise<void> {
    await this.#work(async ({ harness }) => harness.resume())
  }

  async #work(action: (agent: Agent) => Promise<void>): Promise<void> {
    const agent = await this.#open()
    this.#follow()
    await this.#arm({ ...agent.harness.wake(), active: true })

    try {
      await action(agent)
    } finally {
      if (!this.#destroying) await this.#arm(agent.harness.wake())
    }
  }

  async #arm(wake: Wake): Promise<void> {
    if (this.#destroying) return
    const heartbeat = wake.active ? Date.now() + HEARTBEAT_MS : undefined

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
    const decoder = new TextDecoder()

    return {
      main: APP_LAYOUT.main,
      files: (await (await this.#fs).appContents()).map(({ path, data }) =>
        isBinary(path)
          ? { path, kind: contentType(path).startsWith("image/") ? "image" : "binary" }
          : { path, kind: "text", text: decoder.decode(data) },
      ),
    }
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
    const data = isBinary(path) ? await (await this.#fs).appFile(path) : undefined

    return data === undefined ? new Response("Not found", { status: 404 }) : new Response(data, { headers: { "Content-Type": contentType(path) } })
  }

  async preview(request: Request, path: string): Promise<Response> {
    const timing = new Timing()
    const response = await this.#serve(request, path, "preview")
    timing.step("project")

    return timing.apply(response)
  }

  async publish(address: string): Promise<PublishResult> {
    const result = await (await this.#published).publish(address)
    await this.#sendPublished()

    return result
  }

  async unpublish(): Promise<void> {
    await (await this.#published).unpublish()
    await this.#sendPublished()
  }

  async destroy(projectId: string): Promise<void> {
    this.#destroying = true

    for (const socket of this.ctx.getWebSockets()) socket.close(SOCKET_DELETED.code, SOCKET_DELETED.reason)
    const agent = await this.#agent

    if (agent !== undefined) {
      await agent.root.abort(context)
      await agent.harness.close(context)
    }

    await (await this.#published).unpublish()
    await destroyAppData(this.env, this.#id)
    await library(this.env).remove(projectId)
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  async #serve(request: Request, path: string, runtime: Exclude<AppRuntime, "site">): Promise<Response> {
    const build = await (await this.#builder).build()

    return await serveApp({ build, loader: this.env.LOADER, ...appRuntime(this.ctx, this.#id, runtime) }, request, path)
  }

  async #sendPublished(): Promise<void> {
    this.#update({ published: await (await this.#published).state() })
  }

  #update(change: Partial<ProjectState>): void {
    if (this.#last === undefined) return this.#follow()
    this.#last = { ...this.#last, ...change }
    this.#send(this.ctx.getWebSockets())
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = data instanceof ArrayBuffer ? undefined : parseClientMessage(data)
    const project: unknown = socket.deserializeAttachment()

    if (message === undefined || !projectIds.check(project)) return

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
          const title = await this.#title
          const touch = () => library(this.env).touch(project, title.value)

          const { naming } = await title.nameFrom(message.text, models, modelRef(defaultSettings(this.env).model), async () => {
            this.#update({ title: title.value })
            await touch()
          })

          if (naming !== undefined) this.ctx.waitUntil(naming)
          await touch()

          await root.submit(
            {
              type: "input",
              content: userContent(message.text, await saveAttachments(await this.#fs, message.images)),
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

    if (open.length > 0 || this.#watching === undefined) return
    const watching = this.#watching
    this.#watching = undefined
    this.#last = undefined
    await (await watching).stop()
  }

  #follow(): void {
    if (this.#watching !== undefined || this.ctx.getWebSockets().length === 0) return
    void this.#watchChat().then(
      () => this.#send(this.ctx.getWebSockets()),
      () => this.#closeSockets(),
    )
  }

  #watchChat(): Promise<ConversationWatch> {
    const watching = (this.#watching ??= (async () => {
      const { root } = await this.#open()
      const watch = await root.watch(context)
      const history = new ChatHistory(root)

      try {
        await this.#render(history, watch.value)
      } catch (error) {
        await watch.stop()
        throw error
      }

      watch.start(async (call) => {
        if (call.kind === "value") {
          await this.#render(history, call.value)
          this.#send(this.ctx.getWebSockets())
        }
      })
      void watch.closed.then(() => {
        if (this.#watching !== watching) return
        this.#watching = undefined
        this.#last = undefined

        if (!this.#destroying) this.#closeSockets()
      })

      return watch
    })())

    watching.catch(() => {
      if (this.#watching === watching) this.#watching = undefined
    })

    return watching
  }

  async #render(history: ChatHistory, view: ConversationView): Promise<void> {
    const agent = viewDoc(view, AgentDoc)

    this.#last = {
      type: "state",
      title: (await this.#title).value,
      settings: settingsFor(catalogue(this.env), { model: agent?.model?.modelId, thinking: agent?.thinkingLevel }),
      chat: await history.state(view, context),
      version: await (await this.#fs).version(),
      sites: sites(this.env),
      published: await (await this.#published).state(),
    }
  }

  #send(sockets: WebSocket[]): void {
    if (this.#last !== undefined) broadcast(sockets, this.#last)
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
