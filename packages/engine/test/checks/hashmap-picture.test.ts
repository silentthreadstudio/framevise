/**
 * Local-only: AC5's picture check on the hash map film, apart from `hashmap-ac5.test.ts` so that
 * each file ends inside its time. The master of each format is held against the film assembled
 * again by the engine from the beat renders beside it (`lab.ts`), so it proves assembly too. A
 * format skips, saying why, unless its master and every beat render are there at the film's size.
 * Skips unless FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkLength, checkPicture } from "../../src/checks/renders.ts";
import { assemble } from "../../src/media/assemble.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "../media/fixtures.ts";
import { beatRender, FORMATS, hashmap, master, masters, passes, present, unfit } from "./lab.ts";

const tmp = scratch("fv-hashmap-picture-");
after(tmp.cleanup);

describe("AC5's picture on the hash map's masters (local-only)", () => {
  const h = present ? hashmap() : undefined;

  for (const format of FORMATS) {
    const beats = h?.film.beats ?? [];
    const read = beats.map((b) => ({ path: beatRender(b.id, format), format }));
    const why = unfit([...masters([format]), ...read]);
    // Only the 16:9 beats have been drawn for this: a skip of another format says so.
    const skip = why && format !== "16x9" ? `the picture comparison covers 16:9 only: ${why}` : why;
    test(`picture ${format}: the engine's assembly from the beat renders matches the master (SSIM >= 0.99)`, {
      skip,
      timeout: 450_000,
    }, async () => {
      if (!h) return;
      const own = Object.fromEntries(beats.map((b) => [b.id, { video: beatRender(b.id, format) }]));
      const out = join(tmp.dir, `picture-${format}`);
      const made = await assemble({
        film: h.film,
        renders: { [format]: own },
        cues: h.table,
        out,
      });
      assert.ok(made.cues.endsWith("cues.json"));
      const file = made.files[0]?.file ?? "";
      passes(await checkLength({ film: h.film, files: { [format]: file } }));
      passes(
        await checkPicture({ pairs: { [format]: { candidate: file, reference: master(format) } } }),
      );
    });
  }
});
