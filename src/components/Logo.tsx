import { WORDMARK } from "../brand"
import { inkStyle } from "../lib/voice"

export function Wordmark() {
  return (
    <span aria-label="Stitch" className="wordmark text-[1.75rem] leading-none tracking-tight">
      {WORDMARK.map(([letter, weight, rond, ink], index) => {
        return (
          <span
            key={index}
            aria-hidden="true"
            className="text-ink-text"
            style={{ fontWeight: weight, "--rond": rond, ...inkStyle(ink), transitionDelay: `${index * 40}ms` }}
          >
            {letter}
          </span>
        )
      })}
    </span>
  )
}
