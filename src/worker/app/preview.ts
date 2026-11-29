import type { AppBindings } from "./database"
import { brokenPage, isVendored, type Build } from "./build"
import { contentType } from "./layout"

/** How Stitch's Dynamic Workers run: an app's server and the checker. esm.sh packages may import Node built-ins (node:buffer). */
export const RUNTIME = { compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_compat"] }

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

  if (!build.ok) {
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
    ...RUNTIME,
    mainModule: server.mainModule,
    modules: server.modules,
    globalOutbound: null,
    env: app.env,
  }))

  try {
    return await worker.getEntrypoint().fetch(appRequest)
  } catch (error) {
    return new Response(`The app's server failed: ${String(error)}`, { status: 500 })
  }
}
