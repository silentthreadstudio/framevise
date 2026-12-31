/**
 * Edge cases against plan() and reconcile(), first written as the verifier's probes (T8 round 3).
 * Each test name states the bar.
 */
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: literal Claude variables are the inputs under test
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InstalledHost } from "@framevise/spec";
import {
  canonicalJson,
  type FileEntry,
  type FileWrite,
  type MergeEntry,
  plan,
  readSource,
  reconcile,
  sha256,
} from "../src/index.ts";
import { agentMd, agentSource, HOSTS, profiles, STEPS, source } from "./helpers.ts";

const both = (fn: (host: (typeof HOSTS)[number]) => void) => {
  for (const host of HOSTS) fn(host);
};

const isFile = (w: FileWrite): w is FileEntry => w.kind === "file";
const isMerge = (w: FileWrite): w is MergeEntry => w.kind === "merge";

test("a source path climbing out with .. never reaches the plan", () => {
  const src = source({ "skills/fv-test/../../../../etc/evil.md": "x" });
  both((h) => assert.throws(() => plan(h, profiles.plain, src)));
});

test("a ${CLAUDE_ variable in agent frontmatter fails", () => {
  const src = source({
    "agents/fv-a.md": agentMd(["name: fv-a", "description: uses ${CLAUDE_PLUGIN_ROOT}/x"]),
    "agents/fv-a.fv.yaml": "version: 1.0.0\n",
  });
  both((h) => assert.throws(() => plan(h, profiles.plain, src), /CLAUDE_/));
});

test("a ${CLAUDE_ variable in a skill description or a non-markdown skill file fails", () => {
  const skill =
    "---\nname: fv-test\ndescription: see ${CLAUDE_SKILL_DIR}\nmetadata:\n  version: 1.0.0\n---\nB\n";
  const inDescription = source({ "skills/fv-test/SKILL.md": skill });
  const inScript = source({ "skills/fv-test/scripts/run.sh": "cd ${CLAUDE_SKILL_DIR}\n" });
  both((h) => assert.throws(() => plan(h, profiles.plain, inDescription), /CLAUDE_/));
  both((h) => assert.throws(() => plan(h, profiles.plain, inScript), /CLAUDE_/));
});

test("a ${CLAUDE_ variable in the loop template fails", () => {
  const src = readSource(STEPS);
  const bad = { ...src, loopTemplate: `${src.loopTemplate}\nSee \${CLAUDE_PROJECT_DIR}.\n` };
  both((h) => assert.throws(() => plan(h, profiles.plain, bad), /CLAUDE_/));
});

test("a profile model cannot inject frontmatter keys into the Claude agent", () => {
  const out = plan(
    "claude",
    { ...profiles.plain, model: "sonnet\ntools: [Bash]" },
    readSource(STEPS),
  );
  const agent = out.filter(isFile).find((w) => w.path === ".claude/agents/fv-director.md");
  assert.ok(agent);
  assert.ok(!/^tools:/m.test(agent.content), agent.content.slice(0, 600));
});

test("a ${CLAUDE_ variable in the profile model fails", () => {
  both((h) =>
    assert.throws(() => plan(h, { ...profiles.plain, model: "a/${CLAUDE_X}" }, readSource(STEPS))),
  );
});

test("an unknown profile key, a missing answer or another CLI name is refused", () => {
  const { permissions: _p, ...noPermissions } = profiles.plain;
  const { scope: _s, ...noScope } = profiles.plain;
  const { stopHook: _h, ...noStopHook } = profiles.plain;
  const bad = [
    { ...profiles.plain, extra: 1 },
    noStopHook,
    { ...profiles.plain, cli: { name: "fv", fvLinked: true } },
    noPermissions,
    noScope,
    { ...profiles.plain, scope: "global" },
  ];
  for (const profile of bad) {
    both((h) => assert.throws(() => plan(h, profile as never, readSource(STEPS))));
  }
});

test("template tags reaching the prototype or a non-string fail", () => {
  const tags = [
    "profile.__proto__",
    "profile.constructor",
    "profile.cli",
    "profile.cli.fvLinked",
    "profile.toString",
    "cli.name",
    "#if profile.stopHook",
  ];
  for (const tag of tags) {
    const src = agentSource([], "version: 1.0.0\n", `{{${tag}}}\n`);
    both((h) => assert.throws(() => plan(h, profiles.plain, src), Error, tag));
  }
});

