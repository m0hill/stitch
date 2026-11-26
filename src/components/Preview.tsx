import { useEffect, useState } from "react"
import { paths } from "../protocol"

export type Device = "desktop" | "phone"

type Props = { id: string; version: string; device: Device; reloadKey: number }

export function Preview({ id, version, device, reloadKey }: Props) {
  const [loading, setLoading] = useState(true)
  const src = `${paths.preview(id)}?v=${encodeURIComponent(version)}&r=${reloadKey}`

  useEffect(() => setLoading(true), [src])

  const frame = (
    <iframe
      key={device}
      src={src}
      title="App preview"
      onLoad={() => setLoading(false)}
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
