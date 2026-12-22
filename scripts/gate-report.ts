/**
 * What the gate reads from each runner's JUnit report (bun, node, pytest), and the lines it ends with.
 */

export interface Case {
  /** The test file: from the repo root for bun and node, pytest's dotted `classname` for pytest. */
  file: string;
  /** The test's name under its suites, joined with " > ". */
  name: string;
  /** Why it did not run; undefined when it ran. Empty when the runner gives no reason. */
  skipped?: string;
}

export interface Skip {
  runner: string;
  file: string;
  name: string;
  reason: string;
}

export interface StepNotRun {
  step: string;
  reason: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (all, code: string) => {
    if (code.startsWith("#x")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith("#")) return String.fromCodePoint(Number(code.slice(1)));
    return ENTITIES[code] ?? all;
  });

/** A tag with its attributes: a value may hold a raw `>`, which node writes unescaped. */
const TAG =
  /<!-- ('only' and 'runOnly' require)|<(\/?)(testsuite|testcase|skipped)\b((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;

function attributes(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const m of text.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    // node writes a quote as `&amp;quot;`, so one decoding leaves `&quot;`.
    if (m[1]) found[m[1]] = decode(m[2] ?? "").replaceAll("&quot;", '"');
  }
  return found;
}

export interface Report {
  /** Every test case, in the report's order. */
  cases: Case[];
  /** `<file>: <name>` of each test or suite node was told to run `only`. */
  focused: string[];
}

export function readReport(xml: string, root: string): Report {
  const cases: Case[] = [];
  const focused: string[] = [];
  // What node's note on an `only` is about: it follows the test or suite.
  let last = { file: "", name: "" };
  const suites: { name: string; file: string | undefined }[] = [];
  let open: Case | undefined;
  for (const m of xml.matchAll(TAG)) {
    const [, only, closing, tag, text = "", selfClosed] = m;
    if (only) {
      focused.push(`${last.file}: ${last.name}`);
      continue;
    }
    const at = attributes(text);
    if (tag === "testsuite") {
      if (closing) {
        const names = suites.map((s) => s.name);
        last = { file: last.file, name: names.join(" > ") };
        suites.pop();
      } else if (!selfClosed) suites.push({ name: at.name ?? "", file: at.file });
    } else if (tag === "testcase") {
      if (closing) {
        open = undefined;
        continue;
      }
      // bun's outermost suite is the file itself.
      // pytest names the file in `classname`, and its one suite is no part of a test's name.
      const path = at.file ? suites.filter((s) => s.name !== s.file).map((s) => s.name) : [];
      const file = at.file ?? at.classname ?? "";
      const found: Case = {
        file: file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file,
        name: [...path, at.name ?? ""].join(" > "),
      };
      cases.push(found);
      last = found;
      open = selfClosed ? undefined : found;
    } else if (open && !closing) {
      // node writes `true` for a skip with no reason, bun `TODO` for a todo.
      const why = at.message ?? "";
      open.skipped = why === "true" ? "" : at.type === "todo" ? `todo: ${why}` : why;
    }
  }
  return { cases, focused };
}

const key = (c: { file: string; name: string }) => `${c.file}\n${c.name}`;

/**
 * The cases no run of one runner executed: a later run's verdict replaces an earlier one's for the same
 * test, and a test the later run left out keeps the earlier one.
 */
export function merge(earlier: Case[], later: Case[]): Case[] {
  const again = new Set(later.map(key));
  return [...earlier.filter((c) => !again.has(key(c))), ...later];
}

/** The one value `of` gives for the cases with this name, if they agree on one. */
function agreed(cases: Case[], name: string, of: (c: Case) => string): string | undefined {
  const found = new Set(cases.filter((c) => c.name === name).map(of));
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * The skipped tests of every runner, each runner filling in what the other lacks for the same test:
 * bun reports no reason, so its skip takes node's; node names the file that calls `test`, which for a
 * wrapped `test` is the helper, so its skip takes bun's file.
 */
export function skipsOf(runs: { runner: string; cases: Case[] }[]): Skip[] {
  const skippedBy = (name: string) =>
    runs
      .filter((r) => r.runner === name)
      .flatMap((r) => r.cases.filter((c) => c.skipped !== undefined));
  const [bun, node] = [skippedBy("bun"), skippedBy("node")];
  const exact = new Map(node.map((c) => [key(c), c.skipped]));
  return runs.flatMap(({ runner, cases }) =>
    cases.flatMap((c) => {
      if (c.skipped === undefined) return [];
      let { file, skipped: reason } = c;
      if (runner === "bun")
        reason ||= exact.get(key(c)) || agreed(node, c.name, (n) => n.skipped ?? "") || "";
      if (runner === "node" && file.includes("/helpers/"))
        file = agreed(bun, c.name, (b) => b.file) ?? file;
      return [
        { runner, file, name: c.name, reason: reason || `${runner} gives no reason: see the test` },
      ];
    }),
  );
}

const field = (text: string) => text.replace(/[\t\r\n]+/g, " ");

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/**
 * The gate's last lines. Each thing that did not run is one line of six tab-separated fields:
 * `did-not-run`, then `test`, the runner, the file, the name and the reason, or `step`, the step, `-`,
 * `-` and the reason. The verdict follows.
 */
export function closingLines(skips: Skip[], steps: StepNotRun[], failed?: string): string[] {
  const line = (...fields: string[]) => ["did-not-run", ...fields.map(field)].join("\t");
  return [
    ...skips.map((s) => line("test", s.runner, s.file, s.name, s.reason)),
    ...steps.map((s) => line("step", s.step, "-", "-", s.reason)),
    `gate: ${failed ? `FAILED at ${failed}` : "passed"}; did not run: ${count(skips.length, "test")}, ${count(steps.length, "step")}`,
  ];
}
