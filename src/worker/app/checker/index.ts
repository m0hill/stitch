import { makeRequest, memoryFileSystem, parseReply, runTsc, type Diagnostic } from "@tsrs/wasm/core"
import reactHooks from "eslint-plugin-react-hooks"
import { Linter } from "eslint/universal"
import tsrs from "../../../../vendor/tsrs/tsrs.wasm?module"
import { APP_LAYOUT } from "../layout"
import antiSlop from "./anti-slop/index"
import { fixLook, lookProblems, type LookProblem } from "./look"
import { appParser } from "./parser"
import { reactRules } from "./react-rules"

// Checks an app's source the way an editor would: its type errors (tsrs, TypeScript's checker in
// Rust, as WebAssembly), then lint rules that catch what types don't (React's rules of hooks and the
// anti-slop rules copied from hearth), and the marks of a generated look (look.ts).

/** The app's files by path (its page and stylesheets too), with its packages' declarations under node_modules/. */
type Sources = ReadonlyMap<string, string>

const MAX_PROBLEMS = 30

// What tsrs is asked, as tsc's command line. Its fast mode (lazy members and declarations) takes a
// third less memory on these apps; the standard libraries are inside the module.
const COMPILER_ARGS = [
  "--noEmit",
  "--strict",
  "--target", "es2022",
  "--module", "esnext",
  "--moduleResolution", "bundler",
  "--jsx", "react-jsx",
  "--lib", "es2022,dom,dom.iterable",
  "--types", "",
  "--skipLibCheck",
  "--isolatedModules",
  "--pretty", "false",
]

const ROOT = "/app"

const isSource = (path: string) => path.startsWith(APP_LAYOUT.sources) && /\.tsx?$/.test(path)

type Checked = {
  /** The code's problems, one per line; none when the code checks out. */
  problems: string[]
  /** The look's problems, in the sources as fixed. */
  look: LookProblem[]
  /** Sources whose problems could be fixed without a decision (spacing, dashes), as fixed. */
  fixed: Map<string, string>
}

export function check(sources: Sources): Checked {
  const lint = lintErrors(sources)
  const problems = [...typeErrors(sources), ...lint.problems]
  const fixed = new Map(lint.fixed)

  // Look fixes keep every line where it was, so the lint's line numbers still hold.
  for (const [path, text] of sources) {
    if (!isSource(path) || !path.endsWith(".tsx")) continue
    const before = fixed.get(path) ?? text
    const after = fixLook(before)

    if (after !== before) fixed.set(path, after)
  }

  const appFiles = new Map([...sources].flatMap(([path, text]) => (path.startsWith("node_modules/") ? [] : [[path, fixed.get(path) ?? text] as const])))

  return {
    problems:
      problems.length > MAX_PROBLEMS
        ? [...problems.slice(0, MAX_PROBLEMS), `…and ${problems.length - MAX_PROBLEMS} more.`]
        : problems,
    look: lookProblems(appFiles),
    fixed,
  }
}

function typeErrors(sources: Sources): string[] {
  const files: Record<string, string> = {}

  for (const [path, text] of sources) {
    if (isSource(path) || (path.startsWith("node_modules/") && /(\.d\.[cm]?ts|package\.json)$/.test(path))) files[`${ROOT}/${path}`] = text
  }

  const roots = [...sources.keys()].flatMap((path) => (isSource(path) ? [`${ROOT}/${path}`] : []))
  let stderr = ""

  // A fresh instance each time, its memory given back once it's done: tsrs keeps process-wide
  // state, and WebAssembly memory never shrinks. It runs to the end without yielding, so two
  // projects in one isolate never check at once.
  const result = runTsc(tsrs, makeRequest([...roots, ...COMPILER_ARGS], { cwd: ROOT, json: true }), memoryFileSystem(files), {
    env: { TSRS_FAST: "1" },
    stderr: (chunk) => (stderr += new TextDecoder().decode(chunk)),
  })

  // 5: it crashed (out of memory, or a stack overflow on very deep code).
  if (result.exitCode === 5) return [`The type check couldn't finish: ${stderr.trim().slice(0, 500)}`]

  return parseReply(result.reply).filter((diagnostic) => diagnostic.category === 1).map(describe)
}

