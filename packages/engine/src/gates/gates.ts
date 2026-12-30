/**
 * engine/gates: the gate lifecycle for one film (plan § 2.2). A gate is pending, decided or skipped
 * in lab mode; a decision is journaled first and then projected into the film folder (S9, D3). The
 * process decides when a gate may open; this module keeps the records and answers the waits.
 */
import {
  Decision,
  Gate,
  type GateDecideResponse,
  type GateWaitResponse,
  Note,
  Slug,
  type Verdict,
} from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "../process/refusal.ts";
import { assertNoteId, project } from "./projection.ts";

/**
 * The gate-id grammar the desktop's deep links accept (`framevise://gate/<id>`, T1): an ASCII
 * letter or digit, then letters, digits, `.`, `_` or `-`, 128 characters at most.
 */
export const GATE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** What a refusal on a gate skipped in lab mode tells the caller to do next. */
export const SKIPPED_HINT = "promote the film to film mode: its skipped gates open in order";

/** The longest a `wait` holds, well inside the hosts' 2-minute shell timeout (plan § 4.2). */
export const MAX_WAIT_MS = 45_000;

/**
 * A gate's id: `<film-slug>.<gate-slug>`, one id per film and gate, kept across rounds. Unique in
 * the user's one journal, so a wait or a decision that names only the id finds its film.
 */
export function gateId(film: string, gate: string): string {
  const id = `${film}.${gate}`;
  if (!Slug.safeParse(film).success || !Slug.safeParse(gate).success || !GATE_ID.test(id)) {
    throw new RefusalError({
      error: "validation",
      message: `gate id ${JSON.stringify(id)} must be <film-slug>.<gate-slug>, 128 characters at most`,
    });
  }
  return id;
}

/** The film and gate slugs a gate id names: slugs hold no `.`, so it splits on the first one. */
export function splitGateId(id: string): { film: string; gate: string } | undefined {
  const dot = id.indexOf(".");
  if (dot < 0) return undefined;
  const film = id.slice(0, dot);
  const gate = id.slice(dot + 1);
  return Slug.safeParse(film).success && Slug.safeParse(gate).success ? { film, gate } : undefined;
}

/** What the owner decides on a gate: the verdict, a note, and the id of the option picked. */
export interface Choice {
  verdict: Verdict;
  note?: string | undefined;
  pick?: string | undefined;
  /** Of a new film's step: where the words were written, and that the user brought the step. */
  from?: Decision["from"];
  brought?: boolean | undefined;
  changes?: Decision["changes"];
  moments?: Decision["moments"];
  mix?: Decision["mix"];
}

export interface Gates {
  /** The gate's latest state, or undefined when it never opened. */
  get(id: string): Gate | undefined;
  /** Parses and appends a gate row; the caller holds the transaction and calls `changed` after. */
  append(gate: Gate): void;
  /**
   * Decides a pending gate once; a gate already decided or skipped is refused. The decision keeps
   * the options the stage's latest submission offered, and the pick, which must be one of them.
   * `follow` runs in the decision's transaction, after it is appended, and returns gate rows to
   * append with it.
   */
  decide(id: string, choice: Choice, follow?: () => Gate[]): GateDecideResponse;
  /**
   * Answers at once when the gate is decided; otherwise holds until it is, or until `maxMs`
   * (capped at `MAX_WAIT_MS`) and answers `pending`. Asking again returns the same decision. A
   * gate skipped in lab mode is refused, including one skipped while the wait holds.
   */
  wait(id: string, maxMs?: number): Promise<GateWaitResponse>;
  /** Parses a note, appends its new state and projects it. */
  putNote(note: unknown): Note;
  /** The same for several, all of them or none. */
  putNotes(notes: readonly unknown[]): Note[];
  /** After a committed write: wakes the waits on `ids`, then projects. */
  changed(ids: readonly string[]): void;
  /** Rewrites `decisions/` and `notes/` in the film folder from the journal alone. */
  project(): void;
}

/**
 * The gates of `film` (its slug), projected into the folder `dir`. Waits are answered by this
 * instance's writes, so the engine keeps one instance per film. The journal is the truth: when a
 * projection fails after a write has been journaled, `onProjectionError` hears of it and the write
 * still stands, to be projected again by the next one.
 */
