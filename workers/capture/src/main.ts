/**
 * The capture worker (S5): `node workers/capture/src/main.ts --in job.json --out result.json`.
 * Progress goes to stdout as JSON lines. Exit 0 with a result, 1 with a failed result, 2 when the
 * job file cannot be read at all.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CaptureJob, type CaptureResult } from "../../../packages/spec/src/workers/workers.ts";
import { badAnswer, badStep, capture } from "./capture.ts";

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { in: { type: "string" }, out: { type: "string" } } });
  if (!values.in || !values.out || resolve(values.in) === resolve(values.out)) {
    process.stderr.write("usage: main.ts --in job.json --out result.json\n");
    return 2;
  }
  // A result left by an earlier run would read as this one's if this one were killed.
  rmSync(values.out, { force: true });
  let raw: { id?: unknown; input?: { tape?: { steps?: unknown; answerMs?: unknown } } };
  try {
    raw = JSON.parse(readFileSync(values.in, "utf8"));
    if (typeof raw.id !== "string") throw new Error("it has no id");
  } catch (error) {
    process.stderr.write(`cannot read the job: ${(error as Error).message}\n`);
    return 2;
  }
  const id = raw.id;
  const out = values.out;
  const write = (result: CaptureResult) => {
    writeFileSync(`${out}.tmp`, `${JSON.stringify(result, null, 1)}\n`);
    renameSync(`${out}.tmp`, out);
  };

  const stopped = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => stopped.abort());
  }
  try {
    const steps = raw.input?.tape?.steps;
    const bad =
      (Array.isArray(steps) ? badStep(steps) : undefined) ?? badAnswer(raw.input?.tape?.answerMs);
    if (bad) throw new Error(bad);
    const job = CaptureJob.parse(raw);
    const from = dirname(resolve(values.in));
    const output = await capture(
      {
        ...job.input,
        app: resolve(from, job.input.app),
        outDir: resolve(from, job.input.outDir),
      },
      {
        signal: stopped.signal,
        onProgress: (progress, message) =>
          process.stdout.write(`${JSON.stringify({ progress, message })}\n`),
      },
    );
    write({ id, ok: true, output, credits: 0 });
    return 0;
  } catch (error) {
    write({ id, ok: false, error: (error as Error).message || String(error), credits: 0 });
    return 1;
  }
}

// A film's server may leave a timer running: the worker ends when its job does.
process.exit(await main());
