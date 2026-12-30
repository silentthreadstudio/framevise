import { createReadStream, existsSync } from "node:fs";
import { cp, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { COPIES, unchecked, wanted } from "../src/data/wanted.ts";

const FOLDER = fileURLToPath(new URL("../films/", import.meta.url));
const TYPES = {
  ".mp4": "video/mp4",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".json": "application/json",
};

/**
 * Serves `films/` at /films while no host is set, copies it into the build, and says which films
 * are missing or held back. The folder is never in git, so a build has to work without it.
 */
export default function films() {
  let base = "";
  let showUnchecked = false;
  /** @type {import("astro").AstroIntegration} */
  const integration = {
    name: "films",
    hooks: {
      "astro:config:setup": ({ command, updateConfig }) => {
        const env = loadEnv(command === "dev" ? "development" : "production", process.cwd(), "");
        base = env.PUBLIC_FILMS_URL ?? "";
        showUnchecked = command === "dev" || env.SHOW_UNCHECKED === "1";
        // What the pages may show, as `src/lib/films.ts` reads it.
        const there = COPIES.map(({ name }) => name).filter(
          (name) => base || existsSync(join(FOLDER, name)),
        );
        updateConfig({
          vite: {
            define: {
              "import.meta.env.SHOW_UNCHECKED": JSON.stringify(showUnchecked),
              "import.meta.env.FILMS_THERE": JSON.stringify(there),
            },
          },
        });
      },
      "astro:server:setup": ({ server }) => {
        server.middlewares.use("/films", async (req, res, next) => {
          const name = normalize(decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/"));
          const file = join(FOLDER, name);
          const found = file.startsWith(FOLDER.replace(/[/\\]$/, "") + sep)
            ? await stat(file).catch(() => undefined)
            : undefined;
          if (!found?.isFile()) return next();
          // Browsers ask for a video in parts, and Safari plays none without them.
          const part = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
          const from = part ? Number(part[1]) : 0;
          const to = part?.[2] ? Math.min(Number(part[2]), found.size - 1) : found.size - 1;
          res.writeHead(part ? 206 : 200, {
            "Content-Type": TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? "",
            "Accept-Ranges": "bytes",
            "Content-Length": to - from + 1,
            ...(part ? { "Content-Range": `bytes ${from}-${to}/${found.size}` } : {}),
          });
          createReadStream(file, { start: from, end: to }).pipe(res);
        });
      },
      "astro:build:done": async ({ dir, logger }) => {
        const held = unchecked();
        if (!showUnchecked && held.length > 0) {
          logger.warn(`held back, their rights are not checked: ${held.join(", ")}`);
        }
        if (base) {
          logger.info(`films come from ${base}`);
          return;
        }
        const files = wanted(showUnchecked);
        const there = files.filter((name) => existsSync(join(FOLDER, name)));
        // Only what this build shows: a film that is held back does not travel along unseen.
        await Promise.all(
          there.map((name) => cp(join(FOLDER, name), fileURLToPath(new URL(`films/${name}`, dir)))),
        );
        const missing = files.filter((name) => !there.includes(name));
        if (missing.length > 0) {
          logger.warn(
            `${missing.length} films or pictures are missing, a still surface stands in:`,
          );
          for (const name of missing) logger.warn(`  films/${name}`);
        }
      },
    },
  };
  return integration;
}
