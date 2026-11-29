export const INKS = {
  pink: { lightness: 74, chroma: 0.19, hue: 354 },
  orange: { lightness: 76, chroma: 0.17, hue: 50 },
  yellow: { lightness: 89, chroma: 0.17, hue: 96 },
  green: { lightness: 80, chroma: 0.18, hue: 145 },
} as const

export const INK_TEXT_LIGHTNESS = 52

export type Ink = keyof typeof INKS

// SAFETY: Object.keys of a const object lists exactly its keys.
export const INK_NAMES = Object.keys(INKS) as Ink[]

export const WORDMARK: readonly (readonly [string, number, number, Ink])[] = [
  ["s", 900, 100, "pink"],
  ["t", 250, 0, "yellow"],
  ["i", 700, 60, "orange"],
  ["t", 380, 100, "green"],
  ["c", 820, 0, "yellow"],
  ["h", 500, 30, "pink"],
]

export const PAPER = { light: "#fafaf9", dark: "#0a0a0a" } as const
