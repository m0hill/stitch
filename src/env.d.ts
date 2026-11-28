// Set in the Cloudflare dashboard (or .dev.vars), never in wrangler.jsonc, so `wrangler types`
// doesn't know them: it reads only .dev.vars.example (pnpm cf-typegen).
interface Env {
  /** Where published apps live, "*" standing for each one's address: "https://*.apps.example.com". Unset turns publishing off. */
  SITE_URL?: string
  /** The models on offer (worker/models.ts, and README's Models). Unset offers a built-in few. */
  MODELS?: string
}
