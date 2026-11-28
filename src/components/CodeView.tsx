import { File } from "@pierre/diffs/react"
import { FileTree, useFileTree } from "@pierre/trees/react"
import { ChevronDown } from "lucide-react"
import { useEffect, useState, type CSSProperties } from "react"
import { appFiles } from "../lib/project"
import { paths, type AppFileText } from "../protocol"
import { APP_LAYOUT, contentType } from "../worker/app/layout"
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
  // Undefined until they've loaded.
  const [files, setFiles] = useState<AppFileText[]>()
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<string>(FIRST_FILE)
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

  // Every file with its text in one request, so picking another file needs none.
  useEffect(() => {
    let current = true
    appFiles(id).then(
      (loaded) => {
        if (!current) return
        setFiles(loaded)
        setFailed(false)
        model.resetPaths(loaded.map((file) => file.path))
      },
      () => {
        if (current) setFailed(true)
      },
    )

    return () => {
      current = false
    }
  }, [id, version, model])

  if (files === undefined) return failed ? <div className="grid size-full place-items-center text-muted">Couldn't load the code.</div> : null
  const file = files.find((candidate) => candidate.path === selected) ?? files[0]

  if (file === undefined) {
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
        <span className="min-w-0 flex-1 truncate">{file.path}</span>
        <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${browsing ? "rotate-180" : ""}`} />
      </button>
      <div className={`min-h-0 shrink-0 border-border sm:w-56 sm:border-r ${browsing ? "max-sm:flex-1" : "max-sm:hidden"}`}>
        <FileTree model={model} style={TREE_COLORS} className="size-full" />
      </div>
      <div className={`scrollbar-thin min-h-0 min-w-0 flex-1 overflow-auto ${browsing ? "max-sm:hidden" : ""}`}>
        {failed && <p className="border-b border-border px-4 py-2 text-sm text-muted">Couldn't load the latest code: this may be out of date.</p>}
        {file.text === null ? (
          <div className="grid min-h-full place-items-center p-6 text-sm text-muted">
            {contentType(file.path).startsWith("image/") ? (
              <img src={paths.file(id, file.path, version)} alt={file.path} className="max-h-full max-w-full" />
            ) : (
              <a href={paths.file(id, file.path, version)} download>
                Download {file.path}
              </a>
            )}
          </div>
        ) : (
          <File
            file={{ name: file.path, contents: file.text }}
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
