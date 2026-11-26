import { inkStyle, type Ink } from "../lib/voice"

const CUTS: readonly (readonly [number, number, Ink])[] = [
  [900, 100, "pink"],
  [250, 0, "yellow"],
  [700, 60, "orange"],
  [380, 100, "green"],
  [820, 0, "yellow"],
  [500, 30, "pink"],
]

const NAME = "stitch"

export function Wordmark() {
  return (
    <span aria-label="Stitch" className="wordmark text-[1.75rem] leading-none tracking-tight">
      {NAME.split("").map((letter, index) => {
        const [weight, rond, ink] = CUTS[index % CUTS.length]!

        return (
          <span
            key={index}
            aria-hidden="true"
            className="text-ink-text"
            style={{ fontWeight: weight, "--rond": rond, ...inkStyle(ink), transitionDelay: `${index * 40}ms` } as React.CSSProperties}
          >
            {letter}
          </span>
        )
      })}
    </span>
  )
}
