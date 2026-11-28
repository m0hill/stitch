import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router"
import { useEffect, type ReactNode } from "react"
import { THEME_SCRIPT } from "../components/Theme"
import { reloadOutdated } from "../lib/outdated"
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

function useReloadForMissingCode() {
  useEffect(() => {
    // Vite's, for any code file that fails to load.
    window.addEventListener("vite:preloadError", reloadOutdated)

    return () => window.removeEventListener("vite:preloadError", reloadOutdated)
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
        <HeadContent />
      </head>
      <body className="text-base leading-relaxed">
        {children}
        <Scripts />
      </body>
    </html>
  )
}
