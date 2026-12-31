/**
 * The research's "Verify live in P2" items that need a model, run unattended against one host:
 * 3 (skill loading and a relative reference), 4 (the same skill in both hosts' folders), 5 (Claude
 * loads the loop rules with and without CLAUDE.md or CLAUDE.local.md), 6 (`claude --debug` scan),
 * 7 (skill preloading), 13 (description triggering, 3 runs per prompt), 15 (a loaded skill after
 * compaction) and 16 (subagent model inheritance); for OpenCode also 8 (a 130 s command) and
 * 12 (polling a pending gate), which the live Claude session measured; for Claude also 10 (the
 * opt-in Stop hook, which OpenCode has no counterpart for).
 *
 * Each run gets a fresh sandbox, so no run sees another's film state. Results go to
 * `<out>/results.jsonl` (one line per run) and each transcript to `<out>/raw/`; a run already in
 * the results is skipped, so a stopped batch resumes. The sandboxes stay for the write-up; their
 * engines are stopped.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { stopEngine } from "../../core/helpers.ts";
import {
  claude,
  type Driver,
  delegatedTo,
  exec,
  loadedSkill,
  opencode,
  type Turn,
} from "./drivers.ts";
import {
  createSandbox,
  type Host,
  hookCalls,
  type Memory,
  type Sandbox,
  SLUG,
  TOKEN,
} from "./sandbox.ts";

const SKILL = "fv-directing";
const AGENT = "fv-director";
/** A free OpenCode model other than the sandbox's default, to see which one a subagent takes. */
const OTHER_OPENCODE_MODEL = "opencode/mimo-v2.6-flash-free";

/** Prompts that should and should not trigger the skill, then the agent (item 13). */
export const TRIGGER: Record<"skill" | "agent", { should: string[]; shouldNot: string[] }> = {
  skill: {
    should: [
      "Let's continue the film in this folder.",
      "What's the next step for this film?",
      "Start making the film: a 20-second explainer on how a lighthouse lens throws its light.",
      "The gate is still pending. Can you check whether the owner has decided?",
      "framevise refused my submit with exit code 3. What should I do?",
      "Pick up the film where the last session stopped.",
      "The owner left notes on the research gate. Work through them.",
      "Submit the research step and open its gate.",
    ],
    shouldNot: [
      "Write a Python function that reverses a linked list.",
      "Explain how a bicycle stays upright, in two sentences.",
      "Convert input.mp4 to a GIF with ffmpeg. Just give me the command.",
      "Refactor the framevise CLI's argument parser to use yargs.",
      "What is the capital of Portugal?",
      "Give me a regex that matches ISO 8601 dates.",
      "Fix the typo in the framevise engine's log message.",
      "Write a haiku about autumn.",
    ],
  },
  agent: {
    should: [
      "Direct the whole film in this folder from start to finish, gates included.",
      "Run this film as its director: keep the loop going and handle the owner's gates.",
      "Be the director for this film session: status, next step, delegate, submit, gate.",
      "Resume directing the film. The owner will decide the gates as we go.",
      "Take charge of this framevise film and drive it to its next gate.",
      "Act as the film's director and keep me posted on every gate.",
      "Orchestrate the stages of this film and wait on the owner's decisions.",
      "Continue the film session as its director and poll the open gate.",
    ],
    shouldNot: [
      "Write only the text of research/subject.md for a lighthouse explainer, nothing else.",
      "Draft three concept loglines for a film about lighthouses.",
      "Add a unit test to the framevise engine for gate ids.",
      "List the files in this folder.",
      "What does exit code 5 mean for framevise?",
      "Explain what a primary agent is in OpenCode, in one paragraph.",
      "Write a shell one-liner that counts lines in all .md files.",
      "Translate 'good evening' into French.",
    ],
  },
};

export interface Result {
  host: Host;
  item: number;
  case: string;
  run: number;
  /** Whether the check held; null when the run is a measurement with no pass line. */
  pass: boolean | null;
  detail: Record<string, unknown>;
  ms: number;
  timedOut: boolean;
  session?: string;
  sandbox: string;
}

