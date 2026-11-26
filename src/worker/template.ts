// What every app starts as: a React page, styled with Tailwind, and a small Hono server. The
// builder prompt (prompt.ts) describes this layout to the agent; build.ts builds it.

export const TEMPLATE = {
  "package.json": `${JSON.stringify(
    {
      private: true,
      type: "module",
      dependencies: { hono: "4.10.4", react: "19.2.0", "react-dom": "19.2.0" },
      devDependencies: { "@types/react": "19.2.18", "@types/react-dom": "19.2.7" },
    },
    null,
    2,
  )}\n`,

  "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My app</title>
    <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.1.16"></script>
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.js"></script>
  </body>
</html>
`,

  "public/styles.css": `/* Styles Tailwind classes don't cover. */
`,

  "src/main.tsx": `import { createRoot } from "react-dom/client"
import { App } from "./App"

createRoot(document.getElementById("root")!).render(<App />)
`,

  "src/App.tsx": `export function App() {
  return (
    <main className="grid min-h-screen place-items-center bg-stone-50 text-stone-400">
      <p>Your app will appear here.</p>
    </main>
  )
}
`,

  "src/server.ts": `import { Hono } from "hono"

type SqlValue = string | number | null

type Env = {
  DB: {
    query<Row>(sql: string, ...params: SqlValue[]): Promise<Row[]>
    run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }>
  }
}

const app = new Hono<{ Bindings: Env }>()

app.get("/api/health", (c) => c.json({ ok: true }))

export default app
`,
} satisfies Record<string, string>
