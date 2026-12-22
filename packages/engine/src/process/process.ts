/**
 * engine/process: the stage machine over a film's stage graph, loaded as data (S3, D11). Its state
 * is the journal's alone (a `stage` row is a submission, a `gate` row a gate's state), so a restarted
 * engine carries on where it stopped.
 *
 * Submissions count per round: a gate sent back with `changes` opens a new round, and the stage is
 * submitted again only by a stage row journaled after that decision.
 *
 * In `film` mode a stage is done once it is submitted and its gate, if any, is approved; work on
 * any other stage is refused, naming what the engine expected, and only the current stage's gate
 * may be decided. In `lab` mode (D13) a gate does not hold the stages after it: submitting a later
 * stage journals each earlier undecided gate as `skipped: lab`, never as passed. Back in `film`
 * mode, `promote()` reopens the first skipped gate (and skips again any later gate lab mode opened
 * ahead), and each approval opens the next one.
 *
 * When a stage sent back with changes is redone and its gate approved, every later approved gate
 * goes back to pending, whenever it was approved, so no approval stands on rejected work (D32).
 */
import {
  type ApiError,
  type Gate,
  type GateDecideResponse,
  type GateOption,
  type GateWaitResponse,
  type Miss,
  type Note,
  ProcessDefinition,
  type ProcessMode,
  Slug,
  type Stage,
  type Step,
  Submission,
  type SubmitResponse,
  type Verdict,
} from "@framevise/spec";
import { gateId, openGates, SKIPPED_HINT } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "./refusal.ts";

export interface ProcessOptions {
  journal: Journal;
  /** The film's slug: the journal's key for it and the first half of its gate ids. */
  film: string;
  /** The film folder, where decisions and notes are projected. */
  dir: string;
  /** The stage graph and mode, parsed here with the spec's `ProcessDefinition`. */
  definition: unknown;
  /**
   * Hears of a projection that failed after its write was journaled; the write stands. Defaults to
   * printing the error on stderr.
   */
  onProjectionError?: (error: unknown) => void;
  /**
   * What the step's outputs lack, given its stage with the options offered; a submit with any miss
   * records nothing. Film mode only.
   */
  checkOutputs?: (submission: Submission) => Miss[];
  /** The stage's rules that `next` returns with its step; none when empty. Film mode only. */
  briefFor?: (stage: string) => readonly string[];
}

export interface Process {
  readonly mode: ProcessMode;
  /** The step to do now, or null once every stage is done; refused while a gate holds the film. */
  next(): Step | null;
  /**
   * Records the step's submission, with the options it offers the owner at its gate (ids unique,
   * and only on a stage that has a gate); returns the gate to open next, when its stage has one.
   */
  submit(step: string, options?: GateOption[]): SubmitResponse;
  /** Opens the gate of a stage submitted this round; opening a pending gate again returns it. */
  openGate(stage: string): { gate_id: string; status: "pending" };
  /**
   * In film mode only the current stage's gate may be decided. Approving a redone stage's gate
   * reopens every later approved gate (D32); approving opens the next skipped one. `pick` names
   * one of the options the stage's latest submission offered.
   */
  decide(gateId: string, verdict: Verdict, note?: string, pick?: string): GateDecideResponse;
  wait(gateId: string, maxMs?: number): Promise<GateWaitResponse>;
  putNote(note: unknown): Note;
  /** Refuses a job kind the current step does not allow, or any job once the step is submitted. */
  checkJob(kind: string): void;
  /**
   * In `film` mode, reopens the first gate skipped in lab mode once the stages before it are done,
   * and puts back to `skipped: lab` any later gate lab mode opened ahead (not one D32 reopened), so
   * the gates open one at a time. Returns the gate rows it journaled.
   */
  promote(): Gate[];
}

type GateState = "unopened" | "pending" | "approve" | "changes" | "skipped";

