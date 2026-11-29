import { useRef, useState, type CSSProperties, type ToggleEvent } from "react"

const base =
  "inline-flex cursor-pointer items-center justify-center gap-2 font-semibold select-none disabled:pointer-events-none disabled:opacity-40"

const solid = "morph rounded-2xl px-4 rond-30 active:scale-[0.97] can-hover:hover:rond-100"

const variants = {
  neutral: `${solid} bg-primary text-primary-foreground can-hover:hover:bg-primary/85`,
  outline: `${solid} border border-line bg-surface text-foreground can-hover:hover:border-foreground`,
} as const

export const buttonClass = (variant: keyof typeof variants) => `${base} ${variants[variant]} min-h-9 text-[15px]`

const iconVariants = {
  plain: "text-foreground active:bg-raised can-hover:hover:bg-raised",
  ink: "morph bg-ink text-on-ink active:scale-95 disabled:bg-raised disabled:text-subtle can-hover:hover:bg-ink/85",
  neutral: "bg-primary text-primary-foreground active:scale-95 can-hover:hover:bg-primary/85",
} as const

const iconSizes = { sm: "size-9", md: "size-10" } as const

export const iconButtonClass = (
  variant: keyof typeof iconVariants = "plain",
  size: keyof typeof iconSizes = "md",
) =>
  `grid shrink-0 cursor-pointer place-items-center rounded-full select-none disabled:pointer-events-none ${iconVariants[variant]} ${iconSizes[size]}`

export function usePopoverPlace(side: "above" | "below") {
  const button = useRef<HTMLButtonElement>(null)
  const [style, setStyle] = useState<CSSProperties>()

  const onToggle = (event: ToggleEvent<HTMLDivElement>) => {
    const box = button.current?.getBoundingClientRect()

    if (event.newState !== "open" || box === undefined) return
    const right = Math.max(12, innerWidth - box.right)

    setStyle(
      side === "above"
        ? { bottom: innerHeight - box.top + 10, right, top: "auto", left: "auto" }
        : { top: box.bottom + 8, right, left: "auto" },
    )
  }

  return { button, style, onToggle }
}
