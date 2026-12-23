/**
 * Every state a gate can be in, and who is told what there, through the real binary and a real
 * engine: nothing may wait for a word that never comes. The toy graph is research, then concept,
 * each closed by a gate, in film mode.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { connect, writeRegistry } from "@framevise/engine/client";
import { test } from "../spawning.ts";
import { framevise, type Rig, type Run, SLUG, toy, withRig } from "./helpers.ts";

const RESEARCH = `${SLUG}.research`;
const CONCEPT = `${SLUG}.concept`;

/** What each command answers in a state, as one line each. */
interface Told {
  wait: RegExp;
  status: RegExp;
  next: RegExp;
  hook: RegExp;
}

const PASSES = /^0 \{\}/;

/** The one sentence a step asked again is told with, wherever it is asked. */
const AGAIN =
  /research is asked again, because research\/subject\.md changed since research was submitted\. Redo what the change needs, then run framevise submit research/;

/** The same, when a submit found the change under an approval already given. */
const STALE =
  /research is asked again, because its inputs changed: research\/subject\.md\. Redo what the change needs, then run framevise submit research/;

const TABLE: Record<string, Told> = {
  "submitted, its gate not opened": {
    wait: /^2 .*no gate toy\.research/,
    status: /gates=none notes=none/,
    next: /^3 .*run framevise gate open research/,
    hook: PASSES,
  },
  "waiting on the owner": {
    wait: /^0 .*"status":"pending"/,
    status: /gates=research:pending notes=none/,
    next: /^3 .*run framevise gate wait toy\.research/,
    hook: /^2 .*framevise gate wait toy\.research --json/,
  },
  "asked again, its approval refused over a change": {
    wait: new RegExp(`^3 .*${AGAIN.source}`),
    status: new RegExp(`gates=research:pending notes=${AGAIN.source}`),
    next: new RegExp(`^0 .*"step":"research".*${AGAIN.source}`),
    hook: new RegExp(`^2 .*${AGAIN.source}`),
  },
  approved: {
    wait: /^0 .*"verdict":"approve"/,
    status: /gates=research:approve notes=none/,
    next: /^0 .*"step":"concept"/,
    hook: PASSES,
  },
  "sent back with changes": {
    wait: /^0 .*"verdict":"changes"/,
    status: /gates=research:changes notes=none/,
    next: /^0 .*"step":"research"/,
    hook: PASSES,
  },
  "waiting behind an earlier step that is asked again": {
    wait: new RegExp(`^3 .*${STALE.source}`),
    status: new RegExp(`gates=research:pending,concept:pending notes=${STALE.source}`),
    next: new RegExp(`^0 .*"step":"research".*${STALE.source}`),
    hook: new RegExp(`^2 .*${STALE.source}`),
  },
  "skipped in lab mode": {
    wait: /^3 .*skipped in lab mode.*promote/,
    status: /gates=research:skipped notes=none/,
    // Lab mode has run past it: nothing is left to do.
    next: /^0 null/,
    hook: PASSES,
  },
};

const line = (run: Run) => `${run.code} ${JSON.stringify(run.json)}`;

type Client = Awaited<ReturnType<typeof connect>>;

/** Brings the film into each state. */
const REACH: Record<string, (rig: Rig, client: Client) => Promise<unknown>> = {
  "submitted, its gate not opened": ({ film }, c) => c.submit({ film, step: "research" }),
  "waiting on the owner": async ({ film }, c) => {
    await c.submit({ film, step: "research" });
    await c.gateOpen({ film, stage: "research" });
  },
  "asked again, its approval refused over a change": async (rig, c) => {
    await REACH["waiting on the owner"]?.(rig, c);
    writeFileSync(join(rig.film, "research", "subject.md"), "another subject");
    await assert.rejects(c.gateDecide({ gate_id: RESEARCH, verdict: "approve" }));
  },
  approved: async (rig, c) => {
    await REACH["waiting on the owner"]?.(rig, c);
    await c.gateDecide({ gate_id: RESEARCH, verdict: "approve" });
  },
  "sent back with changes": async (rig, c) => {
    await REACH["waiting on the owner"]?.(rig, c);
    await c.gateDecide({ gate_id: RESEARCH, verdict: "changes", note: "n" });
  },
  "waiting behind an earlier step that is asked again": async (rig, c) => {
    const { film } = rig;
    await REACH.approved?.(rig, c);
    await c.submit({ film, step: "concept" });
    await c.gateOpen({ film, stage: "concept" });
    writeFileSync(join(film, "research", "subject.md"), "another subject");
    // A submit finds research changed and asks for it again, under the concept that waits.
    await assert.rejects(c.submit({ film, step: "concept" }));
  },
  "skipped in lab mode": async ({ home, film }, c) => {
    const { stages } = toy() as { stages: unknown[] };
    writeRegistry([{ dir: film, definition: { mode: "lab", stages } }], home);
    await c.submit({ film, step: "research" });
    await c.submit({ film, step: "concept" });
  },
};

/** The gate the state is about. */
const gateOf = (state: string) => (state.startsWith("waiting behind") ? CONCEPT : RESEARCH);

describe("who is told what in each state of a gate", () => {
  for (const [state, told] of Object.entries(TABLE)) {
    test(state, () =>
      withRig(async (rig) => {
        const { home, film } = rig;
        await REACH[state]?.(rig, await connect({ home }));
        const run = (...args: string[]) => framevise([...args, "--json"], film, home);
        assert.match(line(await run("gate", "wait", gateOf(state), "--max", "1")), told.wait);
        const status = (await run("status")).json as {
          gates: { stage: string; status: string; decision?: { verdict: string } }[];
          notes: { text: string }[];
        };
        const gates = status.gates.map((g) => `${g.stage}:${g.decision?.verdict ?? g.status}`);
        const notes = status.notes.map((n) => n.text);
        assert.match(
          `gates=${gates.join() || "none"} notes=${notes.join() || "none"}`,
          told.status,
        );
        assert.match(line(await run("next")), told.next);
        const hook = await framevise(["hook", "stop"], film, home);
        const said = hook.code === 0 ? hook.stdout : hook.stderr;
        assert.match(`${hook.code} ${said.trim()}`, told.hook);
      }),
    );
  }

  test("a wait already running ends when the approval is refused", () =>
    withRig(async (rig) => {
      const { home, film } = rig;
      const client = await connect({ home });
      await REACH["waiting on the owner"]?.(rig, client);
      const started = Date.now();
      const waiting = framevise(["gate", "wait", RESEARCH, "--json"], film, home);
      // Held well past the start of the process, so the wait is in the engine's hands.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      writeFileSync(join(film, "research", "subject.md"), "another subject");
      await assert.rejects(client.gateDecide({ gate_id: RESEARCH, verdict: "approve" }));
      const answer = await waiting;
      assert.match(line(answer), new RegExp(`^3 .*${AGAIN.source}`));
      assert.ok(Date.now() - started < 20_000, "the wait ran to its end");
      // And the step, sent again, waits on the owner as before.
      await client.submit({ film, step: "research" });
      await client.gateOpen({ film, stage: "research" });
      const again = await framevise(["gate", "wait", RESEARCH, "--max", "1"], film, home);
      assert.match(line(again), /^0 .*"status":"pending"/);
    }));
});
