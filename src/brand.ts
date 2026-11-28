// Stitch's print: the riso inks and the wordmark, for the pages (lib/voice.ts) and for the sign-in
// page, which the Worker writes without the app stylesheet.

/**
 * The riso inks, warm only. styles.css sets each as `--color-riso-*` at its own lightness, with this
 * chroma and hue; text in an ink (`ink-text`) keeps them at a lightness of its own.
 */
export const INKS = {
  pink: { chroma: 0.19, hue: 354 },
  orange: { chroma: 0.17, hue: 50 },
  yellow: { chroma: 0.17, hue: 96 },
  green: { chroma: 0.18, hue: 145 },
} as const

export type Ink = keyof typeof INKS

// SAFETY: Object.keys of a const object lists exactly its keys.
export const INK_NAMES = Object.keys(INKS) as Ink[]

/** "stitch", each letter in its own cut and ink: weight, roundness (ROND), ink. The logo and the sign-in page print it. */
export const WORDMARK: readonly (readonly [string, number, number, Ink])[] = [
  ["s", 900, 100, "pink"],
  ["t", 250, 0, "yellow"],
  ["i", 700, 60, "orange"],
  ["t", 380, 100, "green"],
  ["c", 820, 0, "yellow"],
  ["h", 500, 30, "pink"],
]

/** The browser's chrome around the page, as styles.css's --color-background in each theme (and public/manifest.webmanifest's light one). */
export const PAPER = { light: "#fafaf9", dark: "#0a0a0a" } as const
