import { useCallback, useEffect, useState } from "react"
import { appEntries, paths, type AppEntry } from "../protocol"

// The apps on the home page, as the server lists them, so every device sees the same list.

async function fetchApps(): Promise<AppEntry[]> {
  const response = await fetch(paths.projects)
  const apps: unknown = response.ok ? await response.json() : undefined

  if (!appEntries.check(apps)) throw new Error(`${paths.projects}: ${response.status}`)

  return apps
}

/** The apps, newest first, read again whenever the page comes back into view; undefined until loaded. */
export function useApps() {
  const [apps, setApps] = useState<AppEntry[]>()

  const refresh = useCallback(() => {
    fetchApps().then(setApps, console.error)
  }, [])

  useEffect(() => {
    refresh()

    const onVisible = () => {
      if (document.visibilityState === "visible") refresh()
    }

    document.addEventListener("visibilitychange", onVisible)

    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [refresh])

  /** Deletes the app for good: its chat, files, data and published copy. */
  const remove = async (id: string) => {
    setApps((current) => current?.filter((app) => app.id !== id))
    const response = await fetch(paths.project(id), { method: "DELETE" })

    if (!response.ok) console.error(`Deleting ${id}: ${response.status}`)
    refresh()
  }

  return { apps: apps ?? [], remove }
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
