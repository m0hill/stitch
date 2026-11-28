import { APP_ROOT } from "../vfs"
import { DATABASE_PROMPT } from "./database"
import { APP_LAYOUT } from "./layout"

const at = (path: string) => `${APP_ROOT}/${path}`

/** What the agent is told about the app it builds: its layout, packages, server and data. */
export const APP_PROMPT = `The app is React and TypeScript, styled with Tailwind, and already set up:

- ${at(APP_LAYOUT.main)} is the app; it starts as a placeholder to replace. Split it into components in ${at(APP_LAYOUT.sources)} (for example src/components/TodoList.tsx) and import them with relative paths.
- ${at(APP_LAYOUT.client)} mounts App, and ${at(APP_LAYOUT.page)} loads it. ${APP_LAYOUT.page} holds the page title and the theme (colors and fonts as Tailwind theme variables); change only those there.
- Style with Tailwind classes (Tailwind 4). Anything Tailwind can't do goes in ${at(APP_LAYOUT.public)}styles.css; don't import CSS from TypeScript. Other files in ${APP_LAYOUT.public} (an SVG, a manifest) are served at the app's root.
- Packages: react, react-dom, hono and zod are installed. To use another npm package, add it to package.json "dependencies" with an exact version; it must work in a browser without a build plugin. Prefer few packages.
- ${at(APP_LAYOUT.server)} is the app's server, a Hono app. It gets every request that isn't a file, with paths like "/api/todos". The page calls it with relative URLs, fetch("./api/todos"), never "/api/todos". The server has no internet access.
- Every write and edit rebuilds the app and checks its code (TypeScript types and lint rules), and tells you what's wrong. Before you finish, the app must build with no problems left: fix the code, never silence a check.
- There is one page: don't use a router. Show different views with state.

State, the way these apps hold it (the checker enforces it; useState and effects are reported):

- Work values out while rendering whenever you can: a filtered list, a total, whether a form is complete.
- A component's own state goes in useReducer, with one action per thing that can happen.
- State several components share goes in a store: createStore and useStore from ${at(APP_LAYOUT.lib.store)}. A store's start function connects it to the world outside React while it's shown: timers, key presses, a game loop.
- Forms: read the fields when the form is submitted, with new FormData(event.currentTarget), then reset the form.
- Ready-made: serverData and callServer (${at(APP_LAYOUT.lib.server)}) for the app's server, stored (${at(APP_LAYOUT.lib.stored)}) for data saved in the browser, useNow (${at(APP_LAYOUT.lib.clock)}) for a ticking clock. They're written to these rules; use them as they are.
- Data from outside (the server's replies, saved data, request bodies in server.ts) is checked with a zod schema at the point it arrives: the helpers take one, and the server checks bodies with schema.safeParse(await c.req.json()). Types come from the schemas (z.infer).

${DATABASE_PROMPT}`