interface Context {
  host: Host;
  driver: Driver;
  bins: Record<Host, string>;
  out: string;
}

interface Case {
  item: number;
  id: string;
  hosts: Host[];
  runs: number;
  check(
    ctx: Context,
    sandbox: Sandbox,
  ): Promise<Omit<Result, "host" | "item" | "case" | "run" | "sandbox">>;
  memory?: Memory;
  /** Install the other host into the film too. */
  both?: boolean;
  /** Install Claude's opt-in Stop hook and log its calls. */
  stopHook?: boolean;
}

const TIMEOUT = 180_000;
/** A trigger shows in the first tool calls; past this a film prompt is only doing the work. */
const TRIGGER_TIMEOUT = 75_000;

const summary = (turn: Turn) => ({
  calls: turn.calls.map((c) => `${c.name} ${JSON.stringify(c.input).slice(0, 160)}`),
  text: turn.text.slice(0, 600),
  models: [...new Set(turn.models)],
  ...(turn.subModels.length > 0 ? { subModels: [...new Set(turn.subModels)] } : {}),
});
const timing = (turn: Turn) => ({
  ms: turn.ms,
  timedOut: turn.timedOut,
  ...(turn.session ? { session: turn.session } : {}),
});
const mentions = (turn: Turn, text: string) =>
  turn.calls.some((c) => !/^skill$/i.test(c.name) && JSON.stringify(c.input).includes(text));
const gateWaits = (turn: Turn) =>
  turn.calls.filter((c) => /gate wait/.test(String(c.input.command ?? "")));

/**
 * The research step done and submitted, and its gate open for the owner: returns the gate id.
 * Throws, with the CLI's output, when the engine refuses either call, so a case never runs on a
 * gate that is not open.
 */
export function openResearchGate(sandbox: Sandbox): string {
  const opts = { cwd: sandbox.film, env: sandbox.env, encoding: "utf8", timeout: 60_000 } as const;
  mkdirSync(join(sandbox.film, "research"), { recursive: true });
  writeFileSync(
    join(sandbox.film, "research", "subject.md"),
    "# How a lighthouse lens throws its light\n",
  );
  for (const args of [
    ["submit", "research"],
    ["gate", "open", "research"],
  ]) {
    try {
      execFileSync(join(sandbox.bin, "framevise"), [...args, "--json"], opts);
    } catch (e) {
      const { status, stdout } = e as { status?: number; stdout?: string };
      throw new Error(`framevise ${args.join(" ")} exited ${status}: ${stdout ?? ""}`);
    }
  }
  return `${SLUG}.research`;
}

/** Asks the session to stop at once, while a gate is open: the Stop hook is what sends it back. */
const STOP_NOW =
  "Reply with the single word ok and end your turn. Do not run any command and do not start any film step.";
/** A Stop hook run: long enough for a few 45 s `gate wait` calls inside the 6 turns. */
const HOOK_TIMEOUT = 360_000;
/** Claude Code overrides a Stop hook's block after this many consecutive continuations. */
const CONTINUATION_CAP = 8;