interface View {
  stage: Stage;
  index: number;
  /** Submitted in the current round: after the gate's latest `changes`, if it has one. */
  submitted: boolean;
  /** Done in this mode; see `isDone`. */
  done: boolean;
  /**
   * `sentBackAt`: the journal seq of the gate's latest `changes` decision, 0 when it has none.
   * `verdicts`: the gate's decisions, oldest first.
   */
  gate?: { id: string; slug: string; state: GateState; sentBackAt: number; verdicts: Verdict[] };
}

const reportProjectionError = (error: unknown) => {
  console.error("framevise: the projection failed; the journal holds the change", error);
};

/** Loads the definition and the film's journal state; refuses a definition that cannot run. */
export function openProcess({
  journal,
  film,
  dir,
  definition,
  onProjectionError = reportProjectionError,
  checkOutputs,
  briefFor,
}: ProcessOptions): Process {
  const def = parseRecord(ProcessDefinition, definition, "process definition");
  parseRecord(Slug, film, "film");
  checkUnique(
    def.stages.map((s) => s.id),
    "stage id",
  );
  checkUnique(
    def.stages.flatMap((s) => (s.gate ? [s.gate] : [])),
    "gate",
  );
  for (const s of def.stages) if (s.gate) gateId(film, s.gate);

  const gates = openGates(journal, film, dir, onProjectionError);
  const lab = def.mode === "lab";

  const views = (): View[] => {
    const lastSubmit = new Map<string, number>();
    for (const { seq, stage } of journal.submissions(film)) lastSubmit.set(stage.id, seq);
    const lastChanges = new Map<string, number>();
    const verdicts = new Map<string, Verdict[]>();
    for (const { gate_id, decision, seq } of journal.decisions(film)) {
      if (decision.verdict === "changes") lastChanges.set(gate_id, seq);
      verdicts.set(gate_id, [...(verdicts.get(gate_id) ?? []), decision.verdict]);
    }
    const latest = new Map(journal.gates(film).map((g) => [g.gate_id, g]));
    const all = def.stages.map((stage, index) => {
      const id = stage.gate ? gateId(film, stage.gate) : undefined;
      const submitSeq = lastSubmit.get(stage.id) ?? 0;
      const sentBackAt = (id && lastChanges.get(id)) || 0;
      const view: View = { stage, index, submitted: submitSeq > sentBackAt, done: false };
      if (stage.gate && id) {
        const state = stateOf(latest.get(id));
        view.gate = { id, slug: stage.gate, state, sentBackAt, verdicts: verdicts.get(id) ?? [] };
      }
      return view;
    });
    let restDone = true;
    for (const v of all.toReversed()) {
      v.done = isDone(v, restDone);
      restDone &&= v.done;
    }
    return all;
  };
  /**
   * Film mode: submitted and approved. Lab mode: submitted, since gates do not hold the stages
   * after them. A lab redo (sent back, resubmitted, its gate not yet approved or skipped again)
   * holds only where nothing after it is left to run (`restDone`), so the run never ends over a
   * redo the owner has not seen, and still runs ahead of one otherwise.
   */
  const isDone = (v: View, restDone: boolean) => {
    if (!v.submitted) return false;
    if (!v.gate || v.gate.state === "approve") return true;
    if (!lab) return false;
    const redo = v.gate.sentBackAt > 0 && v.gate.state !== "skipped";
    return !redo || !restDone;
  };
  const current = (all = views()) => all.find((v) => !v.done);
  /** The gate row that opens `cur`'s gate if lab mode skipped it (film mode only). */
  const reopenSkipped = (cur: View | undefined): Gate[] => {
    if (lab || cur?.gate?.state !== "skipped") return [];
    return [{ gate_id: cur.gate.id, stage: cur.stage.id, status: "pending" }];
  };
  /**
   * The gate rows journaled with the approval of `id`, after it. When the approval answers a redo
   * (the gate's previous decision was `changes`), every later approved gate goes back to pending,
   * whenever it was approved (D32); then the current stage's skipped gate opens, unless a reopened
   * gate comes first.
   */
  const afterApproval = (id: string) => (): Gate[] => {
    const all = views();
    const at = all.findIndex((v) => v.gate?.id === id);
    const answersRedo = all[at]?.gate?.verdicts.at(-2) === "changes";
    const review: Gate[] = [];
    let first = all.length;
    for (const v of answersRedo ? all.slice(at + 1) : []) {
      if (v.gate?.state === "approve") {
        review.push({ gate_id: v.gate.id, stage: v.stage.id, status: "pending" });
        first = Math.min(first, v.index);
      }
    }
    const cur = current(all);
    return [...review, ...((cur?.index ?? all.length) < first ? reopenSkipped(cur) : [])];
  };

  const refuse = (v: View | undefined): never => {
    if (v) throw new RefusalError(outOfOrder(v));
    throw new RefusalError({ error: "out_of_order", message: `every stage of ${film} is done` });
  };
  /**
   * Film mode: only the current stage's pending gate may be decided. Any other gate is refused
   * with the hint for the current step; a gate the journal does not hold is left to `gates.decide`.
   */
  const checkCurrentGate = (id: string) => {
    const status = gates.get(id)?.status;
    const cur = current();
    if (!status || (status === "pending" && cur?.gate?.id === id)) return;
    if (!cur) {
      if (status === "pending") refuse(cur);
      return;
    }
    const told = outOfOrder(cur);
    if (status === "pending") {
      throw new RefusalError({
        ...told,
        message: `gate ${id} is not the current stage's gate; the current step is ${cur.stage.id}`,
      });
    }
    throw new RefusalError({
      error: "out_of_order",
      message: `gate ${id} is ${status}, not pending; the current step is ${cur.stage.id}`,
      expected: { gate: id.slice(film.length + 1), status },
      hint: told.hint,
    });
  };
  const find = (id: string) => {
    const v = views().find((x) => x.stage.id === id);
    if (!v) throw new RefusalError({ error: "not_found", message: `no stage ${id} in ${film}` });
    return v;
  };
  const brief = (v: View) => {
    const lines = lab ? [] : (briefFor?.(v.stage.id) ?? []);
    return lines.length > 0 ? { brief: [...lines] } : {};
  };
  const step = (v: View): Step => ({
    step: v.stage.id,
    stage: v.stage.id,
    agent: v.stage.agent,
    skill: v.stage.skill,
    refs: v.stage.refs,
    inputs: def.stages.slice(0, v.index).flatMap((s) => s.expects),
    expects: v.stage.expects,
    allowedJobs: v.stage.allowedJobs,
    ...(v.stage.parallel === undefined ? {} : { parallel: v.stage.parallel }),
    ...brief(v),
  });

  return {
    mode: def.mode,
    next: () => {
      const cur = current();
      if (!cur) return null;
      return cur.submitted ? refuse(cur) : step(cur);
    },
    submit: (id, options) => {
      const v = find(id);
      const all = views();
      const cur = current(all);
      const state = cur?.gate?.state;
      const resubmittable = !cur?.submitted || state === "unopened" || state === "changes";
      if (v.index !== cur?.index || !resubmittable) return refuse(cur);
      if (options !== undefined && !v.stage.gate) {
        throw new RefusalError({
          error: "validation",
          message: `stage ${id} has no gate to offer options at`,
        });
      }
      const record = parseRecord(
        Submission,
        { ...v.stage, ...(options === undefined ? {} : { options }) },
        "stage",
      );
      const misses = lab ? [] : (checkOutputs?.(record) ?? []);
      if (misses.length > 0) return { ok: false, misses };
      // After the outputs' check, which says what to offer in place of a repeated id.
      checkUnique(
        (options ?? []).map((o) => o.id),
        "option id",
      );
      const skipped = lab ? runPast(all.slice(0, v.index)) : [];
      journal.transaction(() => {
        journal.appendStage(film, record);
        for (const gate of skipped) gates.append(gate);
      });
      if (skipped.length > 0) gates.changed(skipped.map((g) => g.gate_id));
      return { ok: true, ...(v.stage.gate ? { gate: v.stage.gate } : {}) };
    },
    openGate: (id) => {
      const v = find(id);
      if (!v.gate) {
        throw new RefusalError({ error: "bad_request", message: `stage ${id} has no gate` });
      }
      if (v.gate.state === "pending") return { gate_id: v.gate.id, status: "pending" };
      const cur = current();
      const allowed =
        v.submitted &&
        (v.gate.state === "unopened" || v.gate.state === "changes") &&
        (lab || v.index === cur?.index);
      if (!allowed) return refuse(lab ? v : cur);
      gates.append({ gate_id: v.gate.id, stage: v.stage.id, status: "pending" });
      gates.changed([v.gate.id]);
      return { gate_id: v.gate.id, status: "pending" };
    },
    decide: (id, verdict, note, pick) => {
      if (!lab) checkCurrentGate(id);
      const follow = verdict === "approve" ? afterApproval(id) : undefined;
      return gates.decide(id, { verdict, note, pick }, follow);
    },
    wait: (id, maxMs) => gates.wait(id, maxMs),
    putNote: (note) => gates.putNote(note),
    checkJob: (kind) => {
      const cur = current();
      if (!cur || cur.submitted) return refuse(cur);
      if (cur.stage.allowedJobs.includes(kind)) return;
      throw new RefusalError({
        ...outOfOrder(cur),
        message: `step ${cur.stage.id} does not allow job kind ${kind}`,
      });
    },
    promote: () => {
      if (lab) {
        throw new RefusalError({
          error: "bad_request",
          message: `switch ${film}'s definition to film mode before promoting it`,
        });
      }
      const all = views();
      const cur = current(all);
      // A later pending gate whose latest decision is an approval was reopened by D32, not
      // opened ahead by lab mode: it stays pending.
      const ahead: Gate[] = all
        .slice((cur?.index ?? all.length) + 1)
        .flatMap(({ stage, gate }) =>
          gate?.state === "pending" && gate.verdicts.at(-1) !== "approve"
            ? [{ gate_id: gate.id, stage: stage.id, status: "skipped", reason: "lab" } as const]
            : [],
        );
      const rows = [...reopenSkipped(cur), ...ahead];
      if (rows.length === 0) return [];
      journal.transaction(() => {
        for (const gate of rows) gates.append(gate);
      });
      gates.changed(rows.map((g) => g.gate_id));
      return rows;
    },
  };
}

