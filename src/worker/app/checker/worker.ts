import { WorkerEntrypoint } from "cloudflare:workers"
import { check, type Checked, type Sources } from "./index"

// The checker runs in a Dynamic Worker of its own (worker/checker.ts loads it, scripts/checker.ts
// builds it): a check that runs out of memory then takes down only itself, not the project's
// builder and connections.
export default class Checker extends WorkerEntrypoint {
  check(sources: Sources): Checked {
    return check(sources)
  }
}
