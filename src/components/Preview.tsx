import { useEffect, useRef, useState } from "react"
import { buttonClass } from "./ui"
import { LOOK, parseAppError, paths, type LookDevice } from "../protocol"

type Props = {
  id: string
  /** Undefined until the project names it. */
  version: string | undefined
  device: LookDevice
  reloadKey: number
  /** The builder is working: errors then are often from a half-made change. */
  busy: boolean
  onFix: (error: string) => void
}

export function Preview({ id, version, device, reloadKey, busy, onFix }: Props) {
  // The preview starts loading before the project names the current version, and what it loads is
  // that version: the first one named doesn't load it again.
  const [firstNamed, setFirstNamed] = useState<string>()

  if (firstNamed === undefined && version !== undefined) setFirstNamed(version)
  const pageVersion = version === undefined || version === firstNamed ? "" : version
  const src = `${paths.preview(id)}?v=${encodeURIComponent(pageVersion)}&r=${reloadKey}`
  // The page on screen, while the next one loads out of sight and takes its place once loaded,
  // so each change appears without a blank flash. While the builder works, a page that reports an
  // error is a change in progress: the last working one stays up.
  const [shown, setShown] = useState<string>()
  const [loaded, setLoaded] = useState<string>()
  const [report, setReport] = useState<{ src: string; message: string }>()
  const frames = useRef(new Map<string, HTMLIFrameElement>())
  const errorIn = (page: string) => (report?.src === page ? report.message : undefined)
  // Once the builder stops, the newest page shows even if it's broken, so its error can be fixed.
  const visible = shown === undefined || (!busy && loaded === src) ? src : shown
  const loading = visible !== src || loaded !== src
  const error = visible === src ? errorIn(src) : undefined

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseAppError(event)
      const page = [...frames.current].find(([, frame]) => frame.contentWindow === event.source)?.[0]

      if (message === undefined || page === undefined) return

      setReport((current) => (current?.src === page ? current : { src: page, message }))
    }

    window.addEventListener("message", onMessage)

    return () => window.removeEventListener("message", onMessage)
  }, [])

  const onLoad = (page: string) => {
    setLoaded(page)

    if (!busy || errorIn(page) === undefined) setShown(page)
  }

  // The shown page first and the next after it, so when the next takes over React keeps its
  // iframe where it is: a moved iframe reloads.
  const pages = visible === src ? [src] : [visible, src]

  const frame = pages.map((page) => (
    <iframe
      key={page}
      ref={(element) => {
        if (element === null) frames.current.delete(page)
        else frames.current.set(page, element)
      }}
      src={page}
      title={page === visible ? "App preview" : "Next app preview"}
      aria-hidden={page !== visible}
      onLoad={() => onLoad(page)}
      className={`absolute inset-0 size-full bg-[#fff] ${page === visible ? "" : "pointer-events-none opacity-0"}`}
    />
  ))

  return (
    <div className="relative size-full">
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-1 overflow-hidden transition-opacity ${
          loading ? "opacity-100" : "opacity-0"
        }`}
      >
        <div className="loading-bar h-full w-1/3 bg-ink" />
      </div>

      {error !== undefined && !busy && (
        <div className="absolute inset-x-3 bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-lg">
          <p className="min-w-0 flex-1 text-sm">Something went wrong in the app.</p>
          <button
            type="button"
            className={buttonClass("neutral")}
            onClick={() => {
              onFix(error)
              setReport(undefined)
            }}
          >
            Ask the builder to fix it
          </button>
        </div>
      )}

      {device === "desktop" ? (
        <div className="relative size-full overflow-hidden border border-border bg-surface">{frame}</div>
      ) : (
        <div className="grid size-full place-items-center overflow-auto py-2">
          <div
            className="max-w-full shrink-0 overflow-hidden relative rounded-[2.4rem] border-[7px] border-primary bg-surface"
            style={{ width: LOOK.devices.phone.width, height: `min(${LOOK.devices.phone.height}px, 100%)` }}
          >
            {frame}
          </div>
        </div>
      )}
    </div>
  )
}
