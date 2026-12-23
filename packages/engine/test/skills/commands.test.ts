/** commands.md says which steps run render, mix and assemble; `stages.ts` is what allows them. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { stageGraph } from "../../src/film/stages.ts";
import { ASSEMBLE_KIND, HYPERFRAMES_KIND, MIX_KIND } from "../../src/jobs/index.ts";

const PAGE = readFileSync(
  join(import.meta.dirname, "../../../../skills/fv-directing/references/commands.md"),
  "utf8",
);

/** The bullet of one command, with its wrapped lines joined. */
const bullet = (command: string) => {
  const from = PAGE.indexOf(`- \`{{profile.cli.name}} ${command} `);
  assert.ok(from >= 0, `no bullet for ${command}`);
  return PAGE.slice(from, PAGE.indexOf("\n- ", from + 1)).replace(/\s+/g, " ");
};

describe("the steps commands.md names for a job", () => {
  for (const [command, kind] of [
    ["render", HYPERFRAMES_KIND],
    ["mix", MIX_KIND],
    ["assemble", ASSEMBLE_KIND],
  ] as const) {
    test(`${command} names every step that allows it, and no other`, () => {
      const allowed = stageGraph()
        .stages.filter((s) => s.allowedJobs.includes(kind))
        .map((s) => s.id);
      const said = `${allowed.slice(0, -1).join(", ")} and ${allowed.at(-1)}`;
      const found = /It is allowed on the ([a-z, ]+?) steps/.exec(bullet(command))?.[1];
      assert.equal(found, said);
    });
  }
});
