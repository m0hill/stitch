import { snapdom } from "@zumer/snapdom"
import { LOOK, parseAppError, paths, type LookRequest, type Looked } from "../protocol"

const QUALITY = 0.8
const DATA_PREFIX = `data:${LOOK.image.type};base64,`
const QUIET_MS = 600
const MIN_MS = 800

export async function lookAtApp(id: string, { page, device }: LookRequest): Promise<Looked> {
  if (document.visibilityState === "hidden") return { errors: [], problem: "The Stitch tab is in the background, where it can't draw." }
  const { width, height } = LOOK.devices[device]
  const frame = document.createElement("iframe")
  const errors: string[] = []

  const onMessage = (event: MessageEvent) => {
    const message = event.source === frame.contentWindow ? parseAppError(event) : undefined

    if (message !== undefined && errors.length < LOOK.errors) errors.push(message)
  }

  // Kept inside the viewport at opacity 0 because browsers throttle rendering of off-screen iframes.
  frame.setAttribute("aria-hidden", "true")
  frame.tabIndex = -1
  Object.assign(frame.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: `${width}px`,
    height: `${height}px`,
    border: "0",
    opacity: "0",
    pointerEvents: "none",
    zIndex: "-1",
  })

  addEventListener("message", onMessage)

  try {
    const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }))
    const target = new URL(page, "https://app.invalid")
    frame.src = `${paths.preview(id)}${target.pathname.slice(1)}${target.search}${target.hash}`
    document.body.appendChild(frame)

    if (!(await within(loaded, LOOK.loadMs))) return { errors, problem: "The page didn't finish loading." }
    await settle(frame)
    const content = frame.contentDocument

    if (content === null) return { errors, problem: "The page couldn't be read." }
    const shown = Math.min(content.documentElement.scrollHeight, height * LOOK.screens)

    if (shown <= 0) return { errors, problem: "The page is empty." }
    const capture = await snapdom(content.documentElement, { dpr: 1, embedFonts: true, clip: { x: 0, y: 0, width, height: shown } })
    const canvas = await capture.toCanvas()
    const dataUrl = canvas.toDataURL(LOOK.image.type, QUALITY)

    if (!dataUrl.startsWith(DATA_PREFIX)) return { errors, problem: "The picture couldn't be encoded." }
    const image = dataUrl.slice(DATA_PREFIX.length)

    return image.length > LOOK.image.chars ? { errors, problem: "The picture came out too big to send." } : { image, errors }
  } catch (error) {
    return { errors, problem: `The picture couldn't be taken: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    removeEventListener("message", onMessage)
    frame.remove()
  }
}

async function within(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms)))

  try {
    return await Promise.race([promise.then(() => true), timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function settle(frame: HTMLIFrameElement): Promise<void> {
  const start = performance.now()
  let requests = -1
  let quietSince = start

  while (performance.now() - start < LOOK.settleMs) {
    const now = performance.now()
    const count = frame.contentWindow?.performance.getEntriesByType("resource").length ?? 0

    if (count !== requests) {
      requests = count
      quietSince = now
    } else if (now - quietSince >= QUIET_MS && now - start >= MIN_MS) break

    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  await frame.contentDocument?.fonts.ready
}
