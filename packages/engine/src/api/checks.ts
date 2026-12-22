/**
 * `framevise check`: the runner behind the `check` route. A run can take minutes, longer than one
 * request may be held, so a call answers within `CHECK_WAIT_MS` with `pending` and a run id, and
 * the same call with that id waits on it. A call with no id starts a new run, so an answer is
 * never a run made before it was asked. Runs go one at a time, and one that nobody asks after for
 * `CHECK_ABANDON_MS` is stopped. The film folder is read when its run starts, and a run whose
 * files changed under it is refused.
 *
 * The report, `critique/checks.json` in the film folder, is a table with one cell for each kind and
 * format. A run writes the cells it was asked for. Each cell holds the hash of the files it judged,
 * the film's fingerprint, what it read in the manifest and the version of the checks; one that no
 * longer matches reads as not judged, and the verdict is computed from the table after that, so
 * nothing judged on an older film or by other checks counts. A render or stem a stored cell took
 * as current on this film is current in the new run too, while its bytes are the same.
 *
 * Each file is hashed once in a run, in pieces that give way, and every digest is dropped when the
 * run ends. A film too large to read is judged in nothing, and no cell of it counts. The report is
 * read as the film reader reads a file, with a size limit, and is written to a new file renamed
 * over the old one, so that no other name of the old one is written to.
 */
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
import {
  assetFiles,
  CHECK_KINDS,
  CHECKS_VERSION,
  FORMAT_KINDS,
  find,
  readRecord,
  runChecks,
} from "../checks/run.ts";
import { filmPath } from "../film/confine.ts";
import {
  type FilmState,
  FilmTooLarge,
  fileDigest,
  filmState,
  type Reading,
  unreadable,
} from "../film/fingerprint.ts";
import { readFilm } from "../film/read.ts";
import { withSignal } from "../media/exec.ts";
import { RefusalError } from "../process/index.ts";

export const CHECKS_REPORT = "critique/checks.json";
/** How long a run waits for someone to ask after it before it is stopped. */
export const CHECK_ABANDON_MS = 30_000;
/** The most of a stored report that is read, and so the most one is written with. */
export const REPORT_MAX_BYTES = 4 * 2 ** 20;
/** The fingerprint of a cell judged on a film that could not be read: no film's. */
const NO_PRINT = "0".repeat(64);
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

/** The film a cell is held against: its fingerprint, or why it could not be read. */
type Now = { fingerprint: string } | { unread: string };

export interface CheckOptions {
  abandonMs?: number;
  /** The limits of what is read, `FILM_MAX_BYTES` and `FILM_MAX_FILES` when absent. */
  maxBytes?: number;
  maxFiles?: number;
}

