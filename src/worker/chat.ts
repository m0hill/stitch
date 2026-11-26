import type { Message } from "@earendil-works/pi-ai"
import { LiveDoc, type ConversationView, type LiveState } from "@earendil-works/pi-durable"
import type { ChatItem, ChatState } from "../protocol"

const textOf = (content: Message["content"] & {}) =>
  typeof content === "string"
    ? content
    : content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim()

export function chatState(view: ConversationView): ChatState {
  const live = view.docs[LiveDoc.definition.kind] as LiveState | undefined
  const busy = live?.run !== undefined
  const items: ChatItem[] = []

  for (const entry of view.entries) {
    for (const [index, message] of (entry.model ?? []).entries()) {
      const key = `${entry.id}:${index}`
      if (message.role === "user") items.push({ kind: "user", key, text: textOf(message.content) })
      if (message.role === "assistant") {
        const text = textOf(message.content)
        if (text !== "") items.push({ kind: "builder", key, text })
      }
    }
  }
  const partial = live?.generation?.message
  const streamed = partial === undefined ? "" : textOf(partial.content as Message["content"])
  if (streamed !== "") items.push({ kind: "builder", key: "live", text: streamed })

  const failure = busy ? undefined : live?.runFailure

  return {
    items,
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
