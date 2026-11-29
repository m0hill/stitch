import { ExternalLink } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { fetchJson } from "../lib/http"
import { chatGptStates, paths, type ChatGptState, type FinishSignIn } from "../protocol"
import { buttonClass } from "./ui"

const chatgpt = (method: "GET" | "POST", body?: FinishSignIn) =>
  fetchJson(paths.chatgpt, chatGptStates, body === undefined ? { method } : { method, body: JSON.stringify(body) })

/** What the browser knows of the ChatGPT connection: checking, or Stitch's answer, or unreachable before any answer. */
export type Auth = { status: "checking" } | { status: "unreachable" } | ChatGptState

const REACH_ERROR = "Couldn't reach Stitch."

// A failed request changes nothing Stitch said: a sign-in in progress keeps its place with the error. Only with no
// answer yet is the connection unknown.
function failed(current: Auth): Auth {
  switch (current.status) {
    case "checking":
    case "unreachable":
      return { status: "unreachable" }
    case "connected":
      return current
    case "signedOut":
    case "signingIn":
      return { ...current, error: REACH_ERROR }
  }
}

let cached: ChatGptState | undefined

export function useChatGpt() {
  const [state, setState] = useState<Auth>(cached ?? { status: "checking" })

  const run = useCallback(
    (method: "GET" | "POST", body?: FinishSignIn) =>
      chatgpt(method, body).then(
        (next) => {
          cached = next
          setState(next)
        },
        () => setState(failed),
      ),
    [],
  )

  useEffect(() => {
    void run("GET")
  }, [run])

  return {
    state,
    check: () => run("GET"),
    signIn: () => run("POST"),
    finish: (callback: string) => run("POST", { callback }),
  }
}

type Props = { state: Extract<ChatGptState, { status: "signedOut" | "signingIn" }>; onSignIn: () => Promise<void>; onFinish: (address: string) => Promise<void> }

export function ConnectChatGpt({ state, onSignIn, onFinish }: Props) {
  const [address, setAddress] = useState("")
  const [working, setWorking] = useState(false)

  return (
    <div className="mb-8 max-w-2xl rounded-2xl border border-border bg-surface p-5">
      <h2 className="text-lg font-semibold">Connect your ChatGPT account</h2>

      {state.status === "signedOut" ? (
        <>
          <p className="mt-1 text-muted">Stitch builds apps with your ChatGPT plan. Sign in once and it stays connected.</p>
          {state.error !== undefined && <p className="mt-3 text-sm text-danger">Signing in didn't finish: {state.error}</p>}
          <button
            type="button"
            onClick={() => {
              setWorking(true)
              void onSignIn().finally(() => setWorking(false))
            }}
            disabled={working}
            className={`${buttonClass("neutral")} mt-4`}
          >
            {state.error === undefined ? "Sign in with ChatGPT" : "Try again"}
          </button>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setWorking(true)
            void onFinish(address.trim()).finally(() => setWorking(false))
          }}
        >
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-muted">
            <li>
              <a href={state.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2">
                Open ChatGPT's sign-in page
                <ExternalLink className="size-3.5" />
              </a>{" "}
              and sign in.
            </li>
            <li>It ends on a page that won't load. That's expected: copy that page's address from the address bar.</li>
            <li>Paste it here.</li>
          </ol>
          {state.error !== undefined && <p className="mt-3 text-sm text-danger">{state.error}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="http://127.0.0.1:1455/auth/callback?code=…"
              aria-label="The address the sign-in ended on"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-xl border border-line bg-background px-3 py-2 text-sm outline-none focus:border-foreground"
            />
            <button type="submit" disabled={working || address.trim() === ""} className={buttonClass("neutral")}>
              Connect
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
