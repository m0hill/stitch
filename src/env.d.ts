// Set in the Cloudflare dashboard (or .dev.vars), never in wrangler.jsonc, so `wrangler types` sees it
// only on machines that have it locally. Where published apps live, "*" standing for each one's
// address: "https://*.apps.example.com". Unset turns publishing off.
interface Env {
  SITE_URL: string
}
