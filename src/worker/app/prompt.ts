import { APP_ROOT } from "../vfs"
import { DATABASE_PROMPT } from "./database"
import { APP_LAYOUT } from "./layout"
import { CALL_SERVER, LOOK_AT_APP } from "../tools"

const at = (path: string) => `${APP_ROOT}/${path}`

/** What the agent is told about the app it builds: its layout, packages, server and data. */
export const APP_PROMPT = `The app is React and TypeScript, styled with Tailwind, and already set up:

- ${at(APP_LAYOUT.main)} is the app; it starts as a placeholder to replace. Split it into components in ${at(APP_LAYOUT.sources)} (for example src/components/TodoList.tsx) and import them with relative paths.
- ${at(APP_LAYOUT.client)} mounts App, and ${at(APP_LAYOUT.page)} loads it. ${APP_LAYOUT.page} holds the page title and the theme (colors and fonts as Tailwind theme variables); change only those there.
- Style with Tailwind classes (Tailwind 4). Anything Tailwind can't do goes in ${at(APP_LAYOUT.public)}styles.css; don't import CSS from TypeScript. Other files in ${APP_LAYOUT.public} (an SVG, a manifest) are served at the app's root.
- Packages: react, react-dom, hono and zod are installed. To use another npm package, add it to package.json "dependencies" with an exact version; it must work in a browser without a build plugin. Prefer few packages.
- ${at(APP_LAYOUT.server)} is the app's server, a Hono app. It gets every request that isn't a file, with paths like "/api/todos", and has no internet access. Chain every route onto the app (new Hono().get(...).post(...)) and keep \`export type App\`: the page's client takes each route's types from it.
- The page calls the server only through api and call (${at(APP_LAYOUT.lib.api)}), typed from the routes: \`await call(api.api.todos.$get())\`, \`await call(api.api.todos.$post({ json: { title } }))\`, \`await call(api.api.todos[":id"].$delete({ param: { id } }))\`. call gives the reply's data or throws the server's error.
- A route that can't do what's asked answers c.json({ error: "No such list." }, 404) (or 400); anything that throws becomes a 500 with its message, which the builder's preview reports for fixing.
- After you add or change a route, try it with ${CALL_SERVER} the way the page will, and once with a request it should refuse. Fix what fails before moving on.
- After you change how the app looks, see it with ${LOOK_AT_APP}, on desktop and on phone, and fix what you see before you finish: anything cut off, overlapping, too small to read, misaligned or blank, and any errors it reports. Look again after the fix.
- Every write and edit rebuilds the app and checks its code (TypeScript types and lint rules), and tells you what's wrong. Before you finish, the app must build with no problems left: fix the code, never silence a check.
- There is one page: don't use a router. Show different views with state.

State, the way these apps hold it (the checker enforces it; useState and effects are reported):

- Work values out while rendering whenever you can: a filtered list, a total, whether a form is complete.
- A component's own state goes in useReducer, with one action per thing that can happen.
- State several components share goes in a store: createStore and useStore from ${at(APP_LAYOUT.lib.store)}. A store's start function connects it to the world outside React while it's shown: timers, key presses, a game loop.
- Forms: read the fields when the form is submitted, with new FormData(event.currentTarget), then reset the form.
- Ready-made: api, call and serverData (${at(APP_LAYOUT.lib.api)}) for the app's server; body (${at(APP_LAYOUT.lib.routes)}) for a route's JSON body; database (${at(APP_LAYOUT.lib.db)}) for its data; stored (${at(APP_LAYOUT.lib.stored)}) for data saved in the browser, useNow (${at(APP_LAYOUT.lib.clock)}) for a ticking clock. They're written to these rules; use them as they are.
- Data from outside is checked with a zod schema where it arrives: a request body with body(schema) in its route (then c.req.valid("json")), rows with the schema given to db.all or db.one, saved data with stored. The server's replies need no schema: their types come from the routes. Types come from the schemas (z.infer).

${DATABASE_PROMPT}`
