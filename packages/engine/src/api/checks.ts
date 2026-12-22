/**
 * `framevise check`: the runner behind the `check` route. A run can take minutes, longer than one
 * request may be held, so a call answers within `CHECK_WAIT_MS` with `pending` and a run id, and
 * the same call with that id waits on it. A call with no id starts a new run, so an answer is
 * never a run made before it was asked. Runs go one at a time. The report is written to
 * `critique/checks.json` in the film folder.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  CHECK_WAIT_MS,
  type CheckRequest,
  type CheckResponse,
  type CheckSummary,
} from "@framevise/spec";
import { type CheckKind, type CheckReport, verdictOf } from "../checks/report.ts";
import { CHECK_KINDS, runChecks } from "../checks/run.ts";
import { readFilm } from "../film/read.ts";
import { withSignal } from "../media/exec.ts";
import { filmTarget } from "../media/stills.ts";
import { RefusalError } from "../process/index.ts";

export const CHECKS_REPORT = "critique/checks.json";

interface Run {
  dir: string;
  done: number;
  total: number;
  finished: Promise<void>;
  result?: { summary: CheckSummary } | { error: unknown };
}

export interface Checks {
  check(dir: string, request: CheckRequest): Promise<CheckResponse>;
}

export function createChecks(): Checks {
  const runs = new Map<string, Run>();
  // Never aborted: under it the checks' programs die with the engine, however it ends.
  const { signal } = new AbortController();
  let last = Promise.resolve();

  const start = (dir: string, request: CheckRequest): string => {
    const kinds = kindsOf(request.kind);
    const folder = readFilm(dir);
    const { format } = request;
    if (format && !Object.hasOwn(folder.film.formats, format)) {
      throw new RefusalError({
        error: "validation",
        message: `the film has no format ${format}; it has ${Object.keys(folder.film.formats).join(", ")}`,
      });
    }
    const run: Run = { dir, done: 0, total: kinds.length, finished: Promise.resolve() };
    const work = async () => {
      try {
        const reports = await withSignal(signal, () =>
          runChecks(folder, kinds, {
            ...(format ? { format } : {}),
            onReport: () => run.done++,
          }),
        );
        const summary = summarize(folder.film.id, reports);
        write(folder.dir, summary);
        run.result = { summary };
      } catch (error) {
        run.result = { error };
      }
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
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        run.finished,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.min(request.maxMs ?? CHECK_WAIT_MS, CHECK_WAIT_MS));
        }),
      ]);
      clearTimeout(timer);
      const { result, done, total } = run;
      if (!result) return { status: "pending", run: id, done, total };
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

/** Each report with its verdict, and the findings counted. */
function summarize(film: string, reports: readonly CheckReport[]): CheckSummary {
  const all = reports.flatMap((r) => r.findings);
  const count = (ok: boolean | null) => all.filter((f) => f.ok === ok).length;
  return {
    film,
    verdict: verdictOf(all),
    passed: count(true),
    failed: count(false),
    notJudged: count(null),
    written: CHECKS_REPORT,
    reports: reports.map((r) => ({
      kind: r.kind,
      verdict: verdictOf(r.findings),
      ok: r.ok,
      findings: r.findings.map((f) => ({ verdict: verdictOf([f]), ...f })),
    })),
  };
}

/** Writes the report inside the film folder; a report that already says this is left alone. */
function write(dir: string, summary: CheckSummary): void {
  const file = filmTarget(dir, CHECKS_REPORT);
  const text = `${JSON.stringify(summary, null, 2)}\n`;
  try {
    // A render hashes the film's files, so an unchanged report must keep its times.
    if (readFileSync(file, "utf8") === text) return;
  } catch {}
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
