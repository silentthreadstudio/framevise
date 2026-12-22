/**
 * The native checks, on a real Mac (never part of `bun test`):
 *
 *   bun test/native/checks.ts auto [--out <dir>]    deep link cold and warm, sRGB capture
 *   bun test/native/checks.ts focus [--out <dir>]   second launch focuses the first (puts Finder in front first)
 *   bun test/native/checks.ts manual [--out <dir>]  opens the app in check mode for the checks a person does
 *
 * Each builds a check bundle (bundle.ts), launches it in the background (`open -g`) and closes every process it
 * starts, the relaunched app too: what it logged, and whatever runs an executable inside its own bundle. A
 * process left running is named by pid and the run exits 1. Only `focus` moves focus itself, but the app still brings itself forward when it shows its window or
 * routes a link. `auto` and `focus` print a results table, write `<out>/results.json` (`results-focus.json`) and
 * exit 1 if any check fails.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { DESKTOP, makeBundle, unregister } from "./bundle.ts";
import { scorePattern } from "./pattern.ts";
import { decodePng } from "./png.ts";

interface Event {
  t: number;
  pid: number;
  event: string;
  [key: string]: unknown;
}

interface Row {
  check: string;
  pass: boolean;
  measured: string;
}

const MAX_P99 = 1;

/** The events so far. A last line that does not parse is an append caught mid-write: it is skipped, not fatal. */
function readEvents(dir: string): Event[] {
  const file = join(dir, "events.jsonl");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  return lines.flatMap((line, i) => {
    try {
      return [JSON.parse(line) as Event];
    } catch (error) {
      if (i < lines.length - 1) throw error;
      return [];
    }
  });
}

const POLL_MS = 200;

/**
 * Resolves with the first event matching `match`, until `ms` runs out. It watches the events folder and also
 * looks every POLL_MS: macOS can fold two appends that land milliseconds apart into one watch event. A corrupt
 * line before the last rejects it.
 */
export function waitForEvent(
  dir: string,
  match: (e: Event) => boolean,
  ms: number,
): Promise<Event> {
  return new Promise((resolve, reject) => {
    const watcher = watch(dir, () => look());
    const poll = setInterval(look, POLL_MS);
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`no matching event within ${ms} ms`));
    }, ms);
    function stop() {
      watcher.close();
      clearInterval(poll);
      clearTimeout(timer);
    }
    // A corrupt line before the last rejects the wait instead of throwing from a timer, so the caller's cleanup runs.
    function look() {
      let found: Event | undefined;
      try {
        found = readEvents(dir).find(match);
      } catch (error) {
        stop();
        reject(error);
        return;
      }
      if (!found) return;
      stop();
      resolve(found);
    }
    look();
  });
}

/** Retries `test` every 100 ms; resolves with the ms it took to hold, or undefined if it never did. */
async function until(test: () => boolean, ms: number): Promise<number | undefined> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (test()) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 100));
  }
  return undefined;
}

/** The bundle id of the frontmost app (lsappinfo needs no Accessibility permission). */
function frontmost(): string {
  const asn = execFileSync("lsappinfo", ["front"], { encoding: "utf8" }).trim();
  const info = execFileSync("lsappinfo", ["info", "-only", "bundleid", asn], { encoding: "utf8" });
  return /"CFBundleIdentifier"="([^"]*)"/.exec(info)?.[1] ?? "";
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface Proc {
  pid: number;
  ppid: number;
  pgid: number;
  /** Start time in ms, to the second: with the pid, it tells a process apart from a later one that reused it. */
  start: number;
}

/**
 * Every process, from one `ps` read whole. Start times print and parse in UTC: `bun test` runs in UTC while `ps`
 * would print local time.
 */
export function processes(): Proc[] {
  const table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,lstart="], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  return table.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!m) return [];
    return [
      {
        pid: Number(m[1]),
        ppid: Number(m[2]),
        pgid: Number(m[3]),
        start: Date.parse(`${m[4]} UTC`),
      },
    ];
  });
}

