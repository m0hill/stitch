import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  server: { host: "0.0.0.0", port: 8799, allowedHosts: true },
  resolve: {
    alias: {
      // ESLint (the app checker) requires esquery as CommonJS; its ES build would arrive as
      // `{ default }`, without `parse`.
      esquery: "esquery/dist/esquery.min.js",
    },
  },
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})
