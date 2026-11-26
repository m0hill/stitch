import { createSystem, createVirtualTypeScriptEnvironment } from "@typescript/vfs"
import tsParser from "@typescript-eslint/parser"
import reactHooks from "eslint-plugin-react-hooks"
import { Linter } from "eslint/universal"
import ts from "typescript"
import antiSlop from "./anti-slop/index"

// Checks an app's source the way an editor would: TypeScript's type errors, then lint rules that
// catch what types don't (React's rules of hooks, and the anti-slop rules copied from hearth).
// Loaded only when a build is checked: TypeScript is large.

/** The app's files by path ("src/App.tsx"), with its installed packages under node_modules/. */
type Sources = ReadonlyMap<string, string>

const MAX_PROBLEMS = 30

// TypeScript's own declarations (lib.dom.d.ts and the rest), bundled so nothing is downloaded.
// Only those COMPILER_OPTIONS.lib reaches.
const LIBS = import.meta.glob<string>("/node_modules/typescript/lib/lib.{es5,es20*,dom,dom.iterable,decorators,decorators.legacy}.d.ts", {
  query: "?raw",
  import: "default",
})

let libs: Promise<Map<string, string>> | undefined

const loadLibs = () =>
  (libs ??= (async () => {
    const entries = await Promise.all(
      Object.entries(LIBS).map(async ([path, load]) => [`/${path.slice(path.lastIndexOf("/") + 1)}`, await load()] as const),
    )

    return new Map(entries)
  })())

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  isolatedModules: true,
}

const isSource = (path: string) => path.startsWith("src/") && /\.tsx?$/.test(path)

/** Every problem found, one per line, or none. */
export async function check(sources: Sources): Promise<string[]> {
  const problems = [...(await typeErrors(sources)), ...lintErrors(sources)]

  return problems.length > MAX_PROBLEMS
    ? [...problems.slice(0, MAX_PROBLEMS), `…and ${problems.length - MAX_PROBLEMS} more.`]
    : problems
}

async function typeErrors(sources: Sources): Promise<string[]> {
  const files = new Map(await loadLibs())

  for (const [path, text] of sources) {
    if (isSource(path) || (path.startsWith("node_modules/") && /(\.d\.ts|package\.json)$/.test(path))) {
      files.set(`/${path}`, text)
    }
  }

  const roots = [...sources.keys()].flatMap((path) => (isSource(path) ? [`/${path}`] : []))
  const env = createVirtualTypeScriptEnvironment(createSystem(files), roots, ts, COMPILER_OPTIONS)

  return roots.flatMap((root) =>
    [...env.languageService.getSyntacticDiagnostics(root), ...env.languageService.getSemanticDiagnostics(root)].map(
      (diagnostic) => {
        const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")

        if (diagnostic.file === undefined || diagnostic.start === undefined) return message
        const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)

        return `${root.slice(1)}:${line + 1}:${character + 1} ${message}`
      },
    ),
  )
}

const linter = new Linter({ configType: "flat" })

const PLUGINS = {
  // SAFETY: an ESLint plugin at runtime (eslintCompatPlugin adds `create`). oxlint's context type
  // still lists methods ESLint 10 removed (getFilename, getSourceCode…), so the types don't
  // overlap; none of the rules calls them (checked when the rules were copied).
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- two libraries' plugin types, bridged once
  "anti-slop": withoutOptionChecks(antiSlop as unknown as ESLintPlugin),
  "react-hooks": withoutOptionChecks(reactHooks),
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
      parser: tsParser,
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: PLUGINS,
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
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

function lintErrors(sources: Sources): string[] {
  return [...sources].filter(([path]) => isSource(path)).flatMap(([path, text]) =>
    linter
      .verify(text, LINT_CONFIG, { filename: path })
      .map((message) => `${path}:${message.line}:${message.column} ${message.message}${message.ruleId === null ? "" : ` (${message.ruleId})`}`),
  )
}
