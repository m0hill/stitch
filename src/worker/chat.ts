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
} from "@earendil-works/pi-durable"
import type { Context } from "@earendil-works/chord/context"
import type { ImageContent, TextContent, ThinkingContent, ToolCall } from "@earendil-works/pi-ai"
import type { ChatItem, ChatState, Step } from "../protocol"
import { stepOf } from "./steps"

// A message's content as stored or streamed: plain text, or parts (text, images, tool calls, …).
type Content = string | (TextContent | ImageContent | ThinkingContent | ToolCall)[]

const textOf = (content: Content) =>
  Array.isArray(content)
    ? content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim()
    : content

// What the person wrote: their message's first part. Later parts are images and the notes that go
// with them (ProjectDO.#content).
const stepsOf = (content: Content): Step[] =>
  Array.isArray(content)
    ? content.flatMap((part) => {
        const step = part.type === "toolCall" ? stepOf(part.name, part.arguments) : undefined

        return step === undefined ? [] : [step]
      })
    : []

const said = (content: Content) => (Array.isArray(content) ? textOf(content.slice(0, 1)) : content)

const viewDoc = <T extends JsonObject>(view: ConversationView, token: ConversationDocToken<T>): T | undefined =>
  // SAFETY: a view's docs are keyed by kind, and pi-durable keeps each document under its token's kind.
  view.docs[token.definition.kind] as T | undefined

// What each side said, from the first message on. A conversation view holds only its newest entries,
// so the start of a long build would drop out of the chat.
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
    const busy = live?.run !== undefined
    const partial = live?.generation?.message
    const streamed = partial === undefined ? "" : textOf(partial.content)
    const streaming = partial === undefined ? [] : stepsOf(partial.content)
    const failure = busy ? undefined : live?.runFailure
    // Notes sent while the builder works wait here until it can take them in.
    const inbox = viewDoc(view, InboxDoc)

    const queued = (inbox?.items ?? []).flatMap((item): ChatItem[] =>
      item.mode === "write"
        ? []
        : [{ kind: "user", key: `queued:${item.id}`, text: said(item.content), images: 0 }],
    )

    return {
      items: [
        ...this.#items,
        ...(streamed === "" ? [] : [{ kind: "builder", key: "live", text: streamed } satisfies ChatItem]),
        ...(streaming.length === 0 ? [] : [{ kind: "steps", key: "live:steps", steps: streaming } satisfies ChatItem]),
        ...queued,
      ],
      busy,
      retrying: live?.generation?.retry !== undefined,
      ended:
        failure === undefined
          ? undefined
          : failure.reason === "aborted"
            ? { stopped: true }
            : { stopped: false, detail: failure.detail },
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
        const images = Array.isArray(message.content) ? message.content.filter((part) => part.type === "image").length : 0

        this.#items.push({ kind: "user", key: String(entry.id), text: said(message.content), images })
      }

      // A failed attempt is saved before its retry, which then says it all again.
      const failed = message.role === "assistant" && message.stopReason === "error"

      if (AssistantEntry.is(entry) && !failed) {
        const steps = stepsOf(message.content)

        if (text !== "") this.#items.push({ kind: "builder", key: String(entry.id), text })

        if (steps.length > 0) this.#items.push({ kind: "steps", key: `${entry.id}:steps`, steps })
      }
    }
  }
}
