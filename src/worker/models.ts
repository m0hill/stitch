import type { CredentialStore } from "@earendil-works/pi-ai"
import { createModels, getSupportedThinkingLevels, type Models } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import type { AgentChange, ModelRef } from "@earendil-works/pi-durable"
import { nearest, settingsFor, THINKING, type ModelOption, type Settings, type Thinking } from "../protocol"

export const PROVIDER = "openai"

const DEFAULT_MODELS = "gpt-6-luna, gpt-6.1-terra, gpt-6.1-sol"

export function providerModels(credentials?: CredentialStore): Models {
  const models = createModels({ credentials })
  models.setProvider(openaiProvider())

  return models
}

const known = providerModels()

const isThinking = (level: string): level is Thinking => Object.hasOwn(THINKING, level)

const DEFAULT_THINKING: Thinking = "medium"

function shortNames(names: string[]): string[] {
  const short = names.map((name) => name.replace(/^GPT-/i, ""))
  const last = short.map((name) => name.split(" ").at(-1) ?? name)

  return short.map((name, index) => (last.filter((word) => word === last[index]).length === 1 ? (last[index] ?? name) : name))
}

function catalogueOf(ids: string): ModelOption[] {
  const found = ids
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .flatMap(([id = "", ...wanted]) => {
      const model = id === "" ? undefined : known.getModel(PROVIDER, id)

      if (model === undefined) {
        if (id !== "") console.error(`MODELS: pi-ai doesn't know the OpenAI model "${id}"; leaving it out.`)

        return []
      }

      const supported = getSupportedThinkingLevels(model)
      const unsupported = wanted.filter((level) => !supported.some((offered) => offered === level))

      if (unsupported.length > 0) console.error(`MODELS: ${id} doesn't support thinking ${unsupported.join(", ")}; leaving it out.`)
      const offered = supported.filter((level) => wanted.includes(level))
      const levels = offered.length > 0 ? offered : supported
      const named = wanted.filter(isThinking).find((level) => levels.includes(level))

      return [{ id, name: model.name, levels, thinking: named ?? nearest(levels, DEFAULT_THINKING) }]
    })

  const names = shortNames(found.map((option) => option.name))

  return found.map((option, index) => ({ ...option, name: names[index] ?? option.name }))
}

let cached: { raw: string; options: ModelOption[] } | undefined

export function catalogue(env: Env): ModelOption[] {
  const raw = env.MODELS ?? ""

  if (cached?.raw !== raw) {
    const options = catalogueOf(raw)
    cached = { raw, options: options.length > 0 ? options : catalogueOf(DEFAULT_MODELS) }
  }

  return cached.options
}

export const defaultSettings = (env: Env): Settings => settingsFor(catalogue(env))

// WHY: SSE closes with the turn; pi-ai's default WebSocket stays open for 5 min and keeps the DO billed.
export const STREAM = { transport: "sse", timeoutMs: 120_000 } as const

export const modelRef = (model: string): ModelRef => ({ provider: PROVIDER, modelId: model })

export const agentChange = ({ model, thinking }: Settings): AgentChange => ({ model: modelRef(model), thinkingLevel: thinking })

export const modelsRoute = (env: Env) => Response.json(catalogue(env))
