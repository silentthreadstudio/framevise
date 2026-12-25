/**
 * Seeded random walks over the seam between lab and film mode: each walk switches mode at any
 * step, restarts the journal now and then, has the owner review gates once a lab run is through,
 * and ends by following only the refusal hints, so film mode meets the states lab mode really
 * leaves behind (and back). Each graph is walked twice: once recording no inputs at all, and
 * once with each approval resting on its step's file and the one before it, files changing and put
 * back along the way. After every action:
 *   B1 a refusal is a RefusalError whose body parses as ApiError, and it writes nothing, but for a
 *      submit or an approval refused over changed inputs, which asks for that step again;
 *   B2 a decision goes only to a pending gate, and in film mode only to the current stage's;
 *   B3 approving a redo (the gate's previous decision was `changes`) leaves no later gate approved
 *      (D32) unless its inputs are as recorded (D66), a first approval reopens nothing, and no
 *      approval leaves one approved as `kept` whose inputs differ; one whose inputs are as recorded,
 *      with nothing it rests on asked again, stays approved; and an approval records inputs the
 *      files still hold;
 *   B4 promotion never journals `skipped: lab` over a gate a redo reopened;
 * and when a run finishes:
 *   B5 film: every gate is approved, each after the last redo approval of every gate before it or
 *      kept at it;
 *   B6 lab: no gate that was sent back is left `changes` or `pending`;
 *   B7 following the hints always finishes, and the projection rebuilds byte for byte.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ApiError, type Verdict } from "@framevise/spec";
import { project } from "../../src/gates/index.ts";
import { openProcess, type Process, RefusalError } from "../../src/process/index.ts";
import { changedInputs, recordedInputs, restsOn } from "../../src/process/inputs.ts";
import { FILM, projection, type Rig, snapshot, toy, withFilm } from "./toy.ts";

const WALKS_PER_GRAPH = 100;

type Mode = "film" | "lab";
type StageDef = { id: string; gate?: string } & Record<string, unknown>;

const base = (toy() as { stages: StageDef[] }).stages;
/** A copy of the toy's second stage under a new id, with a gate of the same name or none. */
function stage(id: string, gated: boolean): StageDef {
  const { gate: _gate, ...rest } = base[1] as StageDef;
  return gated ? { ...rest, id, skill: id, gate: id } : { ...rest, id, skill: id };
}
const GRAPHS: Record<string, StageDef[]> = {
  "two stages": base,
  "three stages": [...base, stage("look", true)],
  "a gateless middle stage": [base[0] as StageDef, stage("draft", false), stage("look", true)],
};

/** A small linear congruential generator: the same seed gives the same walk on every runner. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Walk {
  rig: Rig;
  stages: StageDef[];
  /** The gate slugs, in stage order. */
  gated: string[];
  open(mode: Mode): Process;
  log: string[];
  seen: Record<string, number>;
  /** What each gated stage's file holds; absent where the walk records no inputs. */
  files?: Record<string, number>;
}

/** A stage's inputs: its own file and, as what it is made from, the gated one before it. */
function inputsOf(stages: StageDef[], files: Record<string, number>, id: string) {
  const gated = stages.filter((s) => s.gate).map((s) => s.id);
  const own = gated.slice(Math.max(0, gated.indexOf(id) - 1), gated.indexOf(id) + 1);
  return Object.fromEntries(own.map((s) => [s, String(files[s] ?? 0)]));
}

type Outcome = { ok: true; value: unknown } | { ok: false; body: ApiError };

const gid = (slug: string) => `${FILM}.${slug}`;
const stateOf = (rig: Rig, slug: string) => {
  const gate = rig.journal.gates(FILM).find((g) => g.gate_id === gid(slug));
  if (!gate) return "unopened";
  return gate.status === "decided" ? gate.decision.verdict : gate.status;
};
const decisionsOf = (rig: Rig, slug: string) =>
  rig.journal.decisions(FILM).filter((d) => d.gate_id === gid(slug));
const why = (w: Walk, bar: string) => `${bar}\n${w.log.join("\n")}`;
const see = (w: Walk, what: string) => {
  w.seen[what] = (w.seen[what] ?? 0) + 1;
};

const stale = (body: ApiError) =>
  / changed since .* was (approved|submitted)/.test(body.message ?? "");

