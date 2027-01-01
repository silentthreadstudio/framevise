/**
 * The journal: the engine's process state in one SQLite file per user. Every append goes to one
 * log, scoped by film, so the log is the event history and each record's latest row is its current
 * state. One process holds the file: WAL in exclusive locking mode refuses a second writer at open,
 * and the OS drops the lock if the engine dies.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Decision,
  FindKind,
  Gate,
  GateId,
  Job,
  Note,
  RoomFind,
  RoomWorkPicture,
  ShownMedia,
  StepId,
  Submission,
  TeamAnswer,
  ToolId,
  ToolSuggest,
} from "@framevise/spec";
import { openRuntimeDb } from "./db/index.ts";
import type { Db, OpenDb, Statement } from "./db/port.ts";
import { migrate } from "./migrations.ts";

/** A decision as the journal keeps it: the gate it decides, and its `seq` in the log. */
export interface DecisionEntry {
  gate_id: GateId;
  decision: Decision;
  seq: number;
}

/**
 * What the engine knows of an approval beyond the owner's decision: the hashes of its inputs as its
 * step was submitted and as it was approved with them, that it was kept through a redo, or that it was opened again. `resend` also asks for
 * the step to be submitted again.
 */
export type ApprovalRecord = { gate_id: GateId } & (
  | { what: "submitted" | "recorded"; inputs: Record<string, string> }
  | { what: "kept"; reason: string }
  | { what: "reopened"; reason: string; resend: boolean }
);

/**
 * What a host told of a conversation that leads a new film: that it leads it, the user's words and
 * the skills opened, the helpers called and back, one log with the film's steps, so that their order alone says what is newer.
 * `began` is the engine's own, when it made the film.
 */
export type HostRow =
  | { session: string; what: "leads" }
  | { session: string; what: "said"; text: string }
  | { session: string; what: "opened"; skill: string }
  | {
      session: string;
      what: "called";
      /** The host's id of the call; `helper`, of one that was called before and goes on. */
      call: string;
      helper?: string;
      agent: string;
      name?: string;
      task: string;
      step: StepId;
      at: string;
      brings?: FindKind;
      from?: string;
      /** The question of Explore that it works on. */
      question?: string;
      /** The scenes of the film that it makes, by their number in the plan. */
      scenes?: number[];
      /** The pictures it was called with, whose last holder `from` had ended; `to` is itself. */
      handed?: { path: string; from: string; to: string }[];
      /** It was called because a viewer found a problem. */
      found?: { by?: string; words?: string };
    }
  /** Which helper a call started. */
  | { session: string; what: "runs"; call: string; helper: string }
  | { session: string; what: "ended"; call?: string; helper?: string; at: string }
  /** What the Director last wrote to the user. */
  | { session: string; what: "told"; text: string; at: string }
  /** What the user wrote that made the Director begin the film. */
  | { session: string; what: "idea"; text: string }
  /** The team saved a picture or clip of the film. */
  | ({ session: ""; what: "picture"; step: StepId } & Omit<RoomWorkPicture, "handed">)
  | { session: ""; what: "removed"; path: string }
  /** A picture was drawn from a page that sets several side by side, or measures: it is not shown. */
  | { session: ""; what: "sheet"; path: string; bytes: number; at: string }
  /** A find as its file last said, or that the file is gone. */
  | ({ session: ""; what: "find" } & Pick<RoomFind, "id" | "find" | "media" | "at">)
  /** The page of a find was read for its own picture, and that is kept, or it has none. */
  | { session: ""; what: "page"; id: string; source: string; preview?: ShownMedia }
  | { session: ""; what: "lost"; id: string }
  /** What the Director said in the app; `files`: by an idea's id, the team's file it is a copy of. */
  | { session: ""; what: "answer"; answer: TeamAnswer; files?: Record<string, string> }
  /** The user answered while nobody waited for it; and that the Director has the answer since. */
  | { session: ""; what: "unheard" | "heard"; at: string }
  /** The clock of the open step stands still, because nobody works or the computer slept, or goes on. */
  | { session: ""; what: "still" | "goes"; at: string }
  /**
   * The step waits for the user and is worked on since, because of what he wrote; or nobody does any
   * more. Showing it again and his answer end that too.
   */
  | { session: ""; what: "works" | "rests"; at: string }
  /** The Director suggested a tool; and what became of it, `why` where an install failed. */
  | ({ session: ""; what: "suggested" } & Omit<ToolSuggest, "state">)
  | {
      session: "";
      what: "settled";
      tool: ToolId;
      state: "ready" | "failed" | "declined";
      why?: string;
      at: string;
    }
  /**
   * The Director has read that two thirds of a step's time are over, or all of it (`markOf`), or what
   * became of a tool.
   */
  | { session: ""; what: "timed"; mark: string }
  /**
   * `at` is missing of a film that an earlier framevise made, and `rounds` of one whose rounds after
   * comments were not counted from its beginning.
   */
  | { session: ""; what: "began"; at?: string; rounds?: true };

