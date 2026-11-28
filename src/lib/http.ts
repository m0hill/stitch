import type { Validator } from "@earendil-works/pi-schema"

// Stitch's API, from the browser.

/** What `path` answers, which must be a success matching `validator`. */
export async function fetchJson<T>(path: string, validator: Validator<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)

  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  const body: unknown = await response.json()

  if (!validator.check(body)) throw new Error(`${path}: unexpected reply`)

  return body
}

/** Undefined once `path` has done what was asked, or the reason it refused, as the server words it. */
export async function fetchRefusal(path: string, init: RequestInit): Promise<string | undefined> {
  const response = await fetch(path, init)

  return response.ok ? undefined : await response.text()
}
