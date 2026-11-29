import { useCallback, useRef, useState } from "react"

/** Data loaded from Stitch: loading (again) or failed, each keeping what loaded before; or ready. */
export type Remote<T> = { status: "loading"; last: T | undefined } | { status: "ready"; data: T } | { status: "failed"; last: T | undefined }

export const latest = <T>(remote: Remote<T>): T | undefined => (remote.status === "ready" ? remote.data : remote.last)

/** `load` again on `refresh()`; a load that finishes after a newer one started is ignored. */
export function useRemote<T>(load: () => Promise<T>) {
  const [remote, setRemote] = useState<Remote<T>>({ status: "loading", last: undefined })
  const newest = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++newest.current
    setRemote((current) => ({ status: "loading", last: latest(current) }))

    try {
      const data = await load()

      if (request === newest.current) setRemote({ status: "ready", data })
    } catch (error) {
      if (request !== newest.current) return
      console.error(error)
      setRemote((current) => ({ status: "failed", last: latest(current) }))
    }
  }, [load])

  return { remote, refresh }
}