/** Runs one action and logs it; a refusal must hold B1. */
function act(w: Walk, label: string, fn: () => unknown): Outcome {
  const before = snapshot(w.rig);
  try {
    const value = fn();
    w.log.push(`${label} -> ${JSON.stringify(value)}`);
    return { ok: true, value };
  } catch (e) {
    w.log.push(`${label} -> refused ${e instanceof RefusalError ? JSON.stringify(e.body) : e}`);
    assert.ok(e instanceof RefusalError, why(w, `B1 ${label} threw ${e}`));
    assert.ok(ApiError.safeParse(e.body).success, why(w, `B1 ${label}: not an ApiError`));
    const now = snapshot(w.rig);
    if (stale(e.body)) {
      const submitted = / was submitted/.test(e.body.message ?? "");
      see(w, `${submitted ? "approval" : "submit"} refused over changed inputs`);
      assert.deepEqual(now.decisions, before.decisions, why(w, `B1 ${label}: decided`));
      assert.deepEqual(now.stages, before.stages, why(w, `B1 ${label}: submitted`));
    } else assert.deepEqual(now, before, why(w, `B1 ${label}: the refusal wrote`));
    return { ok: false, body: e.body };
  }
}

/** Decides a gate, checking B2 and B3 when the decision goes through. */
function decide(w: Walk, mode: Mode, slug: string, verdict: Verdict): Outcome {
  const p = w.open(mode);
  const before = new Map(w.gated.map((g) => [g, stateOf(w.rig, g)]));
  const prior = decisionsOf(w.rig, slug).map((d) => d.decision.verdict);
  let current: string | undefined;
  if (mode === "film") {
    const peek = act(w, "film next (peek)", () => p.next());
    // A step asked for again is `next`'s step while its approval already waits.
    const step = peek.ok ? (peek.value as { step?: string } | null)?.step : undefined;
    current = peek.ok ? w.stages.find((st) => st.id === step)?.gate : peek.body.expected?.gate;
  }
  const res = act(w, `${mode} decide ${slug} ${verdict}`, () => p.decide(gid(slug), verdict));
  if (!res.ok) return res;
  assert.equal(before.get(slug), "pending", why(w, `B2 decided ${slug}, which was not pending`));
  if (mode === "film") {
    assert.equal(current, slug, why(w, `B2 film decided ${slug} while ${current} was current`));
  }
  if (verdict !== "approve") return res;
  const idOf = (g: string) => w.stages.find((s) => s.gate === g)?.id as string;
  /** The inputs `g`'s approval recorded that the files no longer hold; undefined with none. */
  const changedOf = (g: string) => {
    const recorded = recordedInputs(w.rig.journal, FILM, gid(g));
    return recorded && changedInputs(recorded, inputsOf(w.stages, w.files ?? {}, idOf(g)));
  };
  if (w.files) {
    assert.deepEqual(changedOf(slug) ?? [], [], why(w, `B3 ${slug} approved over changed inputs`));
  }
  const asked = new Set<string>();
  const redo = prior.at(-1) === "changes";
  if (redo) see(w, "redo approved");
  for (const later of w.gated.slice(w.gated.indexOf(slug) + 1)) {
    const now = stateOf(w.rig, later);
    if (before.get(later) === "approve" && now !== "approve") {
      if (w.files && changedOf(later)?.length === 0) {
        const from = restsOn(w.stages, idOf(later)).some((id) => asked.has(id));
        assert.ok(from, why(w, `B3 ${later} asked again though nothing it rests on changed`));
      }
      asked.add(idOf(later));
    }
    if (before.get(later) !== "approve") {
      if (redo) assert.notEqual(now, "approve", why(w, `B3 ${later} approved by ${slug}'s redo`));
      continue;
    }
    if (w.files && prior.length > 0 && now === "approve") {
      const id = idOf(later);
      const recorded = recordedInputs(w.rig.journal, FILM, gid(later)) ?? {};
      const changed = changedInputs(recorded, inputsOf(w.stages, w.files, id));
      if (redo || Object.keys(recorded).length > 0) {
        assert.ok(Object.keys(recorded).length > 0, why(w, `B3 ${later} kept without hashes`));
        assert.deepEqual(changed, [], why(w, `B3 ${later} kept over changed inputs`));
        see(w, "later approval kept");
      }
    } else if (redo) {
      see(w, "later approval reopened");
      assert.notEqual(now, "approve", why(w, `B3 ${later} still approved after ${slug}'s redo`));
    } else if (!w.files || prior.length === 0) {
      assert.equal(
        now,
        "approve",
        why(w, `B3 ${slug}'s approval, not of a redo, reopened ${later}`),
      );
    }
  }
  return res;
}

/** Promotes, checking B4. */
function promote(w: Walk, mode: Mode): Outcome {
  const res = act(w, `${mode} promote`, () => w.open(mode).promote());
  if (!res.ok) return res;
  for (const row of res.value as { gate_id: string; status: string }[]) {
    if (row.status !== "skipped") continue;
    const slug = row.gate_id.slice(FILM.length + 1);
    const last = decisionsOf(w.rig, slug).at(-1)?.decision.verdict;
    assert.notEqual(last, "approve", why(w, `B4 promotion skipped ${slug}, reopened by a redo`));
  }
  return res;
}

