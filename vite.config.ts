import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { execFile } from "node:child_process"
import { defineConfig, type Plugin } from "vite"

// WHY: The builder page renders only in the browser (ssr: false), so Pierre's viewers, which bring every
// Shiki language, are left out of the Worker: it would pass Cloudflare's size limit.
const BROWSER_ONLY = ["@pierre/diffs/react", "@pierre/trees/react", "@pierre/words/react"]

const browserOnly: Plugin = {
  name: "browser-only",
  enforce: "pre",
  applyToEnvironment: (environment) => environment.name === "ssr",
  resolveId: (id) => (BROWSER_ONLY.includes(id) ? "\0browser-only" : undefined),
  load: (id) =>
    id === "\0browser-only"
      ? `const unavailable = () => { throw new Error("Rendered only in the browser.") }
export const File = unavailable, FileTree = unavailable, useFileTree = unavailable, Markdown = unavailable`
      : undefined,
}

// WHY: The app checker runs from its own bundle (scripts/checker.ts), which Vite doesn't watch.
const CHECKER = `${import.meta.dirname}/src/worker/app/checker/`

const rebuildChecker: Plugin = {
  name: "rebuild-checker",
  apply: "serve",
  configureServer: (server) => {
    server.watcher.on("change", (file) => {
      if (file.startsWith(CHECKER) && !file.startsWith(`${CHECKER}generated/`)) {
        execFile("node", ["scripts/checker.ts"], (error, _out, errors) => error && server.config.logger.error(errors))
      }
    })
  },
}

export default defineConfig({
  server: { host: "0.0.0.0", port: 8799, allowedHosts: true },
  // WHY: Vite's startup scan misses these: found later, they're bundled again, and a tab that misses the
  // reload (a phone in the background) mixes old and new copies of React and breaks.
  optimizeDeps: { include: [...BROWSER_ONLY, "@earendil-works/pi-schema", "lucide-react"] },
  plugins: [
    browserOnly,
    rebuildChecker,
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})
