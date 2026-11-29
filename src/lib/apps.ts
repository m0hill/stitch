import { useCallback, useEffect, useState } from "react"
import { appEntries, paths, type AppEntry } from "../protocol"
import { fetchJson, fetchRefusal } from "./http"
import { latest, useRemote } from "./remote"

const loadApps = () => fetchJson(paths.projects, appEntries)

export function useApps() {
  const { remote, refresh } = useRemote(loadApps)
  // WHY: Apps being deleted or deleted: hidden, so a list loaded meanwhile can't bring them back. A failed delete shows the
  // app again.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const [deleteFailed, setDeleteFailed] = useState<string>()

  useEffect(() => {
    void refresh()

    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh()
    }

    document.addEventListener("visibilitychange", onVisible)

    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [refresh])

  const remove = useCallback(
    async (app: AppEntry) => {
      setHidden((current) => new Set(current).add(app.id))
      setDeleteFailed(undefined)
      let refusal

      try {
        refusal = await fetchRefusal(paths.project(app.id), { method: "DELETE" })
      } catch (error) {
        refusal = String(error)
      }

      if (refusal !== undefined) {
        console.error(`Deleting ${app.id}: ${refusal}`)
        setDeleteFailed(shownTitle(app.title))
        setHidden((current) => {
          const rest = new Set(current)
          rest.delete(app.id)

          return rest
        })
      }

      void refresh()
    },
    [refresh],
  )

  return {
    apps: (latest(remote) ?? []).filter((app) => !hidden.has(app.id)),
    failed: remote.status === "failed",
    deleteFailed,
    refresh,
    remove,
  }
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
