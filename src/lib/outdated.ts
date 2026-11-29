const RELOADED = "stitch:reloaded-for-deploy"

export function reloadOutdated(): void {
  const last = Number(sessionStorage.getItem(RELOADED) ?? 0)

  if (Date.now() - last < 60_000) return
  sessionStorage.setItem(RELOADED, String(Date.now()))
  location.reload()
}
