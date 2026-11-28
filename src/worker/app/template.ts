import { APP_LAYOUT, outputPath, publicUrl } from "./layout"
import TEMPLATE_PACKAGES from "./packages/template.json"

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
  [APP_LAYOUT.manifest]: `${JSON.stringify(
    {
      private: true,
      type: "module",
      // Built ahead with Stitch (scripts/packages.ts), so a new app needs nothing from the internet.
      dependencies: TEMPLATE_PACKAGES.dependencies,
      devDependencies: TEMPLATE_PACKAGES.devDependencies,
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
    <link rel="stylesheet" href=".${publicUrl(APP_LAYOUT.stylesheet)}" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./${outputPath(APP_LAYOUT.client)}"></script>
  </body>
</html>
`,

  [APP_LAYOUT.stylesheet]: `/* Styles Tailwind classes don't cover. */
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

  [APP_LAYOUT.lib.api]: `import { hc, type ClientResponse } from "hono/client"
import { z } from "zod"
import type { App } from "../server"
import { createStore, type Store } from "./store"

/**
 * The app's server, typed from its routes in src/server.ts:
 *
 *   const todos = await call(api.api.todos.$get())
 *   await call(api.api.todos.$post({ json: { title } }))
 */
export const api = hc<App>("./")

const errorReply = z.object({ error: z.string() })

type Reply = ClientResponse<unknown, number, string>

/** What a reply carries when the server succeeded. */
type Success<R> = R extends ClientResponse<infer T, infer Status, string> ? (Status extends 200 | 201 | 202 ? T : never) : never

/**
 * The reply's data, once the server has succeeded. Otherwise it throws the server's error; one
 * from a fault in the server (a 500) is also reported to the builder, so it can be fixed.
 */
export async function call<R extends Reply>(request: Promise<R>): Promise<Success<R>> {
  const response = await request

  if (!response.ok) {
    const error = new Error(\`\${response.url}: \${response.status} \${errorIn(await response.text())}\`)

    if (response.status >= 500) reportError(error)
    throw error
  }

  const data = await response.json()

  // SAFETY: the status is 2xx, and the server's route declares the body it sends with it.
  return data as Success<R>
}

// The server's { error } when it sent one, or whatever it sent.
function errorIn(text: string): string {
  try {
    const reply = errorReply.safeParse(JSON.parse(text))

    return reply.success ? reply.data.error : text
  } catch {
    return text
  }
}

export type ServerData<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "failed"; error: string }

/**
 * What \`load\` gets from the server, as a store: loaded while a component reads it. Call refresh
 * after changing it on the server:
 *
 *   export const todos = serverData(() => call(api.api.todos.$get()))
 */
export function serverData<T>(load: () => Promise<T>): Store<ServerData<T>> & { refresh: () => Promise<void> } {
  const refresh = async () => {
    try {
      store.set({ status: "ready", data: await load() })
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

  [APP_LAYOUT.lib.db]: `import type { z } from "zod"

/** What SQLite keeps in a column. */
type SqlValue = string | number | null

/** The app's SQLite: the server's c.env.DB. */
export type Database = {
  query: (sql: string, ...params: SqlValue[]) => Promise<Record<string, SqlValue>[]>
  run: (sql: string, ...params: SqlValue[]) => Promise<{ changes: number }>
}

/** A value written into SQL: true and false are kept as 1 and 0. */
type Value = SqlValue | boolean

/** SQL with a ? for each value, and the values in order. */
type Statement = { sql: string; params: SqlValue[] }

// Each value becomes a ? parameter, so it's never read as SQL and the count always matches.
function statement(strings: TemplateStringsArray, values: Value[]): Statement {
  const sql = strings.reduce((text, part, index) => \`\${text}\${part}\${index < values.length ? "?" : ""}\`, "")
  const params = values.map((value) => (value === true ? 1 : value === false ? 0 : value))

  return { sql, params }
}

// The SQL goes with the error, so a failed query says which one.
async function attempt<T>(sql: string, work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    throw new Error(\`\${error instanceof Error ? error.message : String(error)}\\nin SQL: \${sql.trim()}\`, { cause: error })
  }
}

/**
 * The app's database, queried with SQL written as tagged templates. Values go straight into the
 * text; each becomes a ? parameter:
 *
 *   const db = database(c.env.DB)
 *   const todos = await db.all(todo)\`SELECT * FROM todos WHERE done = \${false} ORDER BY created\`
 *   const added = await db.run\`INSERT INTO todos (id, title, done, created) VALUES (\${id}, \${title}, \${false}, \${Date.now()})\`
 *
 * Every row read is checked against the given zod schema. SQLite gives 0 and 1 for true and
 * false: read those columns with z.coerce.boolean().
 */
export function database(db: Database) {
  const all =
    <T>(schema: z.ZodType<T>) =>
    async (strings: TemplateStringsArray, ...values: Value[]): Promise<T[]> => {
      const { sql, params } = statement(strings, values)
      const rows = await attempt(sql, db.query(sql, ...params))

      return rows.map((row) => {
        const parsed = schema.safeParse(row)

        if (!parsed.success) throw new Error(\`A row doesn't match its schema: \${parsed.error.message}\\nin SQL: \${sql.trim()}\`)

        return parsed.data
      })
    }

  return {
    /** Every row the query returns. */
    all,

    /** The query's first row, or undefined when there's none. */
    one:
      <T>(schema: z.ZodType<T>) =>
      async (strings: TemplateStringsArray, ...values: Value[]): Promise<T | undefined> =>
        (await all(schema)(strings, ...values))[0],

    /** Runs a change (INSERT, UPDATE, DELETE, CREATE TABLE); resolves to how many rows it changed. */
    run: async (strings: TemplateStringsArray, ...values: Value[]): Promise<number> => {
      const { sql, params } = statement(strings, values)

      return (await attempt(sql, db.run(sql, ...params))).changes
    },
  }
}
`,

  [APP_LAYOUT.lib.routes]: `import type { Context } from "hono"
import { validator } from "hono/validator"
import { z } from "zod"

/** A route's JSON body, checked with \`schema\`: a body that doesn't match gets a 400 with what's wrong. */
export const body = <T>(schema: z.ZodType<T>) =>
  validator("json", (value, c) => {
    const parsed = schema.safeParse(value)

    return parsed.success ? parsed.data : c.json({ error: z.prettifyError(parsed.error) }, 400)
  })

/** The server's answer to anything that throws: a 500 whose error says what went wrong. */
export function failed(error: Error, c: Context) {
  console.error(error)

  return c.json({ error: error.message }, 500)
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
import type { Database } from "./lib/db"
import { failed } from "./lib/routes"

type Env = { DB: Database }

// Every route is chained onto the app, so the page's api (src/lib/api.ts) knows each one's input and reply.
const app = new Hono<{ Bindings: Env }>()
  .onError(failed)
  .get("/api/health", (c) => c.json({ ok: true }))

export type App = typeof app

export default app
`,
}) satisfies Record<string, string>