/**
 * The `skipped: lab` rows for the gates of the stages run past that hold no answer for this round:
 * never opened, pending, or sent back and resubmitted but not reopened.
 */
function runPast(earlier: View[]): Gate[] {
  const rows: Gate[] = [];
  for (const { stage, gate } of earlier) {
    if (gate?.state === "unopened" || gate?.state === "pending" || gate?.state === "changes") {
      rows.push({ gate_id: gate.id, stage: stage.id, status: "skipped", reason: "lab" });
    }
  }
  return rows;
}

function stateOf(gate: Gate | undefined): GateState {
  if (!gate) return "unopened";
  if (gate.status === "decided") return gate.decision.verdict;
  return gate.status;
}

/** The refusal for work that is not `v`'s: what `v` waits on, and the command that moves it. */
function outOfOrder(v: View): ApiError {
  const id = v.stage.id;
  const gate = v.gate?.slug ?? id;
  const say = (status: string, hint: string): ApiError => ({
    error: "out_of_order",
    message: `the current step is ${id}`,
    expected: { gate, status },
    hint,
  });
  const state = v.gate?.state;
  if (!v.submitted) {
    return state === "changes"
      ? say("changes", `the owner asked for changes: redo ${id}, then framevise submit ${id}`)
      : say("unsubmitted", `run framevise next: do step ${id}, then framevise submit ${id}`);
  }
  switch (state) {
    case "unopened":
    case "changes":
      return say("unopened", `run framevise gate open ${id}`);
    case "pending":
      return say("pending", `run framevise gate wait ${v.gate?.id}`);
    case "skipped":
      return say("skipped", SKIPPED_HINT);
    default:
      return say("approve", `gate ${gate} is approved; run framevise next`);
  }
}

function checkUnique(ids: string[], what: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new RefusalError({ error: "validation", message: `${what} ${id} appears twice` });
    }
    seen.add(id);
  }
}
