import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { X } from "lucide-react"
import { useState, useSyncExternalStore } from "react"
import type { Ink } from "../brand"
import { ConnectChatGpt, useChatGpt } from "../components/ChatGpt"
import { Composer, EMPTY_DRAFT, type Draft } from "../components/Composer"
import { Wordmark } from "../components/Logo"
import { ModelPicker } from "../components/ModelPicker"
import { ThemeToggle } from "../components/Theme"
import { iconButtonClass } from "../components/ui"
import { shownTitle, timeAgo, useApps } from "../lib/apps"
import { startProject } from "../lib/project"
import { inkStyle, voiceStyle } from "../lib/voice"
import { paths, type Settings } from "../protocol"

export const Route = createFileRoute("/")({ component: Home })

const IDEAS = [
  { label: "Habit tracker", prompt: "A habit tracker: add habits, tick them off each day, and see a streak for each." },
  { label: "Split the bill", prompt: "A bill splitter: enter the total, the tip, and who's paying, and show what each person owes." },
  { label: "Recipe box", prompt: "A recipe box where I can save recipes with ingredients and steps, and search them." },
  { label: "Focus timer", prompt: "A pomodoro focus timer with work and break sessions, a progress ring, and a gentle sound." },
  { label: "Café page", prompt: "A landing page for a small neighborhood café, with the menu, opening hours, and a map link." },
]

const greeting = (hour: number) =>
  hour < 5 ? "Still up?" : hour < 12 ? "Good morning." : hour < 18 ? "Good afternoon." : "Good evening."

const useGreeting = () =>
  useSyncExternalStore(
    () => () => {},
    () => greeting(new Date().getHours()),
    () => "Hello.",
  )

const beat = (word: number) => 260 + word * 110

const QUESTION: readonly (readonly [string, number, number, string?, Ink?])[] = [
  ["What", 820, 100],
  ["shall", 220, 0],
  ["we", 540, 40],
  ["make", 760, 100, "text-ink-text", "pink"],
  ["today?", 700, 100, "-rotate-2 rounded-xl bg-riso-yellow px-2 text-on-ink italic"],
]

function Word({
  children,
  weight,
  rond,
  delay,
  className = "",
  ink,
}: {
  children: string
  weight: number
  rond: number
  delay: number
  className?: string | undefined
  ink?: Ink | undefined
}) {
  return (
    <>
      <span
        className={`inflate ${className}`}
        style={{ "--to-weight": weight, "--to-rond": rond, animationDelay: `${delay}ms`, ...(ink === undefined ? undefined : inkStyle(ink)) }}
      >
        {children}
      </span>{" "}
    </>
  )
}

const number = (index: number) => String(index + 1).padStart(2, "0")

