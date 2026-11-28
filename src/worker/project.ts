import { DurableObject } from "cloudflare:workers"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import { createModels, type Models } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import type { ImageContent, TextContent } from "@earendil-works/pi-ai"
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
  type ModelRef,
  type Wake,
} from "@earendil-works/pi-durable"
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite"
import { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { parseClientMessage, type Attachment, type ServerMessage } from "../protocol"
import { appBindings, appDatabase } from "./app/database"
import { credentials } from "./auth"
import { ChatHistory } from "./chat"
import { preview } from "./app/preview"
import { dealLook, directionSection } from "./direction"
import { SYSTEM_PROMPT } from "./prompt"
import { skillsSection, skillTools } from "./skills"
import { AppBuilder } from "./app/build"
import { buildCheck } from "./app/check"
import { saveAttachments } from "./app/images"
import { appTemplate } from "./app/template"
import { builderTools } from "./tools"
import { APP_ROOT, SqliteFs } from "./vfs"

// Set when a conversation is created: existing projects keep the model they started with.
const MODEL = { provider: "openai", modelId: "gpt-6-luna" } satisfies ModelRef
const context = BACKGROUND_CONTEXT
const HEARTBEAT_MS = 60_000

type Agent = { harness: Harness; root: Conversation; models: Models }

export class ProjectDO extends DurableObject<Env> {
  readonly #id: string
  // Pi's storage and the host's tables (files, title) share this database and its queue, so a Pi
  // transaction can't roll their writes back.
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: Promise<SqliteFs>
  readonly #builder: Promise<AppBuilder>
  readonly #title: Promise<{ value: string }>
  #agent: Promise<Agent> | undefined
  #watching: Promise<ConversationWatch> | undefined
  #last: ServerMessage | undefined

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const id = ctx.id.toString()
    this.#id = id
    const db = new DurableObjectSqliteDatabase(ctx.storage)
    this.#db = db
    this.#fs = (async () => {
      const fs = await SqliteFs.open(`project:${id}`, db)
      await fs.seed(appTemplate(dealLook(id).theme))

      return fs
    })()
    this.#builder = this.#fs.then((fs) => AppBuilder.open(fs, db))
    this.#title = (async () => {
      await db.exec("CREATE TABLE IF NOT EXISTS project_title (title TEXT NOT NULL)")
      const row = await db.get<{ title: string }>("SELECT title FROM project_title")

      return { value: row?.title ?? "" }
    })()

    // Woken with browsers still attached (after an eviction): they need the chat again.
    if (ctx.getWebSockets().length > 0) {
      void this.#watchChat().then(
        () => this.#send(this.ctx.getWebSockets()),
        () => this.#closeSockets(),
      )
    }
  }

  #open(): Promise<Agent> {
    this.#agent ??= this.ctx.blockConcurrencyWhile(async () => {
      // Armed before anything can throw, so an object whose open fails is started again.
      const fallback = Date.now() + HEARTBEAT_MS
      const current = await this.ctx.storage.getAlarm()

      if (current === null || current > fallback) await this.ctx.storage.setAlarm(fallback)

      const models = createModels({ credentials: credentials(this.env) })
      models.setProvider(openaiProvider())
      const fs = await this.#fs
      const registry = createRegistry()
      registry.install(
        defineExtension({
          name: "builder",
          tools: [...builderTools(fs, appDatabase(this.env, this.#id)), ...skillTools()],
          hooks: [buildCheck(await this.#builder, fs)],
          sections: [section("preamble", () => SYSTEM_PROMPT, { tag: false }), skillsSection, directionSection(this.#id)],
        }),
      )

      const harness = await Harness.open(
        await SqliteStorage.open(this.#db),
        {
          models,
          registry,
          conversationCreated: (tx, conversation) =>
            configure(tx, conversation.id, { model: MODEL, thinkingLevel: "max", cwd: APP_ROOT }),
          env: () => fs,
          onWake: (wake) => void this.#arm(wake).catch(() => this.ctx.abort("Alarm write failed")),
          onReport: (report) => console.error("harness report", report.kind, report.error),
          settings: { afterFailedRun: "continue" },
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

    const { 0: client, 1: server } = new WebSocketPair()
    // Accepted first, so a socket closing meanwhile doesn't leave the watch without browsers.
    this.ctx.acceptWebSocket(server)

    try {
      await this.#watchChat()
    } catch (error) {
      server.close(1011, "Could not open the chat")
      throw error
    }

    this.#send([server])

    return new Response(null, { status: 101, webSocket: client })
  }

  async files(): Promise<string[]> {
    return (await (await this.#fs).appFiles()).map((file) => file.path)
  }

  /** An image the person attached, as ChatHistory links it (paths.image). */
  async image(entry: number, index: number): Promise<{ mimeType: string; data: string } | undefined> {
    const { root } = await this.#open()
    // SAFETY: entry ids are numbers; one that names no entry finds nothing.
    const id = entry as EntryId
    const page = await root.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, context)
    const content = page.items[0]?.model?.[0]?.content

    return Array.isArray(content) ? content.filter((part) => part.type === "image")[index] : undefined
  }

  async file(path: string): Promise<Uint8Array | undefined> {
    return await (await this.#fs).appFile(path)
  }

  async preview(request: Request, path: string): Promise<Response> {
    return await preview(
      {
        builder: await this.#builder,
        loader: this.env.LOADER,
        name: this.#id,
        env: appBindings(this.ctx, this.#id),
      },
      request,
      path,
    )
  }

  override async webSocketMessage(_socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = data instanceof ArrayBuffer ? undefined : parseClientMessage(data)

    if (message === undefined) return

    await this.#work(async ({ root, models }) => {
      if (message.type === "stop") await root.abort(context)

      if (message.type === "prompt") {
        const title = await this.#title

        // The first line names the project at once; a better name replaces it when it comes.
        if (title.value === "" && message.text.trim() !== "") {
          title.value = titleFrom(message.text)
          await this.#db.run("INSERT INTO project_title (title) VALUES (?)", title.value)
          // Failing leaves the first line as the name.
          void this.#nameProject(models, message.text).catch(console.error)
        }

        await root.submit(
          // Sent mid-run, it joins the run after the current tool round instead of waiting for it,
          // and Stop leaves it for the next run rather than dropping what the person typed.
          {
            type: "input",
            content: await this.#content(message.text, message.images),
            requestId: crypto.randomUUID(),
            whenBusy: "steer",
            onAbort: "keep",
          },
          context,
        )
      }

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

  // What the person said, then what the builder gets of each image they attached. The chat shows
  // only the first part (chat.ts).
  async #content(text: string, attachments: Attachment[]): Promise<string | (TextContent | ImageContent)[]> {
    if (attachments.length === 0) return text

    return [{ type: "text", text }, ...(await saveAttachments(await this.#fs, attachments))]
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
      title: (await this.#title).value,
      chat: await history.state(view, context),
      version: await (await this.#fs).version(),
    }
  }

  async #nameProject(models: Models, prompt: string): Promise<void> {
    const model = models.getModel(MODEL.provider, MODEL.modelId)

    if (model === undefined) throw new Error(`No model ${MODEL.modelId}`)

    const reply = await models.completeSimple(model, {
      systemPrompt: TITLE_PROMPT,
      messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
    })

    const name = reply.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim().replace(/^["']|["'.]$/g, "")

    if (reply.stopReason === "error" || name === "" || name.length > 60) return
    const title = await this.#title
    title.value = name
    await this.#db.run("UPDATE project_title SET title = ?", name)

    if (this.#last !== undefined) {
      this.#last = { ...this.#last, title: name }
      this.#send(this.ctx.getWebSockets())
    }
  }

  #send(sockets: WebSocket[]): void {
    if (this.#last === undefined) return
    const text = JSON.stringify(this.#last)

    for (const socket of sockets) {
      try {
        socket.send(text)
      } catch {
        // Closing: its close event cleans up.
      }
    }
  }

  #closeSockets(): void {
    for (const socket of this.ctx.getWebSockets()) socket.close(1012, "Restarting")
  }
}

const TITLE_PROMPT =
  "Name the app this person wants built, in 2 to 4 plain words, like a project title: \"Morning habit tracker\", \"Bakery website\". Sentence case, no quotes, no full stop. Reply with the name only."

function titleFrom(prompt: string): string {
  const line = prompt.trim().split("\n")[0] ?? ""

  if (line.length <= 48) return line

  return `${line.slice(0, 48).replace(/\s+\S*$/, "")}…`
}
