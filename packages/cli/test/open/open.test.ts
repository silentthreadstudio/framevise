/**
 * `framevise open`, run as the real binary with `FRAMEVISE_OPEN` naming a stand-in for the system's
 * `open`: the real one is never run, and no window opens.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { connect } from "@framevise/engine/client";
import { framevise, type Rig, SLUG, withRig } from "../core/helpers.ts";

const GATE = `${SLUG}.research`;
const LINK = `framevise://gate/${GATE}`;

/** A stand-in that writes down what it was asked to open and exits with `code`. */
function standIn(root: string, code: number): { asked: () => string | undefined } {
  const program = join(root, `open-${code}`);
  const log = `${program}.log`;
  writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\nexit ${code}\n`);
  chmodSync(program, 0o755);
  process.env.FRAMEVISE_OPEN = program;
  return { asked: () => (existsSync(log) ? readFileSync(log, "utf8") : undefined) };
}

async function withGate(fn: (rig: Rig) => Promise<void>): Promise<void> {
  await withRig(async (rig) => {
    const client = await connect({ home: rig.home });
    await client.submit({ film: rig.film, step: "research" });
    await client.gateOpen({ film: rig.film, stage: "research" });
    await fn(rig);
  });
}

describe("framevise open", () => {
  let kept: string | undefined;
  before(() => {
    kept = process.env.FRAMEVISE_OPEN;
  });
  after(() => {
    if (kept === undefined) delete process.env.FRAMEVISE_OPEN;
    else process.env.FRAMEVISE_OPEN = kept;
  });

  test("hands the app the link of the waiting gate, or of the named one", () =>
    withGate(async ({ root, film, home }) => {
      const open = standIn(root, 0);
      for (const args of [[], ["film"], ["gate", GATE]]) {
        const { code, json } = await framevise(["open", ...args, "--json"], film, home);
        assert.equal(code, 0);
        assert.deepEqual(json, { gate_id: GATE, opened: "app", link: LINK });
      }
      assert.equal(open.asked(), `${LINK}\n`.repeat(3));
    }));

  test("prints the page's url when no app takes the link", () =>
    withGate(async ({ root, film, home }) => {
      const open = standIn(root, 1);
      const { code, json } = await framevise(["open", "--json"], film, home);
      assert.equal(code, 0);
      const body = json as { opened: string; url: string };
      assert.equal(body.opened, "nothing");
      assert.match(body.url, /^http:\/\/127\.0\.0\.1:\d+\/gate\/toy\.research\?token=/);
      assert.equal(open.asked(), `${LINK}\n`);
    }));

  test("prints the url when the program cannot be run", () =>
    withGate(async ({ root, film, home }) => {
      process.env.FRAMEVISE_OPEN = join(root, "no-such-program");
      const { code, json } = await framevise(["open", "--json"], film, home);
      assert.equal(code, 0);
      assert.equal((json as { opened: string }).opened, "nothing");
    }));

  test("refuses another shape, and a film with nothing waiting, without opening", () =>
    withRig(async ({ root, film, home }) => {
      const open = standIn(root, 0);
      for (const args of [["gate"], ["film", "x"], ["styleframes"]]) {
        assert.equal((await framevise(["open", ...args], film, home)).code, 2, args.join(" "));
      }
      assert.equal((await framevise(["open"], film, home)).code, 3);
      assert.equal((await framevise(["open", "gate", GATE], film, home)).code, 2);
      assert.equal(open.asked(), undefined);
    }));
});
