// Paths between an app's modules, all relative to one root ("lib/db.js", "_vendor/…/react.js"),
// as the browser and the loader resolve them.

/** `path` with "." and ".." resolved; null when ".." climbs above the root. */
export function normalize(path: string): string | null {
  const parts: string[] = []

  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue

    if (part !== "..") parts.push(part)
    else if (parts.pop() === undefined) return null
  }

  return parts.join("/")
}

/** The folder of `path` ("lib/db.js" → "lib/", "main.js" → ""). */
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1)

/** How `from` imports `to`: "./x.js", "../_vendor/react.js". */
export function relativePath(from: string, to: string): string {
  const fromParts = folderOf(from).split("/").filter(Boolean)
  const toParts = to.split("/")
  let shared = 0

  while (shared < fromParts.length && shared < toParts.length - 1 && fromParts[shared] === toParts[shared]) shared++
  const up = fromParts.length - shared

  return `${up === 0 ? "./" : "../".repeat(up)}${toParts.slice(shared).join("/")}`
}
