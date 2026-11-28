// A page opened before a deploy is out of date: the code files it asks for are gone (their names
// change with their contents), or its project speaks an older protocol. Loading it again gets the
// new ones.

const RELOADED = "stitch:reloaded-for-deploy"

/** Loads the page again, at most once a minute, so something really broken can't reload forever. */
export function reloadOutdated(): void {
  const last = Number(sessionStorage.getItem(RELOADED) ?? 0)

  if (Date.now() - last < 60_000) return
  sessionStorage.setItem(RELOADED, String(Date.now()))
  location.reload()
}
