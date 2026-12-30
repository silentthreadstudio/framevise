import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

/** @param {string} text */
const sum = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/**
 * Writes into every built page which code it may run: the site's own files and exactly the scripts
 * that stand in it. Nothing from elsewhere is loaded, but the films when they have a host.
 */
export default function policy() {
  /** @type {import("astro").AstroIntegration} */
  const integration = {
    name: "policy",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const host = loadEnv("production", process.cwd(), "").PUBLIC_FILMS_URL;
        const films = host ? ` ${new URL(host).origin}` : "";
        const root = fileURLToPath(dir);
        for (const name of await readdir(root, { recursive: true })) {
          if (!name.endsWith(".html")) continue;
          const page = await readFile(join(root, name), "utf8");
          const own = [...page.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
          const rules = [
            "default-src 'none'",
            `script-src 'self' ${[...new Set(own.map((found) => sum(found[1] ?? "")))].join(" ")}`,
            "style-src 'self' 'unsafe-inline'",
            `img-src 'self' data: blob:${films}`,
            `media-src 'self' blob:${films}`,
            `connect-src 'self'${films}`,
            "font-src 'self'",
            "manifest-src 'self'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join("; ");
          const meta = `<meta http-equiv="Content-Security-Policy" content="${rules}">`;
          await writeFile(join(root, name), page.replace(/<meta charset="?utf-8"?>/i, `$&${meta}`));
        }
      },
    },
  };
  return integration;
}
