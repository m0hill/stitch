# Stitch

A small app builder that runs entirely on your own Cloudflare account and builds with your ChatGPT plan. Someone describes an app in a chat, an agent writes it, and a live preview updates beside the chat.

It's made for one person: set it up for someone who isn't technical, and they get their own app builder instead of a Replit or Lovable account.

## How it works

One Worker serves everything. `src/server.ts` is its entry and only dispatches. A published app's own host (`<address>.<sites domain>`) goes to the project that published it; everything else passes the password gate first. Then `/api/projects/<id>/*` and `/p/<id>/*` go to that project's Durable Object, `/api/chatgpt` to the ChatGPT login, and the rest to the UI.

| Piece | What it does |
|---|---|
| `src/protocol.ts` | What the browser and the Worker share: the URLs and project id format, every message over a project's WebSocket, the ChatGPT login's state, published app addresses, image types and limits, and the error message an app's page posts to the builder. |
| `src/routes/` | The UI, in [TanStack Start](https://tanstack.com/start) with Tailwind: the home page (`index.tsx`) and the builder (`project.$id.tsx`, chat beside a preview and a code view). |
| `src/components/`, `src/lib/` | Its parts, and `useProject()`, which keeps a project's chat and files in sync. The list of apps comes from the server (`src/worker/library.ts`), the same on every device. |
| `src/worker/project.ts` | `ProjectDO`, one per app. Runs a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) Harness on the object's SQLite, so a run survives eviction and resumes on the alarm, and streams the chat to browsers. |
| `src/worker/chat.ts` | Turns pi-durable's conversation view into the chat the UI shows: what each side said, and whether the builder is working. Also how a person's message (text, then attached images) is stored. |
| `src/worker/models.ts` | The models on offer and each project's model and thinking level, kept in its conversation's settings. Names and thinking levels come from pi-ai; `MODELS` picks which models show (see [Models](#models)). |
| `src/worker/title.ts` | The project's name: the first line of the first message at once, then a short name the model picks. |
| `src/worker/tools.ts` | The builder's tools (pi-durable's `read`, `write` and `edit`, `list_files`, `database` and `skill`) and how the chat names each call. A new tool lands here. |
| `src/worker/prompt.ts` | What the agent is told: who it talks to, then `app/prompt.ts`. |
| `src/worker/app/` | Everything a generated app relies on, so a change to apps lands here. `layout.ts` names its files; `template.ts` is what it starts as (React + TypeScript with Tailwind and zod, a [Hono](https://hono.dev) server, and helpers in `src/lib` for stores, saved data, server data and a clock); `prompt.ts` describes both to the agent. |
| `src/worker/app/build.ts` | Builds the app with [`@cloudflare/worker-bundler`](https://www.npmjs.com/package/@cloudflare/worker-bundler) (esbuild in the Worker), once per file version. Installs npm packages from `package.json` once and keeps them in the project's SQLite. A missing package or import is a build error. `preview.ts` serves a build, for the preview and for published apps. |
| `src/worker/app/check.ts`, `checker/` | After every write or edit, tells the agent whether the app builds and what the checker found: TypeScript type errors (TypeScript 6 with its declaration files bundled), React's rules of hooks, no `useState` or effects (`checker/react-rules.ts`, whose messages point to the helpers), and the anti-slop lint rules copied from hearth (`anti-slop/UPSTREAM.md`), run through ESLint. Problems with a sure fix (spacing) are fixed in place. Loaded only when a check runs. |
| `src/worker/app/database.ts` | Each app's database: SQLite in its own Durable Object (`AppDataDO`), so an app never reaches the project's files or chat. The app's server gets it as `env.DB` (`query` and `run`) through the `AppDatabase` entrypoint; the agent uses the same database through the `database` tool. |
| `src/worker/vfs.ts` | The project's files, in the same SQLite, through pi-durable's queued adapter. Implements pi-durable's `ExecutionEnv`, so its built-in `read`, `write`, and `edit` tools work unchanged. There is no shell. |
| `src/worker/publish.ts` | Publishing. `Published` keeps a frozen copy of the app's files in the project's SQLite, checks that it builds, and serves it until the next publish, on the same database as the preview. It also answers the publish requests and the published apps' hosts. `SiteDO`, one per address, records which project holds it, so addresses are unique and visitors never see the project id. |
| `src/worker/login.ts` | The password: `gate()` answers every request that isn't let through. Everything but published apps waits behind `STITCH_PASSWORD`; signing in sets a year-long cookie signed with a key made from it. Requests from other origins (a published app's host) can't act with the cookie. |
| `src/worker/auth.ts` | `AuthDO`, the one copy of the ChatGPT login. The owner signs in from the home page ("Sign in with ChatGPT", finished by pasting the address it ends on). Every project asks it for credentials, so token refreshes never race. It also answers the sign-in requests. |
| `src/worker/skills.ts`, `src/worker/skills/` | Skills: instructions for particular kinds of work, each a `SKILL.md` (format in `skills/README.md`). The prompt lists them and the `skill` tool loads one. `design` guides how apps look. |

The preview serves the built page and `public/` files; requests that match none go to the app's server, loaded as a [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/) through the `LOADER` binding. Its only binding is `env.DB`; it has no internet. The page reports its errors to the builder window, which offers to ask the builder for a fix.

## Deploy

You need a Cloudflare account on the Workers Paid plan ($5 a month): building an app takes far more than the free plan's 10 ms of CPU per request.

1. Clone this repository and deploy it from your machine:

   ```bash
   pnpm install
   pnpm exec wrangler login
   pnpm exec wrangler secret put STITCH_PASSWORD   # the password for signing in to Stitch
   pnpm run deploy                                 # not `pnpm deploy`, which is pnpm's own command
   ```

   Or, once this repository is public, use the button, which copies it into your GitHub account, asks for the password and deploys on every push:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=REPOSITORY_URL)

2. Open the Worker's address (`https://stitch.<your-subdomain>.workers.dev`), sign in with the password, and press **Sign in with ChatGPT**. Sign in on OpenAI's page; it ends on a `127.0.0.1:1455` page that won't load. Paste that page's address into Stitch. The login stays connected from then on.

The password keeps strangers off your ChatGPT plan: pick a long one. Changing it (`wrangler secret put STITCH_PASSWORD` again) signs every device out.

### Publishing

Published apps each get an address of their own, so publishing needs a domain on Cloudflare (a `workers.dev` address can't have addresses under it). Until it's set up, the Publish button says so. To turn it on, for a domain `example.com`, in the Cloudflare dashboard:

1. In the domain's **DNS** records, add a record named `*.apps`, type `AAAA`, content `100::`, proxied.
2. In the `stitch` Worker's **Settings → Domains & Routes**, add the route `*.apps.example.com/*`.
3. In its **Settings → Variables and Secrets**, add a text variable `SITE_URL` set to `https://*.apps.example.com`.

Stitch itself can live beside its apps: give the Worker a custom domain such as `stitch.example.com` and set `SITE_URL` to `https://*.example.com`. An address where nothing is published opens Stitch, and no app can take Stitch's own.

Deploys keep what you set there (`keep_vars` in `wrangler.jsonc`), so there's nothing to change in the code.

Published apps are public; everything else stays behind the password.

### Models

The picker offers GPT-6 Luna, GPT-6.1 Terra and GPT-6.1 Sol, each with every thinking level it supports, starting at medium. To change that, add a text variable `MODELS` in the same place: OpenAI model ids, comma-separated, the first one the default for new projects. After an id you can list the thinking levels to offer (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`), the first of them its default:

```
gpt-6.1-sol low medium, gpt-6.1-terra
```

offers Sol at low or medium, starting at low, and Terra at every level it supports. Any model pi-ai knows works, with no code change; updating pi-ai brings newer ones. Names or levels it doesn't know are left out, and logged.

## Run locally

```bash
pnpm install
cp .dev.vars.example .dev.vars   # then set a password
echo 'SITE_URL=http://*.localhost:8799' >> .dev.vars   # publishing, locally
pnpm dev                         # http://localhost:8799, also on the network
```

Sign in with the password, then connect ChatGPT the same way as on a deploy. Published apps open at `<address>.localhost:8799`, on this machine only.

## Checks

```bash
pnpm typecheck
pnpm lint       # oxlint with the anti-slop rules (src/worker/app/checker/anti-slop, shared with the app checker)
```