function Home() {
  const navigate = useNavigate()
  const { apps, failed, deleteFailed, refresh, remove } = useApps()
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [settings, setSettings] = useState<Settings>()
  const hello = useGreeting().split(" ")
  const chatgpt = useChatGpt()
  const auth = chatgpt.state
  const connected = auth.status === "connected"

  const start = ({ text, images }: Draft) => {
    void navigate({ to: "/project/$id", params: { id: startProject(text, images, settings) } })
  }

  return (
    <div className="min-h-dvh">
      <header className="gutter mx-auto flex max-w-6xl items-center gap-2 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link to="/" className="py-1">
          <Wordmark />
        </Link>
        <span className="flex-1" />
        <div className="-mr-2">
          <ThemeToggle />
        </div>
      </header>

      <main className="gutter mx-auto max-w-6xl pb-24">
        <section className="pt-[7vh] sm:pt-[11vh]">
          <h1 className="mb-10 flex flex-col gap-1 sm:mb-14">
            <span className="text-2xl text-muted sm:text-3xl">
              {hello.map((word, index) => (
                <Word key={word} weight={250} rond={0} delay={beat(index)}>
                  {word}
                </Word>
              ))}
            </span>
            <span className="text-5xl leading-[1.02] tracking-tight sm:text-7xl">
              {QUESTION.map(([word, weight, rond, extra, ink], index) => (
                <Word key={word} weight={weight} rond={rond} delay={beat(hello.length + index)} className={extra} ink={ink}>
                  {word}
                </Word>
              ))}
            </span>
          </h1>

          {(auth.status === "signedOut" || auth.status === "signingIn") && (
            <ConnectChatGpt state={auth} onSignIn={chatgpt.signIn} onFinish={chatgpt.finish} />
          )}

          {auth.status === "unreachable" && (
            <p className="mb-8 text-muted">
              Couldn't check your ChatGPT connection.{" "}
              <button type="button" onClick={() => void chatgpt.check()} className="link cursor-pointer font-medium text-foreground">
                Try again
              </button>
            </p>
          )}

          <div className="max-w-2xl" style={inkStyle("pink")}>
            <Composer
              size="large"
              autoFocus
              disabled={!connected}
              draft={draft}
              onChange={setDraft}
              placeholder={
                auth.status === "signedOut" || auth.status === "signingIn"
                  ? "Connect ChatGPT above to start building."
                  : "Describe an app in plain words: a to-do list that sorts tasks by how urgent they are…"
              }
              onSubmit={start}
              extra={<ModelPicker settings={settings} onChange={setSettings} />}
            />
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 pl-1">
              <span className="label text-subtle">Try</span>
              {IDEAS.map((idea) => (
                <button
                  key={idea.label}
                  type="button"
                  disabled={!connected}
                  onClick={() => setDraft({ ...draft, text: idea.prompt })}
                  className="link cursor-pointer py-1 text-[15px] font-medium disabled:pointer-events-none disabled:opacity-40"
                >
                  {idea.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {failed && (
          <p className="mt-24 text-muted sm:mt-32">
            Couldn't load your apps.{" "}
            <button type="button" onClick={() => void refresh()} className="link cursor-pointer font-medium text-foreground">
              Try again
            </button>
          </p>
        )}

        {deleteFailed !== undefined && <p className="mt-24 text-muted sm:mt-32">Couldn't delete “{deleteFailed}”. Try again.</p>}

        {apps.length > 0 && (
          <section aria-label="Your apps" className="mt-24 sm:mt-32">
            <h2 className="label mb-6 flex items-center gap-3 text-subtle after:h-px after:flex-1 after:bg-border">
              Your apps
            </h2>
            <ul className="grid grid-cols-1 gap-x-8 gap-y-12 min-[30rem]:grid-cols-2 lg:grid-cols-3 sm:[&>*:nth-child(even)]:mt-16">
              {apps.map((recent, index) => (
                <li key={recent.id} className="group relative" style={voiceStyle(recent.id)}>
                  <Link to="/project/$id" params={{ id: recent.id }} className="flex flex-col gap-2">
                    <span className="label grid size-9 place-items-center rounded-full bg-ink text-on-ink">
                      {number(index)}
                    </span>
                    <span className="relative block aspect-[4/3] overflow-hidden bg-raised">
                      {recent.thumbnail === undefined ? (
                        // No picture yet (the builder page takes one when a version is done): show the app itself.
                        <iframe
                          src={paths.preview(recent.id)}
                          title=""
                          tabIndex={-1}
                          loading="lazy"
                          aria-hidden="true"
                          className="pointer-events-none absolute top-0 left-0 h-[400%] w-[400%] origin-top-left scale-25 bg-[#fff] transition-transform duration-700 ease-out group-hover:scale-[0.2575]"
                        />
                      ) : (
                        <img
                          src={paths.thumbnail(recent.id, recent.thumbnail)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="absolute inset-0 size-full bg-[#fff] object-cover object-top transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                        />
                      )}
                    </span>
                    <span className="flex flex-col gap-1 pt-1">
                      <span className="voice morph truncate text-2xl leading-tight tracking-tight can-hover:group-hover:rond-100 can-hover:group-hover:text-ink-text">
                        {shownTitle(recent.title)}
                      </span>
                      <span className="label text-subtle">{timeAgo(recent.updatedAt)}</span>
                    </span>
                  </Link>
                  <button
                    type="button"
                    aria-label={`Delete ${shownTitle(recent.title)}`}
                    onClick={() => {
                      if (confirm(`Delete “${shownTitle(recent.title)}”? Its chat, code, data and published copy go for good.`)) void remove(recent)
                    }}
                    className={`${iconButtonClass("plain", "sm")} absolute top-0 right-0 text-subtle can-hover:opacity-0 can-hover:group-hover:opacity-100 focus-visible:opacity-100`}
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  )
}
