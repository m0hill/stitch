import { File } from "@pierre/diffs/react"
import { FileTree, useFileTree } from "@pierre/trees/react"
import { ChevronDown } from "lucide-react"
import { useEffect, useState, type CSSProperties } from "react"
import { appFiles } from "../lib/project"
import { paths, type AppFiles } from "../protocol"
import { useTheme } from "./Theme"

// FileTree renders inside a shadow root; these CSS variables forward the page theme into it.
const TREE_COLORS: CSSProperties = {
  "--trees-bg-override": "var(--color-surface)",
  "--trees-fg-override": "var(--color-foreground)",
  "--trees-fg-muted-override": "var(--color-muted)",
  "--trees-bg-muted-override": "var(--color-raised)",
  "--trees-border-color-override": "var(--color-border)",
  "--trees-accent-override": "var(--ink)",
}

export function CodeView({ id, version }: { id: string; version: string }) {
  const [data, setData] = useState<AppFiles>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<string>()
  const [browsing, setBrowsing] = useState(false)
  const theme = useTheme()

  const { model } = useFileTree({
    paths: [],
    initialExpansion: "open",
    flattenEmptyDirectories: true,
    onSelectionChange: (selectedPaths) => {
      const file = selectedPaths.find((path) => !path.endsWith("/"))

      if (file === undefined) return
      setSelected(file)
      setBrowsing(false)
    },
  })

  useEffect(() => {
    let current = true
    appFiles(id).then(
      (loaded) => {
        if (!current) return
        setData(loaded)
        setFailed(false)
        model.resetPaths(loaded.files.map((file) => file.path))

        if (model.getSelectedPaths().length === 0) model.getItem(loaded.main)?.select()
      },
      () => {
        if (current) setFailed(true)
      },
    )

    return () => {
      current = false
    }
  }, [id, version, retry, model])

  const retryButton = (
    <button type="button" onClick={() => setRetry((n) => n + 1)} className="link cursor-pointer font-medium text-foreground">
      Try again
    </button>
  )

  if (data === undefined) {
    return failed ? (
      <div className="grid size-full place-items-center text-muted">
        <p>Couldn't load the code. {retryButton}</p>
      </div>
    ) : null
  }

  const active = selected ?? data.main
  const file = data.files.find((candidate) => candidate.path === active) ?? data.files[0]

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
        {failed && <p className="border-b border-border px-4 py-2 text-sm text-muted">Couldn't load the latest code: this may be out of date. {retryButton}</p>}
        {file.kind === "text" ? (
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
        ) : (
          <div className="grid min-h-full place-items-center p-6 text-sm text-muted">
            {file.kind === "image" ? (
              <img src={paths.file(id, file.path, version)} alt={file.path} className="max-h-full max-w-full" />
            ) : (
              <a href={paths.file(id, file.path, version)} download>
                Download {file.path}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
