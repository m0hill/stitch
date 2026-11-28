import type { CredentialStore } from "@earendil-works/pi-ai"
import { createModels, getSupportedThinkingLevels, type Models } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import { AgentDoc, type AgentChange, type ConversationView, type ModelRef } from "@earendil-works/pi-durable"
import { nearest, settingsFor, THINKING, type ModelOption, type Settings, type Thinking } from "../protocol"
import { viewDoc } from "./chat"

// The models the builder offers. Whoever runs Stitch picks them with the MODELS variable: OpenAI ids,
// comma-separated, each optionally followed by the thinking levels to offer, the first of them the
// default ("gpt-6.1-sol low medium, gpt-6.1-terra"). pi-ai knows each model's name and the levels it
// supports, so a new model needs only its id added there, once pi-ai knows it.

/** The one provider the builder's models come from; its login is kept under this name too (auth.ts). */
export const PROVIDER = "openai"

const DEFAULT_MODELS = "gpt-6-luna, gpt-6.1-terra, gpt-6.1-sol"

/** pi-ai's models from PROVIDER, signed in with `credentials` (none just to look models up). */
export function providerModels(credentials?: CredentialStore): Models {
  const models = createModels({ credentials })
  models.setProvider(openaiProvider())

  return models
}

const known = providerModels()

const isThinking = (level: string): level is Thinking => Object.hasOwn(THINKING, level)

/** A model's default level when MODELS names none: medium, or the supported level nearest it. */
const DEFAULT_THINKING: Thinking = "medium"

// "GPT-6.1 Sol" shows as "Sol" when no other model on offer is a Sol, otherwise as "6.1 Sol".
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

let cached: ModelOption[] | undefined

/** The models on offer, first the default; the built-in few when MODELS names none pi-ai knows. */
export function catalogue(env: Env): ModelOption[] {
  if (cached === undefined) {
    const options = catalogueOf(env.MODELS ?? "")
    cached = options.length > 0 ? options : catalogueOf(DEFAULT_MODELS)
  }

  return cached
}

/** The settings a new project starts with. */
export const defaultSettings = (env: Env): Settings => settingsFor(catalogue(env))

/**
 * How every request to OpenAI goes. An open connection keeps the project's object awake, and
 * billed: pi-ai's default keeps a WebSocket to OpenAI open for 5 minutes after each turn, where
 * plain HTTP closes with it. A request OpenAI doesn't start answering in 2 minutes fails.
 */
export const STREAM = { transport: "sse", timeoutMs: 120_000 } as const

export const modelRef = (model: string): ModelRef => ({ provider: PROVIDER, modelId: model })

/** `settings` as a change to the conversation's settings (pi.agent), which the harness reads for every request. */
export const agentChange = ({ model, thinking }: Settings): AgentChange => ({ model: modelRef(model), thinkingLevel: thinking })

/** The settings a conversation runs with, fitted to the models on offer now. */
export function settingsOf(view: ConversationView, options: readonly ModelOption[]): Settings {
  const agent = viewDoc(view, AgentDoc)

  return settingsFor(options, { model: agent?.model?.modelId, thinking: agent?.thinkingLevel })
}

export const modelsRoute = (env: Env) => Response.json(catalogue(env))
