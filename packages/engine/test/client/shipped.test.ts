/**
 * Where framevise finds the files it brings: from a checkout in it, and what the compiled program
 * does with its audio tools (`layOut`). The program itself is run in `../api/built.test.ts`.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { audioTools, BUILT, SHIPPED } from "../../src/client/index.ts";
import { layOut } from "../../src/client/shipped.ts";
import { runMs, test } from "../helpers/spawning.ts";

let tmp: string;
let from: string;
let to: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fv-shipped-"));
  from = join(tmp, "shipped");
  to = join(tmp, "home", "audio");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** Every file under `root`, by its path. */
function filesIn(root: string): Record<string, string> {
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).sort();
  const files = paths.filter((path) => statSync(join(root, path)).isFile());
  return Object.fromEntries(files.map((path) => [path, readFileSync(join(root, path), "utf8")]));
}

describe("a source checkout", () => {
  test("is where the shipped files lie", () => {
    assert.equal(BUILT, false);
    assert.equal(existsSync(join(SHIPPED, "steps", "skills")), true);
    assert.equal(existsSync(join(SHIPPED, "workers", "audio", "pyproject.toml")), true);
  });

  test("runs its own audio tools, and puts none into the home", () => {
    const home = join(tmp, "home");

    assert.equal(audioTools(home), join(SHIPPED, "workers", "audio"));
    assert.equal(existsSync(home), false);
  });
});

describe("layOut", () => {
  test("brings a new version's files and keeps what was installed beside them", () => {
    write(from, { "pyproject.toml": "one", "fv_audio/mix.py": "one", "fv_audio/old.py": "one" });
    layOut(from, to);
    const installed = { ".venv/lib/numpy.py": "numpy", "fv_audio/__pycache__/mix.pyc": "cache" };
    write(to, installed);
    rmSync(join(from, "fv_audio", "old.py"));
    write(from, { "fv_audio/mix.py": "two", "fv_audio/new/deep.py": "two" });

    layOut(from, to);

    assert.deepEqual(filesIn(to), { ...filesIn(from), ...installed });
  });

  test("puts back a file that was changed or lost, and leaves the others as they are", () => {
    write(from, { "a.py": "a", "b.py": "b", "c.py": "c" });
    layOut(from, to);
    const { ino } = statSync(join(to, "c.py"));
    write(to, { "a.py": "half" });
    rmSync(join(to, "b.py"));

    layOut(from, to);

    assert.deepEqual(filesIn(to), filesIn(from));
    assert.equal(statSync(join(to, "c.py")).ino, ino);
  });

  test("holds when several programs do it at the same moment", async () => {
    const files = Array.from({ length: 40 }, (_, i) => [
      `fv_audio/part${i}.py`,
      `${i}`.repeat(9000),
    ]);
    write(from, Object.fromEntries(files));
    // An earlier version's, so that each has files to replace and files to clear.
    write(to, Object.fromEntries(files.map(([path]) => [path, "old"])));
    write(to, { "fv_audio/gone1.py": "old", "fv_audio/gone2.py": "old" });
    const script = join(tmp, "start.ts");
    const module = JSON.stringify(join(import.meta.dirname, "../../src/client/shipped.ts"));
    writeFileSync(
      script,
      `import { layOut } from ${module};\nlayOut(${JSON.stringify(from)}, ${JSON.stringify(to)});\n`,
    );
    const start = () =>
      new Promise<string>((resolve) => {
        execFile(process.execPath, [script], { timeout: runMs() }, (error, _, stderr) =>
          resolve(error ? `${error.message}${stderr}` : ""),
        );
      });

    const said = await Promise.all([start(), start(), start(), start()]);

    assert.deepEqual(said, ["", "", "", ""]);
    assert.deepEqual(filesIn(to), filesIn(from));
  });
});