export function openGates(
  journal: Journal,
  film: string,
  dir: string,
  onProjectionError: (error: unknown) => void,
): Gates {
  /** Each waiter settles its wait if the gate now has an answer, and says whether it did. */
  const waiters = new Map<string, Set<() => boolean>>();

  const get = (id: string) => journal.gates(film).find((g) => g.gate_id === id);
  const found = (id: string) => {
    const gate = get(id);
    if (!gate) throw new RefusalError({ error: "not_found", message: `no gate ${id} in ${film}` });
    return gate;
  };
  const slugOf = (id: string) => id.slice(film.length + 1);
  /** The options the stage's latest submission offered, if it offered any. */
  const offered = (stage: string) =>
    journal.submissions(film).findLast((s) => s.stage.id === stage)?.stage.options;
  const answer = (id: string): GateWaitResponse | undefined => {
    const gate = found(id);
    if (gate.status === "skipped") {
      throw new RefusalError({
        error: "out_of_order",
        message: `gate ${id} was skipped in lab mode`,
        expected: { gate: slugOf(id), status: "skipped" },
        hint: SKIPPED_HINT,
      });
    }
    if (gate.status !== "decided") return undefined;
    const notes = journal.notes(film).filter((n) => n.state !== "closed");
    return { status: "decided", decision: gate.decision, notes };
  };
  const parsed = (input: unknown): Note => {
    const note = parseRecord(Note, input, "note");
    assertNoteId(note.id);
    return note;
  };
  const projectFilm = () => project(journal, film, dir);
  const changed = (ids: readonly string[]) => {
    for (const id of ids) {
      const set = waiters.get(id);
      for (const settle of set ?? []) if (settle()) set?.delete(settle);
      if (set?.size === 0) waiters.delete(id);
    }
    try {
      projectFilm();
    } catch (e) {
      onProjectionError(e);
    }
  };

  return {
    get,
    append: (gate) => {
      journal.appendGate(film, parseRecord(Gate, gate, "gate"));
    },
    decide: (id, { verdict, note, pick, from, brought, changes, moments, mix }, follow) => {
      const gate = found(id);
      if (gate.status !== "pending") {
        throw new RefusalError({
          error: "out_of_order",
          message: `gate ${id} is ${gate.status}, not pending`,
          expected: { gate: slugOf(id), status: gate.status },
          ...(gate.status === "skipped" ? { hint: SKIPPED_HINT } : {}),
        });
      }
      const options = offered(gate.stage);
      if (pick !== undefined && !options?.some((o) => o.id === pick)) {
        throw new RefusalError({
          error: "validation",
          message: options
            ? `gate ${id} offers no option ${pick}; it offers ${options.map((o) => o.id).join(", ")}`
            : `gate ${id} offers no options to pick from`,
        });
      }
      const decision = parseRecord(
        Decision,
        {
          verdict,
          ...(note === undefined ? {} : { note }),
          at: new Date().toISOString(),
          ...(options === undefined ? {} : { options }),
          ...(pick === undefined ? {} : { pick }),
          ...(from === undefined ? {} : { from }),
          ...(brought ? { brought } : {}),
          ...(changes?.length ? { changes } : {}),
          ...(moments ? { moments } : {}),
          ...(mix ? { mix } : {}),
        },
        "decision",
      );
      const decided = parseRecord(
        Gate,
        { gate_id: id, stage: gate.stage, status: "decided", decision },
        "gate",
      );
      const opened = journal.transaction(() => {
        journal.appendDecision(film, id, decision);
        journal.appendGate(film, decided);
        const rows = (follow?.() ?? []).map((row) => parseRecord(Gate, row, "gate"));
        for (const row of rows) journal.appendGate(film, row);
        return rows;
      });
      changed([id, ...opened.map((g) => g.gate_id)]);
      return { gate_id: id, status: "decided", decision };
    },
    wait: async (id, maxMs = MAX_WAIT_MS) => {
      if (!Number.isInteger(maxMs) || maxMs <= 0) {
        throw new RefusalError({
          error: "bad_request",
          message: "maxMs must be a positive integer",
        });
      }
      const now = answer(id);
      if (now) return now;
      return new Promise((resolve, reject) => {
        const set = waiters.get(id) ?? new Set();
        waiters.set(id, set);
        const timer = setTimeout(
          () => {
            set.delete(settle);
            resolve({ status: "pending", polled_at: new Date().toISOString() });
          },
          Math.min(maxMs, MAX_WAIT_MS),
        );
        function settle(): boolean {
          let result: GateWaitResponse | undefined;
          try {
            result = answer(id);
          } catch (e) {
            clearTimeout(timer);
            reject(e);
            return true;
          }
          if (!result) return false;
          clearTimeout(timer);
          resolve(result);
          return true;
        }
        set.add(settle);
      });
    },
    putNote: (input) => {
      const note = parsed(input);
      journal.appendNote(film, note);
      changed([]);
      return note;
    },
    putNotes: (inputs) => {
      const notes = inputs.map(parsed);
      journal.transaction(() => {
        for (const note of notes) journal.appendNote(film, note);
      });
      changed([]);
      return notes;
    },
    changed,
    project: projectFilm,
  };
}
