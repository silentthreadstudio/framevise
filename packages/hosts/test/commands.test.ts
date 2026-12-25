import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { type FileWrite, generate, plan } from "../src/index.ts";
import { HOSTS, profiles, source } from "./helpers.ts";

const CLI = join(import.meta.dirname, "../../cli/src/main.ts");

/**
 * The names the CLI offers after `path`, read from its own usage error, so this is its command
 * table with no import across packages. The unknown flag keeps a plain command from running, and
 * such a command offers no names.
 */
function offered(...path: string[]): string[] {
  const run = spawnSync(process.execPath, [CLI, ...path, "--fv-probe", "--json"], {
    encoding: "utf8",
    cwd: tmpdir(),
  });
  const list = /framevise (?:[a-z-]+ )?<([a-z|-]+)> …/.exec(run.stdout)?.[1];
  return list?.split("|") ?? [];
}

const COMMANDS = offered();
const SUBCOMMANDS = new Map<string, string[]>();
const subcommandsOf = (name: string) => {
  const known = SUBCOMMANDS.get(name) ?? offered(name);
  SUBCOMMANDS.set(name, known);
  return known;
};

/** A blank line, or the start of a list item, table row or heading: no code span crosses one. */
const BLOCK = /\n[ \t]*\n|\n(?=[ \t]*(?:[-*+] |\d+\. |\||#))/;

/** Fenced blocks and inline code spans: where a text names a command rather than the product. */
function code(text: string): string[] {
  const fence = /^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```/gm;
  const fenced = [...text.matchAll(fence)].map((m) => m[1] ?? "");
  const spans = text
    .replace(fence, "")
    .split(BLOCK)
    .flatMap((block) => [...block.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ""));
  return [...fenced, ...spans];
}

/** The `framevise <command>` names in the planned files that the CLI does not have. */
function unknownCommands(writes: FileWrite[]): string[] {
  const unknown = new Set<string>();
  for (const w of writes) {
    if (w.kind !== "file") continue;
    for (const piece of code(w.content)) {
      for (const m of piece.matchAll(/\bframevise[ \t]+([a-z][\w-]*)(?:[ \t]+([a-z][\w-]*))?/g)) {
        const [, name = "", sub] = m;
        if (!COMMANDS.includes(name)) unknown.add(`${w.path}: framevise ${name}`);
        else if (sub && subcommandsOf(name).length > 0 && !subcommandsOf(name).includes(sub)) {
          unknown.add(`${w.path}: framevise ${name} ${sub}`);
        }
      }
    }
  }
  return [...unknown];
}

describe("the commands the generated files name", () => {
  test("the CLI table is read", () => {
    assert.ok(COMMANDS.includes("next") && COMMANDS.includes("submit"), `${COMMANDS}`);
    assert.ok(subcommandsOf("gate").includes("open"), `${subcommandsOf("gate")}`);
    assert.deepEqual(subcommandsOf("next"), []);
  });

  for (const host of HOSTS) {
    test(`every command named for ${host} is in the CLI table`, () => {
      assert.deepEqual(unknownCommands(generate(host, profiles.plain)), []);
    });
  }

  test("the command reference has every step's row, with what is run in it", () => {
    const reference = generate("claude", profiles.plain).find(
      (w) => w.kind === "file" && w.path.endsWith("fv-directing/references/commands.md"),
    );
    assert.ok(reference?.kind === "file");
    const rows = new Map(
      [...reference.content.matchAll(/^\| `([a-z]+)` \| (.+) \|$/gm)].map((m) => [m[1], m[2]]),
    );
    const steps = {
      research: ["submit research"],
      concept: ["render sketches/<id>", "submit concept --option", "gate open concept"],
      script: ["cues build", "render all", "mix", "assemble", "submit script", "gate open script"],
      styleframes: ["render styleframes", "submit styleframes --option", "gate open styleframes"],
      look: ["submit look"],
      beat: ["render <scene>", "mix", "assemble", "submit beat", "gate open beat"],
      build: ["render <scene>", "submit build"],
      assemble: ["render all", "mix", "assemble", "submit assemble"],
      critique: ["check all", "submit critique"],
      film: ["render all", "mix", "assemble", "check all", "submit film", "gate open film"],
    };
    for (const [step, commands] of Object.entries(steps)) {
      for (const command of commands) {
        assert.ok(rows.get(step)?.includes(`\`${command}`), `${step}: ${command}`);
      }
    }
  });

  test("a skill naming a missing command or subcommand is caught, inline or fenced", () => {
    const skill = `---
name: fv-test
description: A test skill.
metadata:
  version: 1.0.0
---

A framevise film is not a command. Run \`{{profile.cli.name}} frobnicate all\`, then:

\`\`\`
{{profile.cli.name}} gate shut g1
{{profile.cli.name}} gate open look
\`\`\`
`;
    const writes = plan("claude", profiles.plain, source({ "skills/fv-test/SKILL.md": skill }));
    const path = ".claude/skills/fv-test/SKILL.md";
    assert.deepEqual(unknownCommands(writes).sort(), [
      `${path}: framevise frobnicate`,
      `${path}: framevise gate shut`,
    ]);
  });

  test("an unpaired backtick hides no command in a later block", () => {
    const skill = `---
name: fv-test
description: A test skill.
metadata:
  version: 1.0.0
---

A lone \` tick.

Then \`{{profile.cli.name}} frobnicate\`.

- another lone \` tick
- then \`{{profile.cli.name}} defragment\`, and a span that wraps: \`{{profile.cli.name}} transmogrify
  --all\`
`;
    const writes = plan("claude", profiles.plain, source({ "skills/fv-test/SKILL.md": skill }));
    const path = ".claude/skills/fv-test/SKILL.md";
    assert.deepEqual(unknownCommands(writes).sort(), [
      `${path}: framevise defragment`,
      `${path}: framevise frobnicate`,
      `${path}: framevise transmogrify`,
    ]);
  });
});