function describe(diagnostic: Diagnostic): string {
  const message = flatten(diagnostic, 0)

  if (diagnostic.fileName === undefined || diagnostic.startPosition === undefined) return message
  const { line, character } = diagnostic.startPosition

  return `${diagnostic.fileName.slice(ROOT.length + 1)}:${line + 1}:${character + 1} ${message}`
}

// A message and its chain, indented as TypeScript prints them.
function flatten(diagnostic: Diagnostic, depth: number): string {
  const chain = (diagnostic.messageChain ?? []).map((next) => `\n${"  ".repeat(depth + 1)}${flatten(next, depth + 1)}`)

  return `${diagnostic.text}${chain.join("")}`
}

const linter = new Linter({ configType: "flat" })

const PLUGINS = {
  // SAFETY: an ESLint plugin at runtime (eslintCompatPlugin adds `create`). oxlint's context type
  // still lists methods ESLint 10 removed (getFilename, getSourceCode…), so the types don't
  // overlap; none of the rules calls them (checked when the rules were copied).
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- two libraries' plugin types, bridged once
  "anti-slop": withoutOptionChecks(antiSlop as unknown as ESLintPlugin),
  "react-hooks": withoutOptionChecks(reactHooks),
  app: reactRules,
}

type ESLintPlugin = NonNullable<Linter.Config["plugins"]>[string]

// ESLint checks rule options with code it generates at runtime, which Workers forbid. No rule here
// takes options, so there is nothing to check.
function withoutOptionChecks(plugin: ESLintPlugin): ESLintPlugin {
  const rules = Object.fromEntries(
    Object.entries(plugin.rules ?? {}).map(([name, rule]) => [name, { ...rule, meta: { ...rule.meta, schema: false as const } }]),
  )

  return { ...plugin, rules }
}

const LINT_CONFIG: Linter.Config[] = [
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: appParser,
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: PLUGINS,
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "app/no-banned-hooks": "error",
      "anti-slop/no-array-filter-map": "error",
      "anti-slop/no-reduce-accumulator-copy": "error",
      "anti-slop/no-chained-type-assertions": "error",
      "anti-slop/no-conditional-empty-object-spread": "error",
      "anti-slop/no-known-value-widening": "error",
      "anti-slop/no-object-parameters": "error",
      "anti-slop/no-reflect-apply": "error",
      "anti-slop/no-reflect-get": "error",
      "anti-slop/no-runtime-typeof": "error",
      "anti-slop/no-shape-in-symbol-names": "error",
      "anti-slop/no-unknown-parameters": "error",
      "anti-slop/no-unknown-returns": "error",
      "anti-slop/no-unknown-type-aliases": "error",
      "anti-slop/no-unsafe-dictionary-type": "error",
      "anti-slop/no-widen-then-assert": "error",
      "anti-slop/require-readable-spacing": "error",
      "anti-slop/require-safety-comment-for-type-assertion": "error",
    },
  },
]

function lintErrors(sources: Sources): Omit<Checked, "look"> {
  const problems: string[] = []
  const fixed = new Map<string, string>()

  for (const [path, text] of sources) {
    if (!isSource(path)) continue
    // Reports what's left after the fixes, at its place in the fixed source.
    const result = linter.verifyAndFix(text, LINT_CONFIG, { filename: path })

    if (result.fixed) fixed.set(path, result.output)

    for (const message of result.messages) {
      problems.push(`${path}:${message.line}:${message.column} ${message.message}${message.ruleId === null ? "" : ` (${message.ruleId})`}`)
    }
  }

  return { problems, fixed }
}
