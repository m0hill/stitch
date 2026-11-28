import type { Models } from "@earendil-works/pi-ai/models"
import type { ModelRef } from "@earendil-works/pi-durable"
import type { DurableObjectSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/cloudflare"
import { STREAM } from "./models"

const TITLE_PROMPT =
  "Name the app this person wants built, in 2 to 4 plain words, like a project title: \"Morning habit tracker\", \"Bakery website\". Sentence case, no quotes, no full stop. Reply with the name only."

/** The project's name, in the project's SQLite: empty until the person first says something. */
export class ProjectTitle {
  readonly #db: DurableObjectSqliteDatabase
  #value: string

  private constructor(db: DurableObjectSqliteDatabase, value: string) {
    this.#db = db
    this.#value = value
  }

  static async open(db: DurableObjectSqliteDatabase): Promise<ProjectTitle> {
    await db.exec("CREATE TABLE IF NOT EXISTS project_title (title TEXT NOT NULL)")
    const row = await db.get<{ title: string }>("SELECT title FROM project_title")

    return new ProjectTitle(db, row?.title ?? "")
  }

  get value(): string {
    return this.#value
  }

  /**
   * Names an unnamed project after the person's message: its first line at once, then the model's
   * name for it, passed to `renamed` when it comes. Failing leaves the first line as the name.
   */
  async nameFrom(prompt: string, models: Models, model: ModelRef, renamed: () => void): Promise<void> {
    if (this.#value !== "" || prompt.trim() === "") return
    this.#value = firstLine(prompt)
    await this.#db.run("INSERT INTO project_title (title) VALUES (?)", this.#value)

    void this.#ask(prompt, models, model)
      .then((named) => named && renamed())
      .catch(console.error)
  }

  async #ask(prompt: string, models: Models, ref: ModelRef): Promise<boolean> {
    const model = models.getModel(ref.provider, ref.modelId)

    if (model === undefined) throw new Error(`No model ${ref.modelId}`)

    const reply = await models.completeSimple(model, {
      systemPrompt: TITLE_PROMPT,
      messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
    }, STREAM)

    const name = reply.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim().replace(/^["']|["'.]$/g, "")

    if (reply.stopReason === "error" || name === "" || name.length > 60) return false
    this.#value = name
    await this.#db.run("UPDATE project_title SET title = ?", name)

    return true
  }
}

function firstLine(prompt: string): string {
  const line = prompt.trim().split("\n")[0] ?? ""

  if (line.length <= 48) return line

  return `${line.slice(0, 48).replace(/\s+\S*$/, "")}…`
}