/**
 * Each pid the check app logged in `dir` (every main process stamps its pid on its events), with the time of
 * its last event. A line that does not parse is skipped: this runs in cleanup and must not throw.
 */
function loggedPids(dir: string): Map<number, number> {
  const file = join(dir, "events.jsonl");
  const logged = new Map<number, number>();
  if (!existsSync(file)) return logged;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    try {
      const { pid, t } = JSON.parse(line) as Partial<Event>;
      if (typeof pid === "number" && typeof t === "number") {
        logged.set(pid, Math.max(t, logged.get(pid) ?? t));
      }
    } catch {}
  }
  return logged;
}

/** The runner and its ancestors, with pids 0 and 1: no log may name them, nor their process groups. */
function shielded(table: Proc[]): Set<number> {
  const parent = new Map(table.map((p) => [p.pid, p.ppid]));
  const pids = new Set([0, 1]);
  for (let pid = process.pid; !pids.has(pid); pid = parent.get(pid) ?? 0) pids.add(pid);
  return pids;
}

/**
 * Whether a process that started at `start` (whole seconds) ran before `logged` (ms). A pid reused in the same
 * second as the log cannot be told apart from the one that logged, so that second does not count.
 */
const startedBefore = (start: number, logged: number | undefined) =>
  logged !== undefined && start < Math.floor(logged / 1000) * 1000;

/**
 * The processes this harness launched: each logged pid whose process started before it logged (a process that
 * reused the pid later is left out), plus its descendants and the rest of its process group (the helpers),
 * which outlives it when it has exited. The runner and its ancestors never count, so a corrupt log naming pid 1 stops nothing.
 */
export function launched(logged: Map<number, number>, table: Proc[]): Proc[] {
  const shield = shielded(table);
  const shieldGroups = new Set(table.filter((p) => shield.has(p.pid)).map((p) => p.pgid));
  const roots = new Set(
    table
      .filter((p) => !shield.has(p.pid) && startedBefore(p.start, logged.get(p.pid)))
      .map((p) => p.pid),
  );
  const found = new Set(roots);
  // A logged pid that has exited may leave helpers in its process group (their parent is now launchd). A
  // group id is not reused while the group has members; a member that started after the log is not ours.
  const alive = new Set(table.map((p) => p.pid));
  for (const p of table) {
    const orphan = logged.has(p.pgid) && !alive.has(p.pgid) && !shieldGroups.has(p.pgid);
    if (orphan && !shield.has(p.pid) && startedBefore(p.start, logged.get(p.pgid)))
      found.add(p.pid);
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of table) {
      const inGroup = roots.has(p.pgid) && !shieldGroups.has(p.pgid);
      if (!found.has(p.pid) && !shield.has(p.pid) && (found.has(p.ppid) || inGroup)) {
        found.add(p.pid);
        grew = true;
      }
    }
  }
  return table.filter((p) => found.has(p.pid));
}

/** The targets still running: same pid, same start time. */
function survivors(targets: Proc[]): Proc[] {
  const now = processes();
  return targets.filter((t) => now.some((p) => p.pid === t.pid && p.start === t.start));
}

/**
 * Every process whose executable lies inside the bundle `app`, wherever its name or arguments point: the
 * first `txt` file `lsof` lists for a process is the executable it runs. The runner and its ancestors never
 * count. Throws when `lsof` cannot tell.
 */
export function runningFrom(app: string): Proc[] {
  const parent = dirname(app);
  const root = `${join(existsSync(parent) ? realpathSync(parent) : parent, basename(app))}/`;
  const run = spawnSync("lsof", ["-w", "-d", "txt", "-Fpn"], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "en_US.UTF-8" },
    maxBuffer: 64 * 1024 * 1024,
  });
  // It exits 1 over processes it may not read, so only an empty answer means it could not look.
  if (!run.stdout) {
    throw new Error(run.error?.message ?? `lsof exited ${run.status} and listed nothing`);
  }
  const inside = new Set<number>();
  let pid = 0;
  let seen = false;
  for (const line of run.stdout.split("\n")) {
    if (line.startsWith("p")) {
      pid = Number(line.slice(1));
      seen = false;
    } else if (line.startsWith("n") && !seen) {
      seen = true;
      if (line.slice(1).startsWith(root)) inside.add(pid);
    }
  }
  const table = processes();
  const shield = shielded(table);
  return table.filter((p) => inside.has(p.pid) && !shield.has(p.pid));
}

