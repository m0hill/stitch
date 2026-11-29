import handler from "@tanstack/react-start/server-entry"
import { EARLY_SOCKET_SCRIPT } from "./early-socket"
import { parseRoute, paths, THUMBNAIL } from "./protocol"
import { AuthDO, chatgptRoute } from "./worker/auth"
import { AppDatabase, AppDataDO } from "./worker/app/database"
import { LibraryDO, library } from "./worker/library"
import { gate, isSignedIn } from "./worker/login"
import { modelsRoute } from "./worker/models"
import { PROJECT_DELETED, ProjectDO } from "./worker/project"
import { SiteDO, publishRoute, serveSite } from "./worker/publish"
import { Timing } from "./worker/timing"

export { AppDatabase, AppDataDO, AuthDO, LibraryDO, ProjectDO, SiteDO }

export default {
  async fetch(request, env) {
    // WHY: The session cookie has no Domain, so signed-in requests are always for Stitch and skip the site lookup.
    const signed = await isSignedIn(request, env)
    const site = signed ? undefined : await serveSite(request, env)

    if (site !== undefined) return site
    const timing = new Timing()
    const colo = request.cf?.colo

    if (colo !== undefined) timing.note("worker", colo)
    const response = await respond(request, env, signed, timing)
    timing.step("handle")

    return timing.apply(response)
  },
} satisfies ExportedHandler<Env>

async function respond(request: Request, env: Env, signed: boolean, timing: Timing): Promise<Response> {
  const blocked = await gate(request, env, signed)
  timing.step("gate")

  if (blocked !== undefined) return blocked
  const url = new URL(request.url)
  const route = parseRoute(url)

  if (route === undefined) return withEarlySocket(await handler.fetch(request))

  if (route.kind === "chatgpt") return await chatgptRoute(request, env)

  if (route.kind === "models") return modelsRoute(env)

  if (route.kind === "projects") return Response.json(await library(env).list())

  if (route.kind === "invalid") return new Response(route.reason, { status: 400 })
  const project = env.PROJECT.get(env.PROJECT.idFromName(route.id))

  try {
    switch (route.kind) {
      case "project":
        if (request.method !== "DELETE") return new Response("Use DELETE", { status: 405 })
        await project.destroy(route.id)

        return new Response(null, { status: 204 })
      case "preview":
        return route.path === undefined
          ? Response.redirect(`${url.origin}${paths.preview(route.id)}${url.search}`, 302)
          : await project.preview(request, route.path)
      case "socket":
        return await project.fetch(request)
      case "files":
        return Response.json(await project.files())
      case "publish":
        return await publishRoute(request, env, project)
      case "file":
        return await project.file(route.path)
      case "image":
        return await project.image(route.entry, route.index)
      case "thumbnail":
        return request.method === "PUT" ? await putThumbnail(request, project, route.id, route.version) : await getThumbnail(env, route.id, route.version)
      case "unknown":
        return new Response("Not found", { status: 404 })
    }
  } catch (error) {
    // WHY: A deleted project refuses work (worker/project.ts); RPC brings back only the error's message.
    if (error instanceof Error && error.message === PROJECT_DELETED) return new Response("This app was deleted.", { status: 410 })
    throw error
  }
}

// WHY: Read from the app list, so the home page never wakes a project to show it.
async function getThumbnail(env: Env, id: string, version: string): Promise<Response> {
  const thumbnail = await library(env).thumbnail(id)

  if (thumbnail === undefined) return new Response("Not found", { status: 404 })
  // WHY: The address names the version, so a picture asked for by its own version never changes.
  const cache = thumbnail.version === version ? "private, max-age=31536000, immutable" : "no-cache"

  return new Response(thumbnail.data, { headers: { "Content-Type": THUMBNAIL.type, "Cache-Control": cache } })
}

async function putThumbnail(request: Request, project: DurableObjectStub<ProjectDO>, id: string, version: string): Promise<Response> {
  if (request.headers.get("Content-Type") !== THUMBNAIL.type) return new Response(`Send ${THUMBNAIL.type}`, { status: 415 })
  const data = await request.arrayBuffer()

  if (data.byteLength === 0 || data.byteLength > THUMBNAIL.bytes) return new Response("Bad picture size", { status: 413 })

  return (await project.thumbnail(id, version, data)) ? new Response(null, { status: 204 }) : new Response("Out of date", { status: 409 })
}

// WHY: React hoists stylesheets ahead of JSX scripts in <head>, and browsers block inline scripts until
// preceding stylesheets finish loading, so prepend EARLY_SOCKET_SCRIPT at the response level.
function withEarlySocket(page: Response): Response {
  if (!(page.headers.get("Content-Type") ?? "").startsWith("text/html")) return page

  return new HTMLRewriter()
    .on("head", { element: (head) => void head.prepend(`<script>${EARLY_SOCKET_SCRIPT}</script>`, { html: true }) })
    .transform(page)
}
