import { snapdom } from "@zumer/snapdom"
import { LOOK, parseAppError, paths, type LookRequest, type Looked } from "../protocol"

// The builder's eyes (look_at_app): the person's own browser loads a page of the app out of sight,
// at the size asked for, waits for it to settle, and draws it to a picture with SnapDOM. Only a
// browser can draw these apps: everything on screen comes from their JavaScript.

const QUALITY = 0.8
const DATA_PREFIX = `data:${LOOK.image.type};base64,`

// Settled: no new requests for QUIET_MS, and at least MIN_MS after loading (at most LOOK.settleMs).
const QUIET_MS = 600
const MIN_MS = 800

export async function lookAtApp(id: string, { page, device }: LookRequest): Promise<Looked> {
  // A tab out of sight draws nothing; another tab may be in sight.
  if (document.visibilityState === "hidden") return { errors: [], problem: "The Stitch tab is in the background, where it can't draw." }
  const { width, height } = LOOK.devices[device]
  const frame = document.createElement("iframe")
  const errors: string[] = []

  // The page reports its errors to its parent (build.ts's error reporting), as in the preview.
  const onMessage = (event: MessageEvent) => {
    const message = event.source === frame.contentWindow ? parseAppError(event) : undefined

    if (message !== undefined && errors.length < LOOK.errors) errors.push(message)
  }

  // On screen behind everything, not off it: browsers stop drawing frames they think can't be seen.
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
    frame.src = `${paths.preview(id)}${page.replace(/^\//, "")}`
    document.body.appendChild(frame)

    if (!(await within(loaded, LOOK.loadMs))) return { errors, problem: "The page didn't finish loading." }
    await settle(frame)
    const content = frame.contentDocument

    if (content === null) return { errors, problem: "The page couldn't be read." }
    const shown = Math.min(content.documentElement.scrollHeight, height * LOOK.screens)
    const capture = await snapdom(content.documentElement, { dpr: 1, embedFonts: true, clip: { x: 0, y: 0, width, height: shown } })
    const canvas = await capture.toCanvas()

    const image = canvas.toDataURL(LOOK.image.type, QUALITY).slice(DATA_PREFIX.length)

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

// Until the page stops fetching (its data, images, fonts) and its fonts are ready.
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