/** B5 in film mode, B6 in lab mode, once `next()` answers null. */
function checkFinish(w: Walk, mode: Mode) {
  const { rig, gated } = w;
  if (mode === "lab") {
    for (const slug of gated) {
      const sentBack = decisionsOf(rig, slug).some((d) => d.decision.verdict === "changes");
      const state = stateOf(rig, slug);
      const open = state === "changes" || state === "pending";
      assert.ok(!(sentBack && open), why(w, `B6 lab finished over ${slug} (${state})`));
    }
    return;
  }
  const lastApproval = (slug: string) =>
    Math.max(
      0,
      ...decisionsOf(rig, slug)
        .filter((d) => d.decision.verdict === "approve")
        .map((d) => d.seq),
    );
  const lastRedoApproval = (slug: string) => {
    const ds = decisionsOf(rig, slug);
    const redos = ds.filter(
      (d, i) => d.decision.verdict === "approve" && ds[i - 1]?.decision.verdict === "changes",
    );
    return Math.max(0, ...redos.map((d) => d.seq));
  };
  gated.forEach((slug, i) => {
    assert.equal(stateOf(rig, slug), "approve", why(w, `B5 film finished with ${slug} open`));
    for (const later of gated.slice(i + 1)) {
      const keptAt = rig.journal
        .approvals(FILM)
        .findLast((a) => a.record.gate_id === gid(later) && a.record.what === "kept")?.seq;
      const ok = Math.max(lastApproval(later), keptAt ?? 0) > lastRedoApproval(slug);
      assert.ok(ok, why(w, `B5 ${later}'s approval predates ${slug}'s redo approval`));
    }
  });
}

/** The command a refusal's hint names, if it names one. */
function hinted(hint = ""): { verb: "submit" | "open" | "wait" | "promote"; arg: string } | null {
  const m = /framevise (submit|gate open|gate wait) (\S+)$/.exec(hint);
  if (m?.[1] && m[2]) {
    const verb = m[1] === "submit" ? "submit" : m[1] === "gate open" ? "open" : "wait";
    return { verb, arg: m[2] };
  }
  return hint.startsWith("promote") ? { verb: "promote", arg: "" } : null;
}

/**
 * Does what `next()` asks once, deciding a waiting gate either way. Once a lab run is through, the
 * owner reviews it: one gate, picked at random, is opened and decided either way.
 */
function guidedStep(w: Walk, mode: Mode, r: () => number) {
  const p = w.open(mode);
  const res = act(w, `${mode} next`, () => p.next());
  if (res.ok) {
    if (res.value === null) {
      checkFinish(w, mode);
      if (mode === "lab") {
        const slug = w.gated[Math.floor(r() * w.gated.length)] as string;
        const s = w.stages.find((st) => st.gate === slug) as StageDef;
        act(w, `lab open ${s.id} (review)`, () => p.openGate(s.id));
        decide(w, mode, slug, r() < 0.6 ? "approve" : "changes");
      }
      return;
    }
    const { step } = res.value as { step: string };
    act(w, `${mode} submit ${step}`, () => p.submit(step));
    return;
  }
  const cmd = hinted(res.body.hint);
  if (cmd?.verb === "submit") act(w, `${mode} submit ${cmd.arg}`, () => p.submit(cmd.arg));
  if (cmd?.verb === "open") act(w, `${mode} open ${cmd.arg}`, () => p.openGate(cmd.arg));
  if (cmd?.verb === "wait") {
    decide(w, mode, cmd.arg.slice(FILM.length + 1), r() < 0.55 ? "approve" : "changes");
  }
  if (cmd?.verb === "promote") promote(w, mode);
}

/** Any action on any stage or gate, in or out of turn. */
function randomStep(w: Walk, mode: Mode, r: () => number) {
  const p = w.open(mode);
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const x = r();
  if (w.files && r() < 0.2) {
    // A file is replaced, or put back as it was.
    const id = pick(w.stages.filter((st) => st.gate)).id;
    w.files[id] = w.files[id] ? 0 : 1;
    w.log.push(`file ${id} = ${w.files[id]}`);
  }
  if (x < 0.15) {
    const res = act(w, `${mode} next`, () => p.next());
    if (res.ok && res.value === null) checkFinish(w, mode);
  } else if (x < 0.4) {
    const s = pick(w.stages);
    const skipped = () => w.rig.journal.gates(FILM).filter((g) => g.status === "skipped").length;
    const before = skipped();
    act(w, `${mode} submit ${s.id}`, () => p.submit(s.id));
    if (skipped() > before) see(w, "lab skipped a gate");
  } else if (x < 0.55) {
    const s = pick(w.stages.filter((st) => st.gate));
    act(w, `${mode} open ${s.id}`, () => p.openGate(s.id));
  } else if (x < 0.9) {
    decide(w, mode, pick(w.gated), r() < 0.6 ? "approve" : "changes");
  } else if (x < 0.97) {
    promote(w, mode);
  } else {
    act(w, `${mode} checkJob fetch`, () => p.checkJob("fetch"));
  }
}

