/**
 * Which approvals stand through a redo (D66) and what a change under an approval does. The graph has
 * the ids of every approval there is, as a film has whose look was approved before its stills; each
 * step's inputs are named values here, not files.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { openProcess, type Process, RefusalError } from "../../src/process/index.ts";
import { APPROVAL_INPUTS, recordedInputs } from "../../src/process/inputs.ts";
import { FILM, type Rig, withFilm } from "./toy.ts";

const ORDER = ["research", "concept", "script", "look", "styleframes", "beat", "film", "package"];
const stages = ORDER.map((id) => ({
  id,
  agent: "a",
  skill: id,
  refs: [],
  expects: [],
  allowedJobs: ["script", "beat", "film"].includes(id) ? ["render"] : [],
  ...(id === "package" ? {} : { gate: id }),
}));

/** What the files hold, by a short name; `OF` says which of them each approval rests on. */
const OF: Record<string, string[]> = {
  research: ["idea", "facts"],
  concept: ["facts", "concept"],
  script: ["concept", "take"],
  look: ["concept", "style"],
  styleframes: ["style", "stills"],
  beat: ["style", "stills", "clip"],
  film: ["style", "video"],
};

interface Film {
  rig: Rig;
  files: Record<string, string>;
  p: Process;
  /** Submits, opens and approves every step from the current one up to and with `last`. */
  through(last: string): void;
  decide(step: string, verdict: "approve" | "changes"): void;
  redo(step: string, change?: () => void): void;
  state(step: string): string;
  records(step: string): { what: string; reason?: string }[];
}

/** The order films were made with before the grey film came first: the voice after the look. */
const OLD_ORDER = [
  "research",
  "concept",
  "look",
  "styleframes",
  "script",
  "beat",
  "film",
  "package",
];

async function withRedo(fn: (f: Film) => void, hashes = true, order: readonly string[] = ORDER) {
  await withFilm((rig) => {
    const files: Record<string, string> = {};
    const p = openProcess({
      journal: rig.journal,
      film: FILM,
      dir: rig.dir,
      definition: { mode: "film", stages: order.map((id) => stages[ORDER.indexOf(id)]) },
      ...(hashes
        ? {
            inputsNow: (step: string) =>
              Object.fromEntries((OF[step] ?? []).map((n) => [n, files[n] ?? "1"])),
          }
        : {}),
    });
    const gate = (step: string) => `${FILM}.${step}`;
    const film: Film = {
      rig,
      files,
      p,
      decide: (step, verdict) => {
        p.decide(gate(step), verdict);
      },
      through: (last) => {
        for (;;) {
          const state = order.find((s) => s !== "package" && film.state(s) !== "approve");
          if (!state || order.indexOf(state) > order.indexOf(last)) return;
          if (film.state(state) !== "pending") {
            p.submit(state);
            p.openGate(state);
          }
          film.decide(state, "approve");
        }
      },
      redo: (step, change) => {
        film.decide(step, "changes");
        change?.();
        p.submit(step);
        p.openGate(step);
        film.decide(step, "approve");
      },
      state: (step) => {
        const g = rig.journal.gates(FILM).find((x) => x.gate_id === gate(step));
        return !g ? "unopened" : g.status === "decided" ? g.decision.verdict : g.status;
      },
      records: (step) =>
        rig.journal
          .approvals(FILM)
          .flatMap(({ record }) => (record.gate_id === gate(step) ? [record] : [])),
    };
    fn(film);
  });
}

/** Sends `step`'s gate back while it is approved: only a pending gate may be decided. */
function reopen(f: Film, step: string) {
  f.rig.journal.appendGate(FILM, { gate_id: `${FILM}.${step}`, stage: step, status: "pending" });
}

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof RefusalError, String(e));
    return e.body;
  }
  assert.fail("not refused");
};

test("the table of inputs is the one these films are built on", () => {
  assert.deepEqual(Object.keys(APPROVAL_INPUTS), Object.keys(OF));
});

