// @ts-check
import { defineConfig } from "astro/config";
import films from "./scripts/astro-films.mjs";

export default defineConfig({
  site: "https://framevise.silentthreadstudio.com",
  // One address per page: /recipes, never /recipes/ (vercel.json serves recipes.html there).
  trailingSlash: "never",
  build: {
    format: "file",
    // The styles stand in the page, so the first screen waits for no second request.
    inlineStylesheets: "always",
  },
  devToolbar: { enabled: false },
  integrations: [films()],
});
