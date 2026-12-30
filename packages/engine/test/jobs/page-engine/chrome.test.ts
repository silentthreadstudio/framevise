/** Which browser draws a new page, and what a person is told where it is not there. */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { TOOLS } from "@framevise/spec";
import { buildFor, chromeFor } from "../../../src/jobs/page-engine/chrome.ts";
import { scratch } from "../../media/fixtures.ts";
import { VERSION } from "./helpers.ts";

const tmp = scratch("fv-page-chrome-");
after(tmp.cleanup);

const BUILD = "158.0.8127.107";
const IN = join("chrome-headless-shell-mac-arm64", "chrome-headless-shell");

/** Writes a browser into `folder` and gives its path. */
function put(folder: string, mode = 0o755): string {
  const program = join(folder, IN);
  mkdirSync(join(program, ".."), { recursive: true });
  writeFileSync(program, "");
  chmodSync(program, mode);
  return program;
}

/** A person's home, and an engine's, of their own; neither is this computer's. */
let homes = 0;
const two = () => {
  const dir = join(tmp.dir, String(++homes));
  return { person: join(dir, "person"), engine: join(dir, "engine") };
};
/** Where the pinned HyperFrames puts a build, and where framevise does. */
const theirs = (person: string, build: string) =>
  join(person, ".cache/hyperframes/chrome/chrome-headless-shell", `mac_arm-${build}`);
const ours = (engine: string, build: string) => join(engine, "tools/browser", build);

describe("the browser of a page version", () => {
  test("is the one framevise fetched, before the same one of HyperFrames", () => {
    const { person, engine } = two();
    const kept = put(theirs(person, BUILD));
    assert.equal(chromeFor(VERSION, person, engine), kept);
    const own = put(ours(engine, BUILD));
    assert.equal(chromeFor(VERSION, person, engine), own);
  });

  test("is no other build, and none that cannot run", () => {
    const another = two();
    put(ours(another.engine, "159.0.8200.1"));
    put(theirs(another.person, "159.0.8200.1"));
    const still = two();
    put(ours(still.engine, BUILD), 0o644);
    put(theirs(still.person, BUILD), 0o644);
    for (const { person, engine } of [another, still, two()]) {
      const found = chromeFor(VERSION, person, engine);
      assert.ok(typeof found === "object", String(found));
      assert.match(
        found.why,
        /^the browser .*\(Chrome 158\.0\.8127\.107\) is not on this computer: ask the user .*`framevise tools install browser`/,
      );
      assert.ok(!found.why.includes(person) && !found.why.includes(engine));
    }
  });

  test("is the build that framevise fetches", () => {
    const [file] = TOOLS.find(({ id }) => id === "browser")?.darwin?.fetch?.files ?? [];
    assert.equal(file?.to, buildFor(VERSION));
    assert.ok(file?.url.includes(`/${BUILD}/`));
  });

  test("is unknown for a version of a later framevise", () => {
    assert.deepEqual(chromeFor("9.0.0"), {
      why: "this framevise does not know pages of version 9.0.0: update framevise",
    });
  });
});
