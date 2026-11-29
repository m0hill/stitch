import { ArrowUp, ImagePlus, Square, X } from "lucide-react"
import { useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from "react"
import { toAttachment, viewUrl } from "../lib/images"
import { IMAGE_LIMITS, type Attachment } from "../protocol"
import { iconButtonClass } from "./ui"

export type Draft = { text: string; images: Attachment[] }

export const EMPTY_DRAFT: Draft = { text: "", images: [] }

type Props = {
  draft: Draft
  onChange: Dispatch<SetStateAction<Draft>>
  placeholder: string
  busy?: boolean
  disabled?: boolean
  autoFocus?: boolean
  size?: "large" | "regular"
  onSubmit: (draft: Draft) => void
  // WHY: Without it a busy composer's Stop button is disabled.
  onStop?: () => void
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
  const submission = useRef(0)
  const imageCount = useRef(draft.images.length)
  const [notice, setNotice] = useState("")
  const large = size === "large"
  const [wrapped, setWrapped] = useState(false)
  const stacked = large || (wrapped && draft.text !== "")
  const maxHeight = large ? 280 : 200
  const full = draft.images.length >= IMAGE_LIMITS.count

  useLayoutEffect(() => {
    imageCount.current = draft.images.length
  }, [draft.images.length])

  useLayoutEffect(() => {
    const textarea = ref.current

    if (textarea === null) return
    textarea.style.height = "auto"

    if (!stacked && draft.text !== "" && (textarea.scrollHeight > textarea.clientHeight + 4 || draft.text.includes("\n"))) {
      setWrapped(true)
    }

    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`
  }, [draft.text, maxHeight, stacked])

  useLayoutEffect(() => {
    if (autoFocus && !disabled) ref.current?.focus()
  }, [autoFocus, disabled])

  const attach = async (files: File[]) => {
    if (disabled) return
    const picked = files.filter((file) => file.type.startsWith("image/"))

    if (picked.length === 0) return
    const start = submission.current
    const results = await Promise.allSettled(picked.slice(0, IMAGE_LIMITS.count).map(toAttachment))

    if (submission.current !== start) return
    const images = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
    const room = Math.max(0, IMAGE_LIMITS.count - imageCount.current)
    const kept = images.slice(0, room)
    imageCount.current += kept.length
    const truncated = picked.length > IMAGE_LIMITS.count || images.length > room

    if (kept.length > 0) {
      onChange((current) => ({ ...current, images: [...current.images, ...kept].slice(0, IMAGE_LIMITS.count) }))
    }

    setNotice(
      images.length < results.length
        ? "Some of those couldn't be read as images."
        : truncated
          ? `Up to ${IMAGE_LIMITS.count} images at a time.`
          : "",
    )
  }

  const submit = () => {
    const text = draft.text.trim()

    if (text === "" && draft.images.length === 0) return
    submission.current += 1
    imageCount.current = 0
    onSubmit({ text, images: draft.images })
    onChange(EMPTY_DRAFT)
    setWrapped(false)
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
                  onClick={() => onChange((current) => ({ ...current, images: current.images.filter((_, other) => other !== index) }))}
                  className="absolute -top-1.5 -right-1.5 grid size-6 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* WHY: Single CSS grid keeps the textarea mounted at the same DOM position across layout switches so it keeps focus. */}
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
              const value = event.target.value

              if (value === "") setWrapped(false)
              onChange((current) => ({ ...current, text: value }))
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
            disabled={busy ? onStop === undefined : !canSend}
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
