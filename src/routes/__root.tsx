import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router"
import { useEffect, type ReactNode } from "react"
import { THEME_SCRIPT } from "../components/Theme"
import { EARLY_SOCKET_SCRIPT } from "../lib/project"
import appCss from "../styles.css?url"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Stitch" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/icon.svg", type: "image/svg+xml" },
      // iOS takes its home-screen icon from here, not from the manifest.
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: Shell,
})

// A page opened before a deploy asks for code files the deploy replaced (their names change with
// their contents), and they're gone: loading the page again gets the new ones.
const MISSING_CODE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/
const RELOADED = "stitch:reloaded-for-missing-code"

function useReloadForMissingCode() {
  useEffect(() => {
    const reload = () => {
      // Once a minute at most, so a file that's really missing can't reload forever.
      const last = Number(sessionStorage.getItem(RELOADED) ?? 0)

      if (Date.now() - last < 60_000) return
      sessionStorage.setItem(RELOADED, String(Date.now()))
      location.reload()
    }

    const onRejection = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof Error && MISSING_CODE.test(event.reason.message)) reload()
    }

    window.addEventListener("vite:preloadError", reload)
    window.addEventListener("unhandledrejection", onRejection)

    return () => {
      window.removeEventListener("vite:preloadError", reload)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [])
}

function Shell({ children }: { children: ReactNode }) {
  useReloadForMissingCode()

  return (
    // The theme script sets data-theme before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* The server and browser builds print the function differently; the server's copy runs. */}
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: EARLY_SOCKET_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="text-base leading-relaxed">
        {children}
        <Scripts />
      </body>
    </html>
  )
}
