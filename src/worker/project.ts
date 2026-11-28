import { DurableObject } from "cloudflare:workers"
import { compile, str } from "@earendil-works/pi-schema"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import type { Models } from "@earendil-works/pi-ai/models"
import {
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
import { contentType, isBinary } from "./app/layout"
import { parseClientMessage, parseRoute, settingsFor, type ClientMessage, type ProjectState, type AppFileText, type LookDevice, type Looked, type ServerMessage, LOOK } from "../protocol"
import { appDatabase, appRuntime, destroyAppData, type AppRuntime } from "./app/database"
import { credentials } from "./auth"
import { library } from "./library"
import { ChatHistory, imagesOf, userContent } from "./chat"
import { serveApp } from "./app/preview"
import { Published, sites, type PublishResult } from "./publish"
import { SYSTEM_PROMPT } from "./prompt"
import { skillsSection } from "./skills"
import { AppBuilder, type Build } from "./app/build"
import { buildCheck } from "./check"
import { fromBase64, saveAttachments } from "./app/images"
import { appTemplate } from "./app/template"
import { agentChange, catalogue, defaultSettings, modelRef, providerModels, settingsOf, STREAM } from "./models"
import { ProjectTitle } from "./title"
import { builderTools } from "./tools"
import { Timing } from "./timing"
import { Turns } from "./turns"
import { APP_ROOT, SqliteFs } from "./vfs"

const context = BACKGROUND_CONTEXT

// What fetch() keeps with each socket.
const projectIds = compile(str())

const HEARTBEAT_MS = 60_000

const NOBODY_LOOKING = "No one has this app open in Stitch right now, so there's no browser to look with. Carry on without looking."
const NO_ANSWER = "The browser didn't answer in time. Carry on without looking."

type Agent = { harness: Harness; root: Conversation; models: Models }

export class ProjectDO extends DurableObject<Env> {
  readonly #id: string
  // Pi's storage and the host's tables (files, title) share this database and its queue, so a Pi
  // transaction can't roll their writes back.
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: Promise<SqliteFs>
  readonly #builder: Promise<AppBuilder>
  readonly #title: Promise<ProjectTitle>
  readonly #published: Promise<Published>
  #agent: Promise<Agent> | undefined
  #watching: Promise<ConversationWatch> | undefined
  #last: ProjectState | undefined
  // Looks the builder waits on, by request id.
  readonly #looks = new Map<string, (looked: Looked) => void>()
  // Messages are handled in the order they came: a new project's settings go before its first prompt.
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
      // Armed before anything can throw, so an object whose open fails is started again.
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
            (page, device) => this.#look(page, device),
          ),
          hooks: [buildCheck(await this.#builder, fs)],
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

      // A harness that fails closes itself; starting the object again opens a new one.
      void harness.closed.then(() => this.ctx.abort("Harness closed"))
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

  // Wraps every call that can start work. The heartbeat goes up first (an early alarm is harmless,
  // a missing one strands the work) and follows the harness after, since `onWake` reports only
  // changes and a call that started nothing changes nothing.
  async #work(action: (agent: Agent) => Promise<void>): Promise<void> {
    const agent = await this.#open()
    this.#follow()
    await this.#arm({ ...agent.harness.wake(), active: true })

    try {
      await action(agent)
    } finally {
      await this.#arm(agent.harness.wake())
    }
  }

  async #arm(wake: Wake): Promise<void> {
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
    // Accepted first, so a socket closing meanwhile doesn't leave the watch without browsers.
    this.ctx.acceptWebSocket(server)
    // The project's id (this object's name, which it can't read itself), kept with the socket so it
    // outlasts the object sleeping: the library lists the app by it.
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

  /** The app's files for the code view: each text file with its text, the rest (pictures, fonts) by path alone. */
  async files(): Promise<AppFileText[]> {
    const decoder = new TextDecoder()

    return (await (await this.#fs).appContents()).map(({ path, data }) => ({ path, text: isBinary(path) ? null : decoder.decode(data) }))
  }

  /** An image the person attached, as ChatHistory links it (paths.image). */
  async image(entry: number, index: number): Promise<Response> {
    const { root } = await this.#open()
    // SAFETY: entry ids are numbers; one that names no entry finds nothing.
    const id = entry as EntryId
    const page = await root.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, context)
    const content = page.items[0]?.model?.[0]?.content
    const image = content === undefined ? undefined : imagesOf(content)[index]

    if (image === undefined) return new Response("Not found", { status: 404 })

    return new Response(fromBase64(image.data), {
      // An entry never changes, so neither does its image.
      headers: { "Content-Type": image.mimeType, "Cache-Control": "private, max-age=31536000, immutable" },
    })
  }

  /** A file of the app that isn't text, for the code view (paths.file). */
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

  /** MIGRATION: the copy published before sites kept their own build (SiteDO's #moveFrom). */
  async movePublished(): Promise<Build | undefined> {
    return await (await this.#published).movePublished()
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

  /**
   * Deletes the app, `projectId` being its id in the library: stops its run, frees its address,
   * and wipes its data, its library entry and everything here.
   */
  async destroy(projectId: string): Promise<void> {
    const agent = await this.#agent

    if (agent !== undefined) await agent.root.abort(context)
    await (await this.#published).unpublish()
    await destroyAppData(this.env, this.#id)
    await library(this.env).remove(projectId)

    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "Deleted")
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  async #serve(request: Request, path: string, runtime: Exclude<AppRuntime, "site">): Promise<Response> {
    const build = await (await this.#builder).build()

    return await serveApp({ build, loader: this.env.LOADER, ...appRuntime(this.ctx, this.#id, runtime) }, request, path)
  }

  // Publishing doesn't change the conversation, so it reaches the browsers here.
  async #sendPublished(): Promise<void> {
    this.#update({ published: await (await this.#published).state() })
  }

  // For what changes outside the conversation, which the watch doesn't see.
  #update(change: Partial<ProjectState>): void {
    if (this.#last === undefined) return this.#follow()
    this.#last = { ...this.#last, ...change }
    this.#send(this.ctx.getWebSockets())
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = data instanceof ArrayBuffer ? undefined : parseClientMessage(data)
    const project: unknown = socket.deserializeAttachment()

    if (message === undefined || !projectIds.check(project)) return

    // Answers a look the builder is waiting on mid-run, so it can't queue behind that run's messages.
    if (message.type === "looked") return this.#looks.get(message.id)?.(message.looked)
    await this.#messages.take(() => this.#handle(message, project))
  }

  async #handle(message: ClientMessage, project: string): Promise<void> {
    await this.#work(async ({ root, models }) => {
      if (message.type === "stop") await root.abort(context)

      if (message.type === "prompt") {
        const title = await this.#title
        const list = library(this.env)
        // Named by the default model, not the project's: a title is a small job.
        await title.nameFrom(message.text, models, modelRef(defaultSettings(this.env).model), () => {
          this.#update({ title: title.value })
          void list.touch(project, title.value)
        })
        await list.touch(project, title.value)

        await root.submit(
          // Sent mid-run, it joins the run after the current tool round instead of waiting for it,
          // and Stop leaves it for the next run rather than dropping what the person typed.
          {
            type: "input",
            content: userContent(message.text, await saveAttachments(await this.#fs, message.images)),
            requestId: crypto.randomUUID(),
            whenBusy: "steer",
            onAbort: "keep",
          },
          context,
        )
      }

      if (message.type === "settings") await root.configure(agentChange(settingsFor(catalogue(this.env), message.settings)), context)

      if (message.type === "continue") {
        try {
          await root.submit({ type: "continue" }, context)
        } catch (error) {
          // Busy: a run is already going, which is what the click asked for.
          if (!(error instanceof ConversationBusy)) throw error
        }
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

  // The closing socket can still be listed while its close event runs.
  async #dropSocket(closing: WebSocket): Promise<void> {
    const open = this.ctx.getWebSockets().filter((socket) => socket !== closing)

    if (open.length > 0 || this.#watching === undefined) return
    const watching = this.#watching
    this.#watching = undefined
    await (await watching).stop()
  }

  // A project woken with browsers still attached (after sleeping) catches them up only once it has
  // something to tell them, rather than opening the agent for every request from the app.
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
        // Browsers still here would wait forever; reconnecting starts a new watch.
        this.#closeSockets()
      })

      return watch
    })())

    watching.catch(() => {
      if (this.#watching === watching) this.#watching = undefined
    })

    return watching
  }

  // Files change only through the agent's tools, each of which also changes the conversation, so
  // every file change reaches the browsers here.
  async #render(history: ChatHistory, view: ConversationView): Promise<void> {
    this.#last = {
      type: "state",
      title: (await this.#title).value,
      settings: settingsOf(view, catalogue(this.env)),
      chat: await history.state(view, context),
      version: await (await this.#fs).version(),
      sites: sites(this.env),
      published: await (await this.#published).state(),
    }
  }

  // Has the person's open builder pages look at the app (lib/look.ts): a browser is what draws it.
  // The first picture counts; with no page open, or none drawing it, the builder carries on without.
  async #look(page: string, device: LookDevice): Promise<Looked> {
    const id = crypto.randomUUID()
    const asked = broadcast(this.ctx.getWebSockets(), { type: "look", id, page, device })

    if (asked === 0) return { errors: [], problem: NOBODY_LOOKING }
    let timer: ReturnType<typeof setTimeout> | undefined

    // Without a picture from any page, what every page that answered said.
    const looked = new Promise<Looked>((resolve) => {
      const unanswered: Looked[] = []

      this.#looks.set(id, (answer) => {
        if ("image" in answer) return resolve(answer)
        unanswered.push(answer)

        if (unanswered.length === asked) resolve(combined(unanswered))
      })

      timer = setTimeout(() => resolve(unanswered.length === 0 ? { errors: [], problem: NO_ANSWER } : combined(unanswered)), LOOK.answerMs)
    })

    try {
      return await looked
    } finally {
      clearTimeout(timer)
      this.#looks.delete(id)
    }
  }

  #send(sockets: WebSocket[]): void {
    if (this.#last !== undefined) broadcast(sockets, this.#last)
  }

  #closeSockets(): void {
    for (const socket of this.ctx.getWebSockets()) socket.close(1012, "Restarting")
  }
}

/** Sends `message` to every socket that's still open; how many that was. */
function broadcast(sockets: WebSocket[], message: ServerMessage): number {
  const text = JSON.stringify(message)
  let sent = 0

  for (const socket of sockets) {
    try {
      socket.send(text)
      sent += 1
    } catch {
      // Closing: its close event cleans up.
    }
  }

  return sent
}

function combined(answers: Looked[]): Looked {
  const problems = new Set(answers.flatMap((answer) => ("problem" in answer ? [answer.problem] : [])))

  return { errors: answers.flatMap(({ errors }) => errors).slice(0, LOOK.errors), problem: [...problems].join(" ") }
}