type Kill = (pid: number, name: NodeJS.Signals) => unknown;

function signal(targets: Proc[], name: NodeJS.Signals, kill: Kill) {
  for (const { pid } of targets) {
    try {
      kill(pid, name);
    } catch {
      // Already gone.
    }
  }
}

/**
 * Stops, by pid only, the check app processes logged in `events` with their helpers, and every process run
 * from the bundle `app`: SIGTERM, then SIGKILL to whatever is left after `graceMs`. It looks again each
 * time, so an app relaunched meanwhile is stopped too. It never matches a name or a command line: a pattern
 * once killed another lane's render. Returns undefined when nothing is left, else what is, or why it cannot
 * tell. Check bundles share one user-data folder, so a stray one would hold the single-instance lock.
 */
export async function stopAll(
  events: string,
  graceMs = 5000,
  app?: string,
  kill: Kill = (pid, name) => process.kill(pid, name),
): Promise<string | undefined> {
  const logged = launched(loggedPids(events), processes());
  let blind: string | undefined;
  const left = () => {
    const found = new Map(survivors(logged).map((p) => [p.pid, p]));
    if (app) {
      try {
        for (const p of runningFrom(app)) found.set(p.pid, p);
      } catch (error) {
        blind = reason(error);
      }
    }
    return [...found.values()];
  };
  for (const [name, ms] of [
    ["SIGTERM", graceMs],
    ["SIGKILL", 2000],
  ] as const) {
    const told = new Set<number>();
    const gone = () => {
      const now = left();
      signal(
        now.filter((p) => !told.has(p.pid)),
        name,
        kill,
      );
      for (const p of now) told.add(p.pid);
      return now.length === 0;
    };
    if (gone() || (await until(gone, ms)) !== undefined) break;
  }
  const still = left();
  if (still.length > 0) {
    return `still running after SIGTERM and SIGKILL: ${still.map((p) => `pid ${p.pid}`).join(", ")}`;
  }
  return blind && `cannot tell whether anything is left running: ${blind}`;
}

/**
 * Why `events` is empty, when it is: a check app that never got ready still holds the single-instance lock,
 * and a pid log cannot name it, so every later launch quits before it logs. Names the check apps running, by
 * the path `ps` shows. Read only: it never stops one.
 */
export function strayHint(events: string): string | undefined {
  if (loggedPids(events).size > 0) return undefined;
  const table = execFileSync("ps", ["-A", "-o", "pid=,comm="], { encoding: "utf8" });
  const apps = table.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(.*\/Framevise Check\.app\/Contents\/MacOS\/.*)$/.exec(line);
    return m ? [`pid ${m[1]} (${m[2]})`] : [];
  });
  const found = apps.length > 0 ? apps.join(", ") : "none running";
  return `nothing was logged: a stray check app may hold the single-instance lock: ${found}; stop it by its pid`;
}

const open = (...args: string[]) => execFileSync("open", args);

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

const failed = (check: string, error: unknown): Row => ({
  check,
  pass: false,
  measured: reason(error),
});

/** Where makeBundle writes the check app, under `<out>`. */
const BUNDLE = "Framevise Check.app";

