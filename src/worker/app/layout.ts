import { IMAGE_TYPES } from "../../protocol"

// Where things are in a generated app, as its template lays them out, and how its files are served.
export const APP_LAYOUT = {
  /** The page, served as it is. */
  page: "index.html",
  /** The app's packages (dependencies, devDependencies). */
  manifest: "package.json",
  /** Served at the app's root as they are (styles.css, icons). */
  public: "public/",
  /** The page's own CSS, which the page links. */
  stylesheet: "public/styles.css",
  /** TypeScript, each file made JavaScript on its own (build.ts) and checked. */
  sources: "src/",
  /** The page's code, which the page loads (at its outputPath). */
  client: "src/main.tsx",
  /** The app's server, for every request that isn't a file. */
  server: "src/server.ts",
  /** The app itself, the file to show first. */
  main: "src/App.tsx",
  /** The template's helpers, written to the checker's rules (checker/react-rules.ts). */
  lib: {
    store: "src/lib/store.ts",
    stored: "src/lib/stored.ts",
    api: "src/lib/api.ts",
    db: "src/lib/db.ts",
    routes: "src/lib/routes.ts",
    clock: "src/lib/clock.ts",
  },
} as const

/** Where a source file's JavaScript is served: "src/lib/db.ts" → "lib/db.js"; JSON keeps its name ("data.json.js") beside a same-named module. */
export const outputPath = (path: string) =>
  (path.startsWith(APP_LAYOUT.sources) ? path.slice(APP_LAYOUT.sources.length) : path).replace(/\.json$/, ".json.js").replace(/\.(tsx?|jsx?)$/, ".js")

/** Where a public file is served: "public/images/cat.png" → "/images/cat.png". */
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

/** Whether `path` names a file served as it is (a picture, a font, text), not code to import. */
export function isAsset(path: string): boolean {
  const type = typeOf(path)

  return type !== undefined && !/javascript|json/.test(type)
}

/** Whether the app's file at `path` is bytes (a picture, a font, a sound) rather than text. */
export function isBinary(path: string): boolean {
  const type = typeOf(path)

  return type !== undefined && !/^text\/|json|svg/.test(type)
}
