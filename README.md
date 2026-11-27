# Stitch

A small app builder that runs entirely on Cloudflare. Someone describes an app in a chat, an agent writes it, and a live preview updates beside the chat.

## How it works

One Worker serves everything. `src/server.ts` is its entry: it sends `/api/projects/<id>/*` and `/p/<id>/*` to that project's Durable Object, and everything else to the UI.

| Piece | What it does |
|---|---|
| `src/protocol.ts` | What the browser and the Worker share: the project URLs and id format, and every message over a project's WebSocket. |
| `src/routes/` | The UI, in [TanStack Start](https://tanstack.com/start) with Tailwind: the home page (`index.tsx`) and the builder (`project.$id.tsx`, chat beside a preview and a code view). |
| `src/components/`, `src/lib/` | Its parts, and `useProject()`, which keeps a project's chat and files in sync. Your apps are listed from `localStorage`. |
| `src/worker/project.ts` | `ProjectDO`, one per app. Runs a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) Harness on the object's SQLite, so a run survives eviction and resumes on the alarm, and streams the chat to browsers. |
| `src/worker/chat.ts` | Turns pi-durable's conversation view into the chat the UI shows: what each side said, and whether the builder is working. |
| `src/worker/tools.ts` | The builder's tools: pi-durable's `read`, `write` and `edit`, `list_files`, and `database`. |
| `src/worker/prompt.ts` | What the agent is told: who it talks to, then `app/prompt.ts`. |
| `src/worker/app/` | Everything a generated app relies on, so a change to apps lands here. `layout.ts` names its files; `template.ts` is what it starts as (React + TypeScript with Tailwind and zod, a [Hono](https://hono.dev) server, and helpers in `src/lib` for stores, saved data, server data and a clock); `prompt.ts` describes both to the agent. |
| `src/worker/app/build.ts` | Builds the app with [`@cloudflare/worker-bundler`](https://www.npmjs.com/package/@cloudflare/worker-bundler) (esbuild in the Worker), once per file version. Installs npm packages from `package.json` once and keeps them in the project's SQLite. A missing package or import is a build error. `preview.ts` serves the build. |
| `src/worker/app/check.ts`, `checker/` | After every write or edit, tells the agent whether the app builds and what the checker found: TypeScript type errors (TypeScript 6 with its declaration files bundled), React's rules of hooks, no `useState` or effects (`checker/react-rules.ts`, whose messages point to the helpers), and the anti-slop lint rules copied from hearth (`anti-slop/UPSTREAM.md`), run through ESLint. Problems with a sure fix (spacing) are fixed in place. Loaded only when a check runs. |
| `src/worker/app/database.ts` | Each app's database: SQLite in its own Durable Object (`AppDataDO`), so an app never reaches the project's files or chat. The app's server gets it as `env.DB` (`query` and `run`) through the `AppDatabase` entrypoint; the agent uses the same database through the `database` tool. |
| `src/worker/vfs.ts` | The project's files, in the same SQLite, through pi-durable's queued adapter. Implements pi-durable's `ExecutionEnv`, so its built-in `read`, `write`, and `edit` tools work unchanged. There is no shell. |
| `src/worker/auth.ts` | `AuthDO`, the one copy of the ChatGPT login. Every project asks it for credentials, so token refreshes never race. |
| `src/worker/skills.ts`, `src/worker/skills/` | Skills: instructions for particular kinds of work, each a `SKILL.md` (format in `skills/README.md`). The prompt lists them and a `skill` tool loads one. There are none yet, so the agent sees neither. |

The preview serves the built page and `public/` files; requests that match none go to the app's server, loaded as a [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/) through the `LOADER` binding. Its only binding is `env.DB`; it has no internet. The page reports its errors to the builder window, which offers to ask the builder for a fix.

## Run locally

```bash
pnpm install
cp .dev.vars.example .dev.vars   # then put your auth.json contents in OPENAI_AUTH
pnpm dev                         # http://localhost:8799, also on the network
```

`OPENAI_AUTH` is the contents of a pi `auth.json` holding an `openai` login (OpenAI's official "Sign in with ChatGPT"), on one line. Putting a new value replaces the stored login; refreshed tokens are kept in `AuthDO` after that.

## Deploy

```bash
pnpm exec wrangler secret put OPENAI_AUTH
pnpm deploy
```

Needs the Workers Paid plan (Durable Objects with SQLite and Worker Loader). Put Cloudflare Access in front before sharing the URL: there is no login of its own.

## Checks

```bash
pnpm typecheck
pnpm lint       # oxlint with the anti-slop rules (src/worker/app/checker/anti-slop, shared with the app checker)
```
