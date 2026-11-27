import { Markdown } from "@pierre/words/react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { paths, type ChatItem, type ChatState } from "../protocol"
import { Composer, EMPTY_DRAFT, type Draft } from "./Composer"
import { buttonClass } from "./ui"

// What the builder is up to, in words for someone who doesn't care which file it touched.
const DOING = [
  "Stitching",
  "Tinkering",
  "Doing magic",
  "Sketching",
  "Weaving",
  "Measuring twice",
  "Threading the needle",
  "Polishing",
  "Noodling",
  "Arranging the pixels",
  "Hemming the edges",
  "Brewing",
  "Untangling",
  "Fiddling",
  "Sprinkling details",
  "Patching",
  "Ironing out wrinkles",
  "Pinning it together",
  "Conjuring",
  "Daydreaming",
]

function Working({ retrying }: { retrying: boolean }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * DOING.length))

  useEffect(() => {
    const timer = setInterval(() => setIndex((current) => (current + 1) % DOING.length), 2400)

    return () => clearInterval(timer)
  }, [])

  return (
    <p className="flex items-center gap-2.5 text-ink-text">
      <span className="size-2 shrink-0 animate-pulse rounded-full bg-ink" />
      <span key={retrying ? "retrying" : index} className="writing-dots animate-rise font-medium">
        {retrying ? "Lost the thread, trying again" : DOING[index]}
      </span>
    </p>
  )
}

type Turn = { speaker: "you"; item: ChatItem } | { speaker: "builder"; key: string; items: ChatItem[] }

function turns(items: ChatItem[]): Turn[] {
  const result: Turn[] = []

  for (const item of items) {
    const last = result.at(-1)

    if (item.kind === "user") result.push({ speaker: "you", item })
    else if (last?.speaker === "builder") last.items.push(item)
    else result.push({ speaker: "builder", key: item.key, items: [item] })
  }

  return result
}

function BuilderTurn({ items, children }: { items: ChatItem[]; children?: ReactNode }) {
  return (
    <div className="voice-text flex min-w-0 animate-rise flex-col gap-2">
      <p className="voice text-lg leading-none text-ink-text">Builder</p>
      {items.map((item) => (
        <Markdown key={item.key} className="reply" isAnimating={item.key === "live"}>
          {item.text}
        </Markdown>
      ))}
      {children}
    </div>
  )
}

const SUGGESTIONS = ["Make it more playful", "Add a dark mode", "Make it nicer on phones"]

type Props = {
  projectId: string
  chat: ChatState
  connected: boolean
  onPrompt: (draft: Draft) => void
  onStop: () => void
  onContinue: () => void
}

export function Chat({ projectId, chat, connected, onPrompt, onStop, onContinue }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [draft, setDraft] = useState(EMPTY_DRAFT)

  useEffect(() => {
    const element = scroller.current

    if (element !== null && pinned.current) element.scrollTop = element.scrollHeight
  }, [chat])

  const all = turns(chat.items)
  const last = all.at(-1)
  const working = chat.busy && <Working retrying={chat.retrying} />
  const empty = chat.items.length === 0 && !chat.busy
  const done = !chat.busy && chat.ended === undefined && chat.items.at(-1)?.kind === "builder"

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scroller}
        onScroll={(event) => {
          const element = event.currentTarget
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
        }}
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-4 sm:px-6"
      >
        {empty ? (
          <div className="grid h-full place-items-center text-center">
            <p className="text-xl text-muted">
              {connected ? "Say what you'd like to build." : <span className="label writing-dots">Connecting</span>}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-4 text-[16px] leading-relaxed">
            {all.map((turn) =>
              turn.speaker === "you" ? (
                <div key={turn.item.key} className="flex animate-rise flex-col gap-2">
                  <p className="whitespace-pre-wrap break-words text-muted">
                    <span className="mr-2 font-bold text-foreground">You</span>
                    {turn.item.text}
                  </p>
                  {turn.item.images > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {Array.from({ length: turn.item.images }, (_, index) => paths.image(projectId, Number(turn.item.key), index)).map((src) => (
                        <a key={src} href={src} target="_blank" rel="noreferrer">
                          <img src={src} alt="An image you added" loading="lazy" className="h-24 rounded-xl border border-border object-cover" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <BuilderTurn key={turn.key} items={turn.items}>
                  {turn === last && working}
                </BuilderTurn>
              ),
            )}
            {last?.speaker !== "builder" && working && <BuilderTurn items={[]}>{working}</BuilderTurn>}

            {chat.ended?.stopped === false && (
              <div className="flex animate-rise flex-col items-center gap-2 self-center rounded-[1.25rem] border border-line px-5 py-4 text-center">
                <p className="font-semibold">Something went wrong.</p>
                {chat.ended.detail !== undefined && (
                  <p className="line-clamp-2 text-sm text-muted">{chat.ended.detail}</p>
                )}
                <button type="button" onClick={onContinue} className={`${buttonClass("neutral")} mt-1`}>
                  Try again
                </button>
              </div>
            )}

            {chat.ended?.stopped === true && (
              <p className="label flex animate-rise items-center gap-3 py-1 text-subtle before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
                Stopped
              </p>
            )}

            {done && (
              <div className="flex animate-rise flex-wrap gap-2 pt-1">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => onPrompt({ text: suggestion, images: [] })}
                    className={`${buttonClass("outline")} rounded-full font-medium`}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-4">
        <div className="mx-auto max-w-2xl">
          <Composer
            draft={draft}
            onChange={setDraft}
            placeholder={chat.busy ? "Add a note while it works…" : "Ask for a change…"}
            busy={chat.busy}
            onSubmit={onPrompt}
            onStop={onStop}
          />
        </div>
      </div>
    </div>
  )
}
