import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

// The builder page renders only in the browser (ssr: false), so Pierre's viewers, which bring every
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

export default defineConfig({
  server: { host: "0.0.0.0", port: 8799, allowedHosts: true },
  // Vite's startup scan misses these: found later, they're bundled again, and a tab that misses the
  // reload (a phone in the background) mixes old and new copies of React and breaks.
  optimizeDeps: { include: [...BROWSER_ONLY, "@earendil-works/pi-schema", "lucide-react"] },
  resolve: {
    alias: {
      // ESLint (the app checker) requires esquery as CommonJS; its ES build would arrive as
      // `{ default }`, without `parse`.
      esquery: "esquery/dist/esquery.min.js",
    },
  },
  plugins: [
    browserOnly,
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})
