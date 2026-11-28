import { handleAssetRequest } from "@cloudflare/worker-bundler"
import type { AppBindings } from "./database"
import { brokenPage, type AppBuilder } from "./build"

type App = {
  builder: AppBuilder
  loader: WorkerLoader
  /** Names this app's code in the loader's cache. */
  name: string
  env: AppBindings
}

/** Serves the app as it runs: its files first, everything else from its server. */
export async function serveApp(app: App, request: Request, path: string): Promise<Response> {
  const build = await app.builder.build()

  if (!build.ok) {
    return new Response(brokenPage(build.error), {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    })
  }

  const target = new URL(request.url)
  target.pathname = path
  const appRequest = new Request(target, request)
  const asset = await handleAssetRequest(appRequest, build.app.assetManifest, build.assets, build.app.assetConfig)

  if (asset !== null) return asset

  const server = app.loader.get(`${app.name}:${build.version}`, () => ({
    compatibilityDate: "2026-10-01",
    mainModule: build.app.mainModule,
    modules: build.app.modules,
    // No internet. Its one way out is its env.
    globalOutbound: null,
    env: app.env,
  }))

  try {
    return await server.getEntrypoint().fetch(appRequest)
  } catch (error) {
    return new Response(`The app's server failed: ${String(error)}`, { status: 500 })
  }
}
