import { compile, obj, opt, str } from "@earendil-works/pi-schema"
import { parseRoute, paths } from "../protocol"

// Stitch has one user. Everything but published apps and this page waits behind the password in the
// STITCH_PASSWORD secret; signing in sets a cookie that lasts a year. The cookie is signed with a key
// made from the password, so changing the password signs every device out.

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

/**
 * The answer to a request that isn't let through to Stitch, or undefined for one that is: the sign-in
 * page and form, a redirect to it, a refusal for the API, or a request from another origin.
 */
export async function gate(request: Request, env: Env): Promise<Response | undefined> {
  const url = new URL(request.url)
  const password = env.STITCH_PASSWORD ?? ""

  if (password === "") return new Response("Set the STITCH_PASSWORD secret to use Stitch.", { status: 503 })

  if (url.pathname === PATH) {
    return request.method === "POST" ? await login(request, password) : loginPage(url.searchParams.get("next") ?? "/")
  }

  if (!(await signedIn(request, password))) {
    const route = parseRoute(url)

    // Pages go to the login page; API calls get a refusal their caller can act on.
    return (route !== undefined && route.kind !== "preview") || url.pathname === paths.chatgpt
      ? new Response("Sign in first", { status: 401 })
      : Response.redirect(`${url.origin}${PATH}?next=${encodeURIComponent(url.pathname + url.search)}`, 302)
  }

  // The cookie also reaches Stitch from its published apps' hosts (same site): only Stitch's own
  // pages may act with it. Browsers send Origin on WebSockets and on changes.
  const origin = request.headers.get("Origin")

  return origin === null || origin === url.origin ? undefined : new Response("Not from Stitch", { status: 403 })
}

async function signedIn(request: Request, password: string): Promise<boolean> {
  const cookie = request.headers.get("Cookie")?.split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`))
  const [expires = "", signature = ""] = (cookie?.slice(COOKIE.length + 1) ?? "").split(".")

  if (!/^\d+$/.test(expires) || Number(expires) < Date.now() || !/^[0-9a-f]{64}$/.test(signature)) return false
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

  return await crypto.subtle.verify("HMAC", await key(password), bytes, encoder.encode(`session:${expires}`))
}

// Signs in and goes back to where the person was headed.
async function login(request: Request, password: string): Promise<Response> {
  const form = await request.formData().catch(() => undefined)
  const fields = form === undefined ? undefined : Object.fromEntries(form)

  // An empty key can't be made, and is never the password.
  if (!loginForms.check(fields) || fields.password === "") return loginPage("/", true)
  const next = safeNext(fields.next ?? "/")
  // Verifying the real password's signature with a key made from the typed one: true only when they
  // match, in time that doesn't tell how much of it does.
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

// Only a path on this site, so the form can't send anyone elsewhere.
const safeNext = (next: string) => (next.startsWith("/") && !next.startsWith("//") ? next : "/")

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")

function loginPage(next: string, wrong = false): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Stitch</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style>
  :root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
  form { width: min(22rem, calc(100vw - 2rem)); display: grid; gap: 0.75rem; }
  h1 { margin: 0 0 0.5rem; font-size: 1.75rem; letter-spacing: -0.02em; }
  input, button { font: inherit; padding: 0.7rem 0.9rem; border-radius: 0.9rem; }
  input { border: 1px solid GrayText; background: Canvas; color: CanvasText; }
  button { border: 0; background: CanvasText; color: Canvas; font-weight: 600; cursor: pointer; }
  p { margin: 0; color: #d33; }
</style>
<form method="post" action="${PATH}">
  <h1>Stitch</h1>
  <input type="hidden" name="next" value="${escape(next)}">
  <input type="password" name="password" placeholder="Password" aria-label="Password" autocomplete="current-password" autofocus required>
  ${wrong ? "<p>That password isn't right.</p>" : ""}
  <button>Sign in</button>
</form>
</html>`,
    { status: wrong ? 401 : 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  )
}
