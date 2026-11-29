import { useEffect, useRef, useState } from "react"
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

export function Preview({ id, version, device, reloadKey, busy, onFix, onReady }: Props) {
  const [firstNamed, setFirstNamed] = useState<string>()

  if (firstNamed === undefined && version !== undefined) setFirstNamed(version)
  const pageVersion = version === undefined || version === firstNamed ? "" : version
  const src = `${paths.preview(id)}?v=${encodeURIComponent(pageVersion)}&r=${reloadKey}`
  const [shown, setShown] = useState<string>()
  const [loaded, setLoaded] = useState<string>()
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(() => new Map())
  const errorsRef = useRef(new Map<string, string>())
  const frames = useRef(new Map<string, HTMLIFrameElement>())
  const readyFired = useRef(false)

  if (!busy && loaded === src && shown !== src) setShown(src)
  const visible = shown === undefined || (!busy && loaded === src) ? src : shown
  const loading = visible !== src || loaded !== src
  const error = visible === src ? errors.get(src) : undefined

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseAppError(event)
      const page = [...frames.current].find(([, frame]) => frame.contentWindow === event.source)?.[0]

      if (message === undefined || page === undefined || errorsRef.current.has(page)) return
      errorsRef.current.set(page, message)
      setErrors(new Map(errorsRef.current))
    }

    window.addEventListener("message", onMessage)

    return () => window.removeEventListener("message", onMessage)
  }, [])

  const onLoad = (page: string) => {
    if (page !== src) return
    setLoaded(page)

    if (!busy || !errorsRef.current.has(page)) setShown(page)

    if (!readyFired.current) {
      readyFired.current = true
      onReady?.()
    }
  }

  // Keep the visible iframe first so React preserves its DOM node when promoting the next one (moving an iframe reloads it).
  const pages = visible === src ? [src] : [visible, src]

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
              errorsRef.current.delete(src)
              setErrors(new Map(errorsRef.current))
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
          {pages.map((page) => (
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
          ))}
        </div>
      </div>
    </div>
  )
}
