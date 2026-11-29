const MESSAGES = {
  eyebrow:
    "Small capitals as a label (uppercase with wide tracking or small text) are the commonest mark of a generated page. Write it in sentence case and mark it with weight, size or color; if it sits above a heading, delete it and let the heading speak.",
  cream: "A warm cream background is the reflex of generated pages. Take the background from the theme.",
  tiny: "Text under 12px is hard to read. Use at least 12px, and 14px or more for anything people read.",
  gradientText: "Gradient text is decoration, not emphasis. Use one solid color, and weight or size for emphasis.",
  aiGradient:
    "Purple, violet, indigo and cyan gradients are the best-known mark of a generated app. Use the theme's colors, and a flat color unless the gradient means something.",
  sideStripe:
    "A colored bar down one side of a rounded box is a generated-UI habit. Use a full border, a background tint, or a leading icon or label.",
  glow: "A zero-offset colored glow is decoration. Give shadows an offset and a soft blur, or none.",
  bounce: "Bouncing feels dated. Ease out smoothly instead, and move only what answers the person's action.",
  transitionAll: "Animating every property animates layout too. Name what changes: transition: color, transform, opacity.",
  justify: "Justified text opens rivers of space in narrow columns. Align text to the left.",
  buzzword: 'Generic marketing words ("{{word}}") say nothing about this app. Say plainly what it does for the person.',
  stock: '"{{phrase}}" turns up in app after generated app. Write this line for this app, in its subject\'s words.',
} as const

export type LookProblem = { path: string; line?: number; message: string }

const BUZZWORDS =
  /\b(streamlin(?:e|ed|es|ing)|empower(?:s|ing)?|supercharge[ds]?|seamless(?:ly)?|elevate[ds]?|world-class|enterprise-grade|next-gen(?:eration)?|cutting-edge|revolutioni[sz]e[ds]?|reimagine[ds]?|unlock(?:s|ing)?|unleash(?:es|ing)?|effortless(?:ly)?|game-?changer|leverage[ds]?|synerg(?:y|ies)|skyrocket(?:s|ing)?)\b/i

const STOCK =
  /\b(start with one small|ready when you are|day by day|little by little|one day at a time|small things add up|make room for what matters|a fresh (?:start|page)|at a glance|the good stuff|come on in|a gentle reminder|nothing here yet|all caught up|you're all set|let's get started|something went wrong)\b/i

const TINY = /^text-\[(?:\d|1[01])(?:\.\d+)?px\]$|^text-\[0?\.(?:[0-6]\d*|7[0-4]\d*)rem\]$/

const fixValue = (value: string) =>
  value
    .replaceAll(/(\S)\s*—\s*(?=\S)|(\S)\s+–\s+(?=\S)/g, (_, before: string | undefined, after: string | undefined) => `${before ?? after ?? ""}, `)
    .split(/(\s+)/)
    .map((part) => (part === "transition-all" ? "transition" : TINY.test(part) ? "text-xs" : part))
    .join("")

const SMALL_TEXT = /^text-(xs|sm|\[(\d|1[0-3])px\]|\[0?\.\d+rem\])$/
const WIDE_TRACKING = /^tracking-(wide|wider|widest|\[0?\.\d+em\])$/

