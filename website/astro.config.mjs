import { defineConfig } from "astro/config";

// Until vyera.dev is registered the site is served from GitHub Pages at /vyera.
// Once the domain is live: set SITE_URL=https://vyera.dev and BASE_PATH=/ in the deploy
// workflow, and add public/CNAME containing "vyera.dev".
export default defineConfig({
  site: process.env.SITE_URL ?? "https://gurshaan17.github.io",
  base: process.env.BASE_PATH ?? "/vyera",
  trailingSlash: "ignore",
});
