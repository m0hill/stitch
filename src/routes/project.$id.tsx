import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { ArrowLeft, Code2, ExternalLink, Eye, Monitor, RotateCw, Smartphone } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Chat } from "../components/Chat"
import { CodeView } from "../components/CodeView"
import { Preview, type Device } from "../components/Preview"
import { ThemeToggle } from "../components/Theme"
import { iconButtonClass } from "../components/ui"
import { useProject } from "../lib/project"
import { paths } from "../protocol"
import { loadRecents, touchRecent } from "../lib/recents"
import { voiceStyle } from "../lib/voice"

type Search = { q?: string }

export const Route = createFileRoute("/project/$id")({
  // Live state comes over a WebSocket, so there is nothing to render on the server.
  ssr: false,
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.q === "string" ? { q: search.q } : {},
  component: Builder,
})

type Pane = "preview" | "code"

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

function Builder() {
  const { id } = Route.useParams()
  const { q } = Route.useSearch()
  const navigate = useNavigate()
  const { state, prompt, stop, continueRun } = useProject(id)
  const [pane, setPane] = useState<Pane>("preview")
  const [device, setDevice] = useState<Device>("desktop")
  const [reloadKey, setReloadKey] = useState(0)
  const [mobileView, setMobileView] = useState<"chat" | "app">("chat")
  const sentInitial = useRef(false)

  // The first message comes from the home page; send it once, then drop it from the URL so a
  // reload doesn't send it again.
  useEffect(() => {
    if (q === undefined || sentInitial.current) return
    sentInitial.current = true
    prompt(q)
    void navigate({ to: "/project/$id", params: { id }, search: {}, replace: true })
  }, [q, id, prompt, navigate])

  const remembered = useMemo(() => loadRecents().find((recent) => recent.id === id)?.title, [id])
  const title = state.title || (remembered ?? "")

  useEffect(() => {
    if (title !== "") touchRecent(id, title)
    document.title = title === "" ? "Stitch" : `${title} · Stitch`
  }, [id, title])

  return (
    <div className="flex h-dvh flex-col" style={voiceStyle(id)}>
      <header className="flex shrink-0 items-center gap-1 border-b border-border pt-[env(safe-area-inset-top)] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-1 py-2.5">
          <Link to="/" aria-label="All apps" title="All apps" className={`${iconButtonClass()} -ml-1.5`}>
            <ArrowLeft className="size-5" />
          </Link>
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="voice truncate text-xl leading-none tracking-tight">{title || "New app"}</h1>
            <p className={`label leading-none ${state.chat.busy ? "text-ink-text" : "text-subtle"}`}>
              {!state.connected ? (
                <span className="writing-dots">Connecting</span>
              ) : state.chat.busy ? (
                <span className="writing-dots">Building</span>
              ) : (
                "Ready"
              )}
            </p>
          </div>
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

      <div className="flex min-h-0 flex-1">
        <aside
          className={`min-h-0 w-full border-border md:flex md:w-[400px] md:border-r lg:w-[440px] ${
            mobileView === "chat" ? "flex" : "hidden"
          }`}
        >
          <div className="min-h-0 w-full">
            <Chat chat={state.chat} connected={state.connected} onPrompt={prompt} onStop={stop} onContinue={continueRun} />
          </div>
        </aside>

        <main className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${mobileView === "app" ? "flex" : "hidden"}`}>
          <div className="flex shrink-0 items-center gap-1.5 px-3 py-2.5 sm:px-4">
            <Segmented
              value={pane}
              onChange={setPane}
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
          </div>

          <div className="min-h-0 flex-1 px-3 pb-3 sm:px-4 sm:pb-4">
            {pane === "code" ? (
              <CodeView id={id} version={state.files.version} />
            ) : state.files.count > 0 ? (
              <Preview id={id} version={state.files.version} device={device} reloadKey={reloadKey} />
            ) : (
              <div className="grid size-full place-items-center border border-dashed border-line text-center">
                <div className="max-w-xs px-6">
                  {state.chat.busy ? (
                    <>
                      <div className="mx-auto mb-5 h-1.5 w-28 overflow-hidden rounded-full bg-raised">
                        <div className="loading-bar h-full w-1/3 rounded-full bg-ink" />
                      </div>
                      <p className="voice text-2xl leading-tight">Building your app</p>
                      <p className="mt-2 text-[15px] text-muted">It shows up here as soon as the first page is ready.</p>
                    </>
                  ) : (
                    <p className="text-xl text-muted">Your app will appear here.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
