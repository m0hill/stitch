import { useCallback, useEffect, useState } from "react"
import { fetchJson, fetchRefusal } from "./http"
import { appEntries, paths, type AppEntry } from "../protocol"

// The apps on the home page, as the server lists them, so every device sees the same list.

/** The apps, newest first, read again whenever the page comes back into view. */
export function useApps() {
  const [apps, setApps] = useState<AppEntry[]>([])
  // Shown rather than an empty list, which would read as the apps being gone.
  const [failed, setFailed] = useState(false)

  const refresh = useCallback(() => {
    fetchJson(paths.projects, appEntries)
      .then((loaded) => {
        setApps(loaded)
        setFailed(false)
      })
      .catch((error) => {
        console.error(error)
        setFailed(true)
      })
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
    setApps((current) => current.filter((app) => app.id !== id))
    const refusal = await fetchRefusal(paths.project(id), { method: "DELETE" })

    if (refusal !== undefined) console.error(`Deleting ${id}: ${refusal}`)
    refresh()
  }

  return { apps, failed, refresh, remove }
}

/** An app's title as shown: until it has one, a stand-in. */
export const shownTitle = (title: string) => (title === "" ? "Untitled app" : title)

export function timeAgo(at: number): string {
  const seconds = Math.round((Date.now() - at) / 1000)

  if (seconds < 60) return "just now"
  const minutes = Math.round(seconds / 60)

  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)

  if (hours < 24) return `${hours}h ago`

  return `${Math.round(hours / 24)}d ago`
}
