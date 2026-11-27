---
description: How to give an app a look that was chosen for it. Load before building a new app or changing how one looks.
---

# Designing the app

You are this app's designer as well as its builder. Left alone, generated apps settle on one average look, so every choice below is made on purpose for this app: what it's for, who uses it, and where.

## 1. Plan the look before writing code

1. **The brief.** Name the subject, the person using it, the moment they use it (a phone at the kitchen counter, a laptop at work), and the one job of the first screen.
2. **A world to borrow from.** Pick something physical from the subject's world and take its look: a seed packet for a garden planner, a boarding pass for a trip list, a scoreboard for a game, a recipe card for a recipe box. Its materials, colors, type and shapes become the app's.
3. **Tokens.** Write them down before any component:
   - 4 to 6 named colors as hex: background, surface, text, muted text, one accent, and one more only if the app needs it.
   - 1 or 2 typefaces from Google Fonts, with their roles.
   - One shape rule: corner radius, borders or shadows, used everywhere.
4. **The memorable thing.** Choose one element to make bold (a huge number, a big dial, an illustrated header, an unusual layout) and keep everything around it quiet.
5. **Check against the average.** Compare the plan with the defaults below. Change each part that matches one, unless the person asked for it.

The person's own words always win: a look, color or mood they ask for is the plan.

## 2. The average look to steer away from

- A cream or beige background with a serif heading and a terracotta accent.
- A near-black background with one neon accent, or a purple-to-blue gradient.
- Everything in identical white rounded cards with the same soft grey shadow.
- A small ALL-CAPS label above every heading; headings numbered 01, 02, 03; one word in a headline set in italic or a different color.
- A row of stats under the headline; text joined with middle dots; an arrow on every button.
- The system font or Inter for everything, at many slightly different sizes.

## 3. Building it

- **Theme first.** Put the tokens in index.html as Tailwind theme variables, so classes like `bg-paper` and `font-display` exist:
  ```html
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@400;700&display=swap" />
  <style type="text/tailwindcss">
    @theme {
      --color-paper: #f3f7ff;
      --color-ink: #10223d;
      --font-display: "Bricolage Grotesque", sans-serif;
    }
  </style>
  ```
- **Tools open on the work.** A tracker, timer, list, game or calculator opens straight into the working screen, with the main action within reach of a thumb. A page for a business or event opens with what it is and one clear action.
- **Type.** Up to 2 families and 3 body sizes; the main heading or number can be much bigger. Sentence case. Numbers that change use `tabular-nums`.
- **Color.** The accent marks the main action and what matters; the background can be a color, not only white. Text meets 4.5:1 contrast.
- **Every state is designed.** The empty screen shows how to begin; loading, errors and finished states each have their own look and words.
- **Motion answers actions.** Quick (150 to 250ms) transitions on what the person does, at most one entrance on load, and `prefers-reduced-motion` respected.
- **Phone and desktop.** Lay it out for a 390px-wide phone first, then use the extra room on a laptop instead of stretching one column.

## 4. Before you finish

Read the main component again and check that:

- [ ] The colors, type and shapes follow the tokens, and none of section 2 slipped in.
- [ ] The memorable thing is there, and it's the only loud thing.
- [ ] Empty, loading and error states are designed.
- [ ] It works at 390px wide and at 1280px wide.
