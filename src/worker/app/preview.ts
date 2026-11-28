import type { AppBindings } from "./database"
import { brokenPage, isVendored, type AppBuilder } from "./build"
import { imageType } from "../../protocol"

type App = {
  builder: AppBuilder
  loader: WorkerLoader
  /** Names this app's code in the loader's cache. */
  name: string
  env: AppBindings
}

const TYPES = new Map([
  ["js", "text/javascript; charset=utf-8"],
  ["mjs", "text/javascript; charset=utf-8"],
  ["html", "text/html; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["json", "application/json; charset=utf-8"],
  ["txt", "text/plain; charset=utf-8"],
  ["webmanifest", "application/manifest+json"],
  ["ico", "image/x-icon"],
])

const contentType = (path: string) => imageType(path) ?? TYPES.get(path.slice(path.lastIndexOf(".") + 1)) ?? "application/octet-stream"

/** Serves the app as it runs: its files first, everything else from its server. */
export async function serveApp(app: App, request: Request, path: string): Promise<Response> {
  const build = await app.builder.build()

  if (!build.ok) {
    return new Response(brokenPage(build.error), {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    })
  }

  const file = build.page.get(path.endsWith("/") ? `${path}index.html` : path)

  if (file !== undefined && (request.method === "GET" || request.method === "HEAD")) {
    return new Response(request.method === "HEAD" ? null : file, {
      headers: {
        "Content-Type": contentType(path.endsWith("/") ? "index.html" : path),
        // A package's module never changes at its path; the app's own files change with every edit.
        "Cache-Control": isVendored(path) ? "public, max-age=31536000, immutable" : "no-cache",
      },
    })
  }

  const target = new URL(request.url)
  target.pathname = path
  const appRequest = new Request(target, request)
  const { server } = build

  const worker = app.loader.get(`${app.name}:${server.version}`, () => ({
    compatibilityDate: "2026-10-01",
    // Packages from esm.sh may use Node's modules (node:buffer).
    compatibilityFlags: ["nodejs_compat"],
    mainModule: server.mainModule,
    modules: server.modules,
    // No internet. Its one way out is its env.
    globalOutbound: null,
    env: app.env,
  }))

  try {
    return await worker.getEntrypoint().fetch(appRequest)
  } catch (error) {
    return new Response(`The app's server failed: ${String(error)}`, { status: 500 })
  }
}