export interface Journal {
  readonly path: string;
  /** Each append returns the record's `seq` in the log, the order of every change in the journal. */
  /** A stage row is a submission: the stage, with the options it offered when it offered any. */
  appendStage(film: string, stage: Submission): number;
  appendGate(film: string, gate: Gate): number;
  appendDecision(film: string, gateId: GateId, decision: Decision): number;
  appendNote(film: string, note: Note): number;
  appendJob(film: string, job: Job): number;
  appendApproval(film: string, record: ApprovalRecord): number;
  appendHost(film: string, row: HostRow): number;
  /** Each record's latest state, in the order the records first appeared. */
  stages(film: string): Submission[];
  gates(film: string): Gate[];
  notes(film: string): Note[];
  /** Every state of every note, oldest first, with its `seq`: when it was sent. */
  noteRows(film: string): { seq: number; note: Note }[];
  jobs(film: string): Job[];
  /** Every decision, oldest first: a decision is history, never replaced. */
  decisions(film: string): DecisionEntry[];
  /**
   * Every stage row, oldest first, with its `seq`: the history behind `stages()`, so a reader can
   * order a submission against the decisions around it.
   */
  submissions(film: string): { seq: number; stage: Submission }[];
  /** Every approval record, oldest first, with its `seq`. */
  approvals(film: string): { seq: number; record: ApprovalRecord }[];
  /** Every row a host told, oldest first, with its `seq`. */
  host(film: string): { seq: number; row: HostRow }[];
  /** Every row of one conversation, whatever film it led then. */
  toldBy(session: string): { seq: number; row: HostRow }[];
  /** The film the conversation told of last, or undefined. */
  ledBy(session: string): string | undefined;
  /** The `seq` of the latest row, of `film` alone when it is given; 0 when there is none. */
  lastSeq(film?: string): number;
  /**
   * Runs `fn` as one transaction: every append in it lands, or none does. Transactions do not
   * nest: calling this inside `fn` throws, and the outer transaction rolls back unless `fn` catches.
   * When the rollback itself fails and leaves the transaction open (or the state cannot be read),
   * every later call but `close()` retries the rollback first and throws JournalStuckError until it
   * succeeds or the journal reopens.
   */
  transaction<T>(fn: () => T): T;
  /** Releases the file and its lock. A second call does nothing; any other call then throws. */
  close(): void;
}

/** Another process (or connection) already holds this journal. */
export class JournalBusyError extends Error {
  override name = "JournalBusyError";
}

/** The journal was used after `close()`. */
export class JournalClosedError extends Error {
  override name = "JournalClosedError";
}

/** A transaction failed and could not be rolled back, so the journal refuses use until it can. */
export class JournalStuckError extends Error {
  override name = "JournalStuckError";
}

type Kind = "stage" | "gate" | "decision" | "note" | "job" | "approval" | "said";

/** Opens the journal at `path`, creating it and running its migrations; refuses a second writer. */
export function openJournal(path: string, openDb: OpenDb = openRuntimeDb): Journal {
  mkdirSync(dirname(path), { recursive: true });
  const db = openDb(path);
  try {
    take(db, path);
    inTransaction(db, () => migrate(db));
  } catch (e) {
    db.close();
    throw isBusy(e) ? new JournalBusyError(`journal ${path} is open in another writer`) : e;
  }
  return journalOn(db, path);
}

/** WAL in exclusive locking mode: the first write takes the file's lock and keeps it until close. */
function take(db: Db, path: string): void {
  db.exec("PRAGMA busy_timeout = 0");
  db.exec("PRAGMA locking_mode = EXCLUSIVE");
  const mode = db.prepare("PRAGMA journal_mode = WAL").get()?.journal_mode;
  if (mode !== "wal") throw new Error(`journal ${path} could not switch to WAL (got ${mode})`);
}

/**
 * Runs `fn` between BEGIN and COMMIT. When `fn` or the COMMIT throws, it rolls back and rethrows
 * that error; a ROLLBACK that fails too becomes the error's `cause` instead of hiding it, and
 * `stuck` is called unless the transaction reads as ended: a state it cannot read counts as open,
 * as `unstick()` reads it. SQLite has no nested BEGIN, so a transaction started inside another
 * throws.
 */
function inTransaction<T>(db: Db, fn: () => T, stuck?: () => void): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch (rollback) {
      if (transactionState(db) !== false) stuck?.();
      keepCause(e, rollback);
    }
    throw e;
  }
}

/**
 * Whether `db` is inside a transaction, or `undefined` when it cannot tell (the adapters throw once
 * closed). Read in error paths, where a throw would replace the error being handled.
 */
function transactionState(db: Db): boolean | undefined {
  try {
    return db.inTransaction();
  } catch {
    return undefined;
  }
}

/**
 * Sets `cause` on `e` when it is an Error with none; a value that refuses it (frozen, with a `cause`
 * accessor that throws, or a Proxy whose traps throw) is left as it is.
 */
