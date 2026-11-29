import { useCallback, useEffect, useRef, useState } from "react"
import { fetchJson, fetchRefusal } from "./http"
import { appEntries, paths, type AppEntry } from "../protocol"

export function useApps() {
  const [apps, setApps] = useState<AppEntry[]>([])
  const [failed, setFailed] = useState(false)
  const requestId = useRef(0)

  const refresh = useCallback(() => {
    const id = ++requestId.current

    fetchJson(paths.projects, appEntries)
      .then((loaded) => {
        if (requestId.current !== id) return
        setApps(loaded)
        setFailed(false)
      })
      .catch((error) => {
        if (requestId.current !== id) return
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

  const remove = async (id: string) => {
    requestId.current += 1
    setApps((current) => current.filter((app) => app.id !== id))

    try {
      const refusal = await fetchRefusal(paths.project(id), { method: "DELETE" })

      if (refusal !== undefined) console.error(`Deleting ${id}: ${refusal}`)
    } catch (error) {
      console.error(error)
    } finally {
      refresh()
    }
  }

  return { apps, failed, refresh, remove }
}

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
