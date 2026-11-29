import { useCallback, useRef, useState } from "react"

export type Remote<T> = { status: "loading"; last: T | undefined } | { status: "ready"; data: T } | { status: "failed"; last: T | undefined }

export const latest = <T>(remote: Remote<T>): T | undefined => (remote.status === "ready" ? remote.data : remote.last)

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
