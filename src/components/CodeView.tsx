import { File } from "@pierre/diffs/react"
import { FileTree, useFileTree } from "@pierre/trees/react"
import { ChevronDown } from "lucide-react"
import { useEffect, useState, type CSSProperties } from "react"
import { listFiles, readFile } from "../lib/project"
import { imageType, paths } from "../protocol"
import { APP_LAYOUT } from "../worker/app/layout"
import { useTheme } from "./Theme"

const FIRST_FILE = APP_LAYOUT.main

// The tree draws in its own shadow root; these carry the page's colours into it.
const TREE_COLORS: CSSProperties = {
  "--trees-bg-override": "var(--color-surface)",
  "--trees-fg-override": "var(--color-foreground)",
  "--trees-fg-muted-override": "var(--color-muted)",
  "--trees-bg-muted-override": "var(--color-raised)",
  "--trees-border-color-override": "var(--color-border)",
  "--trees-accent-override": "var(--color-ink)",
}

export function CodeView({ id, version }: { id: string; version: string }) {
  const [files, setFiles] = useState<string[]>([])
  const [selected, setSelected] = useState<string>(FIRST_FILE)
  const [text, setText] = useState<string>()
  // On a phone the tree takes the code's place while a file is picked.
  const [browsing, setBrowsing] = useState(false)
  const theme = useTheme()

  const { model } = useFileTree({
    paths: [],
    initialExpansion: "open",
    flattenEmptyDirectories: true,
    initialSelectedPaths: [FIRST_FILE],
    // Selecting a folder only opens it; the file shown stays.
    onSelectionChange: (paths) => {
      const file = paths.find((path) => !path.endsWith("/"))

      if (file === undefined) return
      setSelected(file)
      setBrowsing(false)
    },
  })

  useEffect(() => {
    let current = true
    void listFiles(id).then((list) => {
      if (!current) return
      setFiles(list)
      model.resetPaths(list)
    })

    return () => {
      current = false
    }
  }, [id, version, model])

  const shown = files.includes(selected) ? selected : files[0]

  useEffect(() => {
    if (shown === undefined || imageType(shown) !== undefined) return
    let current = true
    void readFile(id, shown).then((content) => current && setText(content))

    return () => {
      current = false
    }
  }, [id, shown, version])

  if (files.length === 0) {
    return (
      <div className="grid size-full place-items-center border border-dashed border-line text-muted">
        No files yet.
      </div>
    )
  }

  return (
    <div className="flex size-full min-h-0 overflow-hidden border border-border bg-surface max-sm:flex-col">
      <button
        type="button"
        aria-expanded={browsing}
        onClick={() => setBrowsing((open) => !open)}
        className="flex shrink-0 cursor-pointer items-center gap-2 border-b border-border px-4 py-2.5 text-left text-[14px] font-medium sm:hidden"
      >
        <span className="min-w-0 flex-1 truncate">{shown}</span>
        <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${browsing ? "rotate-180" : ""}`} />
      </button>
      <div className={`min-h-0 shrink-0 border-border sm:w-56 sm:border-r ${browsing ? "max-sm:flex-1" : "max-sm:hidden"}`}>
        <FileTree model={model} style={TREE_COLORS} className="size-full" />
      </div>
      <div className={`scrollbar-thin min-h-0 min-w-0 flex-1 overflow-auto ${browsing ? "max-sm:hidden" : ""}`}>
        {shown !== undefined && imageType(shown) !== undefined ? (
          <div className="grid min-h-full place-items-center p-6">
            <img src={`${paths.file(id, shown)}&v=${version}`} alt={shown} className="max-h-full max-w-full" />
          </div>
        ) : shown !== undefined && text !== undefined && (
          <File
            file={{ name: shown, contents: text }}
            options={{
              preferredHighlighter: "highlights",
              theme: { light: "pierre-light", dark: "pierre-dark" },
              themeType: theme,
              disableFileHeader: true,
              overflow: "scroll",
            }}
          />
        )}
      </div>
    </div>
  )
}
