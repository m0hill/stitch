import { DurableObject } from "cloudflare:workers"
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai"
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth"
import { createModels } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import { compile, obj, str } from "@earendil-works/pi-schema"
import type { ChatGptState } from "../protocol"

// pi-ai finds its OAuth code (token refresh) through import.meta.url, which a bundled Worker lacks;
// registering the flows statically, as pi's standalone Bun build does, sidesteps that.
registerBunOAuthFlows()

type Credentials = Record<string, Credential>

type SignIn = {
  /** OpenAI's sign-in page, once the login has made it. */
  url?: string
  error?: string
  /** Hands the login the address the browser ended on; set while it waits for one. */
  paste?: (address: string) => void
  /** Settles when the login does. */
  done: Promise<void>
}

const KEY = "credentials"
const PROVIDER = "openai"
const DEVICE_KEY = "device"

// The one place the ChatGPT login lives. Refreshing rotates the refresh token, so every project must
// share this copy: two copies would refresh in turn and log each other out.
//
// The owner signs in from Stitch with "Sign in with ChatGPT". OpenAI sends the browser back to
// 127.0.0.1:1455, where a local app would be listening; a server can't be, so the page there fails to
// load and the owner pastes its address into Stitch, which finishes the login with it.
export class AuthDO extends DurableObject<Env> {
  #chain: Promise<unknown> = Promise.resolve()
  #signIn: SignIn | undefined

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

  async state(): Promise<ChatGptState> {
    if (this.#signIn !== undefined) return { connected: false, signIn: { url: this.#signIn.url, error: this.#signIn.error } }

    return { connected: (await this.read(PROVIDER)) !== undefined }
  }

  /** Starts a sign-in, or keeps the one going; answers once its page's address is ready. */
  async signIn(): Promise<ChatGptState> {
    if (this.#signIn === undefined || this.#signIn.error !== undefined) {
      const models = createModels({ credentials: storeOf(this) })
      models.setProvider(openaiProvider())
      const deviceId = await this.#deviceId()
      const signIn: SignIn = { done: Promise.resolve() }
      this.#signIn = signIn
      // The address comes from the login's first step, before it waits for the paste.
      let ready = () => {}
      const urlReady = new Promise<void>((resolve) => (ready = resolve))

      signIn.done = (async () => {
        try {
          await models.login(
            PROVIDER,
            "oauth",
            {
              // The one thing it asks for: the address the browser ended on.
              prompt: () => new Promise((resolve) => (signIn.paste = resolve)),
              notify: (event) => {
                if (event.type !== "auth_url") return
                signIn.url = event.url
                ready()
              },
            },
            { getDeviceId: () => deviceId, agentName: "Stitch" },
          )

          if (this.#signIn === signIn) this.#signIn = undefined
        } catch (error) {
          signIn.error = error instanceof Error ? error.message : String(error)
          signIn.paste = undefined
        }
      })()
      await Promise.race([urlReady, signIn.done])
    }

    return await this.state()
  }

  /** Finishes the sign-in with the address the browser ended on after signing in. */
  async finishSignIn(address: string): Promise<ChatGptState> {
    const signIn = this.#signIn

    if (signIn?.paste === undefined) return await this.state()
    signIn.paste(address)
    await signIn.done

    return await this.state()
  }

  // OpenAI wants the same id for this installation every time it signs in.
  async #deviceId(): Promise<string> {
    const stored = await this.ctx.storage.get<string>(DEVICE_KEY)

    if (stored !== undefined) return stored
    const id = crypto.randomUUID()
    await this.ctx.storage.put(DEVICE_KEY, id)

    return id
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
