# Stitch

A small app builder that runs entirely on your own Cloudflare account and builds with your ChatGPT plan. Someone describes an app in a chat, an agent writes it, and a live preview updates beside the chat.

It's made for one person: set it up for someone who isn't technical, and they get their own app builder instead of a Replit or Lovable account.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/m0hill/stitch)

Needs a Cloudflare account on the Workers Paid plan ($5 a month): building an app takes far more than the free plan's 10 ms of CPU per request. The button copies this repository into your GitHub account, asks for a password, and deploys on every push. Then [sign in](#sign-in).

## How it works

```mermaid
flowchart LR
  You[You, in the browser] --> Worker[Stitch Worker]
  Visitors["Visitors to a<br/>published app"] --> Worker
  Worker --> Project["ProjectDO, one per app:<br/>chat, agent, files"]
  Project --> ChatGPT[Your ChatGPT plan]
  Project --> Checker["Checker<br/>(Dynamic Worker)"]
  Project --> App["The app's server<br/>(Dynamic Worker, no internet)"]
  Worker --> Site["SiteDO, one per<br/>published address"]
  Site --> App
  App --> Data[("The app's database")]
```

You chat with a builder agent that lives in the app's Durable Object. It writes the app's files there, checks the code in a separate Dynamic Worker, and the preview runs the app's own server in another one, with only its database for company. Publishing copies a build to an address that anyone can open.

One Worker serves everything; `src/server.ts` is its entry and only dispatches.

- `src/protocol.ts`: what the browser and the Worker say to each other.
- `src/routes/`, `src/components/`, `src/lib/`: the UI, in [TanStack Start](https://tanstack.com/start) with Tailwind.
- `src/worker/project.ts`: `ProjectDO`, one per app. It runs the builder (a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent on the object's SQLite, with the tools in `tools.ts`) and streams the chat to the builder page.
- `src/worker/app/`: what a generated app is (template, build, database) and how it's served. An app's server runs as a [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/) with no internet; its only binding is its database.
- `src/worker/app/checker/`: type checks, lint and look rules for the builder's code, run in a Dynamic Worker of their own.
- `src/worker/publish.ts`: published apps, one `SiteDO` per address.
- `src/worker/login.ts` and `auth.ts`: the password, and the ChatGPT login.

## Under the hood

Everything an app needs happens inside Workers and Durable Objects, with no build server or container. A few choices make that fit:

- **No bundler.** Each file is compiled on its own with [Sucrase](https://github.com/alangpierce/sucrase), which only strips TypeScript and JSX, so an edit recompiles just that file. The browser loads the result as plain ES modules.
- **Packages ahead of time.** The template's packages are bundled when Stitch is built (`scripts/packages.ts`) and ship with it. Anything else an app adds comes from [esm.sh](https://esm.sh) once and is kept in the project's SQLite. Package files are served as immutable, so a reload doesn't fetch them again.
- **TypeScript in Rust.** Type checks run [tsrs](https://github.com/oxc-project/tsrs), a Rust port of the TypeScript 7 compiler, as WebAssembly. Stitch builds it with an 8 MiB stack instead of the published 80 MiB (`vendor/tsrs`), which leaves room to check real apps within a Worker's 128 MB.
- **ESLint on a Zig parser.** Lint runs ESLint's browser build on [Yuku](https://github.com/yuku-toolchain/yuku), a JavaScript and TypeScript parser written in Zig, as WebAssembly. Besides React's hooks rules, the builder's code goes through the same "anti-slop" rules Stitch lints itself with, and look rules that fix small things (spacing, dashes, tiny text) and flag the usual generated look.
- **A checker that can't take the app down.** All of that runs in its own Dynamic Worker (`scripts/checker.ts` builds it), so a check that runs out of memory fails alone.
- **An agent that survives restarts.** The builder is a [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable) agent: its turns are stored in the project's SQLite, so a run carries on after the object is evicted or redeployed.
- **The builder can see the app.** It asks the open builder page to screenshot the app on desktop and phone ([SnapDOM](https://github.com/zumerlab/snapdom)), along with any errors the page logged.
- **A fast first paint.** The builder page opens its socket from a small script in `<head>`, before React loads, so the chat is often already there when the page appears.

## Deploy

Use the button above, or deploy from your machine:

```bash
pnpm install
pnpm exec wrangler login
pnpm exec wrangler secret put STITCH_PASSWORD   # the password for signing in to Stitch
pnpm run deploy                                 # not `pnpm deploy`, which is pnpm's own command
```

### Sign in

Open the Worker's address (`https://stitch.<your-subdomain>.workers.dev`), sign in with the password, and press **Sign in with ChatGPT**. Sign in on OpenAI's page; it ends on a `127.0.0.1:1455` page that won't load. Paste that page's address into Stitch. The login stays connected from then on.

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
