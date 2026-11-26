import { compile, lit, obj, str } from "@earendil-works/pi-schema"
import { useEffect, useRef, useState } from "react"
import { buttonClass } from "./ui"
import { APP_ERROR, paths } from "../protocol"

export type Device = "desktop" | "phone"

type Props = {
  id: string
  version: string
  device: Device
  reloadKey: number
  /** The builder is working: errors then are often from a half-made change. */
  busy: boolean
  onFix: (error: string) => void
}

// What build.ts's reporting script posts from the app's page.
const appErrors = compile(obj({ type: lit(APP_ERROR), message: str() }, { open: true }))

export function Preview({ id, version, device, reloadKey, busy, onFix }: Props) {
  const src = `${paths.preview(id)}?v=${encodeURIComponent(version)}&r=${reloadKey}`
  // Both belong to the page they came from, so a new page starts loading, with no error.
  const [loaded, setLoaded] = useState<string>()
  const [report, setReport] = useState<{ src: string; message: string }>()
  const loading = loaded !== src
  const error = report?.src === src ? report.message : undefined
  const frameRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow || !appErrors.check(event.data)) return
      const { message } = event.data

      setReport((current) => (current?.src === src ? current : { src, message }))
    }

    window.addEventListener("message", onMessage)

    return () => window.removeEventListener("message", onMessage)
  }, [src])

  const frame = (
    <iframe
      ref={frameRef}
      key={device}
      src={src}
      title="App preview"
      onLoad={() => setLoaded(src)}
      className="size-full bg-[#fff]"
    />
  )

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
        <div className="size-full overflow-hidden border border-border bg-surface">{frame}</div>
      ) : (
        <div className="grid size-full place-items-center overflow-auto py-2">
          <div className="h-[min(844px,100%)] w-[390px] max-w-full shrink-0 overflow-hidden rounded-[2.4rem] border-[7px] border-primary bg-surface">
            {frame}
          </div>
        </div>
      )}
    </div>
  )
}
