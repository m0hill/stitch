import { DATABASE_TYPE } from "./database"
import { APP_LAYOUT } from "./layout"

// The page's theme until the builder gives the app its own: plain on purpose, with the names the
// design skill and the look checks use.
const PLACEHOLDER_THEME = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap" />
    <style type="text/tailwindcss">
      @theme {
        --color-paper: #fafafa;
        --color-surface: #ffffff;
        --color-ink: #171717;
        --color-muted: #595959;
        --color-accent: #171717;
        --color-on-accent: #ffffff;
        --font-display: "Inter", sans-serif;
        --font-sans: "Inter", sans-serif;
      }

      @layer base {
        body {
          background: var(--color-paper);
          color: var(--color-ink);
        }
      }
    </style>`

// What every app starts as: a React page styled with Tailwind, and a small Hono server. src/lib
// holds what the checker's rules (no useState, no effects) point the agent to.
export const appTemplate = () => ({
  "package.json": `${JSON.stringify(
    {
      private: true,
      type: "module",
      dependencies: { hono: "4.10.4", react: "19.2.0", "react-dom": "19.2.0", zod: "4.6.7" },
      devDependencies: { "@types/react": "19.2.18", "@types/react-dom": "19.2.7" },
    },
    null,
    2,
  )}\n`,

  [APP_LAYOUT.page]: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My app</title>
    <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.1.16"></script>
    ${PLACEHOLDER_THEME}
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.js"></script>
  </body>
</html>
`,

  [`${APP_LAYOUT.public}styles.css`]: `/* Styles Tailwind classes don't cover. */
`,

  [APP_LAYOUT.client]: `import { createRoot } from "react-dom/client"
import { App } from "./App"

createRoot(document.getElementById("root")!).render(<App />)
`,

  [APP_LAYOUT.main]: `export function App() {
  return (
    <main className="grid min-h-screen place-items-center bg-paper text-muted">
      <p>Your app will appear here.</p>
    </main>
  )
}
`,

  [APP_LAYOUT.lib.store]: `import { useSyncExternalStore } from "react"

/** A value that lives outside components: read it with useStore, change it with set. */
export type Store<T> = {
  get: () => T
  set: (next: T | ((current: T) => T)) => void
  subscribe: (listener: () => void) => () => void
}

/**
 * Makes a store. \`start\` connects it to the world outside React (a timer, key presses, a game
 * loop) while any component reads it, and returns what disconnects it:
 *
 *   const game = createStore(newGame(), (self) => {
 *     const timer = setInterval(() => self.set((state) => step(state)), 120)
 *     return () => clearInterval(timer)
 *   })
 */
export function createStore<T>(initial: T, start?: (self: Store<T>) => () => void): Store<T> {
  let value = initial
  let stop: (() => void) | undefined
  const listeners = new Set<() => void>()

  const self: Store<T> = {
    get: () => value,
    set: (next) => {
      value = next instanceof Function ? next(value) : next

      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)

      if (listeners.size === 1 && start !== undefined) stop = start(self)

      return () => {
        listeners.delete(listener)

        if (listeners.size === 0) {
          stop?.()
          stop = undefined
        }
      }
    },
  }

  return self
}

/** The store's value, kept current as it changes. */
export const useStore = <T,>(store: Store<T>): T => useSyncExternalStore(store.subscribe, store.get, store.get)
`,

  [APP_LAYOUT.lib.stored]: `import type { z } from "zod"
import { createStore, type Store } from "./store"

/**
 * A store saved in this browser (localStorage) under \`key\`, read back through \`schema\`, and kept
 * in step with the app's other tabs. Starts as \`initial\` when nothing valid is saved.
 */
export function stored<T>(key: string, schema: z.ZodType<T>, initial: T): Store<T> {
  const read = (): T => {
    try {
      const text = localStorage.getItem(key)
      const parsed = text === null ? undefined : schema.safeParse(JSON.parse(text))

      return parsed?.success === true ? parsed.data : initial
    } catch {
      return initial
    }
  }

  const store = createStore(read(), (self) => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) self.set(read())
    }

    addEventListener("storage", onStorage)

    return () => removeEventListener("storage", onStorage)
  })

  return {
    ...store,
    set: (next) => {
      store.set(next)

      try {
        localStorage.setItem(key, JSON.stringify(store.get()))
      } catch {
        // Storage is blocked (a private window): the value lasts until the page closes.
      }
    },
  }
}
`,

  [APP_LAYOUT.lib.server]: `import type { z } from "zod"
import { createStore, type Store } from "./store"

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

/** Calls the app's server at \`path\` ("api/todos"), sending \`body\` as JSON, and checks the reply with \`schema\`. */
export async function callServer<T, Body>(path: string, schema: z.ZodType<T>, method: Method = "GET", body?: Body): Promise<T> {
  const response = await fetch("./" + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) throw new Error(path + " failed: " + response.status + " " + (await response.text()))

  return schema.parse(await response.json())
}

export type ServerData<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "failed"; error: string }

/**
 * What the server returns for \`path\`, as a store: loaded while a component reads it. Call
 * refresh after changing it on the server.
 */
export function serverData<T>(path: string, schema: z.ZodType<T>): Store<ServerData<T>> & { refresh: () => Promise<void> } {
  const refresh = async () => {
    try {
      store.set({ status: "ready", data: await callServer(path, schema) })
    } catch (error) {
      store.set({ status: "failed", error: error instanceof Error ? error.message : String(error) })
    }
  }

  const store = createStore<ServerData<T>>({ status: "loading" }, () => {
    void refresh()

    return () => {}
  })

  return { ...store, refresh }
}
`,

  [APP_LAYOUT.lib.clock]: `import { createStore, useStore, type Store } from "./store"

const clocks = new Map<number, Store<number>>()

function clock(everyMs: number): Store<number> {
  const existing = clocks.get(everyMs)

  if (existing !== undefined) return existing

  const made = createStore(Date.now(), (self) => {
    self.set(Date.now())
    const timer = setInterval(() => self.set(Date.now()), everyMs)

    return () => clearInterval(timer)
  })

  clocks.set(everyMs, made)

  return made
}

/** The time now (Date.now()), updated every \`everyMs\` while the component shows. */
export const useNow = (everyMs = 1000): number => useStore(clock(everyMs))
`,

  [APP_LAYOUT.server]: `import { Hono } from "hono"

${DATABASE_TYPE}

const app = new Hono<{ Bindings: Env }>()

app.get("/api/health", (c) => c.json({ ok: true }))

export default app
`,
}) satisfies Record<string, string>
