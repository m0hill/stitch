import { Fragment, type ReactNode } from "react"

// Enough Markdown for what the agent writes: paragraphs, bullet and numbered lists, **bold**, and
// `code`. Built as React elements, so nothing the model says becomes HTML.

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0

  for (const match of text.matchAll(pattern)) {
    const index = match.index

    if (index > last) nodes.push(text.slice(last, index))
    const token = match[0]
    nodes.push(
      token.startsWith("**") ? (
        <strong key={index} className="font-bold">
          {token.slice(2, -2)}
        </strong>
      ) : (
        <code key={index} className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-[0.86em]">
          {token.slice(1, -1)}
        </code>
      ),
    )
    last = index + token.length
  }

  if (last < text.length) nodes.push(text.slice(last))

  return nodes
}

type Block = { kind: "p"; lines: string[] } | { kind: "ul" | "ol"; items: string[] }

function blocks(text: string): Block[] {
  const result: Block[] = []

  for (const raw of text.split("\n")) {
    const line = raw.trimEnd()
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    const last = result.at(-1)

    if (bullet?.[1] !== undefined) {
      if (last?.kind === "ul") last.items.push(bullet[1])
      else result.push({ kind: "ul", items: [bullet[1]] })
    } else if (numbered?.[1] !== undefined) {
      if (last?.kind === "ol") last.items.push(numbered[1])
      else result.push({ kind: "ol", items: [numbered[1]] })
    } else if (line.trim() === "") {
      result.push({ kind: "p", lines: [] })
    } else if (last?.kind === "p") {
      last.lines.push(line)
    } else {
      result.push({ kind: "p", lines: [line] })
    }
  }

  return result.filter((block) => (block.kind === "p" ? block.lines.length > 0 : true))
}

export function RichText({ text }: { text: string }) {
  return (
    <div className="space-y-2.5">
      {blocks(text).map((block, index) => {
        if (block.kind === "p") {
          return (
            <p key={index}>
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 && <br />}
                  {inline(line)}
                </Fragment>
              ))}
            </p>
          )
        }

        const List = block.kind

        return (
          <List
            key={index}
            className={`space-y-1 pl-5 ${block.kind === "ul" ? "list-disc" : "list-decimal"} marker:text-subtle`}
          >
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{inline(item)}</li>
            ))}
          </List>
        )
      })}
    </div>
  )
}