/** Stops any check app a previous run logged in `<out>/<folder>` or left running from its bundle, empties it and builds a bundle that logs there. */
async function prepare(out: string, folder: string, env: Record<string, string> = {}) {
  const events = join(out, folder);
  const left = await stopAll(events, 5000, join(out, BUNDLE));
  if (left) throw new Error(`an earlier run's check app: ${left}`);
  rmSync(events, { recursive: true, force: true });
  mkdirSync(events, { recursive: true });
  const bundle = makeBundle(out, { FRAMEVISE_CHECK_DIR: events, ...env });
  return { events, ...bundle };
}

async function auto(out: string): Promise<Row[]> {
  const { events, app } = await prepare(out, "events");
  const rows: Row[] = [];
  const fail = (check: string, error: unknown) => rows.push(failed(check, error));

  try {
    let t0 = Date.now();
    open("-g", "framevise://gate/42");
    let first: Event;
    try {
      first = await waitForEvent(events, (e) => e.event === "route" && e.gateId === "42", 20_000);
      const relaunch = readEvents(events).find((e) => e.event === "relaunch");
      rows.push({
        check: "Deep link, cold: `open -g framevise://gate/42` with the app closed",
        pass: true,
        measured: `routed gate 42 in ${first.t - t0} ms (open to window); launch URL carried across the sRGB relaunch, pid ${relaunch?.pid} to ${first.pid}`,
      });
    } catch (error) {
      const stray = strayHint(events);
      fail("Deep link, cold", stray ? `${reason(error)}; ${stray}` : error);
      return rows;
    }
    const pid = first.pid;

    try {
      t0 = Date.now();
      open("-g", "framevise://gate/43");
      const warm = await waitForEvent(
        events,
        (e) => e.event === "route" && e.gateId === "43",
        10_000,
      );
      rows.push({
        check: "Deep link, warm: `open -g framevise://gate/43` with the app running",
        pass: warm.pid === pid,
        measured: `routed gate 43 via ${String(warm.via)} in ${warm.t - t0} ms, pid ${warm.pid} (running instance ${pid})`,
      });
    } catch (error) {
      fail("Deep link, warm", error);
    }

    try {
      const start = readEvents(events).find((e) => e.event === "start" && e.pid === pid);
      const shot = await waitForEvent(
        events,
        (e) => e.event === "capture" && e.pid === pid,
        10_000,
      );
      const score = scorePattern(decodePng(readFileSync(String(shot.file))));
      rows.push({
        check: `sRGB: frame captured after the relaunch, ΔE2000 p99 ≤ ${MAX_P99} against the sRGB reference`,
        pass: start?.srgb === true && score.p99 <= MAX_P99,
        measured: `p99 ${score.p99.toFixed(3)}, max ${score.max.toFixed(3)} over ${score.pixels} px (worst patch ${score.worst.color}, mean ${score.worst.mean.toFixed(3)}); switch on the command line: ${start?.srgb === true}`,
      });
    } catch (error) {
      fail("sRGB capture", error);
    }
  } finally {
    await close(events, app, rows);
  }
  return rows;
}

/** Closes the run's app; a failing row says what it could not close. */
async function close(events: string, app: string, rows: Row[]) {
  const left = await stopAll(events, 5000, app);
  unregister(app);
  if (left) rows.push(failed("Every process the run started is closed", left));
}

/** The one check that must move focus: run it only when the owner can leave the Mac alone for a minute. */
async function focus(out: string): Promise<Row[]> {
  const { events, app, bundleId } = await prepare(out, "events-focus");
  const rows: Row[] = [];
  try {
    open("-g", "-a", app);
    // Only the process that survives the sRGB relaunch captures.
    const { pid } = await waitForEvent(events, (e) => e.event === "capture", 20_000).catch(
      (error: unknown) => {
        const stray = strayHint(events);
        throw stray ? new Error(`${reason(error)}; ${stray}`) : error;
      },
    );
    open("-a", "Finder");
    if ((await until(() => frontmost() === "com.apple.finder", 5000)) === undefined) {
      throw new Error(`could not put Finder in front first (front: ${frontmost()})`);
    }
    const t0 = Date.now();
    const second = spawnSync("open", ["-n", "-W", "-a", app], { timeout: 30_000 });
    const secondMs = Date.now() - t0;
    await waitForEvent(events, (e) => e.event === "second-instance" && e.pid === pid, 5000);
    const focusMs = await until(() => frontmost() === bundleId, 5000);
    rows.push({
      check: "Second launch (`open -n`) focuses the first",
      pass: second.status === 0 && focusMs !== undefined && alive(pid),
      measured: `second process exited ${second.status} after ${secondMs} ms; first instance got second-instance and was frontmost ${focusMs === undefined ? "never (5 s)" : `${focusMs} ms later`}; first still running: ${alive(pid)}`,
    });
  } catch (error) {
    rows.push(failed("Second launch focuses the first", error));
  } finally {
    await close(events, app, rows);
  }
  return rows;
}

