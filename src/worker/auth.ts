import { DurableObject } from "cloudflare:workers"
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai"
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth"
import { compile, num, obj, str } from "@earendil-works/pi-schema"
import type { ChatGptState } from "../protocol"

// pi-ai finds its OAuth code (token refresh) through import.meta.url, which a bundled Worker lacks;
// registering the flows statically, as pi's standalone Bun build does, sidesteps that.
registerBunOAuthFlows()

type Credentials = Record<string, Credential>

const KEY = "credentials"
const PROVIDER = "openai"
const PENDING_KEY = "sign-in"

// ChatGPT's sign-in, as pi-ai's (auth/oauth/openai-codex.js) does it, which doesn't export its parts.
// Its own flow waits in memory for the paste and listens on a local port, neither of which lasts on
// a server: the object can be put to sleep while the owner is on OpenAI's page. Here every step is
// one request, and what the next needs is kept in storage.
const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
const AUTHORIZE_URL = "https://auth.openai.com/oauth/authorize"
const TOKEN_URL = "https://auth.openai.com/oauth/token"
const REDIRECT_URI = "http://localhost:1455/auth/callback"
const ACCOUNT_CLAIM = "https://api.openai.com/auth"

/** How long a started sign-in's page stays usable. */
const SIGN_IN_MS = 15 * 60_000

/** A sign-in waiting for the address the browser ended on. */
type Pending = { url: string; state: string; verifier: string; startedAt: number }

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

const randomText = (size: number) => base64url(crypto.getRandomValues(new Uint8Array(size)))

async function startSignIn(): Promise<Pending> {
  const verifier = randomText(32)
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))
  const state = randomText(16)
  const url = new URL(AUTHORIZE_URL)

  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: "openid profile email offline_access",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
    originator: "Stitch",
  })) {
    url.searchParams.set(name, value)
  }

  return { url: url.toString(), state, verifier, startedAt: Date.now() }
}

// OpenAI's replies carry more than Stitch reads (an id token, the token type, other claims): open.
const tokens = compile(obj({ access_token: str(), refresh_token: str(), expires_in: num() }, { open: true }))

const accountClaims = compile(obj({ [ACCOUNT_CLAIM]: obj({ chatgpt_account_id: str() }, { open: true }) }, { open: true }))

/** The ChatGPT account an access token is for, from its claims. */
function accountOf(access: string): string {
  const payload = access.split(".")[1] ?? ""
  const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")))

  if (!accountClaims.check(claims)) throw new Error("OpenAI's reply names no ChatGPT account.")

  return claims[ACCOUNT_CLAIM].chatgpt_account_id
}

/** A pasted address that can't finish the sign-in; another paste still can. */
class BadPaste extends Error {}

/** Trades the code in the address the browser ended on for a login. */
async function finish(pending: Pending, address: string): Promise<Credential> {
  let callback: URL

  try {
    callback = new URL(address.trim())
  } catch {
    throw new BadPaste("That isn't the address of the page the sign-in ended on.")
  }

  const code = callback.searchParams.get("code")

  if (code === null) throw new BadPaste("That address has no sign-in code in it. Copy the whole address of the page that wouldn't load.")

  if (callback.searchParams.get("state") !== pending.state) throw new BadPaste("That address is from a different sign-in. Use the newest one.")

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: CLIENT_ID, code, code_verifier: pending.verifier, redirect_uri: REDIRECT_URI }),
  })

  const reply: unknown = await response.json().catch(() => undefined)

  if (!response.ok) throw new Error(`OpenAI didn't accept the sign-in (${response.status}). Start again.`)

  if (!tokens.check(reply)) throw new Error("OpenAI's reply was missing the login. Start again.")

  return {
    type: "oauth",
    access: reply.access_token,
    refresh: reply.refresh_token,
    expires: Date.now() + reply.expires_in * 1000,
    accountId: accountOf(reply.access_token),
  }
}

// The one place the ChatGPT login lives. Refreshing rotates the refresh token, so every project must
// share this copy: two copies would refresh in turn and log each other out.
//
// The owner signs in from Stitch with "Sign in with ChatGPT". OpenAI sends the browser back to
// 127.0.0.1:1455, where a local app would be listening; a server can't be, so the page there fails to
// load and the owner pastes its address into Stitch, which finishes the login with it.
export class AuthDO extends DurableObject<Env> {
  #chain: Promise<unknown> = Promise.resolve()

