/** What is said to the real browser and back, at every length a message is written in another way. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { launch } from "../../../src/jobs/page-engine/chrome.ts";
import { connect } from "../../../src/jobs/page-engine/protocol.ts";
import { localExec } from "../../../src/media/exec.ts";
import { test } from "../../helpers/deadline.ts";
import { scratch } from "../../media/fixtures.ts";
import { CHROME, onGpu, real, SIZE } from "./helpers.ts";

const tmp = scratch("fv-page-protocol-");
after(tmp.cleanup);

test("a message of any length comes over whole, both ways", real, (t) =>
  onGpu(t, async () => {
    const profile = mkdtempSync(join(tmp.dir, "profile-"));
    // It is asked for nothing, so the gate it is given need not be there.
    const browser = launch({ chrome: CHROME, profile, gate: 9, ...SIZE, films: false }, localExec);
    try {
      const ended = new AbortController();
      void browser.exited.then(() => ended.abort());
      let lost = false;
      const { send } = await connect(
        profile,
        ended.signal,
        () => {},
        () => {
          lost = true;
        },
      );
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const echo = async (text: string) => {
        const asked = { expression: JSON.stringify(text), returnByValue: true };
        return (await send("Runtime.evaluate", asked, sessionId)).result.value;
      };
      // What is around the text adds some tens of bytes, so each border is crossed on the way.
      for (const border of [126, 65_536]) {
        for (let length = Math.max(0, border - 250); length <= border; length++) {
          if (border > 126 && length % 5) continue;
          const text = "x".repeat(length);
          assert.ok((await echo(text)) === text, `${length} letters`);
        }
      }
      const long = "é".repeat(5_000_000);
      assert.ok((await echo(long)) === long, "10 MB");
      assert.equal(lost, false);
    } finally {
      await browser.stop();
    }
  }),
);
