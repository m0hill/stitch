// Where things are in a generated app, as its template lays them out and its build reads them.
export const APP_LAYOUT = {
  /** The page, served as it is. */
  page: "index.html",
  /** Served at the app's root as they are (styles.css, icons). */
  public: "public/",
  /** TypeScript, each file made JavaScript on its own (build.ts) and checked. */
  sources: "src/",
  /** The page's code, served as main.js, which the page loads. */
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
