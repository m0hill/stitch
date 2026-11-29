import { Moon, Sun } from "lucide-react"
import { useSyncExternalStore } from "react"
import { PAPER } from "../brand"
import { iconButtonClass } from "./ui"

// WHY: Serialized into <head> via Function.prototype.toString(), so this function must stay self-contained.
function theme(paper: typeof PAPER) {
  const KEY = "stitch-theme"
  const meta = document.createElement("meta")
  meta.name = "theme-color"
  document.head.appendChild(meta)

  const system = matchMedia("(prefers-color-scheme: dark)")
  const systemTheme = () => (system.matches ? "dark" : "light")

  const chosen = () => {
    try {
      const value = localStorage.getItem(KEY)

      return value === "light" || value === "dark" ? value : undefined
    } catch {
      return undefined
    }
  }

  const apply = (override?: "light" | "dark") => {
    const current = override ?? chosen() ?? systemTheme()
    document.documentElement.dataset.theme = current
    meta.content = paper[current]
  }

  system.addEventListener("change", () => apply())
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || event.target.closest("[data-theme-toggle]") === null) return
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark"

    try {
      if (next === systemTheme()) localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, next)
    } catch {
      // WHY: Storage blocked in private browsing; apply(next) keeps the toggle active until reload.
    }

    apply(next)
  })
  apply()
}

export const THEME_SCRIPT = `(${theme.toString()})(${JSON.stringify(PAPER)})`

export function ThemeToggle() {
  return (
    <button
      type="button"
      data-theme-toggle
      aria-label="Switch light and dark"
      title="Switch light and dark"
      className={iconButtonClass()}
    >
      <Moon className="size-[18px] dark:hidden" />
      <Sun className="hidden size-[18px] dark:block" />
    </button>
  )
}

type Theme = "light" | "dark"

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })

  return () => observer.disconnect()
}

const current = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light")

export const useTheme = (): Theme => useSyncExternalStore(subscribe, current, () => "light")
