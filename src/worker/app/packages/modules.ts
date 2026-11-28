import { parse as parseImports } from "es-module-lexer/js"

// An app's modules as the browser and the loader read them: their imports, and the paths between
// them, all relative to one root ("lib/db.js", "_vendor/…/react.js").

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

/** The specifiers a module imports (statically or with a literal import()). */
export function importsOf(code: string): string[] {
  const [imports] = parseImports(code)

  return imports.flatMap((entry) => (entry.n === undefined || entry.d === -2 ? [] : [entry.n]))
}

/** What `code` imports as it loads (not its import() calls, which load later if at all). */
export function staticImportsOf(code: string): string[] {
  const [imports] = parseImports(code)

  return imports.flatMap((entry) => (entry.n === undefined || entry.d !== -1 ? [] : [entry.n]))
}

/** `code` with each import `to` maps replaced (left as it is where `to` gives undefined). */
export function rewrite(code: string, to: (specifier: string) => string | undefined): string {
  const [imports] = parseImports(code)
  let result = code

  // From the end, so earlier positions stay put.
  for (const entry of [...imports].reverse()) {
    if (entry.n === undefined || entry.d === -2) continue
    const target = to(entry.n)

    if (target === undefined) continue
    // A dynamic import's range is the whole argument, quotes included.
    const replacement = entry.d > -1 ? JSON.stringify(target) : target
    result = result.slice(0, entry.s) + replacement + result.slice(entry.e)
  }

  return result
}

/** A module the runtime provides ("node:buffer", "cloudflare:workers"), never a package. */
export const isBuiltIn = (specifier: string) => specifier.startsWith("node:") || specifier.startsWith("cloudflare:")