/** Follows only the refusals' hints, approving every gate, until `next()` answers null (B7). */
function drive(w: Walk, mode: Mode) {
  w.log.push(`-- drive ${mode} --`);
  const p = w.open(mode);
  for (let i = 0; i < 40; i++) {
    const res = act(w, `drive ${mode} next`, () => p.next());
    if (res.ok && res.value === null) {
      checkFinish(w, mode);
      return;
    }
    let done: Outcome;
    if (res.ok) {
      const { step } = res.value as { step: string };
      done = act(w, `drive submit ${step}`, () => p.submit(step));
    } else {
      const cmd = hinted(res.body.hint);
      assert.ok(cmd, why(w, `B7 no hint to follow in ${JSON.stringify(res.body)}`));
      if (cmd.verb === "submit") done = act(w, `drive submit ${cmd.arg}`, () => p.submit(cmd.arg));
      else if (cmd.verb === "open")
        done = act(w, `drive open ${cmd.arg}`, () => p.openGate(cmd.arg));
      else if (cmd.verb === "wait")
        done = decide(w, mode, cmd.arg.slice(FILM.length + 1), "approve");
      else {
        done = promote(w, mode);
        const rows = done.ok ? (done.value as unknown[]) : [];
        assert.ok(rows.length > 0, why(w, "B7 promote did nothing, so its hint loops"));
      }
    }
    const reopened = !done.ok && stale(done.body);
    assert.ok(done.ok || reopened, why(w, "B7 the command the engine asked for was refused"));
  }
  assert.fail(why(w, `B7 ${mode} did not finish in 40 hinted steps`));
}

for (const [name, stages, hashes] of Object.entries(GRAPHS).flatMap(([name, stages]) => [
  [name, stages, false] as const,
  [`${name} with inputs`, stages, true] as const,
])) {
  describe(`seam walks on ${name}`, () => {
    // 100 walks take 2-3 s alone and 7-10 s under full-gate load: bun's 5 s default is too tight.
    test(`${WALKS_PER_GRAPH} seeded walks between lab and film hold B1-B7`, {
      timeout: 60_000,
    }, async () => {
      const seen: Record<string, number> = {};
      for (let seed = 1; seed <= WALKS_PER_GRAPH; seed++) {
        await withFilm((rig) => {
          const r = rng(seed * 7919 + name.length);
          const files: Record<string, number> | undefined = hashes ? {} : undefined;
          const w: Walk = {
            ...(files ? { files } : {}),
            rig,
            stages,
            gated: stages.flatMap((s) => (s.gate ? [s.gate] : [])),
            open: (mode) =>
              openProcess({
                journal: rig.journal,
                film: FILM,
                dir: rig.dir,
                definition: { mode, stages },
                ...(files ? { inputsNow: (id) => inputsOf(stages, files, id) } : {}),
              }),
            log: [`seed ${seed} on ${name}`],
            seen,
          };
          let mode: Mode = r() < 0.7 ? "lab" : "film";
          const steps = 4 + Math.floor(r() * 26);
          for (let i = 0; i < steps; i++) {
            if (r() < 0.2) mode = mode === "lab" ? "film" : "lab";
            if (r() < 0.05) {
              rig.restart();
              w.log.push("restart");
            }
            if (r() < 0.65) guidedStep(w, mode, r);
            else randomStep(w, mode, r);
          }
          if (r() < 0.5) drive(w, "lab");
          drive(w, "film");
          const bytes = projection(rig.dir);
          rmSync(join(rig.dir, "decisions"), { recursive: true, force: true });
          rmSync(join(rig.dir, "notes"), { recursive: true, force: true });
          project(rig.journal, FILM, rig.dir);
          assert.deepEqual(projection(rig.dir), bytes, why(w, "B7 the projection did not rebuild"));
        });
      }
      const reached = hashes
        ? [
            "later approval kept",
            "submit refused over changed inputs",
            "approval refused over changed inputs",
          ]
        : [];
      for (const what of [
        "redo approved",
        "later approval reopened",
        "lab skipped a gate",
        ...reached,
      ]) {
        assert.ok((seen[what] ?? 0) > 0, `the walks never reached "${what}"`);
      }
    });
  });
}
