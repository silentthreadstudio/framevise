/**
 * `framevise check`: the runner behind the `check` route. A run can take minutes, longer than one
 * request may be held, so a call answers within `CHECK_WAIT_MS` with `pending` and a run id, and
 * the same call with that id waits on it. A call with no id starts a new run, so an answer is
 * never a run made before it was asked. Runs go one at a time, and one that nobody asks after for
 * `CHECK_ABANDON_MS` is stopped. The film folder is read when its run starts, and a run whose
 * files changed under it is refused.
 *
 * The report, `critique/checks.json` in the film folder, is a table with one cell for each kind and
 * format. A run writes the cells it was asked for. Each cell holds the hash of the files it judged
 * and the film's fingerprint; one that no longer matches reads as not judged, and the verdict is
 * computed from the table after that, so nothing judged on an older film counts.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { CHECK_KINDS, FORMAT_KINDS, runChecks } from "../checks/run.ts";
import { type FilmState, fileDigest, filmState } from "../film/fingerprint.ts";
import { readFilm } from "../film/read.ts";
import { withSignal } from "../media/exec.ts";
import { filmTarget } from "../media/stills.ts";
import { RefusalError } from "../process/index.ts";

export const CHECKS_REPORT = "critique/checks.json";
/** How long a run waits for someone to ask after it before it is stopped. */
export const CHECK_ABANDON_MS = 30_000;
const NOTE =
  "Whether a render or stem was made from the film as it is now cannot be proved: nothing records yet what it was made from. One older than the film's files is not judged.";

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

  const digests = new Map<string, string>();

  /** Runs the cells asked for over the folder as it is now, and writes the table. */
  const judge = async (run: Run, kinds: readonly CheckKind[]): Promise<CheckSummary> => {
    const before = filmState(run.dir, digests);
    const folder = readFilm(run.dir);
    const at = new Date().toISOString();
    const { signal } = run.stop;
    const declared = Object.keys(folder.film.formats) as FormatId[];
    const formats = run.format ? declared.filter((f) => f === run.format) : declared;
    const cells: CheckKindReport[] = [];
    for (const { kind, format } of cellsOf(kinds, formats)) {
      // Under the signal the checks' programs stop with the run, and die with the engine.
      const [r] = await withSignal(signal, () =>
        runChecks(folder, [kind], { ...(format ? { format } : {}), signal }),
      );
      const { findings, ok, files = [] } = r as CheckReport;
      cells.push({
        kind,
        ...(format ? { format } : {}),
        at,
        fingerprint: before.fingerprint,
        verdict: verdictOf(findings),
        ok,
        files: files.map((path) => ({ path, sha256: hashOf(folder.dir, path, digests) })),
        findings: findings.map((f) => ({ verdict: verdictOf([f]), ...f })),
      });
      run.done++;
    }
    const changed = firstChange(before.seen, filmState(run.dir, digests).seen);
    if (changed !== undefined) {
      throw new RefusalError({
        error: "validation",
        message: `the film changed while it was checked (${changed}): run framevise check again`,
      });
    }
    const asked = { kind: run.kind, ...(run.format ? { format: run.format } : {}) };
    const head = { film: folder.film.id, asked, at };
    return write(folder.dir, head, cells, cellsOf(CHECK_KINDS, declared), before.fingerprint);
  };

  /**
   * Writes the table over the older one: the cells run take their places, and every other one is
   * read again against the film as it is. A report that cannot be written says why: what the run
   * found is not lost.
   */
  const write = (
    dir: string,
    head: Pick<CheckSummary, "film" | "asked" | "at">,
    cells: CheckKindReport[],
    table: readonly Cell[],
    fingerprint: string,
  ): CheckSummary => {
    const order = table.map(nameOf);
    const merged = (old: CheckKindReport[]) => {
      const byName = new Map(old.map((c) => [nameOf(c), asOfNow(c, dir, fingerprint, digests)]));
      for (const c of cells) byName.set(nameOf(c), c);
      return order.flatMap((name) => byName.get(name) ?? []);
    };
    try {
      const file = filmTarget(dir, CHECKS_REPORT);
      const summary = summarize(head, merged(stored(file)), table);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
      return summary;
    } catch (e) {
      const problem = `${CHECKS_REPORT} cannot be written: ${e instanceof Error ? e.message : e}`;
      return { ...summarize(head, merged([]), table), written: null, problem };
    }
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
      total: cellsOf(kinds, format ? [format] : (Object.keys(film.formats) as FormatId[])).length,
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
          const after = (ms: number, then: () => void) => {
            run.abandon = setTimeout(then, ms);
            run.abandon.unref?.();
          };
          // A busy engine reaches this before it reads what its caller sent meanwhile: it waits
          // once more, so that is read first.
          after(abandonMs, () =>
            after(Math.min(abandonMs, 1000), () => {
              run.stop.abort();
              runs.delete(id);
            }),
          );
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

/** One place in the report's table. */
interface Cell {
  kind: CheckKind;
  format?: FormatId;
}

const nameOf = (c: { kind: string; format?: FormatId | undefined }) =>
  c.format ? `${c.kind} ${c.format}` : c.kind;

/** The table's cells for these kinds, in the report's order. */
function cellsOf(kinds: readonly CheckKind[], formats: readonly FormatId[]): Cell[] {
  return kinds.flatMap((kind) =>
    FORMAT_KINDS.has(kind) ? formats.map((format) => ({ kind, format })) : [{ kind }],
  );
}

/** The first file that was added, removed or written between two readings of the folder. */
function firstChange(before: FilmState["seen"], after: FilmState["seen"]): string | undefined {
  const all = [...new Set([...before.keys(), ...after.keys()])].sort();
  return all.find((path) => before.get(path) !== after.get(path));
}

/** A judged file's digest, or null when there is no file to read there. */
function hashOf(dir: string, path: string, digests: Map<string, string>): string | null {
  try {
    return fileDigest(join(dir, path), digests);
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return null;
    throw e;
  }
}

/** A cell that reads as not judged when the film or a file it judged is no longer the same. */
function asOfNow(
  cell: CheckKindReport,
  dir: string,
  film: string,
  digests: Map<string, string>,
): CheckKindReport {
  const same =
    cell.fingerprint === film && cell.files.every((f) => hashOf(dir, f.path, digests) === f.sha256);
  if (same) return cell;
  const finding = {
    verdict: "not judged" as const,
    ok: null,
    subject: nameOf(cell),
    message: `not judged: the film changed since ${cell.at}`,
    ...(cell.format ? { format: cell.format } : {}),
  };
  return { ...cell, verdict: "not judged", ok: false, findings: [finding] };
}

/** The report of a table: its verdict and counts come from the cells and from what they lack. */
function summarize(
  head: Pick<CheckSummary, "film" | "asked" | "at">,
  reports: CheckKindReport[],
  table: readonly Cell[],
): CheckSummary {
  const all = reports.flatMap((r) => r.findings);
  const count = (ok: boolean | null) => all.filter((f) => f.ok === ok).length;
  const judged = new Set(reports.filter((r) => r.verdict !== "not judged").map(nameOf));
  const missing = table.map(nameOf).filter((name) => !judged.has(name));
  const failed = count(false);
  return {
    ...head,
    note: NOTE,
    verdict: failed > 0 ? "failed" : missing.length > 0 ? "not judged" : "passed",
    missing,
    passed: count(true),
    failed,
    notJudged: count(null),
    written: CHECKS_REPORT,
    reports,
  };
}

/** The cells the report file holds; none when it is not there or is not such a report. */
function stored(file: string): CheckKindReport[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return [];
  }
  try {
    return CheckSummary.parse(JSON.parse(text)).reports;
  } catch {
    return [];
  }
}
