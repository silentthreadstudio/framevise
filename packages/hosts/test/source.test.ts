import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { readSource } from "../src/index.ts";

/** A temp source root holding the given files, a loop template and a plugin, removed after `fn`. */
function withRoot(files: Record<string, string | Uint8Array>, fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "fv-source-"));
  try {
    for (const [path, content] of Object.entries({ ...BESIDE, ...files })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const SKILL = "skills/fv-x/SKILL.md";
/** What a source has beside its agents and skills. */
const BESIDE = { "fv-loop.md.hbs": "loop\n", "opencode/fv-plugin.js": "plugin\n" };

describe("readSource", () => {
  test("reads agents and skills as text, in path order, skipping dot files", () => {
    withRoot(
      {
        "agents/fv-a.md": "a",
        [SKILL]: "Café, 映画\n",
        "skills/fv-x/.DS_Store": "x",
      },
      (root) => {
        assert.deepEqual(readSource(root), {
          files: [
            { path: "agents/fv-a.md", content: "a" },
            { path: SKILL, content: "Café, 映画\n" },
          ],
          loopTemplate: "loop\n",
          plugin: "plugin\n",
        });
      },
    );
  });

  test("refuses a binary file under a skill instead of corrupting it", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    withRoot({ [SKILL]: "s", "skills/fv-x/assets/logo.png": png }, (root) => {
      assert.throws(
        () => readSource(root),
        /skills\/fv-x\/assets\/logo\.png: binary or non-UTF-8 files are not supported/,
      );
    });
  });

  test("refuses a file that is valid UTF-8 but holds a NUL byte", () => {
    withRoot({ [SKILL]: "s", "skills/fv-x/assets/font.bin": "abc\0def" }, (root) => {
      assert.throws(() => readSource(root), /font\.bin: binary or non-UTF-8/);
    });
  });

  test("refuses a file in another encoding", () => {
    const latin1 = new Uint8Array([0x43, 0x61, 0x66, 0xe9]); // "Café" in Latin-1
    withRoot({ [SKILL]: "s", "skills/fv-x/references/old.md": latin1 }, (root) => {
      assert.throws(() => readSource(root), /old\.md: binary or non-UTF-8/);
    });
  });
});
