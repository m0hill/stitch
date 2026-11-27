import handler from "@tanstack/react-start/server-entry"
import { imageType, parseRoute, paths } from "./protocol"

export { AppDatabase, AppDataDO } from "./worker/app/database"

export { AuthDO } from "./worker/auth"

export { ProjectDO } from "./worker/project"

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
        const data = await project.file(route.path)

        return data === undefined
          ? new Response("Not found", { status: 404 })
          : new Response(new Uint8Array(data), { headers: { "Content-Type": imageType(route.path) ?? "text/plain; charset=utf-8" } })
      }

      case "image": {
        const image = await project.image(route.entry, route.index)

        return image === undefined
          ? new Response("Not found", { status: 404 })
          : new Response(Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0)), {
              // An entry never changes, so neither does its image.
              headers: { "Content-Type": image.mimeType, "Cache-Control": "private, max-age=31536000, immutable" },
            })
      }

      case "unknown":
        return new Response("Not found", { status: 404 })
    }
  },
} satisfies ExportedHandler<Env>
