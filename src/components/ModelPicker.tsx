import { useEffect, useId, useRef, useState, type CSSProperties } from "react"
import { inkStyle, type Ink } from "../lib/voice"
import { modelOptions, paths, settingsFor, THINKING, type ModelOption, type Settings, type Thinking } from "../protocol"

// Each model is printed in its own cut of Allo and its own ink, by its place in the list: the
// first light and sharp, the next heavier and rounder. The thinking slider takes the model's ink,
// and its level's name gets heavier as it climbs.
const LOOKS: readonly { ink: Ink; weight: number; rond: number }[] = [
  { ink: "green", weight: 460, rond: 0 },
  { ink: "orange", weight: 660, rond: 50 },
  { ink: "pink", weight: 860, rond: 100 },
  { ink: "yellow", weight: 560, rond: 80 },
]

const lookAt = (index: number) => LOOKS[index % LOOKS.length] ?? { ink: "orange", weight: 600, rond: 50 }

const cut = (index: number): CSSProperties => ({ fontWeight: lookAt(index).weight, "--rond": lookAt(index).rond })

// SAFETY: Object.keys of a const object lists exactly its keys.
const ALL = Object.keys(THINKING) as Thinking[]

const step = (level: Thinking) => ALL.indexOf(level)

// Asked once per page load: what's on offer changes only when Stitch is redeployed or reconfigured.
let loading: Promise<ModelOption[]> | undefined

const loadOptions = () =>
  (loading ??= fetch(paths.models).then(async (response) => {
    const options: unknown = await response.json()

    if (!modelOptions.check(options)) throw new Error(`${paths.models}: unexpected reply`)

    return options
  }))

/** The models on offer, once they've loaded. */
function useModelOptions(): ModelOption[] | undefined {
  const [options, setOptions] = useState<ModelOption[]>()

  useEffect(() => {
    void loadOptions().then(setOptions, () => {
      loading = undefined
    })
  }, [])

  return options
}

/** `settings` undefined means the default: the first model at medium thinking. */
type Props = { settings: Settings | undefined; onChange: (settings: Settings) => void }

/** The model that builds the app and how hard it thinks: a button that opens a panel. */
export function ModelPicker({ settings, onChange }: Props) {
  const options = useModelOptions()

  return options === undefined ? null : <Picker options={options} settings={settingsFor(options, settings)} onChange={onChange} />
}

type PickerProps = { options: ModelOption[]; settings: Settings; onChange: (settings: Settings) => void }

function Picker({ options, settings, onChange }: PickerProps) {
  const id = useId()
  const at = Math.max(0, options.findIndex((option) => option.id === settings.model))
  const model = options[at] ?? options[0]
  const button = useRef<HTMLButtonElement>(null)
  const [place, setPlace] = useState<CSSProperties>()

  // The panel opens in the top layer, above the button, so it's placed by hand.
  const onToggle = (event: React.ToggleEvent<HTMLDivElement>) => {
    const rect = button.current?.getBoundingClientRect()

    if (event.newState === "open" && rect !== undefined) {
      setPlace({ bottom: innerHeight - rect.top + 10, right: Math.max(12, innerWidth - rect.right), top: "auto", left: "auto" })
    }
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label={`Model: ${model?.name}, thinking: ${THINKING[settings.thinking]}`}
        style={inkStyle(lookAt(at).ink)}
        className="morph flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full px-3 disabled:pointer-events-none can-hover:hover:bg-raised"
      >
        <span style={cut(at)} className="morph text-[15px] leading-none whitespace-nowrap">
          {model?.name}
        </span>
        <Meter levels={model?.levels ?? []} settings={settings} />
      </button>

      <div
        id={id}
        popover="auto"
        onToggle={onToggle}
        style={{ ...place, ...inkStyle(lookAt(at).ink) }}
        className="fixed m-0 w-[min(17rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-surface p-2 text-foreground shadow-xl"
      >
        {options.length > 1 && (
        <div
          role="radiogroup"
          aria-label="Model"
          style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 3)}, minmax(0, 1fr))` }}
          className="grid gap-1"
        >
          {options.map((option, index) => {
            const picked = option.id === settings.model

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={picked}
                onClick={() => onChange(settingsFor(options, { model: option.id, thinking: settings.thinking }))}
                style={{ ...inkStyle(lookAt(index).ink), ...cut(index) }}
                className={`morph cursor-pointer truncate rounded-xl px-1 py-2.5 text-base leading-none active:scale-[0.97] ${
                  picked ? "bg-ink text-on-ink" : "bg-raised text-muted can-hover:hover:text-foreground"
                }`}
              >
                {option.name}
              </button>
            )
          })}
        </div>
        )}

        <ThinkingSlider levels={model?.levels ?? []} settings={settings} onChange={onChange} />
      </div>
    </>
  )
}

type SliderProps = { levels: readonly Thinking[]; settings: Settings; onChange: (settings: Settings) => void }

function ThinkingSlider({ levels, settings, onChange }: SliderProps) {
  const index = levels.indexOf(settings.thinking)
  const max = settings.thinking === "max"
  const fill = levels.length === 1 ? 100 : (index / (levels.length - 1)) * 100

  return (
    <div className={`rounded-xl px-3.5 not-first:mt-1 pt-3 pb-3.5 transition-colors duration-500 ${max ? "bg-ink/20" : "bg-raised"}`}>
      <div className="flex items-baseline justify-between">
        <span className="label text-subtle">Thinking</span>
        <span
          key={max ? "max" : "level"}
          style={{ fontWeight: 300 + step(settings.thinking) * 120, "--rond": step(settings.thinking) * 20 }}
          className={`morph text-lg leading-none tracking-tight ${max ? "animate-rise text-ink-text italic" : ""}`}
        >
          {THINKING[settings.thinking]}
        </span>
      </div>

      <div className="relative mt-3.5">
        <input
          type="range"
          min={0}
          max={levels.length - 1}
          step={1}
          value={index}
          aria-label="Thinking"
          aria-valuetext={THINKING[settings.thinking]}
          data-max={max || undefined}
          style={{ "--fill": `${fill}%` }}
          onChange={(event) => onChange({ ...settings, thinking: levels[Number(event.target.value)] ?? settings.thinking })}
          className="thinking-slider"
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-[11px] top-1/2 flex -translate-y-1/2 justify-between">
          {levels.map((level, at) => (
            <span key={level} className={`size-1 rounded-full ${at === index ? "opacity-0" : at < index ? "bg-on-ink/40" : "bg-subtle/50"}`} />
          ))}
        </div>
      </div>
    </div>
  )
}

/** The thinking level as a short filled track, for the button. */
function Meter({ levels, settings }: { levels: readonly Thinking[]; settings: Settings }) {
  const fill = levels.length === 1 ? 100 : (levels.indexOf(settings.thinking) / (levels.length - 1)) * 100

  return (
    <span aria-hidden className="relative h-1.5 w-7 overflow-hidden rounded-full bg-line">
      <span style={{ width: `${Math.max(fill, 18)}%` }} className="absolute inset-y-0 left-0 rounded-full bg-ink transition-[width] duration-300" />
    </span>
  )
}
