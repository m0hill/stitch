// The apps this browser has made, newest first. Kept in localStorage until projects have owners
// on the server.

export type Recent = { id: string; title: string; updatedAt: number }

const KEY = "stitch:recents"
// The list from before the app was renamed, read until something is saved under the new key.
const OLD_KEY = "vibeflare:recents"

export function loadRecents(): Recent[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY) ?? "[]")

    return Array.isArray(parsed) ? (parsed as Recent[]) : []
  } catch {
    return []
  }
}

export function touchRecent(id: string, title: string) {
  try {
    const next: Recent = { id, title, updatedAt: Date.now() }
    localStorage.setItem(
      KEY,
      JSON.stringify([next, ...loadRecents().filter((recent) => recent.id !== id)].slice(0, 30)),
    )
  } catch {
    // Storage blocked (private mode): the app still works, it just isn't listed.
  }
}

export function removeRecent(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(loadRecents().filter((recent) => recent.id !== id)))
  } catch {
    // Storage blocked: there is no list to change.
  }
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