/**
 * Prints `query` and waits for Enter on `input`. The end of input (Ctrl-D, `< /dev/null`) counts as Enter:
 * `question()` never settles once the interface closes, and an unsettled top-level await would exit before the
 * caller's cleanup runs.
 */
export async function ask(
  query: string,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<void> {
  const terminal = createInterface({ input, output });
  // With two @types/node versions installed, Interface loses its EventEmitter methods at type level.
  const events = terminal as unknown as { once(event: "close", listener: () => void): void };
  const closed = new Promise<void>((resolve) => events.once("close", resolve));
  // A question cut short by the close may reject: that is the end of input too.
  const answered = terminal.question(query).then(
    () => undefined,
    () => undefined,
  );
  await Promise.race([answered, closed]);
  terminal.close();
}

const checklist = (app: string) => `
Checks for a person (the app is open in check mode; if it stayed behind, click it in the Dock):
1. Notification: a new bundle's first launch shows macOS's permission prompt instead of the notification. Press Allow,
   quit the app (⌘Q) and reopen it: open -a "${app}"
   Then "Gate 7 is waiting" appears. Click it: the window shows "Gate: 7".
2. Tray badge: the menu bar shows the title "3" (enabled here; off by default, D13).
3. Finder drop: drag a file from Finder onto the window. "Dropped" shows its full path; compare with Finder's ⌥⌘C.
4. Press Enter here when done: the script closes the app and prints what main recorded.
5. Report each check as pass or fail, with what you saw.
`;

async function manual(out: string) {
  const { events, app } = await prepare(out, "events-manual", { FRAMEVISE_CHECK_MANUAL: "1" });
  try {
    open("-g", "-a", app);
    // The owner may quit and reopen the app (the notification prompt needs it), so wait on Enter, not on the app.
    await ask(checklist(app));
  } finally {
    const left = await stopAll(events, 5000, app);
    unregister(app);
    if (left) {
      console.error(left);
      process.exitCode = 1;
    }
  }
  for (const e of readEvents(events)) console.log(JSON.stringify(e));
}

if (import.meta.main) {
  const [mode] = process.argv.slice(2);
  const at = process.argv.indexOf("--out");
  const out = at > 0 ? (process.argv[at + 1] ?? "") : join(DESKTOP, "out/native-check");
  if (process.platform !== "darwin") throw new Error("the native checks run on macOS");
  if (mode === "auto" || mode === "focus") {
    const rows = mode === "auto" ? await auto(out) : await focus(out);
    const table = [
      "| Check | Result | Measured |",
      "|---|---|---|",
      ...rows.map((r) => `| ${r.check} | ${r.pass ? "pass" : "FAIL"} | ${r.measured} |`),
    ].join("\n");
    console.log(table);
    const results = mode === "auto" ? "results.json" : "results-focus.json";
    writeFileSync(join(out, results), JSON.stringify(rows, null, 2));
    process.exit(rows.length > 0 && rows.every((r) => r.pass) ? 0 : 1);
  } else if (mode === "manual") {
    await manual(out);
  } else {
    console.log("usage: bun test/native/checks.ts auto|focus|manual [--out <dir>]");
    process.exit(2);
  }
}