export function createChecks(options: CheckOptions = {}): Checks {
  const { maxBytes, maxFiles } = options;
  const abandonMs = options.abandonMs ?? CHECK_ABANDON_MS;
  const runs = new Map<string, Run>();
  let running: Run | undefined;
  let last = Promise.resolve();

  /** Runs the cells asked for over the folder as it is now, and writes the table. */
  const judge = async (run: Run, kinds: readonly CheckKind[]): Promise<CheckSummary> => {
    const { signal } = run.stop;
    // This run's digests: one is used only while its file is as it was, and all go with the run.
    const reading: Reading = { digests: new Map(), signal, maxBytes, maxFiles };
    let before: FilmState | FilmTooLarge;
    try {
      before = await filmState(run.dir, reading);
    } catch (e) {
      if (!(e instanceof FilmTooLarge)) throw e;
      before = e;
    }
    const folder = readFilm(run.dir);
    const at = new Date().toISOString();
    const declared = Object.keys(folder.film.formats) as FormatId[];
    const formats = run.format ? declared.filter((f) => f === run.format) : declared;
    const asked = { kind: run.kind, ...(run.format ? { format: run.format } : {}) };
    const head = { film: folder.film.id, asked, at };
    const table = cellsOf(CHECK_KINDS, declared);
    const stamp = { at, version: CHECKS_VERSION };
    if (before instanceof FilmTooLarge) {
      const unread = before.message;
      const none = cellsOf(kinds, formats).map((cell) =>
        unjudgedCell({ ...cell, ...stamp, fingerprint: NO_PRINT, files: [] }, unread),
      );
      return write(folder.dir, head, none, table, { unread }, reading);
    }
    const { fingerprint } = before;
    const taken = await acceptedBefore(folder.dir, fingerprint);
    const accepted = async (path: string) =>
      taken.has(`${path}\0${await hashOf(folder.dir, path, reading)}`);
    const cells: CheckKindReport[] = [];
    for (const { kind, format } of cellsOf(kinds, formats)) {
      // Under the signal the checks' programs stop with the run, and die with the engine.
      const [r] = await withSignal(signal, () =>
        runChecks(folder, [kind], {
          ...(format ? { format } : {}),
          signal,
          accepted,
          state: before,
          maxBytes,
        }),
      );
      const { findings, ok, files = [], assets, current } = r as CheckReport;
      const judged: CheckKindReport["files"] = [];
      for (const path of files) {
        judged.push({ path, sha256: await hashOf(folder.dir, path, reading) });
      }
      cells.push({
        kind,
        ...(format ? { format } : {}),
        ...stamp,
        fingerprint,
        ...(assets ? { assets } : {}),
        ...(current ? { current } : {}),
        verdict: verdictOf(findings),
        ok,
        files: judged,
        findings: findings.map((f) => ({ verdict: verdictOf([f]), ...f })),
      });
      run.done++;
    }
    const changedUnder = (what: string) =>
      new RefusalError({
        error: "validation",
        message: `the film changed while it was checked (${what}): run framevise check again`,
      });
    const after = await filmState(run.dir, reading).catch((e) => {
      throw e instanceof FilmTooLarge ? changedUnder(e.message) : e;
    });
    const changed = firstChange(before.seen, after.seen);
    if (changed !== undefined) throw changedUnder(changed);
    return write(folder.dir, head, cells, table, { fingerprint }, reading);
  };

  /**
   * Writes the table over the older one: the cells run take their places, and every other one is
   * read again against the film as it is. A report that cannot be written says why: what the run
   * found is not lost.
   */
  const write = async (
    dir: string,
    head: Pick<CheckSummary, "film" | "asked" | "at">,
    cells: CheckKindReport[],
    table: readonly Cell[],
    now: Now,
    reading: Reading,
  ): Promise<CheckSummary> => {
    const order = table.map(nameOf);
    const merged = async (old: CheckKindReport[]) => {
      const byName = new Map<string, CheckKindReport>();
      // The manifest is in no fingerprint, so a row added while the run went on is seen here.
      for (const c of [...old, ...cells]) byName.set(nameOf(c), c);
      const out: CheckKindReport[] = [];
      for (const name of order) {
        const cell = byName.get(name);
        if (cell) out.push(await asOfNow(cell, dir, now, reading));
      }
      return out;
    };
    try {
      const report = await merged(stored(dir));
      const summary = summarize(head, report, table);
      const text = `${JSON.stringify(summary, null, 2)}\n`;
      if (Buffer.byteLength(text) > REPORT_MAX_BYTES) {
        throw new Error("the report is larger than 4 MiB, the most a check reads");
      }
      replace(dir, text);
      return summary;
    } catch (e) {
      const problem = `${CHECKS_REPORT} cannot be written: ${e instanceof Error ? e.message : e}`;
      return { ...summarize(head, await merged([]), table), written: null, problem };
    }
  };

  const start = (dir: string, request: CheckRequest): string => {
    const kinds = kindsOf(request.kind);
    const { film } = readFilm(dir);
    const { format } = request;
    if (format && !Object.hasOwn(film.formats, format)) {
      throw new RefusalError({
        error: "bad_request",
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

/**
 * A judged file's digest, or null when there is no file there. Nothing `find` refuses is read: it
 * is told by why it was refused and by what a write to it changes, as one that may not be read is,
 * so it is neither absent nor the file that was judged.
 */
async function hashOf(dir: string, path: string, reading: Reading): Promise<string | null> {
  const found = find(dir, path, reading.maxBytes);
  if (!found) return null;
  const file = join(dir, path);
  const refused = (why: string) =>
    createHash("sha256")
      .update(`${why} ${identity(file)}`)
      .digest("hex");
  if ("why" in found) return refused(found.why);
  try {
    return await fileDigest(found.file, reading);
  } catch (e) {
    if (unreadable(e)) return refused("unreadable");
    const { code } = e as NodeJS.ErrnoException;
    if (["ENOENT", "ENOTDIR"].includes(code ?? "")) return null;
    // It grew past the limit while it was read.
    if (e instanceof FilmTooLarge) return refused("too large");
    throw e;
  }
}

function identity(file: string): string {
  try {
    const s = lstatSync(file, { bigint: true });
    return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  } catch {
    return "";
  }
}

/**
 * What the stored report took as current on the film with this fingerprint, path and hash. Only
 * this version of the checks is believed: another may have taken a render as current by a rule
 * since found wrong. After an upgrade a render is judged by its age again.
 */
async function acceptedBefore(dir: string, fingerprint: string): Promise<Set<string>> {
  let cells: CheckKindReport[];
  try {
    cells = stored(dir);
  } catch {
    return new Set();
  }
  return new Set(
    cells
      .filter((c) => c.fingerprint === fingerprint && c.version === CHECKS_VERSION)
      .flatMap((c) =>
        c.files.flatMap((f) => (c.current?.includes(f.path) ? [`${f.path}\0${f.sha256}`] : [])),
      ),
  );
}

/** Whether the manifest still gives each asset the cell looked up the file it gave then. */
function sameAssets(cell: CheckKindReport, dir: string): boolean {
  if (!cell.assets) return true;
  let now: Map<string, string>;
  try {
    now = assetFiles(dir);
  } catch {
    return false;
  }
  return cell.assets.every(({ id, path }) => (now.get(id) ?? null) === path);
}

/** Why a cell no longer counts, or undefined while it does. */
async function outdated(
  cell: CheckKindReport,
  dir: string,
  now: Now,
  reading: Reading,
): Promise<string | undefined> {
  if ("unread" in now) return now.unread;
  if (cell.version !== CHECKS_VERSION) {
    return `judged by another version of the checks on ${cell.at}`;
  }
  const changed = `the film changed since ${cell.at}`;
  if (cell.fingerprint !== now.fingerprint) return changed;
  for (const f of cell.files) {
    if ((await hashOf(dir, f.path, reading)) !== f.sha256) return changed;
  }
  return sameAssets(cell, dir) ? undefined : changed;
}

/** A cell that says why it was not judged, in place of what it found. */
function unjudgedCell(
  cell: Omit<CheckKindReport, "verdict" | "ok" | "findings">,
  why: string,
): CheckKindReport {
  const finding = {
    verdict: "not judged" as const,
    ok: null,
    subject: nameOf(cell),
    message: `not judged: ${why}`,
    ...(cell.format ? { format: cell.format } : {}),
  };
  return { ...cell, verdict: "not judged", ok: false, findings: [finding] };
}

/** A cell that reads as not judged when what it was judged on, or by, is no longer the same. */
async function asOfNow(
  cell: CheckKindReport,
  dir: string,
  now: Now,
  reading: Reading,
): Promise<CheckKindReport> {
  const why = await outdated(cell, dir, now, reading);
  return why === undefined ? cell : unjudgedCell(cell, why);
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

/**
 * The cells the report file holds; none when it is not there or is not such a report. What the film
 * reader does not take, and one past the size limit, is refused by name and not read. A report with
 * another hard link is not read either, and the next one takes its name.
 */
function stored(dir: string): CheckKindReport[] {
  // Refuses a link on the way, one that stays inside the film too.
  const at = filmPath(dir, CHECKS_REPORT);
  const entry = lstatSync(at, { throwIfNoEntry: false });
  if (!entry || (entry.isFile() && entry.nlink > 1)) return [];
  const read = readRecord(dir, CHECKS_REPORT, REPORT_MAX_BYTES);
  if (!read) return [];
  if ("why" in read) throw new Error(`${CHECKS_REPORT} ${read.why}`);
  try {
    return CheckSummary.parse(JSON.parse(read.bytes.toString("utf8"))).reports;
  } catch {
    return [];
  }
}

/**
 * Writes the report to a new file beside the old one and renames it over it, so that no other name
 * of the old file is written to. The path is asked for before each call: nothing goes through a
 * link.
 */
function replace(dir: string, text: string): void {
  const temp = `${dirname(CHECKS_REPORT)}/.checks.json.${randomUUID()}.tmp`;
  mkdirSync(dirname(filmPath(dir, CHECKS_REPORT)), { recursive: true });
  writeFileSync(filmPath(dir, temp), text, { flag: "wx" });
  try {
    renameSync(filmPath(dir, temp), filmPath(dir, CHECKS_REPORT));
  } catch (e) {
    rmSync(filmPath(dir, temp), { force: true });
    throw e;
  }
}
