import type { CSSProperties } from "react"

// Every app gets its own cut of Allo and its own print ink, picked from its id: one is set heavy and
// round in pink, another light and sharp in green. Its name is printed in the cut, and the ink
// colors its card, its buttons, and the builder's side of its chat.

/** The riso inks in styles.css (`--color-riso-*`). */
export const INKS = ["pink", "orange", "yellow", "green"] as const

export type Ink = (typeof INKS)[number]

/** "stitch", each letter in its own cut and ink: weight, roundness (ROND), ink. The logo and the sign-in page print it. */
export const WORDMARK: readonly (readonly [string, number, number, Ink])[] = [
  ["s", 900, 100, "pink"],
  ["t", 250, 0, "yellow"],
  ["i", 700, 60, "orange"],
  ["t", 380, 100, "green"],
  ["c", 820, 0, "yellow"],
  ["h", 500, 30, "pink"],
]

const hash = (text: string) => {
  let value = 2166136261

  for (const char of text) value = Math.imul(value ^ (char.codePointAt(0) ?? 0), 16777619)

  return value >>> 0
}

export const inkStyle = (ink: Ink): CSSProperties => ({ "--ink": `var(--color-riso-${ink})` })

/** Inline custom properties read by the `voice`, `voice-text` and `ink` utilities. */
export const voiceStyle = (key: string): CSSProperties => {
  const value = hash(key.trim().toLowerCase())

  return {
    "--voice-rond": (value % 11) * 10,
    "--voice-weight": 560 + (Math.floor(value / 11) % 18) * 20,
    ...inkStyle(INKS[Math.floor(value / (11 * 18)) % INKS.length] ?? "orange"),
  }
}
