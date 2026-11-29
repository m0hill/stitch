import { useEffect, useReducer, useRef, useState } from "react"
import { LOOK, parseAppError, paths, type LookDevice } from "../protocol"
import { buttonClass } from "./ui"

type Props = {
  id: string
  version: string | undefined
  device: LookDevice
  reloadKey: number
  busy: boolean
  onFix: (error: string) => void
  onReady?: () => void
}

type Page = { src: string; loaded: boolean; error: string | undefined }

/**
 * The page shown, and the next one loading behind it. The next page takes over once it has loaded, unless the
 * builder is still working and it shows an error: then it waits for the builder to finish.
 */
type Frames = { shown: Page; next: Page | undefined }

type FramesEvent =
  | { type: "src"; src: string }
  | { type: "loaded"; src: string; busy: boolean }
  | { type: "error"; src: string; message: string }
  | { type: "busy"; busy: boolean }
  | { type: "fixing" }

const page = (src: string): Page => ({ src, loaded: false, error: undefined })

const promoted = (frames: Frames, busy: boolean): Frames =>
  frames.next?.loaded === true && (!busy || frames.next.error === undefined) ? { shown: frames.next, next: undefined } : frames

const update = (frames: Frames, src: string, change: (page: Page) => Page): Frames => ({
  shown: frames.shown.src === src ? change(frames.shown) : frames.shown,
  next: frames.next?.src === src ? change(frames.next) : frames.next,
})

function framesAfter(frames: Frames, event: FramesEvent): Frames {
  switch (event.type) {
    case "src":
      if (event.src === frames.shown.src || event.src === frames.next?.src) return frames

      // Nothing has shown yet: load the newest page in place.
      return frames.shown.loaded ? { shown: frames.shown, next: page(event.src) } : { shown: page(event.src), next: undefined }
    case "loaded":
      return promoted(
        update(frames, event.src, (loaded) => ({ ...loaded, loaded: true })),
        event.busy,
      )
    case "error":
      return update(frames, event.src, (failed) => (failed.error === undefined ? { ...failed, error: event.message } : failed))
    case "busy":
      return promoted(frames, event.busy)
    case "fixing":
      return { ...frames, shown: { ...frames.shown, error: undefined } }
  }
}

export function Preview({ id, version, device, reloadKey, busy, onFix, onReady }: Props) {
  const [firstNamed, setFirstNamed] = useState<string>()

  if (firstNamed === undefined && version !== undefined) setFirstNamed(version)
  const pageVersion = version === undefined || version === firstNamed ? "" : version
  const src = `${paths.preview(id)}?v=${encodeURIComponent(pageVersion)}&r=${reloadKey}`
  const [frames, dispatch] = useReducer(framesAfter, src, (first) => ({ shown: page(first), next: undefined }))
  const iframes = useRef(new Map<string, HTMLIFrameElement>())
  const { shown, next } = frames
  const ready = shown.loaded

  useEffect(() => dispatch({ type: "src", src }), [src])

  useEffect(() => dispatch({ type: "busy", busy }), [busy])

  useEffect(() => {
    if (ready) onReady?.()
  }, [ready, onReady])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseAppError(event)
      const source = [...iframes.current].find(([, frame]) => frame.contentWindow === event.source)?.[0]

      if (message !== undefined && source !== undefined) dispatch({ type: "error", src: source, message })
    }

    window.addEventListener("message", onMessage)

    return () => window.removeEventListener("message", onMessage)
  }, [])

  const loading = next !== undefined || !shown.loaded
  const error = next === undefined ? shown.error : undefined

  // Keep the visible iframe first so React preserves its DOM node when promoting the next one (moving an iframe reloads it).
  const pages = next === undefined ? [shown] : [shown, next]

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
              dispatch({ type: "fixing" })
            }}
          >
            Ask the builder to fix it
          </button>
        </div>
      )}

      <div className={device === "desktop" ? "size-full" : "grid size-full place-items-center overflow-auto py-2"}>
        <div
          className={
            device === "desktop"
              ? "relative size-full overflow-hidden border border-border bg-surface"
              : "relative max-w-full shrink-0 overflow-hidden rounded-[2.4rem] border-[7px] border-primary bg-surface"
          }
          style={device === "desktop" ? undefined : { width: LOOK.devices.phone.width, height: `min(${LOOK.devices.phone.height}px, 100%)` }}
        >
          {pages.map(({ src: page }) => (
            <iframe
              key={page}
              ref={(element) => {
                if (element === null) iframes.current.delete(page)
                else iframes.current.set(page, element)
              }}
              src={page}
              title={page === shown.src ? "App preview" : "Next app preview"}
              aria-hidden={page !== shown.src}
              onLoad={() => dispatch({ type: "loaded", src: page, busy })}
              className={`absolute inset-0 size-full bg-[#fff] ${page === shown.src ? "" : "pointer-events-none opacity-0"}`}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
