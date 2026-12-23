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
 * A submission records the hashes of its step's inputs (`inputs.ts`), and its approval records them
 * but those compared until then alone (`UNTIL_APPROVED`): a gate whose inputs changed in between is not approved, and its step is asked again. When a
 * redone stage's gate is approved, a later approved gate is kept if what it rests on is byte for
 * byte as recorded (D66); any other goes back to pending, so no approval stands on rejected work
 * (D32), and in film mode its step is asked again. In film mode a submit that finds an earlier
 * approval's inputs changed opens that approval again and asks for its step again.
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
import { gateId, MAX_WAIT_MS, openGates, SKIPPED_HINT } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { approvalsOf, changedInputs, type Inputs, recordable, restsOn } from "./inputs.ts";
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
  /**
   * The inputs of a stage's approval as the files are now, read before the call that asks; without
   * it nothing is recorded, and nothing recorded can be compared.
   */
  inputsNow?: (stage: string) => Inputs | undefined;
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
  /** Whether the gate waits on a step that is asked again, so there is nothing to approve yet. */
  awaitsSubmission(gateId: string): boolean;
  /**
   * The sentence that says the current step is asked again, why, and the command that answers it;
   * undefined when it is not.
   */
  askedAgain(): string | undefined;
  /**
   * Refuses the approval of a pending gate whose inputs are not those its step was submitted with,
   * naming them, and asks for the step again. `decide` does this too.
   */
  askAgainIfChanged(gateId: string): void;
  /**
   * In film mode only the current stage's gate may be decided. Approving a redone stage's gate
   * reopens each later approved gate whose inputs changed (D32, D66); approving opens the next
   * skipped one. `pick` names one of the options the stage's latest submission offered.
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

/** How often a wait looks whether the gate it holds can still be decided. */
const LOOK_MS = 500;

