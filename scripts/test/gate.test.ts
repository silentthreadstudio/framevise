import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filesOf } from "../gate.ts";
import { closingLines, merge, readReport, skipsOf } from "../gate-report.ts";

// Reports as each runner writes them: node 24, bun 1.5, pytest 9.
const NODE = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testsuite name="group" tests="3" skipped="3">
		<testcase name="reason &lt;x> &amp; y" classname="test" file="/repo/a.test.ts">
			<skipped type="skipped" message="because&#10;of &amp; that"/>
		</testcase>
		<testcase name="says &amp;quot;ran&amp;quot;" classname="test" file="/repo/a.test.ts"/>
		<testcase name="later" classname="test" file="/repo/a.test.ts">
			<skipped type="todo" message="soon"/>
		</testcase>
	</testsuite>
	<testcase name="bare" classname="test" file="/repo/a.test.ts">
		<skipped type="skipped" message="true"/>
	</testcase>
	<!-- tests 4 -->
</testsuites>`;

const BUN = `<testsuites name="bun test">
  <testsuite name="a.test.ts" file="a.test.ts">
    <testsuite name="group" file="a.test.ts" line="2">
      <testcase name="reason &lt;x&gt; &amp; y" classname="group" file="a.test.ts">
        <skipped />
      </testcase>
    </testsuite>
    <testcase name="alone" classname="" file="a.test.ts">
      <skipped />
    </testcase>
    <testcase name="passed" classname="" file="a.test.ts" />
  </testsuite>
</testsuites>`;

const PYTEST = `<testsuites name="pytest tests"><testsuite name="pytest">
<testcase classname="tests.test_a" name="test_one[a b]"><skipped type="pytest.skip" message="needs the group">x:1: needs</skipped></testcase>
<testcase classname="tests.test_a" name="test_two" /></testsuite></testsuites>`;

const readCases = (xml: string, root: string) => readReport(xml, root).cases;

describe("readReport", () => {
  test("reads node's suites, reasons, todos and paths from the root", () => {
    expect(readCases(NODE, "/repo")).toEqual([
      { file: "a.test.ts", name: "group > reason <x> & y", skipped: "because\nof & that" },
      { file: "a.test.ts", name: 'group > says "ran"' },
      { file: "a.test.ts", name: "group > later", skipped: "todo: soon" },
      { file: "a.test.ts", name: "bare", skipped: "" },
    ]);
  });

  test("leaves bun's file suite out of a name", () => {
    expect(readCases(BUN, "/repo").map((c) => [c.name, c.skipped])).toEqual([
      ["group > reason <x> & y", ""],
      ["alone", ""],
      ["passed", undefined],
    ]);
  });

  test("reads pytest's reason", () => {
    expect(readCases(PYTEST, "/repo")).toEqual([
      { file: "tests.test_a", name: "test_one[a b]", skipped: "needs the group" },
      { file: "tests.test_a", name: "test_two" },
    ]);
  });
});

test("merge drops a skip that the second run executed and keeps one it left out", () => {
  const first = [
    { file: "t", name: "ran later", skipped: "no group" },
    { file: "t", name: "left out", skipped: "no lab" },
  ];

  expect(merge(first, [{ file: "t", name: "ran later" }])).toEqual([
    { file: "t", name: "left out", skipped: "no lab" },
    { file: "t", name: "ran later" },
  ]);
});

describe("the closing lines", () => {
  const skips = skipsOf([
    { runner: "bun", cases: readCases(BUN, "/repo") },
    { runner: "node", cases: readCases(NODE, "/repo") },
  ]);

  test("give a bun skip node's reason for the same test, and say when there is none", () => {
    expect(skips.filter((s) => s.runner === "bun").map((s) => s.reason)).toEqual([
      "because\nof & that",
      "bun gives no reason: see the test",
    ]);
  });

  // node names the file that calls `test`: for a wrapped one, the helper.
  test("join a wrapped test's two runs by name: bun gets the reason, node the file", () => {
    const name = "suite > wrapped";

    const joined = skipsOf([
      { runner: "bun", cases: [{ file: "pkg/test/real.test.ts", name, skipped: "" }] },
      {
        runner: "node",
        cases: [{ file: "pkg/test/helpers/deadline.ts", name, skipped: "no lab" }],
      },
    ]);

    expect(joined.map((s) => [s.file, s.reason])).toEqual([
      ["pkg/test/real.test.ts", "no lab"],
      ["pkg/test/real.test.ts", "no lab"],
    ]);
  });

  test("are one tab-separated line for each thing that did not run, then the verdict", () => {
    const lines = closingLines(
      skips.slice(0, 1),
      [{ step: "test:capture", reason: "not reached: lint failed" }],
      "lint",
    );

    expect(lines).toEqual([
      "did-not-run\ttest\tbun\ta.test.ts\tgroup > reason <x> & y\tbecause of & that",
      "did-not-run\tstep\ttest:capture\t-\t-\tnot reached: lint failed",
      "gate: FAILED at lint; did not run: 1 test, 1 step",
    ]);
  });

  test("say so when everything ran", () => {
    expect(closingLines([], [])).toEqual(["gate: passed; did not run: 0 tests, 0 steps"]);
  });
});

describe("filesOf, what the speaking run runs again", () => {
  const folder = mkdtempSync(join(tmpdir(), "fv-gate-"));
  mkdirSync(join(folder, "tests"));
  writeFileSync(join(folder, "tests/test_a.py"), "");
  writeFileSync(join(folder, "tests/test_b.py"), "");
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test("is each file holding a skip, one in a class included", () => {
    const cases = [
      { file: "tests.test_a.TestX", name: "one", skipped: "why" },
      { file: "tests.test_b", name: "two" },
    ];

    expect(filesOf(cases, folder)).toEqual([join(folder, "tests/test_a.py")]);
  });

  test("is the file named by a whole module's skip", () => {
    const cases = [{ file: "", name: "tests.test_b", skipped: "why" }];

    expect(filesOf(cases, folder)).toEqual([join(folder, "tests/test_b.py")]);
  });

  test("is the whole suite when a skip cannot be placed", () => {
    expect(filesOf([{ file: "elsewhere", name: "x", skipped: "why" }], folder)).toEqual([folder]);
  });
});
