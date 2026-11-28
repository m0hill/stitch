// What scripts/packages.ts builds ahead from template.json and packages.ts reads. The script runs
// in Node, which imports this file as it is: so it imports nothing.

/** The JavaScript an app's code and its packages are built for. */
export const TARGET = "es2022"

export type Side = "page" | "server"

/** One way the template's packages are built, each its own file in generated/: the page's while building, the published page's, the server's. */
export const KINDS = ["page-development", "page-production", "server"] as const

export type Kind = (typeof KINDS)[number]

/** A kind's build: the file to import for each specifier, and every file by name, importing each other. */
export type Built = { id: string; specifiers: Record<string, string>; files: Record<string, string> }

/** generated/index.json: the build's id, a hash of template.json and the code that builds it. */
export type BuildIndex = { id: string }

/** Where the checker finds packages' files ("node_modules/react/index.d.ts"). */
export const NODE_MODULES = "node_modules/"

/** A package's files the checker reads: its declarations and package.json. */
export const DECLARATION = /\.d\.[cm]?ts$|(^|\/)package\.json$/

/** "react-dom/client" → "react-dom", "@types/react/index" → "@types/react". */
export const packageName = (specifier: string) => specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/")