describe("approving a redo", () => {
  test("records each approval's inputs", () =>
    withRedo((f) => {
      f.through("concept");
      assert.deepEqual(recordedInputs(f.rig.journal, FILM, `${FILM}.concept`), {
        facts: "1",
        concept: "1",
      });
    }));

  test("keeps every later approval whose inputs did not change, and says why", () =>
    withRedo((f) => {
      f.through("film");
      reopen(f, "look");
      f.redo("look");
      for (const step of ["styleframes", "beat", "film"]) {
        assert.equal(f.state(step), "approve", step);
        const last = f.records(step).at(-1);
        assert.equal(last?.what, "kept", step);
        assert.match(last?.reason ?? "", /unchanged/);
      }
    }));

  test("a new look leaves the grey film decided and brings back what is made from it", () =>
    withRedo((f) => {
      f.through("film");
      reopen(f, "look");
      f.redo("look", () => {
        f.files.style = "2";
      });
      assert.equal(f.state("script"), "approve");
      for (const step of ["styleframes", "beat", "film"]) {
        assert.equal(f.state(step), "pending", step);
      }
      assert.match(f.records("styleframes").at(-1)?.reason ?? "", /style/);
    }));

  test("a new look in the old order leaves the voice approval decided", () =>
    withRedo(
      (f) => {
        f.through("script");
        reopen(f, "look");
        f.redo("look", () => {
          f.files.style = "2";
        });
        assert.equal(f.state("styleframes"), "pending");
        assert.equal(f.state("script"), "approve");
        assert.equal(f.records("script").at(-1)?.what, "kept");
      },
      true,
      OLD_ORDER,
    ));

  test("a new concept brings everything after it back", () =>
    withRedo((f) => {
      f.through("film");
      reopen(f, "concept");
      f.redo("concept", () => {
        f.files.concept = "2";
      });
      for (const step of ["script", "look", "styleframes", "beat", "film"]) {
        assert.equal(f.state(step), "pending", step);
      }
      assert.equal(f.state("research"), "approve");
    }));

  test("an approval that comes back asks its step again before it can be approved", () =>
    withRedo((f) => {
      f.through("film");
      reopen(f, "look");
      f.redo("look", () => {
        f.files.style = "2";
      });
      assert.equal(f.p.next()?.step, "styleframes");
      assert.equal(f.p.awaitsSubmission(`${FILM}.styleframes`), true);
      assert.match(refusal(() => f.decide("styleframes", "approve")).hint ?? "", /submit/);
      f.p.submit("styleframes");
      assert.equal(f.p.awaitsSubmission(`${FILM}.styleframes`), false);
      f.decide("styleframes", "approve");
      assert.equal(f.p.next()?.step, "beat");
      f.p.checkJob("render");
    }));

  test("asks an approval that recorded no hashes for its step again", () =>
    withRedo((f) => {
      f.through("film");
      // The same film under an engine that records hashes.
      const now = openProcess({
        journal: f.rig.journal,
        film: FILM,
        dir: f.rig.dir,
        definition: { mode: "film", stages },
        inputsNow: (step) => Object.fromEntries((OF[step] ?? []).map((n) => [n, "1"])),
      });
      reopen(f, "look");
      now.decide(`${FILM}.look`, "changes");
      now.submit("look");
      now.openGate("look");
      now.decide(`${FILM}.look`, "approve");
      assert.equal(now.next()?.step, "styleframes");
      assert.equal(now.awaitsSubmission(`${FILM}.film`), true);
    }, false));

  test("reopens an approval that recorded no hashes, and says so", () =>
    withRedo((f) => {
      f.through("film");
      reopen(f, "look");
      f.redo("look");
      assert.equal(f.state("film"), "pending");
      assert.match(f.records("film").at(-1)?.reason ?? "", /no hashes were recorded/);
    }, false));
});

describe("an approval of work submitted before a change", () => {
  test("is refused, names the change and asks for the step again", () =>
    withRedo((f) => {
      f.through("look");
      f.p.submit("styleframes");
      f.p.openGate("styleframes");
      f.files.style = "2";
      const body = refusal(() => f.decide("styleframes", "approve"));
      assert.equal(body.error, "out_of_order");
      assert.match(body.message ?? "", /style changed since styleframes was submitted/);
      assert.match(body.hint ?? "", /framevise submit styleframes$/);
      assert.equal(f.p.next()?.step, "styleframes");
      assert.equal(f.state("styleframes"), "pending");
      assert.equal(recordedInputs(f.rig.journal, FILM, `${FILM}.styleframes`), undefined);
      // The look was made before the change too.
      assert.match(refusal(() => f.p.submit("styleframes")).message ?? "", /submit look/);
    }));

  test("records what was submitted", () =>
    withRedo((f) => {
      f.through("concept");
      f.p.submit("script");
      f.p.openGate("script");
      f.files.take = "2";
      f.files.take = "1";
      f.decide("script", "approve");
      assert.deepEqual(recordedInputs(f.rig.journal, FILM, `${FILM}.script`), {
        concept: "1",
        take: "1",
      });
    }));
});

