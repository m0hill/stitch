import { FileCode2, FileText, Palette } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { listFiles, readFile } from "../lib/project"

const iconFor = (path: string) =>
  path.endsWith(".css") ? Palette : path.endsWith(".js") || path.endsWith(".html") ? FileCode2 : FileText

export function CodeView({ id, version }: { id: string; version: string }) {
  const [files, setFiles] = useState<string[]>([])
  const [selected, setSelected] = useState<string | undefined>()
  const [text, setText] = useState("")

  useEffect(() => {
    let current = true
    void listFiles(id).then((list) => {
      if (!current) return
      setFiles(list)
      setSelected((path) =>
        path !== undefined && list.includes(path) ? path : list.includes("index.html") ? "index.html" : list[0],
      )
    })

    return () => {
      current = false
    }
  }, [id, version])

  useEffect(() => {
    if (selected === undefined) return
    let current = true
    void readFile(id, selected).then((content) => current && setText(content))

    return () => {
      current = false
    }
  }, [id, selected, version])

  const lines = useMemo(() => text.split("\n"), [text])

  if (files.length === 0) {
    return (
      <div className="grid size-full place-items-center border border-dashed border-line text-muted">
        No files yet.
      </div>
    )
  }

  return (
    <div className="flex size-full min-h-0 overflow-hidden border border-border bg-surface max-sm:flex-col">
      <ul className="scrollbar-thin shrink-0 overflow-auto border-border p-2 max-sm:flex max-sm:gap-1 max-sm:border-b sm:w-56 sm:border-r">
        {files.map((file) => {
          const Icon = iconFor(file)
          const active = file === selected
          return (
            <li key={file}>
              <button
                type="button"
                onClick={() => setSelected(file)}
                className={`flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-[14px] font-medium whitespace-nowrap transition ${
                  active ? "bg-ink text-on-ink" : "text-muted hover:bg-raised hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5 shrink-0" />
                {file}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="scrollbar-thin min-h-0 min-w-0 flex-1 overflow-auto">
        <pre className="py-3 font-mono text-[12.5px] leading-[1.7]">
          {lines.map((line, index) => (
            <div key={index} className="flex hover:bg-raised">
              <span className="w-12 shrink-0 pr-4 text-right text-subtle select-none">{index + 1}</span>
              <code className="pr-6 whitespace-pre">{line}</code>
            </div>
          ))}
        </pre>
      </div>
    </div>
  )
}