test("shuffled source order gives the identical plan", () => {
  const src = readSource(STEPS);
  const reversed = { ...src, files: [...src.files].reverse() };
  both((h) =>
    assert.deepEqual(plan(h, profiles.linkedHook, reversed), plan(h, profiles.linkedHook, src)),
  );
});

test("plan does not mutate its source argument", () => {
  const src = readSource(STEPS);
  const before = JSON.stringify(src);
  both((h) => plan(h, profiles.linkedHook, src));
  assert.equal(JSON.stringify(src), before);
});

test("a CRLF source fails loudly rather than shipping garbage", () => {
  const crlf = agentMd(["name: fv-a", "description: d"]).replace(/\n/g, "\r\n");
  const src = source({ "agents/fv-a.md": crlf, "agents/fv-a.fv.yaml": "version: 1.0.0\n" });
  both((h) => assert.throws(() => plan(h, profiles.plain, src)));
});

test("an agent body holding a --- line is not mistaken for the end of the frontmatter", () => {
  const src = agentSource(["color: blue"], "version: 1.0.0\n", "Intro\n\n---\n\nAfter rule.\n");
  const out = plan("opencode", profiles.plain, src);
  const agent = out.filter(isFile).find((w) => w.path === ".opencode/agents/fv-a.md");
  assert.ok(agent?.content.includes("After rule."));
});

test("the Stop hook follows stopHook and the fv alias follows fvLinked, independently", () => {
  for (const fvLinked of [false, true]) {
    for (const stopHook of [false, true]) {
      const profile = {
        ...profiles.plain,
        cli: { name: "framevise" as const, fvLinked },
        stopHook,
      };
      const claude = JSON.stringify(plan("claude", profile, readSource(STEPS)));
      const opencode = JSON.stringify(plan("opencode", profile, readSource(STEPS)));
      const hasStop = (text: string) => text.includes("hook stop");
      const hasFv = (text: string) => /\bfv[ :]\*/.test(text);
      const label = `fvLinked=${fvLinked} stopHook=${stopHook}`;
      assert.equal(hasStop(claude), stopHook, `claude ${label}`);
      assert.equal(/hook stop|\/hooks/.test(opencode), false, `opencode ${label}`);
      assert.equal(hasFv(claude), fvLinked, `claude ${label}`);
      assert.equal(hasFv(opencode), fvLinked, `opencode ${label}`);
    }
  }
});

test("uninstall removes every recorded file and entry, and keeps an edited file as orphan-edited", () => {
  const planned = plan("claude", profiles.linkedHook, readSource(STEPS));
  const files = planned.filter(isFile);
  const record: InstalledHost = {
    version: "2.1.353",
    files: files.map((f) => ({
      path: f.path,
      sha256: sha256(f.content),
      asset: f.asset,
      version: f.version,
    })),
    merged: planned.filter(isMerge).map((m, i) => ({
      file: m.file,
      pointer: `${m.pointer}/${i}`,
      sha256: sha256(canonicalJson(m.value)),
    })),
  };
  const disk = (path: string) =>
    path.endsWith("SKILL.md") ? "edited" : files.find((f) => f.path === path)?.content;
  const actions = reconcile(record, [], disk);
  const count = (type: string) => actions.filter((a) => a.type === type).length;
  const skills = new Set(
    readSource(STEPS).files.flatMap((f) => /^skills\/([^/]+)\//.exec(f.path)?.[1] ?? []),
  ).size;
  assert.ok(skills > 0);
  assert.equal(count("delete"), files.length - skills);
  assert.equal(count("orphan-edited"), skills);
  assert.equal(count("unmerge"), record.merged.length);
});

test("a recorded merge in another file is not kept by a planned merge with the same value", () => {
  const value = "Bash(framevise:*)";
  const record: InstalledHost = {
    version: "2.1.353",
    files: [],
    merged: [
      {
        file: ".claude/settings.local.json",
        pointer: "/permissions/allow/0",
        sha256: sha256(canonicalJson(value)),
      },
    ],
  };
  const planned: MergeEntry[] = [
    { kind: "merge", file: ".claude/settings.json", pointer: "/permissions/allow", value },
  ];
  const actions = reconcile(record, planned, () => undefined);
  assert.deepEqual(actions.map((a) => a.type).sort(), ["merge", "unmerge"]);
});