describe("a submit after an approval's inputs changed", () => {
  test("is refused, names them, and opens that approval again", () =>
    withRedo((f) => {
      f.through("styleframes");
      f.files.take = "2";
      const body = refusal(() => f.p.submit("beat"));
      assert.equal(body.error, "out_of_order");
      assert.match(body.message ?? "", /take changed.*framevise submit script/);
      assert.match(body.hint ?? "", /framevise submit script$/);
      assert.equal(f.state("script"), "pending");
      assert.equal(f.state("look"), "approve");
      assert.equal(f.p.next()?.step, "script");
      f.p.checkJob("render");
      assert.match(refusal(() => f.decide("script", "approve")).hint ?? "", /submit script$/);
      assert.equal(f.p.submit("script").ok, true);
      f.decide("script", "approve");
      assert.equal(f.p.next()?.step, "beat");
      assert.equal(f.state("styleframes"), "approve");
    }));

  test("of the step itself sends it again, though a later step is current", () =>
    withRedo((f) => {
      f.through("styleframes");
      f.files.take = "2";
      assert.deepEqual(f.p.submit("script"), { ok: true, gate: "script" });
      assert.equal(f.state("script"), "pending");
      f.decide("script", "approve");
      assert.equal(f.p.next()?.step, "beat");
    }));

  test("passes when a file was replaced and put back", () =>
    withRedo((f) => {
      f.through("styleframes");
      f.files.take = "2";
      f.files.take = "1";
      assert.equal(f.p.submit("beat").ok, true);
    }));

  test("has a way back after the film's approval, which the refusals name", () =>
    withRedo((f) => {
      f.through("film");
      assert.match(refusal(() => f.p.checkJob("render")).hint ?? "", /framevise submit film$/);
      f.files.video = "2";
      assert.match(refusal(() => f.p.submit("package")).message ?? "", /video.*submit film/);
      assert.equal(f.state("film"), "pending");
      f.p.checkJob("render");
      assert.equal(f.p.submit("film").ok, true);
      f.decide("film", "approve");
      assert.equal(f.p.next()?.step, "package");
      f.p.submit("package");
      assert.equal(f.p.next(), null);
      f.files.video = "3";
      assert.deepEqual(f.p.submit("film"), { ok: true, gate: "film" });
      assert.equal(f.state("film"), "pending");
    }));

  test("opens an approval that recorded no hashes when its own step is named", () =>
    withRedo((f) => {
      f.through("film");
      // The same film under an engine that records hashes.
      const now = openProcess({
        journal: f.rig.journal,
        film: FILM,
        dir: f.rig.dir,
        definition: { mode: "film", stages },
        inputsNow: (step) => Object.fromEntries((OF[step] ?? []).map((n) => [n, "1"])),
      });
      assert.deepEqual(now.submit("film"), { ok: true, gate: "film" });
      assert.equal(f.state("film"), "pending");
      assert.equal(f.state("beat"), "approve");
      now.decide(`${FILM}.film`, "approve");
      assert.equal(now.next()?.step, "package");
    }, false));

  test("opens no earlier approval by its name: an old command costs none", () =>
    withRedo((f) => {
      f.through("film");
      const now = openProcess({
        journal: f.rig.journal,
        film: FILM,
        dir: f.rig.dir,
        definition: { mode: "film", stages },
        inputsNow: (step) => Object.fromEntries((OF[step] ?? []).map((n) => [n, "1"])),
      });
      for (const step of ORDER.slice(0, -2)) {
        const body = refusal(() => now.submit(step));
        assert.match(body.message ?? "", /the current step is package/, step);
      }
      for (const step of ORDER.slice(0, -1)) assert.equal(f.state(step), "approve", step);
      // Naming the film twice opens it once.
      now.submit("film");
      now.decide(`${FILM}.film`, "approve");
      assert.match(refusal(() => now.submit("film")).message ?? "", /the current step is package/);
    }, false));

  test("says nothing about an approval that recorded no hashes", () =>
    withRedo((f) => {
      f.through("styleframes");
      f.files.take = "2";
      assert.equal(f.p.submit("beat").ok, true);
    }, false));
});
