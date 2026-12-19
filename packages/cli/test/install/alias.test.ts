/** `probeAlias` answers what `linkAlias` would, and never touches the bin folder. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { linkAlias, probeAlias } from "../../src/alias/index.ts";
import { script, snapshot } from "./helpers.ts";

/** Each case sets up a bin folder (holding `framevise`) and another PATH folder. */
const cases: [string, (bin: string, other: string) => void][] = [
  ["no fv anywhere", () => {}],
  ["a foreign fv on the PATH", (_bin, other) => script(join(other, "fv"), "exit 0")],
  ["our link already there", (bin) => symlinkSync("framevise", join(bin, "fv"))],
  ["a plain fv file in the bin folder", (bin) => writeFileSync(join(bin, "fv"), "mine")],
  ["the bin folder missing", (bin) => rmSync(bin, { recursive: true })],
];

for (const [name, arrange] of cases) {
  test(`probeAlias agrees with linkAlias and links nothing: ${name}`, () => {
    const root = mkdtempSync(join(tmpdir(), "fv-probe-"));
    try {
      const bin = join(root, "bin");
      const other = join(root, "other");
      mkdirSync(bin);
      mkdirSync(other);
      script(join(bin, "framevise"), "exit 0");
      arrange(bin, other);
      const path = [other, bin].join(delimiter);
      const before = snapshot(root);
      const probed = probeAlias(bin, path);
      assert.deepEqual(snapshot(root), before);
      assert.equal(linkAlias(bin, path), probed);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
