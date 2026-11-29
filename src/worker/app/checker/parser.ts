import { analyze } from "@typescript-eslint/scope-manager"
import { visitorKeys } from "@typescript-eslint/visitor-keys"
import type { Linter } from "eslint/universal"
import { parse, TokenKind, walk } from "yuku"

const kindNames = new Map(Object.entries(TokenKind).map(([name, kind]) => [kind, name]))

const TOKEN_TYPES = new Map([
  ["NumericLiteral", "Numeric"],
  ["HexLiteral", "Numeric"],
  ["OctalLiteral", "Numeric"],
  ["BinaryLiteral", "Numeric"],
  ["BigintLiteral", "Numeric"],
  ["StringLiteral", "String"],
  ["RegexLiteral", "RegularExpression"],
  ["NoSubstitutionTemplate", "Template"],
  ["TemplateHead", "Template"],
  ["TemplateMiddle", "Template"],
  ["TemplateTail", "Template"],
  ["True", "Boolean"],
  ["False", "Boolean"],
  ["NullLiteral", "Null"],
  ["JSXIdentifier", "JSXIdentifier"],
  ["JSXText", "JSXText"],
  ["Identifier", "Identifier"],
  ["PrivateIdentifier", "PrivateIdentifier"],
])

function parseForESLint(code: string, { filePath: path }: { filePath: string }) {
  const file = parse(code, { path, lang: path.endsWith(".ts") ? "ts" : "tsx", sourceType: "module", preserveParens: false, tokens: true })
  const error = file.diagnostics.find((diagnostic) => diagnostic.severity === "error")

  if (error !== undefined) {
    const { line, column } = file.locate(error.start)
    throw Object.assign(new SyntaxError(error.message), { lineNumber: line, column: column + 1, index: error.start })
  }

  const located = (start: number, end: number) => ({ range: [start, end], loc: { start: file.locate(start), end: file.locate(end) } })

  walk(file.program, { enter: (node) => void Object.assign(node, located(node.start, node.end)) })
  const { tokens } = file
  const eslintTokens = []

  for (let index = 0; index < tokens.length; index++) {
    const kind = kindNames.get(tokens.kind(index)) ?? "Invalid"

    if (kind === "EOF") continue
    const type = TOKEN_TYPES.get(kind) ?? (tokens.isReserved(index) ? "Keyword" : tokens.isIdentifierLike(index) ? "Identifier" : "Punctuator")
    eslintTokens.push({ type, value: tokens.text(index), ...located(tokens.start(index), tokens.end(index)) })
  }

  const comments = file.comments.map((comment) => ({ type: comment.type, value: comment.value, ...located(comment.start, comment.end) }))
  const ast = Object.assign(file.program, located(0, code.length), { tokens: eslintTokens, comments })
  // SAFETY: Yuku's tree is TS-ESTree with range and loc attached; the two libraries type the same shape separately.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- two libraries' AST types, bridged once
  const program = ast as unknown as Parameters<typeof analyze>[0]
  const scopeManager = analyze(program, { sourceType: "module", lib: ["esnext", "dom"], jsxPragma: null, childVisitorKeys: visitorKeys })

  return { ast: program, scopeManager, visitorKeys, services: {} }
}

// SAFETY: ESLint types its parser AST as ESTree, narrower than the TS-ESTree it accepts at runtime.
// oxlint-disable-next-line anti-slop/no-chained-type-assertions -- two libraries' AST types, bridged once
export const appParser = { meta: { name: "stitch-yuku" }, parseForESLint } as unknown as Linter.Parser
