import { section } from "@earendil-works/pi-durable"

// A starting point for each app's look, dealt at random from the project's id: left alone, the
// model gives every app the same average look, and a dealt direction moves it somewhere new. The
// same project always gets the same direction, so its look holds across turns. Small models follow
// a spec far better than they choose one, so the theme comes ready-made (its contrast checked) and
// is written into the app's page before the builder starts. Pages meant to win someone over swap it
// for their own: people preferred those to dealt themes, while tools did as well with the dealt one.

type Font = { family: string; axes?: string; fallback: "sans-serif" | "serif" }

export type Theme = {
  /** Tailwind color names to hex: bg-paper, text-ink and so on. */
  colors: { paper: string; surface: string; ink: string; muted: string; accent: string; "on-accent": string }
  display: Font
  body: Font
}

const sans = (family: string, axes?: string): Font => ({ family, axes, fallback: "sans-serif" })
const serif = (family: string, axes?: string): Font => ({ family, axes, fallback: "serif" })

const theme = (colors: string, display: Font, body: Font): Theme => {
  const [paper = "", surface = "", ink = "", muted = "", accent = "", onAccent = ""] = colors.split(" ")

  return { colors: { paper, surface, ink, muted, accent, "on-accent": onAccent }, display, body }
}

// Colors: paper, surface, ink, muted, accent, on-accent. Ink and muted meet 4.5:1 on paper and
// surface, on-accent meets 4.5:1 on accent, and accent meets 3:1 on paper.
const THEMES = [
  theme("#f4f7fb #ffffff #14213d #4a5875 #d63d2e #ffffff", sans("Archivo Black"), sans("Archivo", "wght@400;600")),
  theme("#12291f #1b3a2d #f1ecd8 #b9c4b0 #e0b23c #12291f", serif("Zilla Slab", "wght@600;700"), sans("Karla", "wght@400;600")),
  theme("#ece9fb #ffffff #1a1f5c #4d4f80 #2340e0 #ffffff", sans("Unbounded", "wght@500;800"), sans("DM Sans", "wght@400;600")),
  theme("#1c1c1e #2a2a2d #f2f2f0 #a9a9a6 #ff6a13 #1c1c1e", sans("Big Shoulders Display", "wght@700;900"), sans("IBM Plex Sans", "wght@400;600")),
  theme("#e3f4ec #f7fcfa #3b2417 #6b5446 #0f7a56 #ffffff", sans("Fredoka", "wght@500;700"), sans("Nunito", "wght@400;700")),
  theme("#0d2c45 #163b5a #eaf4fb #a9c3d6 #ffc62b #0d2c45", sans("Baloo 2", "wght@600;800"), sans("Lexend", "wght@400;600")),
  theme("#fde6da #fff5ef #3d1438 #6e4a66 #7b2a74 #ffffff", serif("Gloock"), sans("Figtree", "wght@400;600")),
  theme("#ffffff #f2f2f2 #0a0a0a #555555 #ff2e93 #0a0a0a", sans("Anton"), sans("Hanken Grotesk", "wght@400;600")),
  theme("#0f3b3e #164c50 #eaf6f4 #a7c9c6 #ff7a5c #0f3b3e", sans("Syne", "wght@700;800"), sans("Manrope", "wght@400;600")),
  theme("#efc449 #f7d873 #1b2548 #44401f #1b2548 #efc449", serif("Young Serif"), sans("Libre Franklin", "wght@400;600")),
  theme("#fff0f6 #ffffff #123d1f #476653 #187a36 #ffffff", sans("Chewy"), sans("Rubik", "wght@400;600")),
  theme("#2b3440 #36414f #f3f5f7 #b4bdc8 #f5e663 #2b3440", sans("Krona One"), sans("Work Sans", "wght@400;600")),
  theme("#b3121f #9a0f1b #fff6d5 #f6cfc0 #ffe066 #7a0b14", sans("Bricolage Grotesque", "wght@400;800"), sans("Bricolage Grotesque", "wght@400;800")),
  theme("#e8f0ff #ffffff #0b1f4d #3d5182 #1d5cff #ffffff", sans("Outfit", "wght@400;600;800"), sans("Outfit", "wght@400;600;800")),
  theme("#173a2c #20493a #eef3ee #aec2b8 #f27d16 #173a2c", sans("Barlow Condensed", "wght@600;800"), sans("Barlow", "wght@400;600")),
  theme("#ece6f7 #faf8fd #2a1f3d #5c5170 #d5392a #ffffff", sans("Epilogue", "wght@400;600;800"), sans("Epilogue", "wght@400;600;800")),
]

