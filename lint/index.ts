import { defineRule, eslintCompatPlugin } from "@oxlint/plugins"

const JUSTIFIED = /^\s*\*?\s*(?:WHY|SAFETY):\s*\S/u
const DIRECTIVE = /^\s*(?:oxlint-|eslint-|@ts-expect-error|@ts-ignore|@vite-ignore|\/\s*<reference\b)/u

const noUnjustifiedComments = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Allow a comment only when it starts with WHY: or SAFETY:, or is a tool directive." },
    messages: {
      unjustified:
        "Say it in code (a name, a type, a function). Keep a comment only for what the code can't show, starting with WHY: (an outside fact or the reason for a choice) or SAFETY: (why an assertion holds).",
    },
    schema: [],
  },
  create(context) {
    return {
      Program() {
        let justifiedUntilLine = -1

        for (const comment of context.sourceCode.getAllComments()) {
          const continues = comment.type === "Line" && comment.loc.start.line === justifiedUntilLine + 1

          if (continues || JUSTIFIED.test(comment.value)) justifiedUntilLine = comment.loc.end.line
          else if (comment.type !== "Shebang" && !DIRECTIVE.test(comment.value)) context.report({ loc: comment.loc, messageId: "unjustified" })
        }
      },
    }
  },
})

export default eslintCompatPlugin({ meta: { name: "stitch" }, rules: { "no-unjustified-comments": noUnjustifiedComments } })
