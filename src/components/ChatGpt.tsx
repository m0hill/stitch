import { ExternalLink } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { fetchJson } from "../lib/http"
import { chatGptStates, paths, type ChatGptState, type FinishSignIn } from "../protocol"
import { buttonClass } from "./ui"

// Without a body, POST starts a sign-in.
const chatgpt = (method: "GET" | "POST", body?: FinishSignIn) =>
  fetchJson(paths.chatgpt, chatGptStates, body === undefined ? { method } : { method, body: JSON.stringify(body) })

/**
 * The ChatGPT login. Building runs on the ChatGPT plan: `ready` is false once it's known not to be
 * connected, so nothing can be asked for until it is.
 */
export function useChatGpt() {
  const [state, setState] = useState<ChatGptState>()

  const run = useCallback(
    (method: "GET" | "POST", body?: FinishSignIn) =>
      chatgpt(method, body).then(setState, () =>
        setState((current) => current && { connected: false, signIn: { ...current.signIn, error: "Couldn't reach Stitch." } }),
      ),
    [],
  )

  useEffect(() => {
    void run("GET")
  }, [run])

  return {
    state,
    /** Undefined until known. */
    connected: state?.connected,
    signIn: () => void run("POST"),
    finish: (callback: string) => run("POST", { callback }),
  }
}

type Props = { state: ChatGptState; onSignIn: () => void; onFinish: (address: string) => Promise<void> }

/** Shown until ChatGPT is connected: the builder runs on the owner's ChatGPT plan. */
export function ConnectChatGpt({ state, onSignIn, onFinish }: Props) {
  const [address, setAddress] = useState("")
  const [working, setWorking] = useState(false)
  const url = state.signIn?.url

  return (
    <div className="mb-8 max-w-2xl rounded-2xl border border-border bg-surface p-5">
      <h2 className="text-lg font-semibold">Connect your ChatGPT account</h2>

      {url === undefined ? (
        <>
          <p className="mt-1 text-muted">Stitch builds apps with your ChatGPT plan. Sign in once and it stays connected.</p>
          {state.signIn?.error !== undefined && <p className="mt-3 text-sm text-danger">Signing in didn't finish: {state.signIn.error}</p>}
          <button type="button" onClick={onSignIn} disabled={state.signIn !== undefined && state.signIn.error === undefined} className={`${buttonClass("neutral")} mt-4`}>
            {state.signIn?.error === undefined ? "Sign in with ChatGPT" : "Try again"}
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
              <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2">
                Open ChatGPT's sign-in page
                <ExternalLink className="size-3.5" />
              </a>{" "}
              and sign in.
            </li>
            <li>It ends on a page that won't load. That's expected: copy that page's address from the address bar.</li>
            <li>Paste it here.</li>
          </ol>
          {state.signIn?.error !== undefined && <p className="mt-3 text-sm text-danger">{state.signIn.error}</p>}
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
