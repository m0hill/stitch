// Set in the Cloudflare dashboard (or .dev.vars), never in wrangler.jsonc, so `wrangler types` sees
// them only on machines that have them locally. Either may be unset.
interface Env {
  /** Where published apps live, "*" standing for each one's address: "https://*.apps.example.com". Unset turns publishing off. */
  SITE_URL: string
  /**
   * The OpenAI models the builder offers, by id, comma-separated, the first the default; each may be
   * followed by the thinking levels to offer, the first its default ("gpt-6.1-sol low medium").
   * Unset offers a built-in few.
   */
  MODELS: string
}
