import { ID, MAIN, MODULES } from "./generated/modules"
import type Checker from "./index"

export const loadChecker = (loader: WorkerLoader) =>
  loader
    .get(`checker:${ID}`, () => ({
      compatibilityDate: "2026-10-01",
      // WHY: ESLint requires node:path (scripts/checker.ts turns the require into this import).
      compatibilityFlags: ["nodejs_compat"],
      mainModule: MAIN,
      modules: MODULES,
      globalOutbound: null,
    }))
    .getEntrypoint<Checker>()
