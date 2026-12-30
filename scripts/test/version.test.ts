/** The program says its version from `VERSION`, the app and every package from their manifests. */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "../..");

test("framevise has one version number", async () => {
  const { VERSION } = await import(join(REPO, "packages/engine/src/client/index.ts"));
  const listed = execFileSync(
    "git",
    ["ls-files", "package.json", "packages/*/package.json", "workers/*/package.json"],
    {
      cwd: REPO,
      encoding: "utf8",
    },
  );
  const files = listed.trim().split("\n");
  expect(files).toContain("packages/desktop/package.json");
  const said = files.map((file) => [
    file,
    JSON.parse(readFileSync(join(REPO, file), "utf8")).version,
  ]);
  expect(said).toEqual(files.map((file) => [file, VERSION]));
});
