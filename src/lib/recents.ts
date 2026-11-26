import { arr, compile, num, obj, str, type Static } from "@earendil-works/pi-schema"
import { useMemo, useSyncExternalStore } from "react"

// The apps this browser has made, newest first. Kept in localStorage until projects have owners
// on the server.

const RecentSchema = obj({ id: str(), title: str(), updatedAt: num() })

type Recent = Static<typeof RecentSchema>

const recentLists = compile(arr(RecentSchema))

const KEY = "stitch:recents"

// The list from before the app was renamed, read until something is saved under the new key.
const OLD_KEY = "vibeflare:recents"

const listeners = new Set<() => void>()

// The stored text, which only changes when the list does: React compares snapshots by identity.
function stored(): string {
  try {
    return localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY) ?? "[]"
  } catch {
    return "[]"
  }
}

function parse(text: string): Recent[] {
  try {
    const value: unknown = JSON.parse(text)

    return recentLists.check(value) ? value : []
  } catch {
    return []
  }
}

export const loadRecents = (): Recent[] => parse(stored())

function save(recents: Recent[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(recents))
  } catch {
    // Storage blocked (private mode): the app still works, it just isn't listed.
  }

  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener("storage", listener)

  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

/** The list, kept current as it changes here or in another tab; empty on the server. */
export function useRecents(): Recent[] {
  const text = useSyncExternalStore(subscribe, stored, () => "[]")

  return useMemo(() => parse(text), [text])
}

export function touchRecent(id: string, title: string) {
  const next: Recent = { id, title, updatedAt: Date.now() }

  save([next, ...loadRecents().filter((recent) => recent.id !== id)].slice(0, 30))
}

export function removeRecent(id: string) {
  save(loadRecents().filter((recent) => recent.id !== id))
}

export function timeAgo(at: number): string {
  const seconds = Math.round((Date.now() - at) / 1000)

  if (seconds < 60) return "just now"
  const minutes = Math.round(seconds / 60)

  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)

  if (hours < 24) return `${hours}h ago`

  return `${Math.round(hours / 24)}d ago`
}
