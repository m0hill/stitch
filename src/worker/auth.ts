import { DurableObject } from "cloudflare:workers"
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai"
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth"
import { compile, num, obj, str } from "@earendil-works/pi-schema"
import { finishSignIns, type ChatGptState } from "../protocol"
import { PROVIDER } from "./models"
import { Turns } from "./turns"

// WHY: pi-ai discovers OAuth refresh handlers via import.meta.url, which bundled Workers lack.
registerBunOAuthFlows()

type Credentials = Record<string, Credential>

const KEY = "credentials"
const PENDING_KEY = "sign-in"
const DEVICE_KEY = "device"

// WHY: Matches pi-ai's openai-chatgpt OAuth flow (not exported by pi-ai). OpenAI redirects to a local
// callback URL that fails to load for remote servers, so the owner pastes the final URL back into Stitch.
const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize"
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token"
const REDIRECT_URI = "http://127.0.0.1:1455/auth/callback"
const RESOURCE = "https://api.openai.com/v1"
const DIRECT_SCOPE = "chatgpt.tokens.use.direct"

const EXPIRY_MARGIN_MS = 3 * 60_000
const SIGN_IN_MS = 15 * 60_000

type Pending = { url: string; state: string; verifier: string; startedAt: number }

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

const randomText = (size: number) => base64url(crypto.getRandomValues(new Uint8Array(size)))

async function startSignIn(device: string): Promise<Pending> {
  const verifier = randomText(32)
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))
  const state = randomText(32)
  const url = new URL(AUTHORIZE_URL)
  url.search = new URLSearchParams({
    client_id: "dynamic_agent_client",
    agent_name_hint: "Stitch",
    ext_agent_host_id: `urn:uuid:${device}`,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    resource: RESOURCE,
    scope: `openid profile email offline_access resource.invoke ${DIRECT_SCOPE}`,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    nonce: randomText(32),
  }).toString()

  return { url: url.toString(), state, verifier, startedAt: Date.now() }
}

const tokens = compile(obj({ access_token: str(), refresh_token: str(), scope: str(), expires_in: num() }, { open: true }))

class BadPaste extends Error {}

async function finish(pending: Pending, address: string): Promise<Credential> {
  let callback: URL

  try {
    callback = new URL(address.trim())
  } catch {
    throw new BadPaste("That isn't the address of the page the sign-in ended on.")
  }

  const code = callback.searchParams.get("code")
  const clientId = callback.searchParams.get("client_id")

  if (code === null || clientId === null) {
    throw new BadPaste("That address is missing part of the sign-in. Copy the whole address of the page that wouldn't load.")
  }

  if (callback.searchParams.get("state") !== pending.state) throw new BadPaste("That address is from a different sign-in. Use the newest one.")

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: pending.verifier,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
    }),
  })

  const reply: unknown = await response.json().catch(() => undefined)

  if (!response.ok) throw new Error(`OpenAI didn't accept the sign-in (${response.status}). Start again.`)

  if (!tokens.check(reply)) throw new Error("OpenAI's reply was missing the login. Start again.")
  const scopes = reply.scope.split(/\s+/).filter((scope) => scope !== "")

  if (!scopes.includes(DIRECT_SCOPE)) throw new Error("ChatGPT didn't allow Stitch to use your plan. Start again and allow it.")

  return {
    type: "oauth",
    access: reply.access_token,
    refresh: reply.refresh_token,
    expires: Date.now() + reply.expires_in * 1000 - EXPIRY_MARGIN_MS,
    clientId,
    scopes,
  }
}

// WHY: Single DO instance across all projects because OpenAI rotates refresh tokens on every refresh.
export class AuthDO extends DurableObject<Env> {
  readonly #writes = new Turns()

  async #load(): Promise<Credentials> {
    return (await this.ctx.storage.get<Credentials>(KEY)) ?? {}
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

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return await this.#writes.take(async () => {
      const credentials = await this.#load()
      const next = await fn(credentials[providerId])

      if (next === undefined) return credentials[providerId]
      await this.ctx.storage.put(KEY, { ...credentials, [providerId]: next })

      return next
    })
  }

  async #device(): Promise<string> {
    const stored = await this.ctx.storage.get<string>(DEVICE_KEY)

    if (stored !== undefined) return stored
    const id = crypto.randomUUID()
    await this.ctx.storage.put(DEVICE_KEY, id)

    return id
  }

  async remove(providerId: string): Promise<void> {
    await this.#writes.take(async () => {
      const { [providerId]: _removed, ...rest } = await this.#load()
      await this.ctx.storage.put(KEY, rest)
    })
  }

  async #pending(): Promise<Pending | undefined> {
    const pending = await this.ctx.storage.get<Pending>(PENDING_KEY)

    return pending !== undefined && Date.now() - pending.startedAt < SIGN_IN_MS ? pending : undefined
  }

  async state(): Promise<ChatGptState> {
    if ((await this.read(PROVIDER)) !== undefined) return { status: "connected" }
    const pending = await this.#pending()

    return pending === undefined ? { status: "signedOut" } : { status: "signingIn", url: pending.url }
  }

  // WHY: Sign-ins take turns with credential writes, so a double click can't replace the sign-in whose
  // address is being pasted, and two pastes of one address can't both spend its code.
  async signIn(): Promise<ChatGptState> {
    return await this.#writes.take(async () => {
      if ((await this.#pending()) === undefined) await this.ctx.storage.put(PENDING_KEY, await startSignIn(await this.#device()))

      return await this.state()
    })
  }

  async finishSignIn(address: string): Promise<ChatGptState> {
    return await this.#writes.take(async () => {
      if ((await this.read(PROVIDER)) !== undefined) return { status: "connected" }
      const pending = await this.#pending()

      if (pending === undefined) {
        await this.ctx.storage.delete(PENDING_KEY)

        return { status: "signedOut", error: "That sign-in has expired. Start again." }
      }

      try {
        const credential = await finish(pending, address)
        await this.ctx.storage.put(KEY, { ...(await this.#load()), [PROVIDER]: credential })
        await this.ctx.storage.delete(PENDING_KEY)

        return { status: "connected" }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)

        if (error instanceof BadPaste) return { status: "signingIn", url: pending.url, error: message }
        await this.ctx.storage.delete(PENDING_KEY)

        return { status: "signedOut", error: message }
      }
    })
  }
}

type Credentialed = Pick<AuthDO, "read" | "list" | "modify" | "remove">

// WHY: Drops the extra AbortSignal argument pi-ai passes, which Workers RPC cannot serialize.
const storeOf = (auth: Credentialed): CredentialStore => ({
  read: (providerId) => auth.read(providerId),
  list: () => auth.list(),
  modify: (providerId, fn) => auth.modify(providerId, fn),
  delete: (providerId) => auth.remove(providerId),
})

const authObject = (env: Env) => env.AUTH.get(env.AUTH.idFromName("global"))

export const credentials = (env: Env): CredentialStore => storeOf(authObject(env))

export async function chatgptRoute(request: Request, env: Env): Promise<Response> {
  const auth = authObject(env)

  if (request.method === "GET") return Response.json(await auth.state())

  if (request.method !== "POST") return new Response("Use GET or POST", { status: 405 })
  const text = await request.text()

  if (text === "") return Response.json(await auth.signIn())
  let body: unknown

  try {
    body = JSON.parse(text)
  } catch {
    return new Response("Send { callback }", { status: 400 })
  }

  if (!finishSignIns.check(body)) return new Response("Send { callback }", { status: 400 })

  return Response.json(await auth.finishSignIn(body.callback))
}
