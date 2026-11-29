import type { AppBindings } from "./database"
import { brokenPage, isVendored, type Build } from "./build"
import { contentType } from "./layout"

type App = {
  build: Build
  loader: WorkerLoader
  name: string
  env: AppBindings
}

function decodePath(path: string): string | undefined {
  try {
    return path.split("/").map(decodeURIComponent).join("/")
  } catch {
    return undefined
  }
}

export async function serveApp(app: App, request: Request, path: string): Promise<Response> {
  const { build } = app

  if (build.kind !== "built") {
    return new Response(brokenPage(build.error), {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    })
  }

  const decoded = decodePath(path)

  if (decoded === undefined) return new Response("Bad path", { status: 400 })
  const filePath = decoded.endsWith("/") ? `${decoded}index.html` : decoded
  const file = build.page.get(filePath)

  if (file !== undefined && (request.method === "GET" || request.method === "HEAD")) {
    return new Response(request.method === "HEAD" ? null : file, {
      headers: {
        "Content-Type": contentType(filePath),
        "Cache-Control": isVendored(filePath) ? "public, max-age=31536000, immutable" : "no-cache",
      },
    })
  }

  const target = new URL(request.url)
  target.pathname = path
  const appRequest = new Request(target, request)
  const { server } = build

  const worker = app.loader.get(`${app.name}:${server.version}`, () => ({
    compatibilityDate: "2026-10-01",
    // WHY: esm.sh packages may import Node built-ins (e.g. node:buffer).
    compatibilityFlags: ["nodejs_compat"],
    mainModule: server.mainModule,
    // WHY: the loader types a plain string module by its name (.js only), and packages are vendored as .mjs.
    modules: Object.fromEntries(Object.entries(server.modules).map(([path, code]) => [path, { js: code }])),
    globalOutbound: null,
    env: app.env,
  }))

  try {
    return await worker.getEntrypoint().fetch(appRequest)
  } catch (error) {
    return new Response(`The app's server failed: ${String(error)}`, { status: 500 })
  }
}
