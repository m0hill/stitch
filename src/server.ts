import handler from "@tanstack/react-start/server-entry"
import { parseRoute, paths } from "./protocol"

export { AppDatabase, AppDataDO } from "./worker/appdb"

export { AuthDO } from "./worker/auth"

export { ProjectDO } from "./worker/project"

// Project URLs go to the project's object; everything else is the builder UI (TanStack Start).
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const route = parseRoute(url)

    if (route === undefined) return await handler.fetch(request)

    if (route.kind === "invalid") return new Response(route.reason, { status: 400 })
    const project = env.PROJECT.get(env.PROJECT.idFromName(route.id))

    switch (route.kind) {
      case "preview":
        return route.path === undefined
          ? Response.redirect(`${url.origin}${paths.preview(route.id)}${url.search}`, 302)
          : await project.preview(request, route.path)
      case "socket":
        return await project.fetch(request)
      case "files":
        return Response.json(await project.files())
      case "file": {
        const text = await project.file(route.path)

        return text === undefined
          ? new Response("Not found", { status: 404 })
          : new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } })
      }

      case "unknown":
        return new Response("Not found", { status: 404 })
    }
  },
} satisfies ExportedHandler<Env>
