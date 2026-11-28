import { ExternalLink } from "lucide-react"
import { useId, useState } from "react"
import { publish, unpublish } from "../lib/project"
import { addressFrom, siteSuffix, siteUrl, type ProjectState } from "../protocol"
import { buttonClass, usePopoverPlace } from "./ui"

type Props = { id: string; title: string; sites: string | undefined; published: ProjectState["published"] }

/** The Publish button, and its panel: the app's address, publishing again, unpublishing. */
export function Publish({ id, title, sites, published }: Props) {
  const panel = useId()
  const behind = published !== undefined && !published.current
  const { button, style: place, onToggle } = usePopoverPlace((box) => ({ top: box.bottom + 8, right: Math.max(12, innerWidth - box.right), left: "auto" }))

  return (
    <>
      <button ref={button} type="button" popoverTarget={panel} className={`${buttonClass("neutral")} relative`}>
        Publish
        {behind && <span title="Your latest changes aren't live yet" className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-ink" />}
      </button>

      <div
        id={panel}
        popover="auto"
        onToggle={onToggle}
        style={place}
        className="fixed m-0 w-[min(24rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-surface p-4 text-foreground shadow-lg"
      >
        {sites === undefined ? (
          <>
            <h2 className="text-[15px] font-semibold">Publishing isn't set up yet</h2>
            <p className="mt-1 text-sm text-muted">
              It needs a web address of its own. Whoever set up Stitch can turn it on: the README explains how.
            </p>
          </>
        ) : (
          <PublishForm id={id} title={title} sites={sites} published={published} />
        )}
      </div>
    </>
  )
}

function PublishForm({ id, title, sites, published }: Props & { sites: string }) {
  // Undefined until the person types one: then the published address, or one from the title.
  const [typed, setTyped] = useState<string>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string>()
  const field = useId()
  const address = typed ?? published?.address ?? addressFrom(title)
  const behind = published !== undefined && !published.current
  const url = published === undefined ? undefined : siteUrl(sites, published.address)
  const unchanged = published !== undefined && published.current && address === published.address

  const act = async (action: () => Promise<string | undefined>) => {
    setWorking(true)
    setError(undefined)

    try {
      const reason = await action()
      setError(reason)

      if (reason === undefined) setTyped(undefined)
    } catch {
      setError("Couldn't reach Stitch. Try again.")
    } finally {
      setWorking(false)
    }
  }

  return (
    <>
        <h2 className="text-[15px] font-semibold">{published === undefined ? "Publish your app" : "Your app is live"}</h2>
        <p className="mt-1 text-sm text-muted">
          {published === undefined
            ? "Anyone with the link can open it. It changes only when you publish again."
            : behind
              ? "Your latest changes aren't live yet."
              : "It has your latest changes."}
        </p>

        {url !== undefined && (
          <a href={url} target="_blank" rel="noreferrer" className="mt-3 flex items-center gap-1.5 text-sm font-medium break-all underline-offset-2 hover:underline">
            {url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            <ExternalLink className="size-3.5 shrink-0" />
          </a>
        )}

        <label className="mt-4 block text-sm text-muted" htmlFor={field}>
          Address
        </label>
        <div className="mt-1 flex items-center rounded-xl border border-line bg-background px-3 focus-within:border-foreground">
          <input
            id={field}
            value={address}
            onChange={(event) => setTyped(event.target.value.toLowerCase())}
            spellCheck={false}
            autoCapitalize="off"
            className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
          />
          <span className="shrink-0 text-sm text-subtle">{siteSuffix(sites)}</span>
        </div>

        {error !== undefined && <p className="mt-2 text-sm text-danger">{error}</p>}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {published !== undefined && (
            <button
              type="button"
              disabled={working}
              onClick={() => void act(() => unpublish(id))}
              className={buttonClass("outline")}
            >
              Unpublish
            </button>
          )}
          <button
            type="button"
            disabled={working || unchanged}
            onClick={() => void act(() => publish(id, address))}
            className={buttonClass("neutral")}
          >
            {published === undefined ? "Publish" : "Publish changes"}
          </button>
        </div>
    </>
  )
}
