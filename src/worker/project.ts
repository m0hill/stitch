import { DurableObject } from "cloudflare:workers"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth"
import { createModels } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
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
  type ModelRef,
  type Wake,
} from "@earendil-works/pi-durable"
import {
  DurableObjectSqliteDatabase,
  openDurableObjectSqliteStorage,
} from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import type { ClientMessage, ServerMessage } from "../protocol"
import { credentials } from "./auth"
import { chatState } from "./chat"
import { preview } from "./preview"
import { SYSTEM_PROMPT } from "./prompt"
import { builderTools } from "./tools"
import { APP_ROOT, SqliteFs } from "./vfs"

// pi-ai finds its OAuth code (token refresh) through import.meta.url, which a bundled Worker lacks;
// registering the flows statically, as pi's standalone Bun build does, sidesteps that.
registerBunOAuthFlows()

const MODEL = { provider: "openai", modelId: "gpt-6.2-sol" } satisfies ModelRef
const context = BACKGROUND_CONTEXT
const HEARTBEAT_MS = 60_000

type Agent = { harness: Harness; root: Conversation }

export class ProjectDO extends DurableObject<Env> {
  readonly #id: string
  // Host tables share Pi's queue on this storage, so a Pi transaction can't roll their writes back.
  readonly #db: DurableObjectSqliteDatabase
  readonly #fs: Promise<SqliteFs>
  readonly #titles: Promise<void>
  #agent: Promise<Agent> | undefined
  #watching: Promise<ConversationWatch> | undefined
  #lastState = ""

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.#id = ctx.id.toString()
    this.#db = new DurableObjectSqliteDatabase(ctx.storage)
    this.#fs = SqliteFs.open(`project:${this.#id}`, this.#db)
    this.#titles = this.#db.exec("CREATE TABLE IF NOT EXISTS project_title (title TEXT NOT NULL)")
    // Woken with browsers still attached (after an eviction): they need the chat again.
    if (ctx.getWebSockets().length > 0) void this.#watchChat()
  }

  // The agent opens on first need: serving the app's files doesn't.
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
          tools: builderTools(fs, this.env, this.#id),
          sections: [section("preamble", () => SYSTEM_PROMPT, { tag: false })],
        }),
      )

      const harness = await Harness.open(
        await openDurableObjectSqliteStorage(this.ctx.storage),
        {
          models,
          registry,
          conversationCreated: (tx, conversation) =>
            configure(tx, conversation.id, { model: MODEL, thinkingLevel: "medium", cwd: APP_ROOT }),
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

      return { harness, root }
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
    await this.#watchChat()
    server.send(this.#lastState)

    return new Response(null, { status: 101, webSocket: client })
  }

  async files(): Promise<string[]> {
    return (await (await this.#fs).appFiles()).map((file) => file.path)
  }

  async file(path: string): Promise<string | undefined> {
    const data = await (await this.#fs).appFile(path)

    return data === undefined ? undefined : new TextDecoder().decode(data)
  }

  async preview(request: Request, path: string): Promise<Response> {
    return await preview(
      {
        fs: await this.#fs,
        loader: this.env.LOADER,
        name: this.#id,
        env: { DB: this.ctx.exports.AppDatabase({ props: { projectId: this.#id } }) },
      },
      request,
      path,
    )
  }

  override async webSocketMessage(_socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== "string") return
    const message = JSON.parse(data) as ClientMessage

    await this.#work(async ({ root }) => {
      if (message.type === "stop") await root.abort(context)
      if (message.type === "prompt") {
        await this.#titles
        await this.#db.run(
          "INSERT INTO project_title (title) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM project_title)",
          titleFrom(message.text),
        )
        await root.submit(
          // Sent mid-run, it joins the run after the current tool round instead of waiting for it.
          { type: "input", content: message.text, requestId: crypto.randomUUID(), whenBusy: "steer" },
          context,
        )
      }
      // Picks up a run that stopped without an answer, from where it stopped.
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
    await this.#dropSocket()
  }

  override async webSocketError(): Promise<void> {
    await this.#dropSocket()
  }

  async #dropSocket(): Promise<void> {
    if (this.ctx.getWebSockets().length > 0 || this.#watching === undefined) return
    const watching = this.#watching
    this.#watching = undefined
    await (await watching).stop()
  }

  // One watch for every browser, dropped when it ends so the next browser starts another.
  #watchChat(): Promise<ConversationWatch> {
    const watching = (this.#watching ??= (async () => {
      const { root } = await this.#open()
      const watch = await root.watch(context)
      await this.#broadcast(watch.value)
      watch.start(async (call) => {
        if (call.kind === "value") await this.#broadcast(call.value)
      })
      void watch.closed.then(() => {
        if (this.#watching === watching) this.#watching = undefined
      })

      return watch
    })())

    return watching
  }

  // Files change only through the agent's tools, each of which also changes the conversation, so
  // every file change reaches the browsers here.
  async #broadcast(view: ConversationView): Promise<void> {
    await this.#titles
    const title = await this.#db.get<{ title: string }>("SELECT title FROM project_title")
    const message: ServerMessage = {
      type: "state",
      title: title?.title ?? "",
      chat: chatState(view),
      files: await (await this.#fs).state(),
    }
    this.#lastState = JSON.stringify(message)
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(this.#lastState)
      } catch {
        // Closing: its close event cleans up.
      }
    }
  }
}

function titleFrom(prompt: string): string {
  const line = prompt.trim().split("\n")[0] ?? ""
  if (line.length <= 48) return line

  return `${line.slice(0, 48).replace(/\s+\S*$/, "")}…`
}
