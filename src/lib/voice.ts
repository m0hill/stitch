import type { CSSProperties } from "react"
import { INK_NAMES, type Ink } from "../brand"

const hash = (text: string) => {
  let value = 2166136261

  for (const char of text) value = Math.imul(value ^ (char.codePointAt(0) ?? 0), 16777619)

  return value >>> 0
}

export const inkStyle = (ink: Ink): CSSProperties => ({ "--ink": `var(--color-riso-${ink})` })

export const inkAt = (index: number): Ink => INK_NAMES[index % INK_NAMES.length] ?? "orange"

export const voiceStyle = (key: string): CSSProperties => {
  const value = hash(key.trim().toLowerCase())

  return {
    "--voice-rond": (value % 11) * 10,
    "--voice-weight": 560 + (Math.floor(value / 11) % 18) * 20,
    ...inkStyle(inkAt(Math.floor(value / (11 * 18)))),
  }
}
