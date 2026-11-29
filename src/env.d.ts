// WHY: Set in the Cloudflare dashboard or .dev.vars rather than wrangler.jsonc, so `wrangler types` omits them.
interface Env {
  SITE_URL?: string
  MODELS?: string
}
