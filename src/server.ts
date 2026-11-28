import handler from "@tanstack/react-start/server-entry"
import { chatgptRoute } from "./worker/auth"
import { library } from "./worker/library"
import { gate, isSignedIn } from "./worker/login"
import { modelsRoute } from "./worker/models"
import { publishRoute, serveSite } from "./worker/publish"
import { EARLY_SOCKET_SCRIPT } from "./early-socket"
import { parseRoute, paths } from "./protocol"
import { Timing } from "./worker/timing"

export { AppDatabase, AppDataDO } from "./worker/app/database"

export { AuthDO } from "./worker/auth"

export { ProjectDO } from "./worker/project"

export { SiteDO } from "./worker/publish"

export { LibraryDO } from "./worker/library"

export default {
  async fetch(request, env) {
    // Only a request without Stitch's session can be a published app's visitor.
    const signed = await isSignedIn(request, env)
    // A published app answers as itself, without Stitch's timings.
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

  if (url.pathname === paths.chatgpt) return await chatgptRoute(request, env)

  if (url.pathname === paths.models) return modelsRoute(env)

  if (url.pathname === paths.projects) return Response.json(await library(env).list())

  const route = parseRoute(url)

  if (route === undefined) return withEarlySocket(await handler.fetch(request))

  if (route.kind === "invalid") return new Response(route.reason, { status: 400 })
  const project = env.PROJECT.get(env.PROJECT.idFromName(route.id))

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

    case "unknown":
      return new Response("Not found", { status: 404 })
  }
}

// EARLY_SOCKET_SCRIPT first in the head, before the stylesheet React puts there: a browser runs an
// inline script only once the stylesheets before it have loaded.
function withEarlySocket(page: Response): Response {
  if (!(page.headers.get("Content-Type") ?? "").startsWith("text/html")) return page

  return new HTMLRewriter()
    .on("head", { element: (head) => void head.prepend(`<script>${EARLY_SOCKET_SCRIPT}</script>`, { html: true }) })
    .transform(page)
}
