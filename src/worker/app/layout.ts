import { IMAGE_TYPES } from "../../protocol"

export const APP_ROOT = "/app"

export const APP_LAYOUT = {
  page: "index.html",
  manifest: "package.json",
  public: "public/",
  stylesheet: "public/styles.css",
  sources: "src/",
  client: "src/main.tsx",
  server: "src/server.ts",
  main: "src/App.tsx",
  lib: {
    store: "src/lib/store.ts",
    stored: "src/lib/stored.ts",
    api: "src/lib/api.ts",
    db: "src/lib/db.ts",
    routes: "src/lib/routes.ts",
    clock: "src/lib/clock.ts",
  },
} as const

export const outputPath = (path: string) =>
  (path.startsWith(APP_LAYOUT.sources) ? path.slice(APP_LAYOUT.sources.length) : path).replace(/\.json$/, ".json.js").replace(/\.(tsx?|jsx?)$/, ".js")

export const publicUrl = (path: string) => `/${path.slice(APP_LAYOUT.public.length)}`

const TYPES: ReadonlyMap<string, string> = new Map([
  ["html", "text/html; charset=utf-8"],
  ["js", "text/javascript; charset=utf-8"],
  ["mjs", "text/javascript; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["json", "application/json; charset=utf-8"],
  ["webmanifest", "application/manifest+json"],
  ["txt", "text/plain; charset=utf-8"],
  ["svg", "image/svg+xml"],
  ...Object.entries(IMAGE_TYPES),
  ["jpeg", "image/jpeg"],
  ["avif", "image/avif"],
  ["ico", "image/x-icon"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["ttf", "font/ttf"],
  ["otf", "font/otf"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["ogg", "audio/ogg"],
  ["mp4", "video/mp4"],
  ["webm", "video/webm"],
])

const typeOf = (path: string) => TYPES.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase())

export const contentType = (path: string) => typeOf(path) ?? "application/octet-stream"

export function isAsset(path: string): boolean {
  const type = typeOf(path)

  return type !== undefined && !/javascript|json/.test(type)
}

export function isBinary(path: string): boolean {
  const type = typeOf(path)

  return type !== undefined && !/^text\/|json|svg/.test(type)
}