function keepCause(e: unknown, cause: unknown): void {
  try {
    if (e instanceof Error && e.cause === undefined) e.cause = cause;
  } catch {
    // Throwing here would replace the error the caller needs to see.
  }
}

function isBusy(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const { code, errcode, errno } = e as { code?: unknown; errcode?: unknown; errno?: unknown };
  const primary = Number(errcode ?? errno) & 0xff;
  return code === "SQLITE_BUSY" || primary === 5;
}

function journalOn(db: Db, path: string): Journal {
  const insert = db.prepare("INSERT INTO log (film, kind, key, body) VALUES (?, ?, ?, ?)");
  const latest = db.prepare(
    `SELECT log.body FROM log
     JOIN (SELECT min(seq) AS first, max(seq) AS last FROM log
           WHERE film = ? AND kind = ? GROUP BY key) AS rec ON log.seq = rec.last
     ORDER BY rec.first`,
  );
  const history = db.prepare(
    "SELECT seq, key, body FROM log WHERE film = ? AND kind = ? ORDER BY seq",
  );

  const led = db.prepare(
    "SELECT film FROM log WHERE kind = 'said' AND key = ? ORDER BY seq DESC LIMIT 1",
  );
  const told = db.prepare("SELECT seq, body FROM log WHERE kind = 'said' AND key = ? ORDER BY seq");
  const last = db.prepare("SELECT max(seq) AS seq FROM log");
  const lastOf = db.prepare("SELECT max(seq) AS seq FROM log WHERE film = ?");

  let closed = false;
  // A failed ROLLBACK left the connection inside the transaction: until a ROLLBACK succeeds, every
  // write would join it and every read would see its rows.
  let stuck = false;
  const live = () => {
    if (closed) throw new JournalClosedError(`journal ${path} is closed`);
    if (stuck) unstick();
  };
  const unstick = () => {
    try {
      db.exec("ROLLBACK");
    } catch (e) {
      if (transactionState(db) !== false) {
        throw new JournalStuckError(`journal ${path} cannot roll back a failed transaction`, {
          cause: e,
        });
      }
    }
    stuck = false;
  };

  const append = (film: string, kind: Kind, key: string, body: unknown) => {
    live();
    return insert.run(film, kind, key, JSON.stringify(body));
  };
  const current = <T>(stmt: Statement, film: string, kind: Kind): T[] => {
    live();
    return stmt.all(film, kind).map((row) => JSON.parse(String(row.body)) as T);
  };

  return {
    path,
    appendStage: (film, stage) => append(film, "stage", stage.id, stage),
    appendGate: (film, gate) => append(film, "gate", gate.gate_id, gate),
    appendDecision: (film, gateId, decision) => append(film, "decision", gateId, decision),
    appendNote: (film, note) => append(film, "note", note.id, note),
    appendJob: (film, job) => append(film, "job", job.id, job),
    appendApproval: (film, record) => append(film, "approval", record.gate_id, record),
    appendHost: (film, row) => append(film, "said", row.session, row),
    stages: (film) => current<Submission>(latest, film, "stage"),
    gates: (film) => current<Gate>(latest, film, "gate"),
    notes: (film) => current<Note>(latest, film, "note"),
    noteRows: (film) => {
      live();
      return history.all(film, "note").map((row) => ({
        seq: Number(row.seq),
        note: JSON.parse(String(row.body)) as Note,
      }));
    },
    jobs: (film) => current<Job>(latest, film, "job"),
    decisions: (film) => {
      live();
      return history.all(film, "decision").map((row) => ({
        gate_id: String(row.key),
        decision: JSON.parse(String(row.body)) as Decision,
        seq: Number(row.seq),
      }));
    },
    submissions: (film) => {
      live();
      return history.all(film, "stage").map((row) => ({
        seq: Number(row.seq),
        stage: JSON.parse(String(row.body)) as Submission,
      }));
    },
    approvals: (film) => {
      live();
      return history.all(film, "approval").map((row) => ({
        seq: Number(row.seq),
        record: JSON.parse(String(row.body)) as ApprovalRecord,
      }));
    },
    host: (film) => {
      live();
      return history.all(film, "said").map((row) => ({
        seq: Number(row.seq),
        row: JSON.parse(String(row.body)) as HostRow,
      }));
    },
    toldBy: (session) => {
      live();
      return told.all(session).map((row) => ({
        seq: Number(row.seq),
        row: JSON.parse(String(row.body)) as HostRow,
      }));
    },
    ledBy: (session) => {
      live();
      const film = led.get(session)?.film;
      return film === undefined ? undefined : String(film);
    },
    lastSeq: (film) => {
      live();
      return Number((film === undefined ? last.get() : lastOf.get(film))?.seq ?? 0);
    },
    transaction: (fn) => {
      live();
      return inTransaction(db, fn, () => {
        stuck = true;
      });
    },
    close: () => {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
