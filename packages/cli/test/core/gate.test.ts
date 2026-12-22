/** `framevise gate decide` on a gate that offers options, run as the real binary. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { connect, writeRegistry } from "@framevise/engine/client";
import { framevise, SLUG, withRig } from "./helpers.ts";

const GATE = `${SLUG}.research`;

describe("framevise gate decide with options", () => {
  test("asks for --pick, printing each option with the critic's flags, and decides nothing", () =>
    withRig(async ({ home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      const client = await connect({ home });
      await client.submit({
        film,
        step: "research",
        options: [
          { id: "a", line: "keep the rain" },
          { id: "b", line: "cut the rain" },
        ],
      });
      await client.gateOpen({ film, stage: "research" });

      const asked = await run("gate", "decide", GATE, "approve");
      assert.equal(asked.code, 2, asked.stdout);
      const body = asked.json as { message: string; options: unknown[] };
      assert.match(body.message, /--pick <option>/);
      assert.deepEqual(body.options[1], {
        id: "b",
        line: "cut the rain",
        critic: [],
        approve: `framevise gate decide ${GATE} approve --pick b`,
      });
      assert.equal((await client.status({ film })).gates[0]?.status, "pending");

      const picked = await run("gate", "decide", GATE, "approve", "--pick", "b");
      assert.equal(picked.code, 0, picked.stdout);
      // A decided gate is the engine's to refuse, with no ask for a pick.
      assert.equal((await run("gate", "decide", GATE, "approve")).code, 3);
    }));

  test("says what the critic said of each option", () =>
    withRig(async ({ home, film }) => {
      // The stage expects concepts.md; the flags are read where it expects concept.json.
      const option = (id: string, critic?: object) => ({
        ...Object.fromEntries(
          ["tension", "carrier", "grammar", "music", "technique", "medium", "bar", "limits"]
            .concat("drivenBy")
            .map((field) => [field, "x"]),
        ),
        id,
        sentence: `idea ${id}`,
        material: [],
        ...(critic ? { critic } : {}),
      });
      const flagged = { by: "author", failed: [{ question: "real", why: "nothing is filmed" }] };
      writeFileSync(
        join(film, "concept.json"),
        JSON.stringify({ options: [option("a", flagged), option("b")] }),
      );
      const stage = {
        id: "research",
        gate: "research",
        agent: "a",
        skill: "s",
        refs: [],
        expects: ["concept.json"],
        allowedJobs: [],
      };
      writeRegistry([{ dir: film, definition: { mode: "lab", stages: [stage] } }], home);
      const client = await connect({ home });
      await client.submit({
        film,
        step: "research",
        options: [
          { id: "a", line: "idea a" },
          { id: "b", line: "idea b" },
        ],
      });
      await client.gateOpen({ film, stage: "research" });

      const asked = await framevise(["gate", "decide", GATE, "approve"], film, home);
      assert.equal(asked.code, 2, asked.stdout);
      const said = (asked.json as { options: { critic: string[] }[] }).options.map((o) => o.critic);
      assert.deepEqual(said, [
        ["Flagged, real: nothing is filmed", "Judged by its author, not a separate critic."],
        ["No critic's word on this option."],
      ]);
    }));
});
