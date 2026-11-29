// WHY: Imported directly by Node (scripts/packages.ts) without a bundler, so keep this file dependency-free.

export const TARGET = "es2022"

export type Side = "page" | "server"

export const KINDS = ["page-development", "page-production", "server"] as const

export type Kind = (typeof KINDS)[number]

export type Built = { id: string; specifiers: Record<string, string>; files: Record<string, string> }

export const NODE_MODULES = "node_modules/"

export const DECLARATION = /\.d\.[cm]?ts$|(^|\/)package\.json$/

export const packageName = (specifier: string) => specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/")
