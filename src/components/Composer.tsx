import { ArrowUp, ImagePlus, Square, X } from "lucide-react"
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { toAttachment, viewUrl } from "../lib/images"
import { IMAGE_LIMITS, type Attachment } from "../protocol"
import { iconButtonClass } from "./ui"

/** What the person wrote, and the images they attached. */
export type Draft = { text: string; images: Attachment[] }

export const EMPTY_DRAFT: Draft = { text: "", images: [] }

type Props = {
  draft: Draft
  onChange: (draft: Draft) => void
  placeholder: string
  busy?: boolean
  /** Everything greyed out and inert, the picker in `extra` too. */
  disabled?: boolean
  autoFocus?: boolean
  size?: "large" | "regular"
  onSubmit: (draft: Draft) => void
  onStop?: () => void
  /** Shown beside the send button. */
  extra?: ReactNode
}

export function Composer({
  draft,
  onChange,
  placeholder,
  busy = false,
  disabled = false,
  autoFocus = false,
  size = "regular",
  onSubmit,
  onStop,
  extra,
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState("")
  const large = size === "large"
  // Set once the text wraps past one line; then it takes the whole width and the buttons go below.
  const [wrapped, setWrapped] = useState(false)
  const stacked = large || (wrapped && draft.text !== "")
  const maxHeight = large ? 280 : 200
  const full = draft.images.length >= IMAGE_LIMITS.count

  useLayoutEffect(() => {
    const textarea = ref.current

    if (textarea === null) return
    textarea.style.height = "auto"
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`
  }, [draft.text, maxHeight])

  // A disabled textarea can't take focus, so autoFocus waits for it to be enabled.
  useLayoutEffect(() => {
    if (autoFocus && !disabled) ref.current?.focus()
  }, [autoFocus, disabled])

  const attach = async (files: File[]) => {
    if (disabled) return
    const room = IMAGE_LIMITS.count - draft.images.length
    const picked = files.filter((file) => file.type.startsWith("image/"))

    if (picked.length === 0) return
    const results = await Promise.allSettled(picked.slice(0, room).map(toAttachment))
    const images = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))

    onChange({ ...draft, images: [...draft.images, ...images] })
    setNotice(
      images.length < results.length
        ? "Some of those couldn't be read as images."
        : picked.length > room
          ? `Up to ${IMAGE_LIMITS.count} images at a time.`
          : "",
    )
  }

  const submit = () => {
    const text = draft.text.trim()

    if (disabled || (text === "" && draft.images.length === 0)) return
    onSubmit({ text, images: draft.images })
    onChange(EMPTY_DRAFT)
    setNotice("")
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const canSend = draft.text.trim() !== "" || draft.images.length > 0

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault()

          if (busy) onStop?.()
          else submit()
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          void attach([...event.dataTransfer.files])
        }}
        className={`flex flex-col border border-input bg-surface transition-[border-color,opacity] focus-within:border-foreground ${disabled ? "opacity-60" : ""} ${
          large ? "rounded-[2rem] p-2" : "rounded-[1.75rem] p-1.5"
        }`}
      >
        {draft.images.length > 0 && (
          <ul className="flex flex-wrap gap-2 px-2 pt-2 pb-1">
            {draft.images.map((image, index) => (
              <li key={index} className="relative">
                <img src={viewUrl(image)} alt="" className="size-16 rounded-xl border border-border object-cover" />
                <button
                  type="button"
                  aria-label="Remove image"
                  title="Remove image"
                  onClick={() => onChange({ ...draft, images: draft.images.filter((_, other) => other !== index) })}
                  className="absolute -top-1.5 -right-1.5 grid size-6 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* One grid either way, so the textarea never moves in the DOM and keeps its focus. A
            disabled fieldset turns off every control in it, the picker in `extra` included. */}
        <fieldset
          disabled={disabled}
          className="m-0 grid min-w-0 items-end gap-x-1.5 border-0 p-0"
          style={{
            gridTemplateColumns: "auto 1fr auto auto",
            gridTemplateAreas: stacked ? '"text text text text" "image . extra send"' : '"image text extra send"',
          }}
        >
          <input
            ref={picker}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              void attach([...(event.target.files ?? [])])
              event.target.value = ""
            }}
          />
          <button
            type="button"
            aria-label="Add images"
            title={full ? `Up to ${IMAGE_LIMITS.count} images` : "Add images: to follow, or to use in the app"}
            disabled={full}
            onClick={() => picker.current?.click()}
            style={{ gridArea: "image" }}
            className={`${iconButtonClass()} text-muted disabled:opacity-40`}
          >
            <ImagePlus className="size-5" />
          </button>
          <textarea
            ref={ref}
            value={draft.text}
            rows={large ? 3 : 1}
            autoFocus={autoFocus}
            placeholder={placeholder}
            onChange={(event) => {
              const textarea = event.target

              if (!stacked) {
                textarea.style.height = "auto"
                setWrapped(textarea.scrollHeight > textarea.clientHeight + 4 || textarea.value.includes("\n"))
              }

              onChange({ ...draft, text: textarea.value })
            }}
            style={{ gridArea: "text" }}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const files = [...event.clipboardData.files]

              if (files.length === 0) return
              event.preventDefault()
              void attach(files)
            }}
            className={`block min-w-0 resize-none bg-transparent outline-none placeholder:text-subtle disabled:cursor-not-allowed ${stacked ? "px-3" : "px-1"} ${
              large ? "min-h-[96px] py-2 text-lg leading-7" : "min-h-10 py-2 text-[16px] leading-6"
            }`}
          />
          {extra !== undefined && <div style={{ gridArea: "extra" }}>{extra}</div>}
          <button
            type="submit"
            style={{ gridArea: "send" }}
            aria-label={busy ? "Stop" : "Send"}
            title={busy ? "Stop" : "Send"}
            disabled={!busy && !canSend}
            className={iconButtonClass(busy ? "neutral" : "ink")}
          >
            {busy ? <Square className="size-3.5 fill-current" /> : <ArrowUp className="size-5" strokeWidth={2.4} />}
          </button>
        </fieldset>
      </form>
      {notice !== "" && <p className="px-4 pt-2 text-sm text-muted">{notice}</p>}
    </div>
  )
}
