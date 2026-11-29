import {
  AssistantEntry,
  InboxDoc,
  LiveDoc,
  UserEntry,
  type Conversation,
  type ConversationView,
  type EntryId,
  type EntryRecord,
  type ConversationDocToken,
  type JsonObject,
  type LiveState,
} from "@earendil-works/pi-durable"
import type { Context } from "@earendil-works/chord/context"
import type { ImageContent, TextContent, ThinkingContent, ToolCall } from "@earendil-works/pi-ai"
import type { ChatItem, ChatState, Run, Step } from "../protocol"
import { stepOf } from "./tools"

type Content = string | (TextContent | ImageContent | ThinkingContent | ToolCall)[]

const textOf = (content: Content) =>
  Array.isArray(content)
    ? content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim()
    : content

const stepsOf = (content: Content): Step[] =>
  Array.isArray(content)
    ? content.flatMap((part) => {
        const step = part.type === "toolCall" ? stepOf(part.name, part.arguments) : undefined

        return step === undefined ? [] : [step]
      })
    : []

export const userContent = (text: string, attached: (TextContent | ImageContent)[]): string | (TextContent | ImageContent)[] =>
  attached.length === 0 ? text : [{ type: "text", text }, ...attached]

const said = (content: Content) => (Array.isArray(content) ? textOf(content.slice(0, 1)) : content)

export const imagesOf = (content: Content): ImageContent[] =>
  Array.isArray(content) ? content.filter((part) => part.type === "image") : []

export const viewDoc = <T extends JsonObject>(view: ConversationView, token: ConversationDocToken<T>): T | undefined =>
  // SAFETY: pi-durable keys view.docs by each token's definition.kind.
  view.docs[token.definition.kind] as T | undefined

function runOf(live: LiveState | undefined): Run {
  if (live?.run !== undefined) {
    if (live.generation?.retry !== undefined) return { state: "working", activity: { kind: "retrying" } }
    const partial = live.generation?.message
    const step = partial === undefined ? undefined : stepsOf(partial.content).at(-1)

    return { state: "working", activity: step === undefined ? { kind: "thinking" } : { kind: "step", step } }
  }

  const failure = live?.runFailure

  if (failure === undefined) return { state: "idle" }

  return failure.reason === "aborted" ? { state: "stopped" } : { state: "failed", detail: failure.detail }
}

export class ChatHistory {
  readonly #root: Conversation
  readonly #items: ChatItem[] = []
  #last: EntryId | undefined

  constructor(root: Conversation) {
    this.#root = root
  }

  async state(view: ConversationView, context: Context): Promise<ChatState> {
    if (view.before !== undefined && (this.#last === undefined || view.before > this.#last)) {
      let cursor

      do {
        const query = { minEntryId: this.#last, maxEntryId: view.before, order: "ascending" } as const
        const page = await this.#root.entries(query, 200, cursor, context)
        this.#add(page.items)
        cursor = page.next
      } while (cursor !== undefined)
    }

    this.#add(view.entries)
    const live = viewDoc(view, LiveDoc)
    const partial = live?.generation?.message
    const streamed = partial === undefined ? "" : textOf(partial.content)
    const inbox = viewDoc(view, InboxDoc)

    const queued = (inbox?.items ?? []).flatMap((item): ChatItem[] =>
      item.mode === "write"
        ? []
        : [{ kind: "user", key: `queued:${item.id}`, text: said(item.content), images: 0 }],
    )

    return {
      items: [
        ...this.#items,
        ...(streamed === "" ? [] : [{ kind: "builder", key: "live", text: streamed, live: true } satisfies ChatItem]),
        ...queued,
      ],
      run: runOf(live),
    }
  }

  #add(entries: readonly EntryRecord[]): void {
    for (const entry of entries) {
      if (this.#last !== undefined && entry.id <= this.#last) continue
      this.#last = entry.id
      const message = entry.model?.[0]

      if (message === undefined) continue
      const text = textOf(message.content)

      if (UserEntry.is(entry)) {
        this.#items.push({ kind: "user", key: String(entry.id), text: said(message.content), entry: entry.id, images: imagesOf(message.content).length })
      }

      const failed = message.role === "assistant" && message.stopReason === "error"

      if (AssistantEntry.is(entry) && !failed) {
        const steps = stepsOf(message.content)

        if (text !== "") this.#items.push({ kind: "builder", key: String(entry.id), text, live: false })

        if (steps.length > 0) this.#items.push({ kind: "steps", key: `${entry.id}:steps`, steps })
      }
    }
  }
}
