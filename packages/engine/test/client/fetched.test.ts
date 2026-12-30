/** The tools framevise fetched from their makers: where they lie and how they are found. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { withTools } from "../../src/client/index.ts";

describe("the PATH with the fetched tools", () => {
  test("finds the person's own first and ours last, whatever is there already", () => {
    const env = { PATH: "/opt/homebrew/bin:/usr/bin", LANG: "C" };
    const more = withTools(env, "/home/fv");
    const path = "/opt/homebrew/bin:/usr/bin:/home/fv/tools/ffmpeg:/home/fv/tools/uv";
    assert.deepEqual(more, { PATH: path, LANG: "C" });
    assert.equal(withTools(more, "/home/fv").PATH, path, "added once");
    assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin", "the environment given stays as it is");
  });

  test("still finds the system's programs where the environment names none", () => {
    assert.match(String(withTools({}, "/fv").PATH), /^\/usr\/bin:\/bin:.*:\/fv\/tools\/uv$/);
  });
});
