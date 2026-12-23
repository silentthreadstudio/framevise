/**
 * Local-only: stillness, blank, loudness and text size on finished films their owner approved.
 * FV_APPROVED_FILMS names a list kept outside the repository, one video file a line (`#` starts a
 * comment); the suite is skipped when it or a film is missing. Films are told by their line's
 * number, never by name or path.
 *
 * The rests and the still share must hold: the rules were loosened to agree with these films
 * (D112, D119). Every other failure is printed for the owner, not asserted. A finished file has no
 * page and no beats: text size is judged by pixels alone, so a drawing can read as a line of text
 * and no `glanceAreas` applies; black and stills the film meant cannot be declared.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe } from "node:test";
import { checkFloors } from "../../src/checks/floors.ts";
import {
  checkBlank,
  checkFreeze,
  checkLoudness,
  checkMotion,
  MAX_STILL_SHARE,
} from "../../src/checks/renders.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import { probe } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { smallFormat } from "../media/fixtures.ts";

const LIST = process.env.FV_APPROVED_FILMS ?? "";
const films =
  LIST && existsSync(LIST)
    ? readFileSync(LIST, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
    : [];
const missing = films.filter((file) => !existsSync(file)).length;
const skip =
  films.length === 0
    ? "skipped: set FV_APPROVED_FILMS to a list of the approved films' files to check them"
    : missing > 0
      ? `skipped: ${missing} of the ${films.length} films listed are not there`
      : false;

/** Prints every failure and warning, naming the film only by its number. */
function told(film: number, file: string, r: CheckReport): void {
  const hidden = (text: string) => text.replaceAll(file, `film ${film}`);
  const failed = r.findings.filter((f) => f.ok === false);
  const noted = r.findings.filter((f) => f.ok === true && f.note);
  const open = r.findings.filter((f) => f.ok === null);
  console.log(
    `film ${film} [${r.kind}]: ${failed.length} failed, ${noted.length} warned, ${open.length} not judged`,
  );
  for (const f of failed)
    console.log(`  FAIL ${f.subject.startsWith("frame") ? f.subject : ""} ${hidden(f.message)}`);
  for (const f of noted) console.log(`  warn ${hidden(f.message)}`);
}

describe("the approved films (local-only)", () => {
  if (skip) {
    test("stillness, blank, loudness and text size", { skip }, () => {});
    return;
  }
  for (const [i, file] of films.entries()) {
    const n = i + 1;
    const files = { "4x5": file };

    test(`film ${n}: no rest or still share fails`, { timeout: 540_000 }, async () => {
      const motion = await checkMotion({ files });
      const freeze = await checkFreeze({ files });
      told(n, file, motion);
      told(n, file, freeze);
      for (const r of [motion, freeze]) {
        assert.ok(r.findings.length > 0, `${r.kind} measured nothing`);
        const failed = r.findings.filter((f) => f.ok === false).length;
        assert.equal(failed, 0, `${r.kind}: a rule fails film ${n} (limit ${MAX_STILL_SHARE})`);
      }
    });

    test(`film ${n}: blank and loudness, reported`, { timeout: 540_000 }, async () => {
      const video = (await probe(file)).video;
      assert.ok(video, "no picture");
      const blank = await checkBlank({ film: { fps: video.fps as 30 }, files });
      const limits = { target: -16, maxDbtp: -2 };
      const loudness = await checkLoudness({ files: [file], limits });
      told(n, file, blank);
      told(n, file, loudness);
      assert.ok(blank.findings.length > 0 && loudness.findings.length > 0);
    });

    test(`film ${n}: text size, reported`, { timeout: 540_000 }, async () => {
      const video = (await probe(file)).video;
      assert.ok(video, "no picture");
      const film = { formats: { "4x5": smallFormat(video.w, video.h) } };
      const floors = await checkFloors({ film, files });
      told(n, file, floors);
      assert.ok(floors.findings.length > 0);
    });
  }
});
