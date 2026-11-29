import { LOOK, type LookDevice, type Looked, type LookRequest } from "../protocol"

const NOBODY_LOOKING = "No one has this app open in Stitch right now, so there's no browser to look with. Carry on without looking."
const NO_ANSWER = "The browser didn't answer in time. Carry on without looking."

export class LookRequests {
  readonly #pending = new Map<string, (looked: Looked) => void>()

  answer(id: string, looked: Looked): void {
    this.#pending.get(id)?.(looked)
  }

  async ask(send: (request: LookRequest) => number, page: string, device: LookDevice): Promise<Looked> {
    const id = crypto.randomUUID()
    const asked = send({ type: "look", id, page, device })

    if (asked === 0) return { errors: [], problem: NOBODY_LOOKING }
    let timer: ReturnType<typeof setTimeout> | undefined

    const looked = new Promise<Looked>((resolve) => {
      const unanswered: Looked[] = []

      this.#pending.set(id, (answer) => {
        if ("image" in answer) return resolve(answer)
        unanswered.push(answer)

        if (unanswered.length === asked) resolve(combined(unanswered))
      })

      timer = setTimeout(() => resolve(unanswered.length === 0 ? { errors: [], problem: NO_ANSWER } : combined(unanswered)), LOOK.answerMs)
    })

    try {
      return await looked
    } finally {
      clearTimeout(timer)
      this.#pending.delete(id)
    }
  }
}

function combined(answers: Looked[]): Looked {
  const problems = new Set(answers.flatMap((answer) => ("problem" in answer ? [answer.problem] : [])))

  return { errors: answers.flatMap(({ errors }) => errors).slice(0, LOOK.errors), problem: [...problems].join(" ") }
}
