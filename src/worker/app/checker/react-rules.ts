import type { Rule } from "eslint"
import { APP_LAYOUT } from "../layout"

// How apps hold state, as lint rules: each message says what to do instead, since the agent fixes
// whatever the checker reports. The builder prompt (worker/prompt.ts) and the template's helpers (APP_LAYOUT.lib) follow them.

const NO_STATE =
  `useState isn't used in these apps. Work the value out from props and other values while rendering. Hold what can't be worked out with useReducer, or in a store (${APP_LAYOUT.lib.store}) when several components share it. For a form, read its fields when it's submitted (new FormData(form)) instead of mirroring each input.`

const NO_EFFECTS =
  `Effects aren't used in these apps. Work values out while rendering, and do work in the event handler that causes it. For things outside React: serverData (${APP_LAYOUT.lib.api}) for the app's server, stored (${APP_LAYOUT.lib.stored}) for saved data, useNow (${APP_LAYOUT.lib.clock}) for a clock, and a store's start function for timers, key presses or anything else to subscribe to.`

const BANNED: ReadonlyMap<string, string> = new Map([
  ["useState", NO_STATE],
  ["useEffect", NO_EFFECTS],
  ["useLayoutEffect", NO_EFFECTS],
  ["useInsertionEffect", NO_EFFECTS],
])

/** Reports React's useState and effect hooks, imported by name or used as React.useX. */
const noBannedHooks: Rule.RuleModule = {
  meta: { type: "problem", schema: false, messages: { banned: "{{message}}" } },
  create: (context) => {
    const report = (node: Rule.Node, name: string) => {
      const message = BANNED.get(name)

      if (message !== undefined) context.report({ node, messageId: "banned", data: { message } })
    }

    return {
      ImportSpecifier: (node) => {
        const from = node.parent.type === "ImportDeclaration" ? node.parent.source.value : undefined

        if (from === "react" && node.imported.type === "Identifier") report(node, node.imported.name)
      },
      MemberExpression: (node) => {
        if (node.object.type === "Identifier" && node.object.name === "React" && node.property.type === "Identifier") {
          report(node, node.property.name)
        }
      },
    }
  },
}

export const reactRules = { rules: { "no-banned-hooks": noBannedHooks } }
