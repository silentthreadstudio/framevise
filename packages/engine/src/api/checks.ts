/**
 * `framevise check`: the runner behind the `check` route. A run can take minutes, longer than one
 * request may be held, so a call answers within `CHECK_WAIT_MS` with `pending` and a run id, and
 * the same call with that id waits on it. A call with no id starts a new run, so an answer is
 * never a run made before it was asked. Runs go one at a time, and one that nobody asks after for
 * `CHECK_ABANDON_MS` is stopped. The film folder is read when its run starts, and a run whose
 * files changed under it is refused. The report is written to `critique/checks.json` in the film
 * folder: each kind run replaces what that file said of it, and the rest is kept.
 */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CHECK_WAIT_MS,
  type CheckKindReport,
  type CheckRequest,
  type CheckResponse,
  CheckSummary,
  type FormatId,
} from "@framevise/spec";
import { type CheckKind, type CheckReport, verdictOf } from "../checks/report.ts";
import { CHECK_KINDS, filmFiles, runChecks } from "../checks/run.ts";
import { readFilm } from "../film/read.ts";
import { withSignal } from "../media/exec.ts";
import { filmTarget } from "../media/stills.ts";
import { RefusalError } from "../process/index.ts";

export const CHECKS_REPORT = "critique/checks.json";
/** How long a run waits for someone to ask after it before it is stopped. */
export const CHECK_ABANDON_MS = 30_000;
const NOTE =
  "Whether a render was made from the film as it is now cannot be proved: nothing records yet what a render was made from. A render older than the film's files is not judged.";

interface Run {
  dir: string;
  film: string;
  kind: string;
  format?: FormatId;
  started: boolean;
  done: number;
  total: number;
  stop: AbortController;
  /** Requests waiting on it now. */
  waiting: number;
  abandon?: ReturnType<typeof setTimeout>;
  finished: Promise<void>;
  result?: { summary: CheckSummary } | { error: unknown };
}

export interface Checks {
  check(dir: string, request: CheckRequest): Promise<CheckResponse>;
}

export function createChecks(options: { abandonMs?: number } = {}): Checks {
  const abandonMs = options.abandonMs ?? CHECK_ABANDON_MS;
  const runs = new Map<string, Run>();
  let running: Run | undefined;
  let last = Promise.resolve();

  /** Runs the kinds over the folder as it is now, and writes what they found. */
  const judge = async (run: Run, kinds: readonly CheckKind[]): Promise<CheckSummary> => {
    const before = filmFiles(run.dir);
    const folder = readFilm(run.dir);
    const at = new Date().toISOString();
    const { signal } = run.stop;
    // Under the signal the checks' programs stop with the run, and die with the engine.
    const reports = await withSignal(signal, () =>
      runChecks(folder, kinds, {
        ...(run.format ? { format: run.format } : {}),
        signal,
        onReport: () => run.done++,
      }),
    );
    const entries = entriesOf(folder.dir, reports, at, run.format);
    const changed = firstChange(before, filmFiles(run.dir));
    if (changed !== undefined) {
      throw new RefusalError({
        error: "validation",
        message: `the film changed while it was checked (${changed}): run framevise check again`,
      });
    }
    const asked = { kind: run.kind, ...(run.format ? { format: run.format } : {}) };
    const summary = summarize(folder.film.id, asked, at, entries);
    return write(folder.dir, summary, kinds, run.format);
  };

  const start = (dir: string, request: CheckRequest): string => {
    const kinds = kindsOf(request.kind);
    const { film } = readFilm(dir);
    const { format } = request;
    if (format && !Object.hasOwn(film.formats, format)) {
      throw new RefusalError({
        error: "validation",
        message: `the film has no format ${format}; it has ${Object.keys(film.formats).join(", ")}`,
      });
    }
    const run: Run = {
      dir,
      film: film.id,
      kind: request.kind ?? "all",
      ...(format ? { format } : {}),
      started: false,
      done: 0,
      total: kinds.length,
      stop: new AbortController(),
      waiting: 0,
      finished: Promise.resolve(),
    };
    const work = async () => {
      if (run.stop.signal.aborted) return;
      running = run;
      run.started = true;
      try {
        run.result = { summary: await judge(run, kinds) };
      } catch (error) {
        run.result = { error };
      }
      running = undefined;
    };
    run.finished = last.then(work);
    last = run.finished;
    const id = randomUUID();
    runs.set(id, run);
    return id;
  };

  return {
    async check(dir, request) {
      const id = request.run ?? start(dir, request);
      const run = runs.get(id);
      if (!run || run.dir !== dir) {
        throw new RefusalError({
          error: "not_found",
          message: `no check run ${id} of this film: run framevise check again`,
        });
      }
      clearTimeout(run.abandon);
      run.waiting++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        run.finished,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.min(request.maxMs ?? CHECK_WAIT_MS, CHECK_WAIT_MS));
        }),
      ]);
      clearTimeout(timer);
      run.waiting--;
      const { result, done, total } = run;
      if (!result) {
        if (run.waiting === 0) {
          run.abandon = setTimeout(() => {
            run.stop.abort();
            runs.delete(id);
          }, abandonMs);
          run.abandon.unref?.();
        }
        const behind =
          !run.started && running ? `check ${running.kind} of the film ${running.film}` : undefined;
        return { status: "pending", run: id, done, total, ...(behind ? { behind } : {}) };
      }
      runs.delete(id);
      if ("error" in result) throw result.error;
      return { status: "done", ...result.summary };
    },
  };
}

