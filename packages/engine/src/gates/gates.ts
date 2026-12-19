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

export interface Gates {
  /** The gate's latest state, or undefined when it never opened. */
  get(id: string): Gate | undefined;
  /** Parses and appends a gate row; the caller holds the transaction and projects after it. */
  append(gate: Gate): void;
  /** Decides a pending gate once; a gate already decided or skipped is refused. */
  decide(id: string, verdict: Verdict, note?: string): GateDecideResponse;
  /**
   * Answers at once when the gate is decided; otherwise holds until it is, or until `maxMs`
   * (capped at `MAX_WAIT_MS`) and answers `pending`. Asking again returns the same decision.
   */
  wait(id: string, maxMs?: number): Promise<GateWaitResponse>;
  /** Parses a note, appends its new state and projects it. */
  putNote(note: unknown): Note;
  /** Rewrites `decisions/` and `notes/` in the film folder from the journal alone. */
  project(): void;
}

/**
 * The gates of `film` (its slug), projected into the folder `dir`. Waits are answered by this
 * instance's `decide`, so the engine keeps one instance per film.
 */
export function openGates(journal: Journal, film: string, dir: string): Gates {
  const waiters = new Map<string, Set<() => void>>();

  const get = (id: string) => journal.gates(film).find((g) => g.gate_id === id);
  const found = (id: string) => {
    const gate = get(id);
    if (!gate) throw new RefusalError({ error: "not_found", message: `no gate ${id} in ${film}` });
    return gate;
  };
  const answer = (id: string): GateWaitResponse | undefined => {
    const gate = found(id);
    if (gate.status !== "decided") return undefined;
    const notes = journal.notes(film).filter((n) => n.state !== "closed");
    return { status: "decided", decision: gate.decision, notes };
  };
  const projectFilm = () => project(journal, film, dir);

  return {
    get,
    append: (gate) => {
      journal.appendGate(film, parseRecord(Gate, gate, "gate"));
    },
    decide: (id, verdict, note) => {
      const gate = found(id);
      if (gate.status !== "pending") {
        throw new RefusalError({
          error: "out_of_order",
          message: `gate ${id} is ${gate.status}, not pending`,
          expected: { gate: id.slice(film.length + 1), status: gate.status },
        });
      }
      const decision = parseRecord(
        Decision,
        { verdict, ...(note === undefined ? {} : { note }), at: new Date().toISOString() },
        "decision",
      );
      const decided = parseRecord(
        Gate,
        { gate_id: id, stage: gate.stage, status: "decided", decision },
        "gate",
      );
      journal.transaction(() => {
        journal.appendDecision(film, id, decision);
        journal.appendGate(film, decided);
      });
      projectFilm();
      for (const wake of waiters.get(id) ?? []) wake();
      waiters.delete(id);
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
      return new Promise((resolve) => {
        const set = waiters.get(id) ?? new Set();
        waiters.set(id, set);
        const timer = setTimeout(
          () => {
            set.delete(wake);
            resolve({ status: "pending", polled_at: new Date().toISOString() });
          },
          Math.min(maxMs, MAX_WAIT_MS),
        );
        function wake() {
          clearTimeout(timer);
          resolve(answer(id) ?? { status: "pending", polled_at: new Date().toISOString() });
        }
        set.add(wake);
      });
    },
    putNote: (input) => {
      const note = parseRecord(Note, input, "note");
      assertNoteId(note.id);
      journal.appendNote(film, note);
      projectFilm();
      return note;
    },
    project: projectFilm,
  };
}