/** Loads the definition and the film's journal state; refuses a definition that cannot run. */
export function openProcess({
  journal,
  film,
  dir,
  definition,
  onProjectionError = reportProjectionError,
  checkOutputs,
  briefFor,
  inputsNow,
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
      const resendAt = id ? approvalsOf(journal, film, id).resendAt : 0;
      const submitted = submitSeq > Math.max(sentBackAt, resendAt);
      const view: View = { stage, index, submitted, done: false };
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
  /** The gate as the journal holds it: its recorded inputs that the files no longer match. */
  const changedSince = (v: View & { gate: NonNullable<View["gate"]> }) => {
    const { recorded } = approvalsOf(journal, film, v.gate.id);
    if (!recorded || Object.keys(recorded).length === 0) return undefined;
    const now = inputsNow?.(v.stage.id);
    return now && changedInputs(recorded, now);
  };
  /** The inputs the latest submission of a gate's stage recorded, if it recorded any. */
  const submittedInputs = (v: View) => {
    const submitSeq = journal.submissions(film).findLast((s) => s.stage.id === v.stage.id)?.seq;
    const submitted = v.gate && approvalsOf(journal, film, v.gate.id).submitted;
    return submitted && submitted.seq > (submitSeq ?? 0) ? submitted.inputs : undefined;
  };
  /** Why `v` is asked again and how to answer: one sentence, wherever it is told. */
  const again = (v: View | undefined) => {
    if (v?.gate?.state !== "pending" || v.submitted) return undefined;
    const { why } = approvalsOf(journal, film, v.gate.id);
    if (why === undefined) return undefined;
    const answer = `redo what the change needs, then framevise submit ${v.stage.id}`;
    return {
      error: "out_of_order" as const,
      message:
        `${v.stage.id} is asked again, because ${why}. Redo what the change needs, then run ` +
        `framevise submit ${v.stage.id}`,
      expected: { gate: v.gate.slug, status: "unsubmitted" },
      hint: answer,
    };
  };
  /**
   * Why no decision can come of a pending gate now, so that nothing waits for one: its step is asked
   * again, or, in film mode, an earlier step is the current one.
   */
  const heldBack = (id: string): ApiError | undefined => {
    const all = views();
    const v = all.find((x) => x.gate?.id === id);
    if (v?.gate?.state !== "pending") return undefined;
    const cur = current(all);
    if (lab || cur === v || !cur) return again(v);
    const told = outOfOrder(cur);
    return (
      again(cur) ?? {
        ...told,
        message: `gate ${id} cannot be decided now: ${told.message}; ${told.hint}`,
      }
    );
  };
  const askAgainIfChanged = (id: string) => {
    const v = views().find((x) => x.gate?.id === id);
    if (v?.gate?.state !== "pending" || !v.submitted) return;
    const submitted = submittedInputs(v);
    const now = submitted && inputsNow?.(v.stage.id);
    if (!submitted || !now) return;
    const changed = changedInputs(submitted, now);
    if (changed.length === 0) return;
    const what = `${listed(changed)} changed since ${v.stage.id} was submitted`;
    journal.appendApproval(film, { gate_id: id, what: "reopened", reason: what, resend: true });
    gates.changed([id]);
    const command = `framevise submit ${v.stage.id}`;
    throw new RefusalError({
      error: "out_of_order",
      message: `${id} cannot be approved: ${what}, so the step is asked again: run ${command}`,
      expected: { gate: v.gate.slug, status: "unsubmitted" },
      hint: `redo what the change needs, then ${command}`,
    });
  };
  /**
   * Journaled with the approval of `id`, after it: its inputs, and, when it answers a redo or a
   * reopening, each later approval kept or opened again. Returns the gate rows that go with them,
   * the current stage's skipped gate among them unless a reopened gate comes first.
   */
  const afterApproval = (id: string) => (): Gate[] => {
    const all = views();
    const at = all.findIndex((v) => v.gate?.id === id);
    const approved = all[at];
    const verdicts = approved?.gate?.verdicts ?? [];
    // What was submitted and shown, never what happens to be there now.
    const made = approved && submittedInputs(approved);
    if (made) {
      const inputs = recordable(approved.stage.id, made);
      journal.appendApproval(film, { gate_id: id, what: "recorded", inputs });
    }
    const { resendAt, earlierAt } = approvalsOf(journal, film, id);
    const redo = verdicts.at(-2) === "changes" || resendAt > earlierAt;
    const review: Gate[] = [];
    const asked = new Set<string>();
    let first = all.length;
    for (const v of verdicts.length > 1 ? all.slice(at + 1) : []) {
      const gate = v.gate;
      if (gate?.state !== "approve") continue;
      const changed = changedSince({ ...v, gate });
      const from = restsOn(v.stage.id).find((stage) => asked.has(stage));
      let why: string | undefined;
      if (changed === undefined) {
        // Nothing to compare: only a redo asks for it again.
        if (!redo) continue;
        why = "no hashes were recorded at its approval";
      } else if (changed.length > 0) why = `its inputs changed: ${listed(changed)}`;
      else if (from !== undefined) why = `it was made from the ${from}, which is asked again`;
      if (why === undefined) {
        const reason = "its inputs are unchanged, byte for byte, since it was approved";
        journal.appendApproval(film, { gate_id: gate.id, what: "kept", reason });
        continue;
      }
      journal.appendApproval(film, {
        gate_id: gate.id,
        what: "reopened",
        reason: why,
        // In film mode the owner is never asked about what was made before the change, hashes
        // recorded or not. A process that hashes nothing has D32 alone.
        resend: !lab && inputsNow !== undefined,
      });
      review.push({ gate_id: gate.id, stage: v.stage.id, status: "pending" });
      asked.add(v.stage.id);
      first = Math.min(first, v.index);
    }
    const cur = current(all);
    return [...review, ...((cur?.index ?? all.length) < first ? reopenSkipped(cur) : [])];
  };
  /** Opens an approval again: its gate pending and its step to be submitted again. */
  const reopen = (v: View & { gate: NonNullable<View["gate"]> }, reason: string) => {
    journal.transaction(() => {
      journal.appendApproval(film, {
        gate_id: v.gate.id,
        what: "reopened",
        reason,
        resend: true,
      });
      gates.append({ gate_id: v.gate.id, stage: v.stage.id, status: "pending" });
    });
    gates.changed([v.gate.id]);
  };
  /**
   * The first approval before the current stage whose inputs are no longer those recorded, opened
   * again. With none, the film step's approval when it is `named` and recorded no hashes: nothing
   * else can say whether it still holds, and after it no other command reopens a step. An earlier
   * one is not opened by its name, so that an old command said twice costs no approval.
   */
  const reopenStale = (named: string) => {
    const all = views();
    const cur = current(all);
    const earlier = all
      .slice(0, cur?.index ?? all.length)
      .flatMap((v) => (v.gate?.state === "approve" ? [{ ...v, gate: v.gate }] : []));
    for (const v of earlier) {
      const changed = changedSince(v);
      if (!changed || changed.length === 0) continue;
      reopen(v, `its inputs changed: ${listed(changed)}`);
      return { stage: v.stage.id, gate: v.gate.slug, changed };
    }
    const own = named === "film" ? earlier.find((v) => v.stage.id === named) : undefined;
    if (own && inputsNow && changedSince(own) === undefined) {
      reopen(own, "no hashes were recorded at its approval, and its step was named");
    }
    return undefined;
  };
  /**
   * What to add to a refused job once an earlier approval closed the step that ran it: how to get
   * back there. Only the last approval that allows the job is named.
   */
  const wayBack = (all: View[], kind: string) => {
    const cur = current(all);
    const last = all.findLast((v) => v.gate && v.stage.allowedJobs.includes(kind));
    if (last?.gate?.state !== "approve" || last.index >= (cur?.index ?? all.length)) {
      return undefined;
    }
    return `change the film, then run framevise submit ${last.stage.id}`;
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
    const rules = lab ? [] : (briefFor?.(v.stage.id) ?? []);
    const asked = again(v)?.message;
    const lines = asked === undefined ? rules : [asked, ...rules];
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
      find(id);
      const stale = lab ? undefined : reopenStale(id);
      if (stale && stale.stage !== id) {
        const command = `framevise submit ${stale.stage}`;
        throw new RefusalError({
          error: "out_of_order",
          message:
            `${listed(stale.changed)} changed since ${stale.gate} was approved, so that approval ` +
            `is open again: run ${command}`,
          expected: { gate: stale.gate, status: "unsubmitted" },
          hint: `redo what the change needs, then ${command}`,
        });
      }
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
      const made = v.gate && inputsNow?.(id);
      journal.transaction(() => {
        journal.appendStage(film, record);
        if (v.gate && made) {
          journal.appendApproval(film, { gate_id: v.gate.id, what: "submitted", inputs: made });
        }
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
      if (v.gate.state === "pending") {
        // Submitted again: the row is written once more, so that a window open on it reads it.
        if (v.submitted && approvalsOf(journal, film, v.gate.id).resendAt > 0) {
          gates.append({ gate_id: v.gate.id, stage: v.stage.id, status: "pending" });
          gates.changed([v.gate.id]);
        }
        return { gate_id: v.gate.id, status: "pending" };
      }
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
    awaitsSubmission: (id) => {
      const v = views().find((x) => x.gate?.id === id);
      return v?.gate?.state === "pending" && !v.submitted;
    },
    askAgainIfChanged,
    askedAgain: () => again(current())?.message,
    decide: (id, verdict, note, pick) => {
      if (!lab) {
        checkCurrentGate(id);
        const cur = current();
        if (verdict === "approve" && cur?.gate?.id === id && !cur.submitted) {
          // Its inputs changed: the owner would approve what was made before them.
          refuse(cur);
        }
      }
      if (verdict === "approve") askAgainIfChanged(id);
      const follow = verdict === "approve" ? afterApproval(id) : undefined;
      return gates.decide(id, { verdict, note, pick }, follow);
    },
    wait: async (id, maxMs = MAX_WAIT_MS) => {
      // `gates.wait` says what is wrong with such a number.
      if (!Number.isInteger(maxMs) || maxMs <= 0) return gates.wait(id, maxMs);
      const until = Date.now() + Math.min(maxMs, MAX_WAIT_MS);
      for (;;) {
        const held = heldBack(id);
        if (held) throw new RefusalError(held);
        const left = until - Date.now();
        // A decision ends this at once; only a gate held back is found by looking.
        const answer = await gates.wait(id, Math.max(1, Math.min(LOOK_MS, left)));
        if (answer.status !== "pending" || left <= LOOK_MS) return answer;
      }
    },
    putNote: (note) => gates.putNote(note),
    checkJob: (kind) => {
      const all = views();
      const cur = current(all);
      if (cur && !cur.submitted && cur.stage.allowedJobs.includes(kind)) return;
      const hint = wayBack(all, kind);
      if (!cur || cur.submitted) {
        if (!hint) return refuse(cur);
        const told = cur
          ? outOfOrder(cur)
          : { error: "out_of_order" as const, message: `every stage of ${film} is done` };
        throw new RefusalError({ ...told, hint });
      }
      throw new RefusalError({
        ...outOfOrder(cur),
        message: `step ${cur.stage.id} does not allow job kind ${kind}`,
        ...(hint ? { hint } : {}),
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

/** The changed inputs in words, the first few of them. */
function listed(names: readonly string[]): string {
  const more = names.length - 5;
  return more > 0 ? `${names.slice(0, 5).join(", ")} and ${more} more` : names.join(", ");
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
