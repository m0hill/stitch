import { DurableObject } from "cloudflare:workers"
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai"
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth"

// pi-ai finds its OAuth code (token refresh) through import.meta.url, which a bundled Worker lacks;
// registering the flows statically, as pi's standalone Bun build does, sidesteps that.
registerBunOAuthFlows()

type Credentials = Record<string, Credential>

const KEY = "credentials"
const SEED_KEY = "seed"

// The one place the ChatGPT login lives. Refreshing rotates the refresh token, so every project must
// share this copy: two copies would refresh in turn and log each other out.
//
// Seeded from the OPENAI_AUTH secret (the contents of a pi `auth.json`). Putting a new secret
// replaces the stored credentials; refreshes after that are kept here.
export class AuthDO extends DurableObject<Env> {
  #chain: Promise<unknown> = Promise.resolve()

  async #load(): Promise<Credentials> {
    const seed = this.env.OPENAI_AUTH ?? ""
    const storedSeed = await this.ctx.storage.get<string>(SEED_KEY)

    if (seed !== "" && seed !== storedSeed) {
      const parsed: Credentials = JSON.parse(seed)
      await this.ctx.storage.put({ [KEY]: parsed, [SEED_KEY]: seed })

      return parsed
    }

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
}

// Passes only what RPC can carry: pi-ai also passes an AbortSignal, which it can't.
export function credentials(env: Env): CredentialStore {
  const auth = env.AUTH.get(env.AUTH.idFromName("global"))

  return {
    read: (providerId) => auth.read(providerId),
    list: () => auth.list(),
    modify: (providerId, fn) => auth.modify(providerId, fn),
    delete: (providerId) => auth.remove(providerId),
  }
}
