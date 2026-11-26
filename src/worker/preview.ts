import { APP_ROOT, type SqliteFs } from "./vfs"

export const PREVIEW_PROMPT = `The app is shown to the person in a live preview, rebuilt after every change:

- ${APP_ROOT}/index.html is the entry page. Write plain HTML, CSS, and modern JavaScript (ES modules). Link other files with relative paths ("./app.js", "./style.css"), never absolute ones.
- Libraries come from a CDN with an exact version, for example <script type="module">import confetti from "https://esm.sh/canvas-confetti@1.9.3"</script>. Tailwind works through "https://cdn.tailwindcss.com".
- For a backend, write ${APP_ROOT}/worker.js: an ES module whose default export has fetch(request, env). The preview sends it every request that doesn't match a file, with the path relative to the app ("/api/todos"). From the page, call it with relative URLs ("./api/todos"). It has no internet access.`

type App = {
  fs: SqliteFs
  loader: WorkerLoader
  /** Names this app's code in the loader's cache. */
  name: string
  env: Record<string, unknown>
}

export async function preview(app: App, request: Request, path: string): Promise<Response> {
  const filePath = path.endsWith("/") ? `${path}index.html` : path
  const file = await app.fs.appFile(filePath)
  if (file !== undefined) {
    return new Response(file, { headers: { "Content-Type": contentType(filePath), "Cache-Control": "no-store" } })
  }

  const files = await app.fs.appFiles()
  if (!files.some((entry) => entry.path === "worker.js")) {
    return path === "/"
      ? new Response(EMPTY, { headers: { "Content-Type": contentType("index.html") } })
      : new Response("Not found", { status: 404 })
  }

  const { version } = await app.fs.state()
  const modules: Record<string, string> = {}
  for (const entry of files.filter((entry) => entry.path.endsWith(".js"))) {
    modules[entry.path] = new TextDecoder().decode(await app.fs.appFile(entry.path))
  }
  const worker = app.loader.get(`${app.name}:${version}`, () => ({
    compatibilityDate: "2026-10-01",
    mainModule: "worker.js",
    modules,
    // No internet. Its one way out is its env.
    globalOutbound: null,
    env: app.env,
  }))
  const target = new URL(request.url)
  target.pathname = path

  try {
    return await worker.getEntrypoint().fetch(new Request(target, request))
  } catch (error) {
    return new Response(`The app's worker.js failed: ${String(error)}`, { status: 500 })
  }
}

const EMPTY = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<body style="margin:0;height:100vh;display:grid;place-items:center;font:15px system-ui,sans-serif;color-scheme:light dark;color:GrayText;background:Canvas">
Your app will appear here.</body>`

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  txt: "text/plain; charset=utf-8",
}

const contentType = (path: string): string =>
  TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream"
