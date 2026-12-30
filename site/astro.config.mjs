// @ts-check
import { defineConfig } from "astro/config";
import films from "./scripts/astro-films.mjs";
import policy from "./scripts/astro-policy.mjs";

export default defineConfig({
  site: "https://framevise.silentthreadstudio.com",
  // One address per page: /recipes, never /recipes/ (vercel.json serves recipes.html there).
  trailingSlash: "never",
  // Keeps the space where a sentence breaks before a link.
  compressHTML: true,
  build: {
    format: "file",
    // The styles stand in the page, so the first screen waits for no second request.
    inlineStylesheets: "always",
  },
  devToolbar: { enabled: false },
  integrations: [films(), policy()],
});
