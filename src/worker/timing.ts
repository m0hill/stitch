// Where a request spent its time, as a Server-Timing header (the browser's network panel shows it).
// Workers' clocks only move across I/O, so each step's time is what it waited on: another object,
// storage, the network.

export class Timing {
  readonly #entries: string[] = []
  #last = performance.now()

  /** Ends a step named `name`, which started at the last step's end. */
  step(name: string): void {
    const now = performance.now()
    this.#entries.push(`${name};dur=${(now - this.#last).toFixed(1)}`)
    this.#last = now
  }

  note(name: string, description: string): void {
    this.#entries.push(`${name};desc="${description.replaceAll('"', "")}"`)
  }

  /** `response` with these steps before any it already reports. A WebSocket's answer can't carry them. */
  apply(response: Response): Response {
    if (response.webSocket !== null) return response
    const timed = new Response(response.body, response)
    const earlier = response.headers.get("Server-Timing")
    timed.headers.set("Server-Timing", [...this.#entries, ...(earlier === null ? [] : [earlier])].join(", "))

    return timed
  }
}

let found: Promise<string> | undefined

/** The Cloudflare location this code runs in ("MRS"), looked up once per isolate. */
export function location(): Promise<string> {
  found ??= fetch("https://www.cloudflare.com/cdn-cgi/trace")
    .then(async (response) => /^colo=(\w+)$/m.exec(await response.text())?.[1] ?? "unknown")
    .catch(() => "unknown")

  return found
}
