/** Which script `framevise python` runs: one of the video or of an installed skill, and no other. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { scriptOf } from "../../src/commands/python/index.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-python-")));
after(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), "{}");
  return join(root, path);
};

test("a script of the video or of a skill is found, and one from elsewhere refused", () => {
  const film = dirname(put("lio/film.json"));
  const own = put("lio/tests/tone.py");
  const mix = put(".claude/skills/fv-sound/scripts/mix.py");
  const stranger = put("elsewhere.py");
  symlinkSync(stranger, join(film, "linked.py"));
  assert.equal(scriptOf("tests/tone.py", film, [mix]), own);
  assert.equal(scriptOf("lio/tests/tone.py", root, [mix]), own);
  assert.equal(scriptOf("scripts/mix.py", film, [mix]), mix);
  assert.equal(scriptOf(mix, film, [mix]), mix);
  assert.throws(
    () => scriptOf("../elsewhere.py", film, [mix]),
    /no video and in no installed skill/,
  );
  assert.throws(() => scriptOf("linked.py", film, [mix]), /no video and in no installed skill/);
  assert.throws(() => scriptOf("none.py", film, [mix]), /no script none\.py here.*bring mix\.py/);
});
