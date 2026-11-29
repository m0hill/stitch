import { parse as parseImports } from "es-module-lexer/js"

export function normalize(path: string): string | null {
  const parts: string[] = []

  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue

    if (part !== "..") parts.push(part)
    else if (parts.pop() === undefined) return null
  }

  return parts.join("/")
}

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1)

export function relativePath(from: string, to: string): string {
  const fromParts = folderOf(from).split("/").filter(Boolean)
  const toParts = to.split("/")
  let shared = 0

  while (shared < fromParts.length && shared < toParts.length - 1 && fromParts[shared] === toParts[shared]) shared++
  const up = fromParts.length - shared

  return `${up === 0 ? "./" : "../".repeat(up)}${toParts.slice(shared).join("/")}`
}

export function importsOf(code: string): string[] {
  const [imports] = parseImports(code)

  return imports.flatMap((entry) => (entry.n === undefined || entry.d === -2 ? [] : [entry.n]))
}

export function staticImportsOf(code: string): string[] {
  const [imports] = parseImports(code)

  return imports.flatMap((entry) => (entry.n === undefined || entry.d !== -1 ? [] : [entry.n]))
}

export function rewrite(code: string, to: (specifier: string) => string | undefined): string {
  const [imports] = parseImports(code)
  let result = code

  for (const entry of [...imports].reverse()) {
    if (entry.n === undefined || entry.d === -2) continue
    const target = to(entry.n)

    if (target === undefined) continue
    // WHY: es-module-lexer includes quotes in [s, e) for dynamic import() arguments (d > -1).
    const replacement = entry.d > -1 ? JSON.stringify(target) : target
    result = result.slice(0, entry.s) + replacement + result.slice(entry.e)
  }

  return result
}

export const isBuiltIn = (specifier: string) => specifier.startsWith("node:") || specifier.startsWith("cloudflare:")
