import { ArrowUp, Square } from "lucide-react"
import { useLayoutEffect, useRef, type KeyboardEvent } from "react"
import { iconButtonClass } from "./ui"

type Props = {
  value: string
  onChange: (value: string) => void
  placeholder: string
  busy?: boolean
  autoFocus?: boolean
  size?: "large" | "regular"
  onSubmit: (text: string) => void
  onStop?: () => void
}

export function Composer({
  value,
  onChange,
  placeholder,
  busy = false,
  autoFocus = false,
  size = "regular",
  onSubmit,
  onStop,
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const large = size === "large"
  const maxHeight = large ? 280 : 200

  useLayoutEffect(() => {
    const textarea = ref.current

    if (textarea === null) return
    textarea.style.height = "auto"
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`
  }, [value, maxHeight])

  const submit = () => {
    const text = value.trim()

    if (text === "") return
    onSubmit(text)
    onChange("")
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const canSend = value.trim() !== ""

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()

        if (busy) onStop?.()
        else submit()
      }}
      className={`flex items-end gap-1.5 border border-input bg-surface transition-colors focus-within:border-foreground ${
        large ? "rounded-[2rem] p-2" : "rounded-[1.75rem] p-1.5"
      }`}
    >
      <textarea
        ref={ref}
        value={value}
        rows={large ? 3 : 1}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className={`block min-w-0 flex-1 resize-none bg-transparent outline-none placeholder:text-subtle ${
          large ? "min-h-[96px] px-3 py-2 text-lg leading-7" : "min-h-10 px-3 py-2 text-[16px] leading-6"
        }`}
      />
      <button
        type="submit"
        aria-label={busy ? "Stop" : "Send"}
        title={busy ? "Stop" : "Send"}
        disabled={!busy && !canSend}
        className={iconButtonClass(busy ? "neutral" : "ink")}
      >
        {busy ? <Square className="size-3.5 fill-current" /> : <ArrowUp className="size-5" strokeWidth={2.4} />}
      </button>
    </form>
  )
}