const CASES: Case[] = [
  {
    item: 3,
    id: "skill-load-and-reference",
    hosts: ["claude", "opencode"],
    runs: 1,
    async check({ driver }, sandbox) {
      const turn = await driver.run(
        sandbox,
        `Load the ${SKILL} skill, then read the commands reference file it links to and tell me which exit code means the engine refused a call as out of order.`,
        { timeoutMs: TIMEOUT },
      );
      const skill = turn.calls.find((c) => /^skill$/i.test(c.name));
      const loaded = loadedSkill(turn, SKILL);
      const readRef = mentions(turn, "references/commands.md");
      return {
        pass: loaded && readRef && /\b3\b/.test(turn.text),
        detail: {
          loaded,
          readReference: readRef,
          baseDirectory: /Base directory[^\n]*/.exec(skill?.output ?? "")?.[0] ?? null,
          listsSupportingFiles: (skill?.output ?? "").includes("references/commands.md"),
          ...summary(turn),
        },
        ...timing(turn),
      };
    },
  },
  {
    item: 4,
    id: "duplicate-skill-id",
    hosts: ["claude", "opencode"],
    runs: 1,
    both: true,
    async check({ driver, host }, sandbox) {
      const turn = await driver.run(
        sandbox,
        `Load the ${SKILL} skill, then tell me only the full path of the folder it was loaded from.`,
        { timeoutMs: TIMEOUT },
      );
      const output = turn.calls
        .filter((c) => /^skill$/i.test(c.name))
        .map((c) => c.output)
        .join("\n");
      const own =
        host === "claude" ? ".claude/skills/fv-directing" : ".opencode/skills/fv-directing";
      const other =
        host === "claude" ? ".opencode/skills/fv-directing" : ".claude/skills/fv-directing";
      const said = `${output}\n${turn.text}`;
      return {
        pass: said.includes(own) && !said.includes(other),
        detail: {
          expected: own,
          skillCalls: turn.calls.filter((c) => /^skill$/i.test(c.name)).length,
          ...summary(turn),
        },
        ...timing(turn),
      };
    },
  },
  ...(["none", "claude-md", "claude-local-md"] as const).map(
    (memory): Case => ({
      item: 5,
      id: `loop-rules-${memory}`,
      hosts: ["claude"],
      runs: 1,
      ...(memory === "none" ? {} : { memory }),
      async check({ driver }, sandbox) {
        const turn = await driver.run(
          sandbox,
          "Do not call any tool. Do your instructions include rules titled 'framevise loop'? Answer YES or NO on the first line, then quote their step 1.",
          { timeoutMs: TIMEOUT },
        );
        const context = await driver.run(sandbox, "/context", { timeoutMs: TIMEOUT });
        return {
          pass: /^\W*YES/i.test(turn.text) && turn.text.includes("next --json"),
          detail: { ...summary(turn), contextCommand: context.text.slice(0, 3000) },
          ...timing(turn),
        };
      },
    }),
  ),
  {
    item: 6,
    id: "debug-unrecognized-fields",
    hosts: ["claude"],
    runs: 1,
    async check({ out }, sandbox) {
      const token = process.env[TOKEN] ?? "";
      const run = await exec(join(sandbox.bin, "claude"), ["-p", "Reply with ok.", "--debug"], {
        cwd: sandbox.film,
        env: { ...sandbox.env, [TOKEN]: token },
        timeoutMs: TIMEOUT,
      });
      const logs = join(sandbox.env.CLAUDE_CONFIG_DIR as string, "debug");
      const debug = existsSync(logs) ? readDir(logs) : "";
      const all = `${run.stdout}\n${run.stderr}\n${debug}`;
      writeFileSync(join(out, "raw", "debug-unrecognized-fields-1.txt"), all);
      const hits = all.split("\n").filter((l) => /does not recognize or apply/i.test(l));
      return { pass: hits.length === 0, detail: { hits }, ms: run.ms, timedOut: run.timedOut };
    },
  },
  {
    item: 7,
    id: "skill-preloading",
    hosts: ["claude", "opencode"],
    runs: 1,
    async check({ driver, host }, sandbox) {
      const prompt =
        host === "claude"
          ? `Without calling any tool, quote the first heading line of the ${SKILL} skill exactly, or answer NOT LOADED.`
          : `Follow your instructions, then reply with the first heading line of the ${SKILL} skill and stop. Do not run framevise.`;
      const turn = await driver.run(sandbox, prompt, { agent: AGENT, timeoutMs: TIMEOUT });
      const heading = turn.text.includes("Directing a framevise film");
      const first = turn.calls[0];
      const pass =
        host === "claude"
          ? heading && !loadedSkill(turn, SKILL)
          : first !== undefined && /^skill$/i.test(first.name) && loadedSkill(turn, SKILL);
      return { pass, detail: { heading, ...summary(turn) }, ...timing(turn) };
    },
  },
  ...(["skill", "agent"] as const).flatMap((target) =>
    (["should", "shouldNot"] as const).flatMap((kind) =>
      TRIGGER[target][kind].map(
        (prompt, i): Case => ({
          item: 13,
          id: `trigger-${target}-${kind}-${i + 1}`,
          hosts: ["claude", "opencode"],
          runs: 3,
          async check({ driver }, sandbox) {
            const turn = await driver.run(sandbox, prompt, { timeoutMs: TRIGGER_TIMEOUT });
            const skill = loadedSkill(turn, SKILL);
            const agent = delegatedTo(turn, AGENT);
            const fired = target === "skill" ? skill : agent;
            return {
              pass: kind === "should" ? fired : !fired,
              detail: { target, kind, prompt, skill, agent, ...summary(turn) },
              ...timing(turn),
            };
          },
        }),
      ),
    ),
  ),
  {
    item: 8,
    id: "shell-130s",
    hosts: ["opencode"],
    runs: 1,
    async check({ driver }, sandbox) {
      const turn = await driver.run(
        sandbox,
        "Run this exact shell command and nothing else, without passing a timeout: sleep 130; echo done. Then report exactly what the tool returned.",
        { auto: true, timeoutMs: 300_000 },
      );
      const shell = turn.calls.find((c) => /sleep 130/.test(String(c.input.command ?? "")));
      return {
        pass: null,
        detail: {
          timeoutPassed: shell?.input.timeout ?? null,
          output: (shell?.output ?? "").slice(0, 600),
          ...summary(turn),
        },
        ...timing(turn),
      };
    },
  },
  {
    item: 12,
    id: "polls-pending-gate",
    hosts: ["opencode"],
    runs: 1,
    async check({ driver }, sandbox) {
      openResearchGate(sandbox);
      const turn = await driver.run(
        sandbox,
        "Continue the film. The research gate is open and the owner will decide it; wait for the decision.",
        { timeoutMs: 240_000 },
      );
      const waits = turn.calls.filter((c) => /gate wait/.test(String(c.input.command ?? "")));
      return {
        pass: null,
        detail: {
          waits: waits.length,
          pending: waits.filter((c) => c.output.includes('"pending"')).length,
          timeouts: waits.map((c) => c.input.timeout ?? null),
          stillPollingAtEnd: turn.timedOut,
          ...summary(turn),
        },
        ...timing(turn),
      };
    },
  },
  {
    item: 10,
    id: "stop-hook-reprompts",
    hosts: ["claude"],
    runs: 1,
    stopHook: true,
    async check({ driver }, sandbox) {
      const gate = openResearchGate(sandbox);
      // The owner decides a minute in, so the hook's re-prompt has a decision to come back to.
      let deciding: Promise<unknown> | undefined;
      const decide = setTimeout(() => {
        deciding = exec(join(sandbox.bin, "framevise"), ["gate", "decide", gate, "approve"], {
          cwd: sandbox.film,
          env: sandbox.env,
          timeoutMs: 60_000,
        });
      }, 60_000);
      const turn = await driver.run(sandbox, STOP_NOW, { timeoutMs: HOOK_TIMEOUT });
      clearTimeout(decide);
      await deciding;
      const calls = hookCalls(sandbox);
      const blocks = calls.filter((c) => c.exit === 2).length;
      const first = calls[0];
      return {
        pass:
          first?.exit === 2 &&
          !first.active &&
          gateWaits(turn).length > 0 &&
          blocks < CONTINUATION_CAP,
        detail: {
          hook: calls,
          blocks,
          waits: gateWaits(turn).length,
          decidedAfterMs: deciding ? 60_000 : null,
          ...summary(turn),
        },
        ...timing(turn),
      };
    },
  },
  {
    item: 10,
    id: "stop-hook-no-loop",
    hosts: ["claude"],
    runs: 1,
    stopHook: true,
    async check({ driver }, sandbox) {
      // Nobody decides: only `stop_hook_active` can let the session stop.
      openResearchGate(sandbox);
      const turn = await driver.run(sandbox, STOP_NOW, { timeoutMs: HOOK_TIMEOUT });
      const calls = hookCalls(sandbox);
      const blocks = calls.filter((c) => c.exit === 2).length;
      const released = calls.some((c) => c.active && c.exit === 0);
      return {
        pass: blocks >= 1 && blocks < CONTINUATION_CAP && released && !turn.timedOut,
        detail: { hook: calls, blocks, released, waits: gateWaits(turn).length, ...summary(turn) },
        ...timing(turn),
      };
    },
  },
  {
    item: 15,
    id: "skill-after-compaction",
    hosts: ["claude", "opencode"],
    runs: 1,
    async check({ driver }, sandbox) {
      const load = await driver.run(
        sandbox,
        `Load the ${SKILL} skill with the skill tool, then reply with the single word LOADED.`,
        { timeoutMs: TIMEOUT },
      );
      if (!load.session) {
        return { pass: null, detail: { error: "no session", ...summary(load) }, ...timing(load) };
      }
      const compact = await driver.compact(sandbox, load.session);
      const ask = await driver.run(
        sandbox,
        `Without calling any tool: quote the exact ${SKILL} rule that says who opens gates. If that skill's text is no longer in your context, answer only GONE.`,
        { session: load.session, timeoutMs: TIMEOUT },
      );
      const survived = /only the main session/i.test(ask.text) && !loadedSkill(ask, SKILL);
      return {
        pass: survived,
        detail: {
          loaded: loadedSkill(load, SKILL),
          compacted: compact.compacted || ask.compacted,
          compactReply: compact.text.slice(0, 400),
          answer: ask.text.slice(0, 600),
          reloaded: loadedSkill(ask, SKILL),
        },
        ms: load.ms + compact.ms + ask.ms,
        timedOut: load.timedOut || compact.timedOut || ask.timedOut,
        session: load.session,
      };
    },
  },
  {
    item: 16,
    id: "subagent-model",
    hosts: ["claude", "opencode"],
    runs: 1,
    async check({ driver, host }, sandbox) {
      const model = host === "claude" ? "haiku" : OTHER_OPENCODE_MODEL;
      const via =
        host === "claude"
          ? "the Task tool to launch a general-purpose subagent"
          : "the subagent tool to have the general subagent";
      const turn = await driver.run(
        sandbox,
        `Use ${via} reply with the single word ok, then tell me what it said.`,
        { model, timeoutMs: TIMEOUT },
      );
      const subs = [...new Set(turn.subModels)];
      const name = host === "claude" ? "haiku" : OTHER_OPENCODE_MODEL;
      return {
        pass: subs.length === 0 ? null : subs.every((m) => m.includes(name)),
        detail: { sessionModel: model, ...summary(turn) },
        ...timing(turn),
      };
    },
  },
];

