export class Timing {
  readonly #entries: string[] = []
  #last = performance.now()

  step(name: string): void {
    const now = performance.now()
    this.#entries.push(`${name};dur=${(now - this.#last).toFixed(1)}`)
    this.#last = now
  }

  note(name: string, description: string): void {
    this.#entries.push(`${name};desc="${description}"`)
  }

  apply(response: Response): Response {
    // WHY: WebSocket upgrade responses cannot be reconstructed with new Response().
    if (response.webSocket !== null) return response
    const timed = new Response(response.body, response)
    const earlier = response.headers.get("Server-Timing")
    timed.headers.set("Server-Timing", [...this.#entries, ...(earlier === null ? [] : [earlier])].join(", "))

    return timed
  }
}
