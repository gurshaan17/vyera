import { defineConfig } from "astro/config";

// Deployed on Vercel at the site root. SITE_URL sets canonical/OG URLs; switch it to
// https://vyera.dev once the domain is live.
export default defineConfig({
  site: process.env.SITE_URL ?? "https://vyera.dev",
  trailingSlash: "ignore",
});
