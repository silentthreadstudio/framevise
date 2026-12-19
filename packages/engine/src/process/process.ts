/**
 * engine/process: the stage machine over a film's stage graph, loaded as data (S3, D11). Its state
 * is the journal's alone (a `stage` row is a submission, a `gate` row a gate's state), so a restarted
 * engine carries on where it stopped.
 *
 * In `film` mode a stage is done once it is submitted and its gate, if any, is approved; work on
 * any other stage is refused, naming what the engine expected. In `lab` mode (D13) a gate does not
 * hold the stages after it: submitting a later stage journals each earlier undecided gate as
 * `skipped: lab`, never as passed, and `promote()` reopens them in order once the film is back in
 * `film` mode.
 */
import {
  type ApiError,
  type Gate,
  type GateDecideResponse,
  type GateWaitResponse,
  type Note,
  ProcessDefinition,
  type ProcessMode,
  Slug,
  Stage,
  type Step,
  type SubmitResponse,
  type Verdict,
} from "@framevise/spec";
import { gateId, openGates } from "../gates/index.ts";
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
}

export interface Process {
  readonly mode: ProcessMode;
  /** The step to do now, or null once every stage is done; refused while a gate holds the film. */
  next(): Step | null;
  /** Records the step's submission; returns the gate to open next, when its stage has one. */
  submit(step: string): SubmitResponse;
  /** Opens the gate of a submitted stage; opening a pending gate again returns it unchanged. */
  openGate(stage: string): { gate_id: string; status: "pending" };
  decide(gateId: string, verdict: Verdict, note?: string): GateDecideResponse;
  wait(gateId: string, maxMs?: number): Promise<GateWaitResponse>;
  putNote(note: unknown): Note;
  /** Refuses a job kind the current step does not allow. */
  checkJob(kind: string): void;
  /** In `film` mode, reopens every gate skipped in lab mode as pending, in stage order. */
  promote(): Gate[];
}

type GateState = "unopened" | "pending" | "approve" | "changes" | "skipped";

interface View {
  stage: Stage;
  index: number;
  submitted: boolean;
  gate?: { id: string; slug: string; state: GateState };
}

/** Loads the definition and the film's journal state; refuses a definition that cannot run. */
export function openProcess({ journal, film, dir, definition }: ProcessOptions): Process {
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

  const gates = openGates(journal, film, dir);
  const lab = def.mode === "lab";

  const views = (): View[] => {
    const submitted = new Set(journal.stages(film).map((s) => s.id));
    const latest = new Map(journal.gates(film).map((g) => [g.gate_id, g]));
    return def.stages.map((stage, index) => {
      const view: View = { stage, index, submitted: submitted.has(stage.id) };
      if (stage.gate) {
        const id = gateId(film, stage.gate);
        view.gate = { id, slug: stage.gate, state: stateOf(latest.get(id)) };
      }
      return view;
    });
  };
  const done = (v: View) => {
    if (!v.submitted) return false;
    if (lab) return v.gate?.state !== "changes";
    return !v.gate || v.gate.state === "approve";
  };
  const current = (all = views()) => all.find((v) => !done(v));
  /** A stage that may be (re)submitted: not yet submitted, or its gate unopened or sent back. */
  const open = (v: View) =>
    !v.submitted || v.gate?.state === "unopened" || v.gate?.state === "changes";

  const refuse = (v: View | undefined): never => {
    if (v) throw new RefusalError(outOfOrder(v));
    throw new RefusalError({ error: "out_of_order", message: `every stage of ${film} is done` });
  };
  const find = (id: string) => {
    const v = views().find((x) => x.stage.id === id);
    if (!v) throw new RefusalError({ error: "not_found", message: `no stage ${id} in ${film}` });
    return v;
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
  });

  return {
    mode: def.mode,
    next: () => {
      const cur = current();
      if (!cur) return null;
      return !cur.submitted || cur.gate?.state === "changes" ? step(cur) : refuse(cur);
    },
    submit: (id) => {
      const v = find(id);
      const all = views();
      const cur = current(all);
      if (v.index !== cur?.index || !open(cur)) return refuse(cur);
      const record = parseRecord(Stage, v.stage, "stage");
      const skipped = lab ? runPast(all.slice(0, v.index)) : [];
      journal.transaction(() => {
        journal.appendStage(film, record);
        for (const gate of skipped) gates.append(gate);
      });
      if (skipped.length > 0) gates.project();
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
      gates.project();
      return { gate_id: v.gate.id, status: "pending" };
    },
    decide: (id, verdict, note) => gates.decide(id, verdict, note),
    wait: (id, maxMs) => gates.wait(id, maxMs),
    putNote: (note) => gates.putNote(note),
    checkJob: (kind) => {
      const cur = current();
      if (cur && open(cur) && cur.stage.allowedJobs.includes(kind)) return;
      if (!cur || !open(cur)) return refuse(cur);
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
      const reopened: Gate[] = views().flatMap((v) =>
        v.gate?.state === "skipped"
          ? [{ gate_id: v.gate.id, stage: v.stage.id, status: "pending" } as const]
          : [],
      );
      if (reopened.length === 0) return [];
      journal.transaction(() => {
        for (const gate of reopened) gates.append(gate);
      });
      gates.project();
      return reopened;
    },
  };
}

/** The `skipped: lab` rows for the undecided gates (unopened or pending) of the stages run past. */
function runPast(earlier: View[]): Gate[] {
  const rows: Gate[] = [];
  for (const { stage, gate } of earlier) {
    if (gate?.state === "unopened" || gate?.state === "pending") {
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
  if (!v.submitted) {
    return say("unsubmitted", `run framevise next: do step ${id}, then framevise submit ${id}`);
  }
  switch (v.gate?.state) {
    case "unopened":
      return say("unopened", `run framevise gate open ${id}`);
    case "pending":
      return say("pending", `run framevise gate wait ${v.gate.id}`);
    case "changes":
      return say("changes", `the owner asked for changes: redo ${id}, then framevise submit ${id}`);
    case "skipped":
      return say("skipped", "promote the film to film mode: its skipped gates open in order");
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