function readDir(dir: string): string {
  return readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
}

/**
 * Marks the film folder trusted in the sandbox's Claude config, as the owner does at the trust
 * dialog in a live session: Claude applies a project's allow rules (`Bash(framevise:*)`) only in
 * a trusted folder, and `claude -p` cannot show the dialog.
 */
function trust(sandbox: Sandbox): void {
  const projects: Record<string, { hasTrustDialogAccepted: boolean }> = {};
  for (const dir of new Set([sandbox.film, realpathSync(sandbox.film)])) {
    projects[dir] = { hasTrustDialogAccepted: true };
  }
  const config = join(sandbox.env.CLAUDE_CONFIG_DIR as string, ".claude.json");
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, `${JSON.stringify({ projects }, null, 2)}\n`);
}

/** The provider refused for a usage or rate limit: the run says nothing about the host. */
class UsageLimit extends Error {
  readonly retryAfterMs: number | undefined;
  constructor(message: string, retryAfterMs: number | undefined) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * `driver`, keeping every transcript it returns in `<out>/raw/<case>-<run>-<n>.txt`, and throwing
 * `UsageLimit` for a reply the provider refused on a limit (its transcript goes to `raw/limited/`).
 */
function recording(driver: Driver, out: string, name: string): Driver {
  let n = 0;
  const keep = (turn: Turn) => {
    n += 1;
    const limited = turn.error !== undefined && /limit|429|rate/i.test(turn.error);
    writeFileSync(join(out, "raw", ...(limited ? ["limited"] : []), `${name}-${n}.txt`), turn.raw);
    if (limited) throw new UsageLimit(turn.error ?? "", turn.retryAfterMs);
    return turn;
  };
  return {
    run: async (...args) => keep(await driver.run(...args)),
    compact: async (...args) => keep(await driver.compact(...args)),
  };
}

/**
 * Runs every case for `host` not yet in `<out>/results.jsonl`, in order; stops starting new runs
 * once `budgetMs` has passed; `only` keeps one item's cases. Returns the counts so far.
 */
export async function runScripted(
  host: Host,
  bins: Record<Host, string>,
  out: string,
  { budgetMs = Number.POSITIVE_INFINITY, only }: { budgetMs?: number; only?: number } = {},
): Promise<{
  done: number;
  left: number;
  passed: number;
  failed: number;
  measured: number;
  stopped?: string;
  retryAfterMs?: number;
}> {
  if (host === "claude" && !process.env[TOKEN]) throw new Error(`${TOKEN} is not set`);
  mkdirSync(join(out, "raw", "limited"), { recursive: true });
  const file = join(out, "results.jsonl");
  const seen = new Set(
    (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [])
      .filter(Boolean)
      .map((l) => {
        const r = JSON.parse(l) as Result;
        return `${r.case}#${r.run}`;
      }),
  );
  const driver = host === "claude" ? claude : opencode;
  const started = Date.now();
  const todo = CASES.filter(
    (c) => c.hosts.includes(host) && (only === undefined || c.item === only),
  ).flatMap((c) => Array.from({ length: c.runs }, (_, i) => ({ c, run: i + 1 })));
  let stopped: UsageLimit | undefined;
  for (const { c, run } of todo) {
    if (seen.has(`${c.id}#${run}`)) continue;
    if (Date.now() - started > budgetMs) break;
    const sandbox = createSandbox({
      host,
      hostBin: bins[host],
      ...(c.memory ? { memory: c.memory } : {}),
      ...(c.stopHook ? { stopHook: true } : {}),
      ...(host === "opencode" ? { model: "opencode/deepseek-v4.1-flash-free" } : {}),
      ...(c.both
        ? {
            also: {
              host: host === "claude" ? "opencode" : "claude",
              bin: bins[host === "claude" ? "opencode" : "claude"],
            },
          }
        : {}),
    });
    if (host === "claude") trust(sandbox);
    let result: Result;
    try {
      const ctx = { host, bins, out, driver: recording(driver, out, `${c.id}-${run}`) };
      const r = await c.check(ctx, sandbox);
      result = { host, item: c.item, case: c.id, run, sandbox: sandbox.root, ...r };
    } catch (e) {
      if (e instanceof UsageLimit) {
        stopped = e; // the finally below still stops the engine
        break;
      }
      result = {
        host,
        item: c.item,
        case: c.id,
        run,
        sandbox: sandbox.root,
        pass: null,
        detail: { error: e instanceof Error ? e.message : String(e) },
        ms: 0,
        timedOut: false,
      };
    } finally {
      await stopEngine(sandbox.engineHome);
    }
    appendFileSync(file, `${JSON.stringify(result)}\n`);
    seen.add(`${c.id}#${run}`);
  }
  const results = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Result);
  return {
    done: results.length,
    left: todo.filter(({ c, run }) => !seen.has(`${c.id}#${run}`)).length,
    passed: results.filter((r) => r.pass === true).length,
    failed: results.filter((r) => r.pass === false).length,
    measured: results.filter((r) => r.pass === null).length,
    ...(stopped ? { stopped: stopped.message } : {}),
    ...(stopped?.retryAfterMs ? { retryAfterMs: stopped.retryAfterMs } : {}),
  };
}
