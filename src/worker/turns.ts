/** Runs actions one at a time, in the order they were given; one that fails doesn't stop the next. */
export class Turns {
  #last: Promise<unknown> = Promise.resolve()

  take<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#last.then(action)
    this.#last = result.catch(() => undefined)

    return result
  }
}
