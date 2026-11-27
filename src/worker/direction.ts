import { section } from "@earendil-works/pi-durable"

// A starting point for each app's look, dealt at random from the project's id: left alone, the
// model gives every app the same average look, and a dealt direction moves it somewhere new. The
// same project always gets the same direction, so its look holds across turns.

const WORLDS = [
  "a seed packet",
  "a boarding pass",
  "a 1970s railway timetable",
  "a museum wall label",
  "a vintage arcade cabinet",
  "a botanical field notebook",
  "a ski resort trail map",
  "a risograph zine",
  "a convenience store receipt",
  "a vinyl record sleeve",
  "a chemistry lab label",
  "a children's picture book",
  "a weather station display",
  "a library card catalog",
  "a pinball backglass",
  "a cassette tape insert",
  "a postage stamp",
  "a board game box",
  "a national park sign",
  "a diner menu",
  "a sports scoreboard",
  "a paint swatch card",
  "a theatre ticket",
  "a road sign",
  "a pocket calculator",
  "a sticker sheet",
  "a 1990s computer desktop",
  "a cookbook from the 1960s",
  "a field guide to birds",
  "a festival wristband",
  "a subway map",
  "an airline safety card",
  "a candy wrapper",
  "a school exercise book",
  "a lighthouse chart",
  "a typewriter manual",
  "a gym class scoreboard",
  "a garden centre plant tag",
  "a planetarium poster",
  "a record shop price sticker",
]

const PALETTES = [
  "tomato red and ink blue on paper white",
  "deep forest green with brass yellow",
  "electric cobalt with pale lilac",
  "charcoal with signal orange",
  "mint green and chocolate brown",
  "sky blue and sunflower yellow",
  "plum and peach",
  "black and white with one fluorescent pink",
  "teal and coral",
  "navy and mustard",
  "grass green and bubblegum pink",
  "slate grey and lemon",
  "cherry red and butter yellow",
  "shades of one blue, light to dark",
  "pine green and tangerine",
  "lavender and tomato red",
]

const TYPE = [
  "a heavy condensed sans for headings (Anton, Oswald)",
  "a rounded friendly sans (Nunito, Fredoka)",
  "a sturdy slab serif (Roboto Slab, Zilla Slab)",
  "a wide, extended sans (Unbounded, Krona One)",
  "a quirky display face (Bricolage Grotesque, Gloock)",
  "a clean geometric sans in several weights (Outfit, Urbanist)",
  "a hand-drawn or marker face for headings only (Caveat Brush, Gochi Hand)",
  "a typewriter face for headings only (Special Elite, Courier Prime)",
  "a bold, playful sans (Baloo 2, Chewy)",
  "a sharp grotesque (Archivo, Schibsted Grotesk)",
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

/** The look dealt to project `id`, as a prompt section. */
export const directionSection = (id: string) => {
  const deal = dealer(id)

  const text = `A starting direction for this app's look, dealt at random so it doesn't look like every other app:

- Borrow from: ${deal(WORLDS)}
- Colors: ${deal(PALETTES)}
- Type: ${deal(TYPE)}
- Shapes: ${deal(FORMS)}
- Signature: ${deal(MOVES)}

Build the look from this. Take the borrowed thing's colors, type and shapes, not its words: the app's words stay about the app. Where one part fights what the app is for, swap that part for something just as unexpected, never for the usual choice. What the person asks for always wins.`

  return section("direction", () => text)
}