function classProblems(classes: readonly string[]): (keyof typeof MESSAGES)[] {
  const has = (pattern: RegExp) => classes.some((name) => pattern.test(name))
  const found: (keyof typeof MESSAGES)[] = []

  if (has(/^uppercase$/) && (has(SMALL_TEXT) || has(WIDE_TRACKING))) found.push("eyebrow")

  if (classes.some((name) => /^bg-\[#[0-9a-f]{6}\]$/i.test(name) && isCream(name.slice(4, 11)))) found.push("cream")

  if (has(/^bg-clip-text$/) && has(/^text-transparent$/)) found.push("gradientText")

  if (has(/^(from|via|to)-(purple|violet|indigo|fuchsia|cyan)-/)) found.push("aiGradient")

  if (has(/^border-[lrse]-(\d+|\[\d+px\])$/) && !has(/^border-[lrse]-[01]$/) && has(/^rounded(-(?!none)\S+)?$/)) {
    found.push("sideStripe")
  }

  if (has(/^(drop-)?shadow-\[0_0_/)) found.push("glow")

  if (has(/^animate-bounce$/)) found.push("bounce")

  if (has(/^text-justify$/)) found.push("justify")

  return found
}

const STRINGS = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|>([^<>{}]+)</g

const isCode = (text: string, at: number) => {
  const line = text.slice(text.lastIndexOf("\n", at) + 1, at).trim()

  return !(line.startsWith("//") || line.startsWith("*") || line.startsWith("import"))
}

export const fixLook = (text: string) =>
  text.replaceAll(STRINGS, (match: string, double?: string, single?: string, template?: string, jsx?: string, at = 0) => {
    const value = double ?? single ?? template ?? jsx ?? ""

    return isCode(text, at) ? `${match.slice(0, 1)}${fixValue(value)}${match.slice(-1)}` : match
  })

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length

function componentProblems(path: string, text: string): LookProblem[] {
  const problems: LookProblem[] = []
  const report = (index: number, message: string) => problems.push({ path, line: lineOf(text, index), message })

  for (const match of text.matchAll(STRINGS)) {
    const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? ""

    if (!isCode(text, match.index)) continue

    for (const id of classProblems(value.split(/\s+/))) report(match.index, MESSAGES[id])

    if (match[4] !== undefined && /^[^a-z]*[A-Z]{2}[^a-z]*$/.test(value.trim())) {
      const tag = text.slice(text.lastIndexOf("<", match.index), match.index)
      const tokens = tag.split(/[\s"'`{}]+/)

      if (tokens.some((token) => SMALL_TEXT.test(token) || WIDE_TRACKING.test(token))) report(match.index, MESSAGES.eyebrow)
    }

    const word = BUZZWORDS.exec(value)?.[0]

    if (word !== undefined) report(match.index, MESSAGES.buzzword.replace("{{word}}", word))
    const phrase = STOCK.exec(value.replaceAll("’", "'"))?.[0]

    if (phrase !== undefined) report(match.index, MESSAGES.stock.replace("{{phrase}}", phrase))
  }

  return problems
}

const OVERUSED_FONTS = ["Inter", "Roboto", "Fraunces", "Geist", "Plus Jakarta Sans", "Space Grotesk", "Playfair Display"]

export function lookProblems(files: ReadonlyMap<string, string>): LookProblem[] {
  return [...files].flatMap(([path, text]) => {
    if (path.endsWith(".tsx")) return componentProblems(path, text)

    if (path.endsWith(".html") || path.endsWith(".css")) return pageProblems(path, text)

    return []
  })
}

function pageProblems(path: string, text: string): LookProblem[] {
  const messages: string[] = []

  for (const font of OVERUSED_FONTS) {
    const named = new RegExp(`(family=${font.replaceAll(" ", "\\+")}\\b|["']${font}["'])`)

    if (named.test(text)) messages.push(`${font} is on so many generated pages that it no longer says anything. Choose a face with this app's character.`)
  }

  for (const [, hex = ""] of text.matchAll(BACKGROUNDS)) {
    if (isCream(hex)) messages.push(`${hex}: ${MESSAGES.cream}`)
  }

  if (/transition\s*:\s*all\b/.test(text)) messages.push(MESSAGES.transitionAll)

  for (const [, selector = "", body = ""] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const id of ruleProblems(body)) messages.push(`${selector.trim()}: ${MESSAGES[id]}`)
  }

  return messages.map((message) => ({ path, message }))
}

function ruleProblems(body: string): (keyof typeof MESSAGES)[] {
  const value = (property: string) => new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i").exec(body)?.[1]?.trim() ?? ""

  const pixels = (size: string) => {
    const [, amount = "", unit = ""] = /^([\d.]+)(px|rem|em)$/.exec(size) ?? []

    return unit === "" ? undefined : Number(amount) * (unit === "px" ? 1 : 16)
  }

  const size = pixels(value("font-size"))
  const tracking = /^([\d.]+)em$/.exec(value("letter-spacing"))?.[1]
  const found: (keyof typeof MESSAGES)[] = []

  if (value("text-transform") === "uppercase" && ((size !== undefined && size <= 13) || Number(tracking ?? 0) >= 0.05)) found.push("eyebrow")

  if (size !== undefined && size < 12) found.push("tiny")

  if (/^text$/.test(value("(?:-webkit-)?background-clip")) && /transparent/.test(value("(?:-webkit-text-fill-)?color"))) found.push("gradientText")

  return found
}

const BACKGROUNDS =
  /(?:background(?:-color)?\s*:|--color-[\w-]*(?:bg|background|paper|page|canvas|surface|base|cream|ivory|sand|linen|bone|parchment|shell)[\w-]*\s*:)\s*(#[0-9a-f]{6})\b/gi

function isCream(hex: string): boolean {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16))
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2 / 255

  if (max - min < 8 || lightness < 0.9 || lightness > 0.975 || r !== max) return false
  const hue = (60 * (g - b)) / (max - min)

  return hue >= 25 && hue <= 60
}