// How the look is organised, as rules: the thing they come from is never named, so the app can't
// end up wearing it as a costume.
const DISCIPLINES = [
  "Dense rows split by hairline rules; numbers in tabular figures, aligned right; the accent marks status only.",
  "Big slabs of flat color with hard edges; each section is one slab; headings huge and tightly set.",
  "A strict grid of equal cells; each cell's label sits in its top-left corner.",
  "Generous margins and very few things per screen: one thing at a time, shown large.",
  "Stacked full-width bands, each a different tint from the palette.",
  "Thick outlines around everything, flat fills and no soft shadows: parts look cut out and placed.",
  "One long column read top to bottom, with dotted leaders between each label and its value.",
  "Bold numerals are the main graphic; words come second.",
  "Chunky, rounded controls with big touch targets and cheerful blocks of color.",
  "Monospaced details (numbers, dates, codes) against the heading face: a precise, logged feel.",
  "Overlapping layers: panels offset over blocks of color, with depth from hard shadows.",
  "Everything hangs from one strong left edge; asymmetric, with open space on the right.",
  "Color coding does the work: each kind of thing has its own color, used the same way everywhere.",
  "An inverted panel: the main content sits on an ink-colored panel inside the paper page.",
  "Small multiples: many identical small units (dots, squares, bars) that together show the state.",
  "Type as decoration: one heading set very large, cropped at the edge or turned sideways.",
]

const FORMS = [
  "sharp corners and thick 2px borders",
  "full pills and circles",
  "soft, large corners and no borders",
  "ticket stubs with notched or perforated edges",
  "hard offset shadows, like printed blocks",
  "thin outlines only, no fills",
  "slightly rotated stacked cards, like paper on a desk",
  "one big circle as the repeating motif",
]

const MOVES = [
  "one oversized number the whole screen is built around",
  "a strip you scroll sideways",
  "a big dial or ring",
  "a sticky bottom action bar, like a phone app",
  "one tall narrow column, like a receipt",
  "a grid of big square tiles",
  "a split screen: controls on one side, the result on the other",
  "a huge main button",
  "a calendar-like grid",
  "folder tabs to switch views",
]

// mulberry32, seeded from the id: small and good enough to deal from lists.
function dealer(id: string): <T>(list: readonly T[]) => T {
  let seed = 2166136261

  for (const char of id) seed = Math.imul(seed ^ (char.codePointAt(0) ?? 0), 16777619)

  return (list) => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296

    // SAFETY: lists are non-empty and value is in [0, 1).
    return list[Math.floor(value * list.length)] as (typeof list)[number]
  }
}

export type Look = { theme: Theme; discipline: string; forms: string; signature: string }

/** The look dealt to project `id`. */
export function dealLook(id: string): Look {
  const deal = dealer(id)

  return { theme: deal(THEMES), discipline: deal(DISCIPLINES), forms: deal(FORMS), signature: deal(MOVES) }
}

const fontFace = (font: Font) => `"${font.family}", ${font.fallback}`

/** The theme as the page's head: its fonts and its Tailwind theme variables. */
export function themeHead(theme: Theme): string {
  const families = [...new Set([theme.display, theme.body].map((font) => `family=${font.family.replaceAll(" ", "+")}${font.axes === undefined ? "" : `:${font.axes}`}`))]
  const colors = Object.entries(theme.colors).map(([name, hex]) => `        --color-${name}: ${hex};`)

  return `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${families.join("&")}&display=swap" />
    <style type="text/tailwindcss">
      @theme {
${colors.join("\n")}
        --font-display: ${fontFace(theme.display)};
        --font-sans: ${fontFace(theme.body)};
      }

      @layer base {
        body {
          background: var(--color-paper);
          color: var(--color-ink);
        }
      }
    </style>`
}

const themeLine = (theme: Theme) => {
  const colors = Object.entries(theme.colors).map(([name, hex]) => `${name} ${hex}`).join(", ")

  return `Theme, already in index.html: colors ${colors} (bg-paper, bg-surface, text-ink, text-muted, bg-accent, text-on-accent and so on); ${theme.display.family} for headings (font-display), ${theme.body.family} for the rest (the default). It is made for tools. If this app is a page meant to win someone over (a shop, an event, a landing page, a portfolio), replace those colors and fonts in index.html with ones drawn from its subject, keeping the same names.`
}

function lookText(id: string): string {
  const { theme, discipline, forms, signature } = dealLook(id)

  return `This app's look was dealt at random, so it doesn't look like every other app. Build from it:

- ${themeLine(theme)}
- Discipline: ${discipline}
- Shapes: ${forms}
- Signature: ${signature}

A tool people come back to wears this with restraint: familiar controls in familiar places, the look carried by the theme, the shapes and the signature. A page meant to win someone over can wear it boldly. Where one part fights what the app is for, swap that part for something just as unexpected, never for the usual choice. What the person asks for always wins.`
}

/** The direction dealt to project `id`, as a prompt section. */
export const directionSection = (id: string) => {
  const text = lookText(id)

  return section("direction", () => text)
}
