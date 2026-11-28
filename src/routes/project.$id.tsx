import { createFileRoute, Link } from "@tanstack/react-router"
import { ArrowLeft, Code2, ExternalLink, Eye, Monitor, RotateCw, Smartphone } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { useChatGpt } from "../components/ChatGpt"
import { Chat } from "../components/Chat"
import { CodeView } from "../components/CodeView"
import { Preview } from "../components/Preview"
import { Publish } from "../components/Publish"
import { ThemeToggle } from "../components/Theme"
import { iconButtonClass } from "../components/ui"
import { shownTitle } from "../lib/apps"
import { useProject } from "../lib/project"
import { paths, type ChatState, type LookDevice } from "../protocol"
import { voiceStyle } from "../lib/voice"

export const Route = createFileRoute("/project/$id")({
  // Live state comes over a WebSocket, so there is nothing to render on the server.
  ssr: false,
  component: BuilderPage,
})

// A new builder for each project, so nothing of one shows on another.
function BuilderPage() {
  const { id } = Route.useParams()

  return <Builder key={id} id={id} />
}

const NO_CHAT: ChatState = { items: [], busy: false, retrying: false }

type Pane = "preview" | "code"

const CODE_START_DELAY_MS = 1000

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string; icon?: ReactNode }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex shrink-0 gap-0.5 rounded-full bg-raised p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          aria-label={option.label}
          title={option.label}
          onClick={() => onChange(option.value)}
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-transparent px-3 text-[14px] font-medium text-muted transition-colors hover:text-foreground aria-pressed:border-line aria-pressed:bg-surface aria-pressed:text-foreground"
        >
          {option.icon}
          <span className={option.icon === undefined ? "" : "max-sm:sr-only"}>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

function IconButton({ label, onClick, href, children }: { label: string; onClick?: () => void; href?: string; children: ReactNode }) {
  const className = iconButtonClass("plain", "sm")

  return href === undefined ? (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={className}>
      {children}
    </button>
  ) : (
    <a href={href} target="_blank" rel="noreferrer" aria-label={label} title={label} className={className}>
      {children}
    </a>
  )
}

function Builder({ id }: { id: string }) {
  const { project, connected, prompt, stop, continueRun, configure } = useProject(id)
  const chatgpt = useChatGpt()
  const [pane, setPane] = useState<Pane>("preview")
  // Both panes stay alive, so switching shows them as they were, without loading again. The code
  // starts out of sight a moment after the app's preview (its files and highlighter, all at once),
  // so even the first switch to it is instant.
  const [codeStarted, setCodeStarted] = useState(false)

  const showPane = (next: Pane) => {
    setPane(next)

    if (next === "code") setCodeStarted(true)
  }

  const heard = project !== undefined

  useEffect(() => {
    if (!heard) return
    const timer = setTimeout(() => setCodeStarted(true), CODE_START_DELAY_MS)

    return () => clearTimeout(timer)
  }, [heard])

  const [device, setDevice] = useState<LookDevice>("desktop")
  const [reloadKey, setReloadKey] = useState(0)
  const [mobileView, setMobileView] = useState<"chat" | "app">("chat")

  const title = project?.title ?? ""

  useEffect(() => {
    document.title = title === "" ? "Stitch" : `${title} · Stitch`
  }, [title])

  return (
    <div className="flex h-dvh flex-col md:flex-row" style={voiceStyle(id)}>
      {/* On a phone the header spans the screen above chat or app; wider, it heads the chat column. */}
      <div className="contents md:flex md:min-h-0 md:w-[400px] md:shrink-0 md:flex-col md:border-r md:border-border lg:w-[440px]">
        <header className="flex shrink-0 items-center gap-1 pt-[env(safe-area-inset-top)] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-1 py-2.5">
            <Link to="/" aria-label="All apps" title="All apps" className={`${iconButtonClass()} -ml-1.5`}>
              <ArrowLeft className="size-5" />
            </Link>
            <h1 className="voice truncate text-xl leading-none tracking-tight">{shownTitle(title)}</h1>
          </div>

          <div className="md:hidden">
            <Segmented
              value={mobileView}
              onChange={setMobileView}
              options={[
                { value: "chat", label: "Chat" },
                { value: "app", label: "App" },
              ]}
            />
          </div>
          <div className="-mr-1.5">
            <ThemeToggle />
          </div>
        </header>

        <aside className={`min-h-0 w-full flex-1 md:flex ${mobileView === "chat" ? "flex" : "hidden"}`}>
          <div className="min-h-0 w-full">
            <Chat
              projectId={id}
              chat={project?.chat ?? NO_CHAT}
              settings={project?.settings}
              onSettings={configure}
              connected={connected}
              // Unknown counts as connected here, so writing doesn't wait on the check; starting an app does.
              ready={chatgpt.state?.connected !== false}
              onPrompt={(draft) => prompt(draft.text, draft.images)}
              onStop={stop}
              onContinue={continueRun}
            />
          </div>
        </aside>
      </div>

      <main className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${mobileView === "app" ? "flex" : "hidden"}`}>
        <div className="flex shrink-0 items-center gap-1.5 px-3 py-2.5 sm:px-4">
          <Segmented
            value={pane}
            onChange={showPane}
            options={[
              { value: "preview", label: "Preview", icon: <Eye className="size-4" /> },
              { value: "code", label: "Code", icon: <Code2 className="size-4" /> },
            ]}
          />
          <div className="flex-1" />
          {pane === "preview" && (
            <>
              <div className="max-sm:hidden">
                <Segmented
                  value={device}
                  onChange={setDevice}
                  options={[
                    { value: "desktop", label: "Desktop", icon: <Monitor className="size-4" /> },
                    { value: "phone", label: "Phone", icon: <Smartphone className="size-4" /> },
                  ]}
                />
              </div>
              <IconButton label="Reload" onClick={() => setReloadKey((key) => key + 1)}>
                <RotateCw className="size-[18px]" />
              </IconButton>
            </>
          )}
          <IconButton label="Open in a new tab" href={paths.preview(id)}>
            <ExternalLink className="size-[18px]" />
          </IconButton>
          {connected && project !== undefined && <Publish id={id} title={title} sites={project.sites} published={project.published} />}
        </div>

        <div className="min-h-0 flex-1 px-3 pb-3 sm:px-4 sm:pb-4">
          {codeStarted && project !== undefined && (
            <div className={`size-full ${pane === "code" ? "" : "hidden"}`}>
              <CodeView id={id} version={project.version} />
            </div>
          )}
          <div className={`size-full ${pane === "preview" ? "" : "hidden"}`}>
            <Preview
              id={id}
              version={project?.version}
              device={device}
              reloadKey={reloadKey}
              busy={project?.chat.busy ?? false}
              onFix={(error) => prompt(`The app shows this error. Please fix it.\n\n${error}`, [])}
            />
          </div>
        </div>
      </main>
    </div>
  )
}