/** The kinds a request names; the engine owns the list and answers an unknown one. */
function kindsOf(kind = "all"): readonly CheckKind[] {
  if (kind === "all") return CHECK_KINDS;
  const known = CHECK_KINDS.find((k) => k === kind);
  if (known) return [known];
  throw new RefusalError({
    error: "bad_request",
    message: `no check ${JSON.stringify(kind)}; the checks are all, ${CHECK_KINDS.join(", ")}`,
  });
}

/** A file's SHA-256, read in pieces: a deliverable may be larger than a buffer. */
function digest(path: string): string {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, "r");
  try {
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
      hash.update(chunk.subarray(0, n));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

/** The first file that was added, removed or written between two readings of the folder. */
function firstChange(
  before: ReturnType<typeof filmFiles>,
  after: ReturnType<typeof filmFiles>,
): string | undefined {
  return [...new Set([...before.keys(), ...after.keys()])].sort().find((path) => {
    const [a, b] = [before.get(path), after.get(path)];
    return !a || !b || a.size !== b.size || a.mtimeMs !== b.mtimeMs || a.ino !== b.ino;
  });
}

/** Each report with its date, its verdicts and the hash of each file it judged. */
function entriesOf(
  dir: string,
  reports: readonly CheckReport[],
  at: string,
  format: FormatId | undefined,
): CheckKindReport[] {
  const hashes = new Map<string, string | undefined>();
  const hashOf = (path: string) => {
    if (!hashes.has(path)) {
      try {
        hashes.set(path, digest(join(dir, path)));
      } catch {
        // A file a beat names and does not have is not one that was judged.
        hashes.set(path, undefined);
      }
    }
    return hashes.get(path);
  };
  return reports.map((r) => ({
    kind: r.kind,
    ...(format ? { format } : {}),
    at,
    verdict: verdictOf(r.findings),
    ok: r.ok,
    files: (r.files ?? []).flatMap((path) => {
      const sha256 = hashOf(path);
      return sha256 === undefined ? [] : [{ path, sha256 }];
    }),
    findings: r.findings.map((f) => ({ verdict: verdictOf([f]), ...f })),
  }));
}

/** The entries with their findings counted. */
function summarize(
  film: string,
  asked: CheckSummary["asked"],
  at: string,
  reports: CheckKindReport[],
): CheckSummary {
  const all = reports.flatMap((r) => r.findings);
  const count = (ok: boolean | null) => all.filter((f) => f.ok === ok).length;
  return {
    film,
    asked,
    at,
    note: NOTE,
    verdict: verdictOf(all),
    passed: count(true),
    failed: count(false),
    notJudged: count(null),
    written: CHECKS_REPORT,
    reports,
  };
}

/**
 * What the file keeps of its older reports when `kinds` ran again: every other kind, and, when
 * one format ran, what a kind said of the other formats.
 */
function kept(
  text: string,
  kinds: readonly CheckKind[],
  format: FormatId | undefined,
): CheckKindReport[] {
  let old: CheckSummary;
  try {
    old = CheckSummary.parse(JSON.parse(text));
  } catch {
    return [];
  }
  return old.reports.flatMap((r) => {
    if (!(kinds as readonly string[]).includes(r.kind)) return [r];
    if (!format || r.format === format) return [];
    const findings = r.findings.filter((f) => f.format !== undefined && f.format !== format);
    if (findings.length === 0) return [];
    const ok = findings.every((f) => f.ok === true);
    return [{ ...r, findings, ok, verdict: verdictOf(findings) }];
  });
}

/**
 * Writes the report inside the film folder, over the older one, and answers with this run's own
 * summary. A report that cannot be written says why: what the run found is not lost.
 */
function write(
  dir: string,
  summary: CheckSummary,
  kinds: readonly CheckKind[],
  format: FormatId | undefined,
): CheckSummary {
  try {
    const file = filmTarget(dir, CHECKS_REPORT);
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const order = (r: CheckKindReport) => (CHECK_KINDS as readonly string[]).indexOf(r.kind);
    const reports = [...kept(text, kinds, format), ...summary.reports];
    reports.sort((a, b) => order(a) - order(b));
    const all = summarize(summary.film, summary.asked, summary.at, reports);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
    return summary;
  } catch (e) {
    const problem = `${CHECKS_REPORT} cannot be written: ${e instanceof Error ? e.message : e}`;
    return { ...summary, written: null, problem };
  }
}
