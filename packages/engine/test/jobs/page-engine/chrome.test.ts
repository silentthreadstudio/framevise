/** Which browser draws a new page, and what a person is told where it is not there. */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { chromeFor } from "../../../src/jobs/page-engine/chrome.ts";
import { scratch } from "../../media/fixtures.ts";
import { VERSION } from "./helpers.ts";

const tmp = scratch("fv-page-chrome-");
after(tmp.cleanup);

/** A home whose downloaded browser is of `build`. */
function home(build: string, mode = 0o755): string {
  const dir = join(tmp.dir, `${build}-${mode}`);
  const kept = join(dir, ".cache/hyperframes/chrome/chrome-headless-shell", `mac_arm-${build}`);
  const program = join(kept, "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
  mkdirSync(join(program, ".."), { recursive: true });
  writeFileSync(program, "");
  chmodSync(program, mode);
  return dir;
}

describe("the browser of a page version", () => {
  test("is the build it was made with", () => {
    const dir = home("158.0.8127.107");
    const found = chromeFor(VERSION, dir);
    assert.ok(typeof found === "string" && found.startsWith(dir), JSON.stringify(found));
  });

  test("is no other build, and none that cannot run", () => {
    for (const dir of [
      home("159.0.8200.1"),
      home("158.0.8127.107", 0o644),
      join(tmp.dir, "none"),
    ]) {
      const found = chromeFor(VERSION, dir);
      assert.ok(typeof found === "object", String(found));
      assert.match(
        found.why,
        /^the browser .*\(Chrome 158\.0\.8127\.107\) is not on this Mac: run `bunx hyperframes@\S+ browser ensure`/,
      );
      assert.ok(!found.why.includes(dir));
    }
  });

  test("is unknown for a version of a later framevise", () => {
    assert.deepEqual(chromeFor("9.0.0"), {
      why: "this framevise does not know pages of version 9.0.0: update framevise",
    });
  });
});
