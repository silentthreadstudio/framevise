/** The fact check: a number in the script or on screen needs a source, a measurement or a reason. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { checkFacts } from "../../src/research/index.ts";

const source = { url: "https://example.org", title: "A page", retrieved: "2026-12-20" };
const measurement = {
  command: "node bench.mjs",
  script: "bench.mjs",
  output: "out.txt",
  date: "2026-12-20",
  machine: "M3 Max, 36 GB, macOS 15",
};
const M1 = "research/measurements/m1";
const RESEARCH = join(import.meta.dirname, "..", "..", "src", "research", "index.ts");
const measured = (fields: object = measurement) => ({
  [`${M1}/measurement.json`]: JSON.stringify(fields),
  [`${M1}/bench.mjs`]: "run()",
  [`${M1}/out.txt`]: "41",
});
const facts = (...list: object[]) => ({ "research/facts.json": JSON.stringify(list) });
const film = (text: object) => JSON.stringify({ world: { seed: 7, text } }, null, 2);

/** Runs `fn` on a film folder holding `files`: by default a script claiming "41% faster". */
function withFiles(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "fv-facts-"));
  const all = { "film.json": film({}), "script.md": "Hook.\nIt is 41% faster.\n", ...files };
  try {
    for (const [path, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const misses = (files: Record<string, string>) => {
  let found: string[] = [];
  withFiles(files, (dir) => {
    found = checkFacts(dir).map((m) => m.message);
  });
  return found;
};
const claim = { claim: "41% faster", where: "script.md" };

describe("checkFacts on the script", () => {
  test("refuses a number with no fact, naming file and line", () => {
    withFiles({}, (dir) => {
      assert.deepEqual(checkFacts(dir), [
        {
          file: "script.md",
          line: 2,
          number: "41",
          message: 'script.md:2: "41" has no source or valid measurement',
        },
      ]);
    });
  });

  test("passes it with a source, a whole measurement or a reason it is no claim", () => {
    assert.deepEqual(misses(facts({ ...claim, source })), []);
    assert.deepEqual(misses({ ...facts({ ...claim, measurement: "m1" }), ...measured() }), []);
    assert.deepEqual(misses(facts({ ...claim, notAClaim: { reason: "a product name" } })), []);
  });

  test("a fact with nothing behind its claim covers nothing", () => {
    assert.equal(misses(facts(claim)).length, 1);
  });

  for (const field of ["output", "date"] as const) {
    test(`refuses a measurement with no ${field}`, () => {
      const { [field]: _, ...rest } = measurement;
      const [miss, ...more] = misses({
        ...facts({ ...claim, measurement: "m1" }),
        ...measured(rest),
      });
      assert.match(miss ?? "", new RegExp(`script\\.md:2: .*measurement\\.json ${field}:`));
      assert.deepEqual(more, []);
    });
  }

  test("refuses a measurement that is not there or whose files are not its own", () => {
    const using = facts({ ...claim, measurement: "m1" });
    assert.match(misses(using)[0] ?? "", /no file research\/measurements\/m1/);
    const { [`${M1}/out.txt`]: _, ...noOutput } = measured();
    assert.match(misses({ ...using, ...noOutput })[0] ?? "", /output out\.txt does not exist/);
    const escaping = measured({ ...measurement, output: "../../facts.json" });
    assert.match(misses({ ...using, ...escaping })[0] ?? "", /must be a file name/);
    withFiles({ ...using, ...noOutput }, (dir) => {
      symlinkSync(join(dir, "script.md"), join(dir, M1, "out.txt"));
      assert.match(checkFacts(dir)[0]?.message ?? "", /not a file of its own folder/);
    });
  });

  test("covers a number only where the claim still stands word for word", () => {
    const sourced = facts({ ...claim, source });
    const script = (text: string) => misses({ ...sourced, "script.md": text });
    assert.deepEqual(script("A new line.\n\nIt is 41%\n   faster."), []);
    for (const changed of ["42% faster", "141% faster", "3.41% faster", "41% fasterish"]) {
      assert.equal(script(`It is ${changed}.`).length, 1, changed);
    }
    assert.deepEqual(script("41% faster.\nOn 41 machines."), [
      'script.md:2: "41" has no source or valid measurement',
    ]);
  });

  test("names each entry of facts.json it cannot read", () => {
    const found = misses(facts({ claim: "41% faster", where: "script.md:2", source }));
    assert.match(found[0] ?? "", /^research\/facts\.json: entry 0\/where:/);
    assert.equal(found.length, 2);
    assert.match(misses({ "research/facts.json": "{}" })[0] ?? "", /must be a list/);
    assert.match(misses({ "research/facts.json": "[" })[0] ?? "", /is not JSON/);
  });
});

/** The check in its own process: a check that never returns fails here instead of hanging the run. */
function checkedApart(dir: string): unknown {
  const code = `const { checkFacts } = await import(process.env.RESEARCH);
    process.stdout.write(JSON.stringify(checkFacts(process.env.FILM)));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, RESEARCH, FILM: dir },
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(run.status, 0, `the check did not end: ${run.signal} ${run.stderr}`);
  return JSON.parse(run.stdout);
}

describe("checkFacts on a claim that starts outside the BMP", () => {
  const cases = [
    ["an emoji", "\u{1F680} 41% faster"],
    ["mathematical digits", "\u{1D7D2}\u{1D7CF}% faster"],
  ] as const;
  for (const [label, phrase] of cases) {
    test(`ends and covers its number: ${label}`, { timeout: 30_000 }, () => {
      const files = {
        "script.md": `${phrase}. ${phrase}.`,
        ...facts({ claim: phrase, where: "script.md", source }),
      };
      withFiles(files, (dir) => assert.deepEqual(checkedApart(dir), []));
    });
  }

  test("does not cut a word written outside the BMP", { timeout: 30_000 }, () => {
    const word = "\u{1D41A}\u{1D41B}";
    const files = facts({ claim: "\u{1D41B} 41", where: "script.md", source });
    withFiles({ ...files, "script.md": `${word} 41` }, (dir) => {
      assert.equal((checkedApart(dir) as unknown[]).length, 1);
    });
  });
});

describe("checkFacts on signs and decimal points", () => {
  const script = (claimed: string, text: string) =>
    misses({ ...facts({ claim: claimed, where: "script.md", source }), "script.md": text });

  test("a leading minus or point belongs to the number", () => {
    for (const [claimed, text, number] of [
      ["5", "It fell to -5.", "-5"],
      ["5", "It fell to \u22125.", "\u22125"],
      ["5", "It fell to \u20135.", "\u20135"],
      ["5", "Only .5 of it.", ".5"],
      ["5", "Only -.5 of it.", "-.5"],
      ["5 degrees", "At -5 degrees.", "-5"],
    ] as const) {
      const [miss] = script(claimed, text);
      assert.match(miss ?? "", new RegExp(`"${number.replaceAll(".", "\\.")}"`), text);
    }
    assert.deepEqual(script("-5", "It fell to -5."), []);
    assert.deepEqual(script(".5", "Only .5 of it."), []);
  });

  test("a hyphen in a range or a name is no minus", () => {
    for (const [claimed, text] of [
      ["5", "From 5-5 times."],
      ["5", "Ask GPT-5 now."],
      ["5", "Wait...5 of them."],
      ["5", "- 5 of them."],
      ["5%", "5%-5% of it."],
    ] as const) {
      assert.deepEqual(script(claimed, text), [], text);
    }
  });
});

describe("checkFacts on a measurement's two files", () => {
  const using = facts({ ...claim, measurement: "m1" });
  const why = (files: Record<string, string>) => misses({ ...using, ...files })[0] ?? "";

  test("they are two files, neither of them measurement.json", () => {
    for (const fields of [
      { script: "out.txt" },
      { script: "OUT.txt" },
      { script: "measurement.json" },
      { output: "measurement.json" },
      { script: "measurement.json", output: "measurement.json" },
    ]) {
      const found = why(measured({ ...measurement, ...fields }));
      assert.match(found, /two different files|does not exist/, JSON.stringify(fields));
    }
  });

  test("neither is empty", () => {
    for (const name of ["bench.mjs", "out.txt"]) {
      const found = why({ ...measured(), [`${M1}/${name}`]: "" });
      assert.match(found, new RegExp(`${name.replace(".", "\\.")} is empty`));
    }
  });
});

describe("checkFacts on world.text", () => {
  const files = {
    "script.md": "No numbers.",
    "film.json": film({ intro: { en: "Hi" }, stat: { en: "41% faster", es: "41% mas rapido" } }),
  };

  test("refuses an on-screen number, naming its line of film.json", () => {
    withFiles(files, (dir) => {
      const found = checkFacts(dir);
      assert.deepEqual(
        found.map((m) => [m.file, m.line]),
        [
          ["film.json", 9],
          ["film.json", 10],
        ],
      );
      assert.match(found[0]?.message ?? "", /"41" in world\.text\.stat/);
    });
  });

  test("passes it with a fact on that text, and not one on the script", () => {
    const at = { where: "world.text.stat", source };
    const both = facts({ ...at, claim: "41% faster" }, { ...at, claim: "41% mas rapido" });
    assert.deepEqual(misses({ ...files, ...both }), []);
    assert.equal(misses({ ...files, ...facts({ ...claim, source }) }).length, 2);
  });
});
