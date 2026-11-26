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
| `src/worker/tools.ts` | The builder's tools. |
| `src/worker/vfs.ts` | The project's files, in the same SQLite, through pi-durable's queued adapter. Implements pi-durable's `ExecutionEnv`, so its built-in `read`, `write`, and `edit` tools work unchanged. There is no shell. |
| `src/worker/preview.ts` | Serves the app, and tells the agent how apps are served. |
| `src/worker/appdb.ts` | Each app's database: SQLite in its own Durable Object (`AppDataDO`), so an app never reaches the project's files or chat. The app's `worker.js` gets it as `env.DB` (`query` and `run`) through the `AppDatabase` entrypoint; the agent uses the same database through the `database` tool defined here. |
| `src/worker/auth.ts` | `AuthDO`, the one copy of the ChatGPT login. Every project asks it for credentials, so token refreshes never race. |
| `src/worker/prompt.ts` | What the agent is told, from the sections above. |

The preview serves the app's files as they are. Requests that match no file go to `/app/worker.js`, if the app has one, loaded as a [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/) through the `LOADER` binding. Its only binding is `env.DB`; it has no internet.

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
```
