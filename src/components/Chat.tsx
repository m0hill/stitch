import { Markdown } from "@pierre/words/react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { INKS, inkStyle } from "../lib/voice"
import { paths, type ChatItem, type ChatState, type Settings, type Step } from "../protocol"
import { Composer, EMPTY_DRAFT, type Draft } from "./Composer"
import { ModelPicker } from "./ModelPicker"
import { buttonClass } from "./ui"

// The builder's steps in words: `doing` names the file it's on, `done` the files it was on (labels
// as they're to be shown, a name or a full path).
const ACTIONS: Record<Step["action"], { doing: (target: string) => string; done: (labels: string[]) => string }> = {
  look: {
    doing: (target) => (target === "" ? "Looking around" : `Looking at ${name(target)}`),
    done: (labels) => (labels.length === 0 ? "Looked around" : `Looked at ${files(labels)}`),
  },
  write: { doing: (target) => `Writing ${name(target) || "a file"}`, done: (labels) => `Wrote ${files(labels)}` },
  change: { doing: (target) => `Changing ${name(target) || "a file"}`, done: (labels) => `Changed ${files(labels)}` },
  data: { doing: () => "Working on the data", done: () => "Worked on the data" },
  try: {
    doing: (target) => `Trying ${target || "the app"}`,
    done: (labels) => (labels.length === 1 ? `Tried ${labels[0]}` : `Tried ${labels.length} things`),
  },
  see: {
    doing: (target) => `Looking at the app${target === "" ? "" : ` on ${target}`}`,
    done: (labels) => (labels.length === 0 ? "Looked at the app" : `Looked at the app on ${labels.join(" and ")}`),
  },
  learn: { doing: (target) => `Reading up on ${target}`, done: (labels) => `Read up on ${labels.join(", ")}` },
}

const name = (path: string) => path.slice(path.lastIndexOf("/") + 1)
const files = (labels: string[]) => (labels.length === 1 ? (labels[0] ?? "") : `${labels.length} files`)

/** What a run of steps came to, by action in the order each first happened. */
function summary(steps: Step[]): string {
  const targets = new Map<Step["action"], Set<string>>()

  for (const step of steps) {
    const seen = targets.get(step.action) ?? new Set()

    if (step.target !== "") seen.add(step.target)
    targets.set(step.action, seen)
  }

  return [...targets].map(([action, seen]) => ACTIONS[action].done([...seen].map(name))).join(" · ")
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <details className="group animate-rise text-[14px] text-subtle">
      <summary className="flex cursor-pointer list-none items-start gap-1.5 hover:text-muted">
        <ChevronRight className="mt-[3px] size-3.5 shrink-0 transition-transform group-open:rotate-90" />
        {summary(steps)}
      </summary>
      <ul className="mt-1 ml-[5px] flex flex-col gap-0.5 border-l border-border pl-3.5">
        {steps.map((step, index) => (
          <li key={index} className="break-all">
            {ACTIONS[step.action].done(step.target === "" ? [] : [step.target])}
          </li>
        ))}
      </ul>
    </details>
  )
}

// What the builder is up to while it thinks, in words for someone who doesn't care how.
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

/** Says what the builder is doing: the step it's taking, or a passing word while it thinks. */
function Working({ retrying, step }: { retrying: boolean; step: Step | undefined }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * DOING.length))

  useEffect(() => {
    const timer = setInterval(() => setIndex((current) => (current + 1) % DOING.length), 2400)

    return () => clearInterval(timer)
  }, [])

  const words = retrying ? "Lost the thread, trying again" : step === undefined ? DOING[index] : ACTIONS[step.action].doing(step.target)

  return (
    <p style={inkStyle(INKS[index % INKS.length] ?? "orange")} className="flex items-center gap-2.5 text-ink-text transition-colors duration-500">
      <span className="size-2 shrink-0 animate-pulse rounded-full bg-ink transition-colors duration-500" />
      <span key={words} className="writing-dots animate-rise font-medium">
        {words}
      </span>
    </p>
  )
}

type Said = Extract<ChatItem, { kind: "user" }>

type Done = Exclude<ChatItem, Said>

type Turn = { speaker: "you"; item: Said } | { speaker: "builder"; key: string; items: Done[] }

function turns(items: ChatItem[]): Turn[] {
  const result: Turn[] = []

  for (const item of items) {
    const last = result.at(-1)

    if (item.kind === "user") result.push({ speaker: "you", item })
    else if (last?.speaker === "builder") last.items.push(item)
    // Keyed by what it answers: its first item's key changes once the streamed text is saved.
    else result.push({ speaker: "builder", key: `${last?.speaker === "you" ? last.item.key : "start"}:reply`, items: [item] })
  }

  return result
}

// The builder's words, with the steps between them gathered into one line each.
function BuilderTurn({ items, children }: { items: Done[]; children?: ReactNode }) {
  const blocks: (Extract<Done, { kind: "builder" }> | { kind: "steps"; key: string; steps: Step[] })[] = []

  for (const item of items) {
    const last = blocks.at(-1)

    if (item.kind === "steps" && last?.kind === "steps") last.steps = [...last.steps, ...item.steps]
    else blocks.push(item)
  }

  return (
    <div className="voice-text flex min-w-0 animate-rise flex-col gap-2">
      <p className="voice text-lg leading-none text-ink-text">Builder</p>
      {blocks.map((block) =>
        block.kind === "steps" ? (
          <Steps key={block.key} steps={block.steps} />
        ) : (
          <Markdown key={block.key} className="reply" isAnimating={block.live}>
            {block.text}
          </Markdown>
        ),
      )}
      {children}
    </div>
  )
}

const SUGGESTIONS = ["Make it more playful", "Add a dark mode", "Make it nicer on phones"]

function Attached({ projectId, entry, count }: { projectId: string; entry: number; count: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }, (_, index) => paths.image(projectId, entry, index)).map((src) => (
        <a key={src} href={src} target="_blank" rel="noreferrer">
          <img src={src} alt="An image you added" loading="lazy" className="h-24 rounded-xl border border-border object-cover" />
        </a>
      ))}
    </div>
  )
}

type Props = {
  projectId: string
  chat: ChatState
  settings: Settings | undefined
  onSettings: (settings: Settings) => void
  connected: boolean
  /** False once ChatGPT is known to be disconnected: nothing can be asked for until it's back. */
  ready: boolean
  onPrompt: (draft: Draft) => void
  onStop: () => void
  onContinue: () => void
}

export function Chat({ projectId, chat, settings, onSettings, connected, ready, onPrompt, onStop, onContinue }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [draft, setDraft] = useState(EMPTY_DRAFT)

  useEffect(() => {
    const element = scroller.current

    if (element !== null && pinned.current) element.scrollTop = element.scrollHeight
  }, [chat])

  const all = turns(chat.items)
  const last = all.at(-1)
  const working = chat.busy && <Working retrying={chat.retrying} step={chat.doing} />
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
                  {turn.item.entry !== undefined && turn.item.images > 0 && (
                    <Attached projectId={projectId} entry={turn.item.entry} count={turn.item.images} />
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
                    disabled={!ready}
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
            placeholder={!ready ? "Connect ChatGPT on the home page to keep building." : chat.busy ? "Add a note while it works…" : "Ask for a change…"}
            busy={chat.busy}
            disabled={!ready}
            onSubmit={onPrompt}
            onStop={onStop}
            extra={<ModelPicker settings={settings} onChange={onSettings} />}
          />
        </div>
      </div>
    </div>
  )
}
