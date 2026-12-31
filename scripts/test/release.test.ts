/** What `scripts/pack/release.ts` refuses, and the list of sums it writes. */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Build, faults, notes, sums } from "../pack/release.ts";

const good: Build = {
  changes: "",
  commitAt: 1000,
  builtAt: 2000,
  version: "0.1.0",
  appSays: "0.1.0",
  programSays: "0.1.0",
};

test("a build of the commit it stands on, with one version, may be released", () => {
  expect(faults(good)).toEqual([]);
  expect(faults({ ...good, tag: "v0.1.0" })).toEqual([]);
});

const refused: [string, Partial<Build>, RegExp][] = [
  ["a tree with changes", { changes: " M README.md\n" }, /changes.*\n M README\.md/],
  ["an app from before the commit", { builtAt: 999 }, /before the last commit/],
  ["an app of another version", { appSays: "0.0.9" }, /the app says 0\.0\.9/],
  ["a program of another version", { programSays: "0.0.9" }, /the program in the app says 0\.0\.9/],
  ["a tag of another version", { tag: "v0.2.0" }, /the tag is v0\.2\.0.*v0\.1\.0/],
  ["a tag without its v", { tag: "0.1.0" }, /the tag is 0\.1\.0/],
];
for (const [what, change, says] of refused) {
  test(`${what} is refused`, () => {
    const found = faults({ ...good, ...change });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(says);
  });
}

test("shasum reads the list of sums", () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-sums-"));
  try {
    writeFileSync(join(dir, "b.zip"), "b");
    writeFileSync(join(dir, "a.dmg"), "a");
    writeFileSync(join(dir, "SHA256SUMS"), sums(dir));
    const said = execFileSync("shasum", ["-a", "256", "-c", "SHA256SUMS"], { cwd: dir });
    expect(String(said)).toBe("a.dmg: OK\nb.zip: OK\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("takes a version's own part of the changelog as the notes of its release", () => {
  const log =
    "# Changelog\n\nAbout.\n\n## 0.2.0\n\nNew.\n\n## 0.1.0 (1 May 2030)\n\nFirst,\nwrapped.\n\n### App\n\n- One,\n  wrapped.\n- Two.\n";
  expect(notes(log, "0.2.0")).toBe("New.\n");
  expect(notes(log, "0.1.0")).toBe("First, wrapped.\n\n### App\n\n- One, wrapped.\n- Two.\n");
  expect(() => notes(log, "0.1")).toThrow("says nothing of 0.1");
});

test("the changelog has the version that is made next", async () => {
  const { version } = await Bun.file(join(import.meta.dirname, "../../package.json")).json();
  const log = await Bun.file(join(import.meta.dirname, "../../CHANGELOG.md")).text();
  expect(notes(log, version).length).toBeGreaterThan(100);
});