  async #load(): Promise<Credentials> {
    return (await this.ctx.storage.get<Credentials>(KEY)) ?? {}
  }

  // One write at a time, including the refresh request the callback makes.
  #serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#chain.then(task, task)
    this.#chain = run.catch(() => undefined)

    return run
  }

  async read(providerId: string): Promise<Credential | undefined> {
    return (await this.#load())[providerId]
  }

  async list(): Promise<CredentialInfo[]> {
    return Object.entries(await this.#load()).map(([providerId, credential]) => ({
      providerId,
      type: credential.type,
    }))
  }

  // `fn` lives in the calling project's object; Workers RPC passes it as a stub.
  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return await this.#serialize(async () => {
      const credentials = await this.#load()
      const next = await fn(credentials[providerId])

      if (next === undefined) return credentials[providerId]
      await this.ctx.storage.put(KEY, { ...credentials, [providerId]: next })

      return next
    })
  }

  async remove(providerId: string): Promise<void> {
    await this.#serialize(async () => {
      const { [providerId]: _removed, ...rest } = await this.#load()
      await this.ctx.storage.put(KEY, rest)
    })
  }

  async #pending(): Promise<Pending | undefined> {
    const pending = await this.ctx.storage.get<Pending>(PENDING_KEY)

    return pending !== undefined && Date.now() - pending.startedAt < SIGN_IN_MS ? pending : undefined
  }

  async state(): Promise<ChatGptState> {
    if ((await this.read(PROVIDER)) !== undefined) return { connected: true }
    const pending = await this.#pending()

    return { connected: false, signIn: pending === undefined ? undefined : { url: pending.url } }
  }

  /** Starts a sign-in, or keeps the one going: its page works only with its own code. */
  async signIn(): Promise<ChatGptState> {
    if ((await this.#pending()) === undefined) await this.ctx.storage.put(PENDING_KEY, await startSignIn())

    return await this.state()
  }

  /** Finishes the sign-in with the address the browser ended on after signing in. */
  async finishSignIn(address: string): Promise<ChatGptState> {
    const pending = await this.#pending()

    if (pending === undefined) return { connected: false, signIn: { error: "That sign-in has expired. Start again." } }

    try {
      const credential = await finish(pending, address)
      await this.#serialize(async () => {
        await this.ctx.storage.put(KEY, { ...(await this.#load()), [PROVIDER]: credential })
        await this.ctx.storage.delete(PENDING_KEY)
      })

      return { connected: true }
    } catch (error) {
      // A wrong paste can be fixed; anything else used up the code, so it takes a new sign-in.
      const message = error instanceof Error ? error.message : String(error)

      if (error instanceof BadPaste) return { connected: false, signIn: { url: pending.url, error: message } }
      await this.ctx.storage.delete(PENDING_KEY)

      return { connected: false, signIn: { error: message } }
    }
  }
}

type Credentialed = Pick<AuthDO, "read" | "list" | "modify" | "remove">

// Passes only what RPC can carry: pi-ai also passes an AbortSignal, which it can't.
const storeOf = (auth: Credentialed): CredentialStore => ({
  read: (providerId) => auth.read(providerId),
  list: () => auth.list(),
  modify: (providerId, fn) => auth.modify(providerId, fn),
  delete: (providerId) => auth.remove(providerId),
})

const authObject = (env: Env) => env.AUTH.get(env.AUTH.idFromName("global"))

/** Every project's way to the one ChatGPT login. */
export const credentials = (env: Env): CredentialStore => storeOf(authObject(env))

const finishRequests = compile(obj({ callback: str() }))

/** Answers paths.chatgpt. */
export async function chatgptRoute(request: Request, env: Env): Promise<Response> {
  const auth = authObject(env)

  if (request.method === "GET") return Response.json(await auth.state())

  if (request.method !== "POST") return new Response("Use GET or POST", { status: 405 })
  const body: unknown = await request.json().catch(() => undefined)

  return Response.json(finishRequests.check(body) ? await auth.finishSignIn(body.callback) : await auth.signIn())
}
