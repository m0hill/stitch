import { Moon, Sun } from "lucide-react"
import { useSyncExternalStore } from "react"
import { iconButtonClass } from "./ui"

// Runs before first paint (inlined in the head, so it can use nothing from outside itself). The
// choice is per device: stored when it differs from the system's, otherwise the system leads.
function theme() {
  const KEY = "stitch-theme"
  // The browser's chrome around the page: --color-background in styles.css, in each theme. The light
  // one is also public/manifest.webmanifest's colours, for the installed app's splash and title bar.
  const PAPER = { light: "#fafaf9", dark: "#0a0a0a" }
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

  const apply = () => {
    const current = chosen() ?? systemTheme()
    document.documentElement.dataset.theme = current
    meta.content = PAPER[current]
  }

  system.addEventListener("change", apply)
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || event.target.closest("[data-theme-toggle]") === null) return
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark"

    try {
      if (next === systemTheme()) localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, next)
    } catch {
      // Storage blocked: the switch lasts until the page closes.
    }

    apply()
  })
  apply()
}

export const THEME_SCRIPT = `(${theme.toString()})()`

// THEME_SCRIPT handles the click, page-wide, so it works before React hydrates.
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

/** The theme on screen, for parts that colour themselves instead of following the CSS. */
export const useTheme = (): Theme => useSyncExternalStore(subscribe, current, () => "light")
