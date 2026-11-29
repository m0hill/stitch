import yuku from "@yuku-toolchain/wasm/yuku.wasm?module"
import tsrs from "../../vendor/tsrs/tsrs.wasm?module"
import CHECKER from "./app/checker/generated/checker.json"
import type Checker from "./app/checker/worker"
import { RUNTIME } from "./app/preview"

/** The app checker, in a Dynamic Worker of its own (app/checker/worker.ts); one for every project. */
export const checker = (loader: WorkerLoader) =>
  loader
    .get(`checker:${CHECKER.id}`, () => ({
      ...RUNTIME,
      mainModule: "checker.js",
      modules: { "checker.js": CHECKER.code, "tsrs.wasm": tsrs, "yuku.wasm": yuku },
      globalOutbound: null,
    }))
    .getEntrypoint<Checker>()
