import handler from "@tanstack/react-start/server-entry"
import { PROJECT_ID } from "./protocol"

export { AppDatabase, AppDataDO } from "./worker/appdb"
export { AuthDO } from "./worker/auth"
export { ProjectDO } from "./worker/project"

// The project routes are protocol.ts's `paths`; everything else is the builder UI (TanStack Start).
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const [, area, ...rest] = url.pathname.split("/")
    const [id, ...after] = area === "api" && rest[0] === "projects" ? rest.slice(1) : area === "p" ? rest : []

    if (id === undefined) return await handler.fetch(request)
    if (!PROJECT_ID.test(id)) return new Response("Bad project id", { status: 400 })
    const project = env.PROJECT.get(env.PROJECT.idFromName(id))

    if (area === "p") {
      // Apps link files relatively, so the preview root needs its trailing slash.
      if (after.length === 0) return Response.redirect(`${url.origin}/p/${id}/${url.search}`, 302)

      let path: string
      try {
        path = `/${after.map(decodeURIComponent).join("/")}`
      } catch {
        return new Response("Bad path", { status: 400 })
      }

      return await project.preview(request, path)
    }

    const route = after.join("/")
    if (route === "ws") return await project.fetch(request)
    if (route === "files") return Response.json(await project.files())
    if (route === "file") {
      const text = await project.file(url.searchParams.get("path") ?? "")

      return text === undefined
        ? new Response("Not found", { status: 404 })
        : new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } })
    }

    return new Response("Not found", { status: 404 })
  },
} satisfies ExportedHandler<Env>
