import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const RENDERER = resolve(import.meta.dirname, "../../src/renderer");

/** Everything a source pulls in by a relative path, as a path under the renderer. */
function imported(file: string, source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(?<![:\w])\/\/.*$/gm, "");
  const specifiers = code.matchAll(
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\bnew\s+URL\(\s*)["'`](\.[^"'`]*)["'`]|\burl\(\s*["'`]?(\.[^"'`)\s]*)/g,
  );
  return [...specifiers].map((m) =>
    relative(RENDERER, resolve(dirname(join(RENDERER, file)), (m[1] ?? m[2]) as string)),
  );
}

/** A feature takes from itself and `shared`; `shared` takes from no feature and not from `app`. */
function crossings(file: string, source: string): string[] {
  const [area, feature] = file.split("/");
  return imported(file, source)
    .filter((target) => {
      const [to, other] = target.split("/");
      if (area === "features") return to === "app" || (to === "features" && other !== feature);
      return area === "shared" && (to === "features" || to === "app");
    })
    .map((target) => `${file} imports ${target}`);
}

test("no feature imports another, and shared imports neither a feature nor the app", () => {
  const files = readdirSync(RENDERER, { recursive: true, encoding: "utf8" }).filter((name) =>
    /\.(css|ts|tsx)$/.test(name),
  );
  expect(files.some((file) => file.startsWith("features/"))).toBe(true);
  expect(
    files.flatMap((file) => crossings(file, readFileSync(join(RENDERER, file), "utf8"))),
  ).toEqual([]);
});

test("every way of pulling a file in is seen", () => {
  const source = [
    'import { A } from "../films/A.tsx";',
    'export * from "../films/b.ts";',
    'import "../films/films.css";',
    'const c = await import("../films/c.ts");',
    '@import "../films/films.css";',
    "@import url(../films/films.css);",
    "const d = await import(`../films/d.ts`);",
    'import { E } from /* why */ "../films/e.ts";',
    'import { fine } from "./own.ts";',
    'import { also } from "../../shared/ui/index.ts";',
  ].join("\n");
  expect(crossings("features/screening/x.ts", source)).toHaveLength(8);
  expect(crossings("shared/ui/x.ts", 'import "../../features/films/films.css";')).toHaveLength(1);
});
