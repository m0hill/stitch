import { WorkerEntrypoint } from "cloudflare:workers"
import { makeRequest, memoryFileSystem, parseReply, runTsc, type Diagnostic } from "@tsrs/wasm/core"
import reactHooks from "eslint-plugin-react-hooks"
import { Linter } from "eslint/universal"
import tsrs from "../../../../vendor/tsrs/tsrs.wasm?module"
import { APP_LAYOUT, APP_ROOT } from "../layout"
import { DECLARATION, NODE_MODULES, TARGET } from "../packages/prebuilt"
import antiSlop from "./anti-slop/index"
import { fixLook, lookProblems, type LookProblem } from "./look"
import { appParser } from "./parser"
import { reactRules } from "./react-rules"

type Sources = ReadonlyMap<string, string>

const MAX_PROBLEMS = 30
const decoder = new TextDecoder()

const COMPILER_ARGS = [
  "--noEmit",
  "--strict",
  "--target", TARGET,
  "--module", "esnext",
  "--moduleResolution", "bundler",
  "--jsx", "react-jsx",
  "--lib", `${TARGET},dom,dom.iterable`,
  "--types", "",
  "--skipLibCheck",
  "--isolatedModules",
  "--pretty", "false",
]

const isSource = (path: string) => path.startsWith(APP_LAYOUT.sources) && /\.tsx?$/.test(path)

type Checked = {
  problems: string[]
  look: LookProblem[]
  fixed: Map<string, string>
}

// WHY: Runs in a Dynamic Worker of its own (load.ts): a check that runs out of memory takes down only
// itself, not the project's builder and connections.
export default class Checker extends WorkerEntrypoint {
  check(sources: Sources): Checked {
    const lint = lintErrors(sources)
    const fixed = new Map(lint.fixed)

    for (const [path, text] of sources) {
      if (!isSource(path) || !path.endsWith(".tsx")) continue
      const before = fixed.get(path) ?? text
      const after = fixLook(before)

      if (after !== before) fixed.set(path, after)
    }

    const updated = new Map([...sources].map(([path, text]) => [path, fixed.get(path) ?? text] as const))
    const problems = [...typeErrors(updated), ...lint.problems]
    const appFiles = new Map([...updated].flatMap(([path, text]) => (path.startsWith(NODE_MODULES) ? [] : [[path, text] as const])))

    return {
      problems:
        problems.length > MAX_PROBLEMS
          ? [...problems.slice(0, MAX_PROBLEMS), `…and ${problems.length - MAX_PROBLEMS} more.`]
          : problems,
      look: lookProblems(appFiles),
      fixed,
    }
  }
}

function typeErrors(sources: Sources): string[] {
  const files: Record<string, string> = {}

  for (const [path, text] of sources) {
    if (isSource(path) || (path.startsWith(NODE_MODULES) && DECLARATION.test(path))) files[`${APP_ROOT}/${path}`] = text
  }

  const roots = [...sources.keys()].flatMap((path) => (isSource(path) ? [`${APP_ROOT}/${path}`] : []))
  let stderr = ""

  // WHY: Instantiate tsrs per check so WebAssembly linear memory is reclaimed after each run.
  const result = runTsc(tsrs, makeRequest([...roots, ...COMPILER_ARGS], { cwd: APP_ROOT, json: true }), memoryFileSystem(files), {
    env: { TSRS_FAST: "1" },
    stderr: (chunk) => (stderr += decoder.decode(chunk)),
  })

  // WHY: tsrs exits with code 5 on OOM or stack overflow.
  if (result.exitCode === 5) return [`The type check couldn't finish: ${stderr.trim().slice(0, 500)}`]

  return parseReply(result.reply).filter((diagnostic) => diagnostic.category === 1).map(describe)
}

function describe(diagnostic: Diagnostic): string {
  const message = flatten(diagnostic, 0)

  if (diagnostic.fileName === undefined || diagnostic.startPosition === undefined) return message
  const { line, character } = diagnostic.startPosition

  return `${diagnostic.fileName.slice(APP_ROOT.length + 1)}:${line + 1}:${character + 1} ${message}`
}

function flatten(diagnostic: Diagnostic, depth: number): string {
  const chain = (diagnostic.messageChain ?? []).map((next) => `\n${"  ".repeat(depth + 1)}${flatten(next, depth + 1)}`)

  return `${diagnostic.text}${chain.join("")}`
}

const linter = new Linter({ configType: "flat" })

const ANTI_SLOP = withoutOptionChecks(
  // SAFETY: an ESLint plugin at runtime (eslintCompatPlugin adds `create`). oxlint's context type
  // lists methods ESLint 10 removed, so the types don't overlap; none of the rules calls them.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- two libraries' plugin types, bridged once
  antiSlop as unknown as ESLintPlugin,
)

const PLUGINS = {
  "anti-slop": ANTI_SLOP,
  "react-hooks": withoutOptionChecks(reactHooks),
  app: reactRules,
}

type ESLintPlugin = NonNullable<Linter.Config["plugins"]>[string]

// WHY: ESLint validates rule option schemas via runtime codegen (ajv), which Workers forbid.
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
      ...Object.fromEntries(Object.keys(ANTI_SLOP.rules ?? {}).map((name) => [`anti-slop/${name}`, "error" as const])),
    },
  },
]

function lintErrors(sources: Sources): Omit<Checked, "look"> {
  const problems: string[] = []
  const fixed = new Map<string, string>()

  for (const [path, text] of sources) {
    if (!isSource(path)) continue
    const result = linter.verifyAndFix(text, LINT_CONFIG, { filename: path })

    if (result.fixed) fixed.set(path, result.output)

    for (const message of result.messages) {
      problems.push(`${path}:${message.line}:${message.column} ${message.message}${message.ruleId === null ? "" : ` (${message.ruleId})`}`)
    }
  }

  return { problems, fixed }
}
