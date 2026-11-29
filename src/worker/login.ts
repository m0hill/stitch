import { compile, obj, opt, str } from "@earendil-works/pi-schema"
import { INK_TEXT_LIGHTNESS, INKS, WORDMARK } from "../brand"
import { API_PREFIX } from "../protocol"

const PATH = "/login"
const COOKIE = "stitch_session"
const YEAR_SECONDS = 365 * 24 * 60 * 60
const encoder = new TextEncoder()

const key = (password: string) =>
  crypto.subtle.importKey("raw", encoder.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")

async function session(password: string): Promise<string> {
  const expires = Date.now() + YEAR_SECONDS * 1000

  return `${expires}.${hex(await crypto.subtle.sign("HMAC", await key(password), encoder.encode(`session:${expires}`)))}`
}

export async function gate(request: Request, env: Env, signed: boolean): Promise<Response | undefined> {
  const url = new URL(request.url)
  const password = env.STITCH_PASSWORD ?? ""

  if (password === "") return new Response("Set the STITCH_PASSWORD secret to use Stitch.", { status: 503 })

  if (url.pathname === PATH) {
    return request.method === "POST" ? await login(request, password) : loginPage(url.searchParams.get("next") ?? "/")
  }

  if (!signed) {
    return url.pathname.startsWith(API_PREFIX)
      ? new Response("Sign in first", { status: 401 })
      : Response.redirect(`${url.origin}${PATH}?next=${encodeURIComponent(url.pathname + url.search)}`, 302)
  }

  // Same-site published subdomains also send this cookie on cross-origin requests; enforce Origin.
  const origin = request.headers.get("Origin")

  return origin === null || origin === url.origin ? undefined : new Response("Not from Stitch", { status: 403 })
}

export async function isSignedIn(request: Request, env: Env): Promise<boolean> {
  const password = env.STITCH_PASSWORD ?? ""

  return password !== "" && (await signedIn(request, password))
}

async function signedIn(request: Request, password: string): Promise<boolean> {
  const cookie = request.headers.get("Cookie")?.split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`))
  const [expires = "", signature = ""] = (cookie?.slice(COOKIE.length + 1) ?? "").split(".")

  if (!/^\d+$/.test(expires) || Number(expires) < Date.now() || !/^[0-9a-f]{64}$/.test(signature)) return false
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

  return await crypto.subtle.verify("HMAC", await key(password), bytes, encoder.encode(`session:${expires}`))
}

async function login(request: Request, password: string): Promise<Response> {
  const form = await request.formData().catch(() => undefined)
  const fields = form === undefined ? undefined : Object.fromEntries(form)

  if (!loginForms.check(fields) || fields.password === "") return loginPage("/", true)
  const next = safeNext(fields.next ?? "/")
  // Constant-time password comparison via WebCrypto HMAC verify.
  const message = encoder.encode("password")
  const expected = await crypto.subtle.sign("HMAC", await key(password), message)

  if (!(await crypto.subtle.verify("HMAC", await key(fields.password), expected, message))) return loginPage(next, true)

  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : ""

  return new Response(null, {
    status: 303,
    headers: {
      Location: next,
      "Set-Cookie": `${COOKIE}=${await session(password)}; Path=/; Max-Age=${YEAR_SECONDS}; HttpOnly; SameSite=Lax${secure}`,
    },
  })
}

const loginForms = compile(obj({ password: str(), next: opt(str()) }, { open: true }))

const safeNext = (next: string) => (next.startsWith("/") && !next.startsWith("//") ? next : "/")

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")

const wordmark = WORDMARK.map(
  ([letter, weight, rond, ink]) =>
    `<span style="font-weight:${weight};font-variation-settings:'ROND' ${rond};color:oklch(${INK_TEXT_LIGHTNESS}% ${INKS[ink].chroma} ${INKS[ink].hue})">${letter}</span>`,
).join("")

const focusRing = `oklch(${INKS.pink.lightness}% ${INKS.pink.chroma} ${INKS.pink.hue})`

function loginPage(next: string, wrong = false): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Stitch</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preload" href="/art/fields.png" as="image">
<style>
  @font-face { font-family: Allo; src: url("/fonts/AlloVariable.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
  :root { color-scheme: light; font: 16px/1.5 Allo, system-ui, sans-serif; --paper: #fafaf4; --ink: #181818; }
  body {
    margin: 0; min-height: 100dvh; display: grid; grid-template-rows: 1fr auto; color: var(--ink);
    background: #68db70 url("/art/fields.png") center 58% / 1280px 800px no-repeat;
    image-rendering: pixelated;
  }
  /* Half-step scales stay on integer device pixels on 2x screens. */
  @media (min-width: 1281px), (min-height: 801px) { body { background-size: 1920px 1200px; } }
  @media (min-width: 1921px), (min-height: 1201px) { body { background-size: 2560px 1600px; } }
  @media (min-width: 2561px), (min-height: 1601px) { body { background-size: 3200px 2000px; } }
  @media (min-width: 3201px), (min-height: 2001px) { body { background-size: 3840px 2400px; } }
  main { display: grid; place-items: center; padding: 1.5rem 1rem; }
  form {
    width: min(21rem, 100%); display: grid; gap: 0.75rem; padding: 1.5rem;
    background: var(--paper); border: 2px solid var(--ink); border-radius: 1.25rem; box-shadow: 6px 6px 0 var(--ink);
  }
  h1 { margin: 0 0 0.25rem; font-size: 2.5rem; line-height: 1; letter-spacing: -0.03em; font-weight: 400; }
  input, button { font: inherit; padding: 0.7rem 0.9rem; border-radius: 0.8rem; }
  input { border: 2px solid var(--ink); background: #fff; color: var(--ink); outline: none; }
  input:focus { box-shadow: 0 0 0 3px ${focusRing}; }
  button { border: 2px solid var(--ink); background: var(--ink); color: var(--paper); font-weight: 650; cursor: pointer; }
  button:active { transform: translateY(1px); }
  p { margin: 0; color: oklch(52% 0.19 25); font-weight: 550; }
  footer {
    display: flex; justify-content: space-between; gap: 1rem; padding: 0.35rem 1rem; background: var(--paper);
    border-top: 2px solid var(--ink); font-size: 0.8rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
  }
</style>
<main>
  <form method="post" action="${PATH}">
    <h1 aria-label="Stitch">${wordmark}</h1>
    <input type="hidden" name="next" value="${escape(next)}">
    <input type="password" name="password" placeholder="Password" aria-label="Password" autocomplete="current-password" autofocus required>
    ${wrong ? "<p>That password isn't right.</p>" : ""}
    <button>Sign in</button>
  </form>
</main>
<footer aria-hidden="true"><span>I</span><span>Quilts are not grids</span><span>✂</span></footer>
</html>`,
    { status: wrong ? 401 : 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  )
}
