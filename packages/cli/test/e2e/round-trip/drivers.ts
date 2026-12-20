/**
 * One non-interactive host run in a sandbox (`claude -p`, `opencode run`), read back as the tool
 * calls, the final text and the models that answered, so a check reads both hosts the same way.
 * Every run is spawned in its own process group, and the whole group is killed when it ends or
 * times out, so no host, server or subagent outlives it.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Sandbox, TOKEN } from "./sandbox.ts";

export interface Call {
  name: string;
  input: Record<string, unknown>;
  /** The tool's result as text. */
  output: string;
}

export interface Turn {
  calls: Call[];
  /** The assistant's text after the prompt. */
  text: string;
  /** The models of the main session's replies. */
  models: string[];
  /** The models of any subagent's replies. */
  subModels: string[];
  session?: string;
  /** Whether a compaction happened in the session. */
  compacted: boolean;
  ms: number;
  timedOut: boolean;
  /** The provider's error, when a reply failed (a usage limit, say). */
  error?: string;
  /** How long the provider asked to wait before the next request. */
  retryAfterMs?: number;
  /** The transcript as the host gives it, for the record. */
  raw: string;
}

export interface RunOptions {
  agent?: string;
  model?: string;
  /** Continue this session. */
  session?: string;
  /** OpenCode only: approve every permission not denied (`--auto`). */
  auto?: boolean;
  timeoutMs: number;
}

export interface Driver {
  run(sandbox: Sandbox, prompt: string, options: RunOptions): Promise<Turn>;
  /** Compacts the session, by the host's own means. */
  compact(sandbox: Sandbox, session: string): Promise<Turn>;
}

interface Exec {
  stdout: string;
  stderr: string;
  ms: number;
  timedOut: boolean;
}

/** Runs `file` in its own process group; kills the group at `timeoutMs` and once it exits. */
export function exec(
  file: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<Exec> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const killGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, opts.timeoutMs);
    // With two @types/node versions installed, ChildProcess loses its events (see autostart).
    const events = child as unknown as {
      once(event: "close" | "error", listener: () => void): void;
    };
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killGroup();
      resolve({ stdout, stderr, ms: Date.now() - started, timedOut });
    };
    events.once("close", finish);
    events.once("error", finish);
  });
}

type Json = Record<string, unknown>;
const record = (v: unknown): Json => (v !== null && typeof v === "object" ? (v as Json) : {});
const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((c) => (typeof c === "string" ? c : String(record(c).text ?? ""))).join("")
      : "";

/** `claude -p` with stream-json output; the owner's token comes from this process's environment. */
export const claude: Driver = {
  async run(sandbox, prompt, options) {
    const args = ["-p", prompt, "--output-format", "stream-json", "--verbose"];
    args.push("--forward-subagent-text");
    args.push("--max-turns", "6", "--allowedTools", "Skill,Read");
    if (options.agent) args.push("--agent", options.agent);
    if (options.model) args.push("--model", options.model);
    if (options.session) args.push("--resume", options.session);
    return parseClaude(
      sandbox,
      await exec(join(sandbox.bin, "claude"), args, claudeOpts(sandbox, options.timeoutMs)),
    );
  },
  async compact(sandbox, session) {
    const args = ["-p", "/compact", "--resume", session, "--output-format", "stream-json"];
    args.push("--verbose");
    return parseClaude(
      sandbox,
      await exec(join(sandbox.bin, "claude"), args, claudeOpts(sandbox, 300_000)),
    );
  },
};

function claudeOpts(sandbox: Sandbox, timeoutMs: number) {
  const token = process.env[TOKEN];
  if (!token) throw new Error(`${TOKEN} is not set`);
  return { cwd: sandbox.film, env: { ...sandbox.env, [TOKEN]: token }, timeoutMs };
}

function parseClaude(sandbox: Sandbox, run: Exec): Turn {
  const turn: Turn = {
    calls: [],
    text: "",
    models: [],
    subModels: [],
    compacted: false,
    ms: run.ms,
    timedOut: run.timedOut,
    raw: run.stdout + (run.stderr ? `\n--- stderr\n${run.stderr}` : ""),
  };
  const byId = new Map<string, Call>();
  for (const line of run.stdout.split("\n")) {
    let event: Json;
    try {
      event = record(JSON.parse(line));
    } catch {
      continue;
    }
    if (typeof event.session_id === "string") turn.session = event.session_id;
    if (event.type === "system" && event.subtype === "compact_boundary") turn.compacted = true;
    if (event.type === "result" && typeof event.result === "string") {
      turn.text = event.result;
      if (event.is_error === true) turn.error = event.result;
    }
    const message = record(event.message);
    const sub = event.parent_tool_use_id !== null && event.parent_tool_use_id !== undefined;
    if (event.type === "assistant" && typeof message.model === "string") {
      (sub ? turn.subModels : turn.models).push(message.model);
    }
    for (const part of Array.isArray(message.content) ? message.content.map(record) : []) {
      if (event.type === "assistant" && part.type === "tool_use" && !sub) {
        const call = { name: String(part.name), input: record(part.input), output: "" };
        byId.set(String(part.id), call);
        turn.calls.push(call);
      }
      if (event.type === "user" && part.type === "tool_result") {
        const call = byId.get(String(part.tool_use_id));
        if (call) call.output = textOf(part.content);
      }
    }
  }
  turn.subModels.push(...subagentModels(sandbox, turn.session));
  return turn;
}

/** The models in a session's subagent transcripts, which Claude keeps beside the session's own. */
function subagentModels(sandbox: Sandbox, session: string | undefined): string[] {
  if (session === undefined) return [];
  const projects = join(sandbox.env.CLAUDE_CONFIG_DIR as string, "projects");
  const models: string[] = [];
  const walk = (dir: string) => {
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".jsonl") && path.includes(session) && name !== `${session}.jsonl`) {
        for (const line of readFileSync(path, "utf8").split("\n")) {
          try {
            const model = record(record(JSON.parse(line)).message).model;
            if (typeof model === "string" && model !== "<synthetic>") models.push(model);
          } catch {}
        }
      }
    }
  };
  walk(projects);
  return models;
}

/** `opencode run --standalone`, read back through `opencode session export`. */
export const opencode: Driver = {
  async run(sandbox, prompt, options) {
    const title = `fv-rt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const args = ["run", "--standalone", "--title", title];
    if (options.agent) args.push("--agent", options.agent);
    if (options.model) args.push("-m", options.model);
    if (options.session) args.push("--session", options.session);
    if (options.auto) args.push("--auto");
    const run = await exec(join(sandbox.bin, "opencode"), [...args, prompt], {
      cwd: sandbox.film,
      env: sandbox.env,
      timeoutMs: options.timeoutMs,
    });
    const session = options.session ?? (await sessionTitled(sandbox, title));
    return readOpencode(sandbox, session, run);
  },
  async compact(sandbox, session) {
    const run = await oc(sandbox, [
      "api",
      "session.compact",
      "--param",
      `sessionID=${session}`,
      "-d",
      "{}",
    ]);
    return readOpencode(sandbox, session, run);
  },
};

function oc(sandbox: Sandbox, args: string[]): Promise<Exec> {
  return exec(join(sandbox.bin, "opencode"), [...args, "--standalone"], {
    cwd: sandbox.film,
    env: sandbox.env,
    timeoutMs: 60_000,
  });
}

async function sessionTitled(sandbox: Sandbox, title: string): Promise<string | undefined> {
  const list = await oc(sandbox, ["session", "list", "--format", "json"]);
  try {
    const sessions = JSON.parse(list.stdout) as { id: string; title: string }[];
    return sessions.find((s) => s.title === title)?.id;
  } catch {
    return undefined;
  }
}

async function exported(sandbox: Sandbox, session: string): Promise<Json[]> {
  return messagesOf((await oc(sandbox, ["session", "export", session])).stdout);
}

function messagesOf(exportJson: string): Json[] {
  try {
    const messages = record(JSON.parse(exportJson)).messages;
    return Array.isArray(messages) ? messages.map(record) : [];
  } catch {
    return [];
  }
}

/** The sessions a session's `subagent` calls ran in. */
function childSessions(messages: Json[]): string[] {
  return messages.flatMap((m) =>
    (Array.isArray(m.content) ? m.content.map(record) : []).flatMap((part) => {
      const child = record(record(part.state).metadata).sessionID;
      return part.type === "tool" && part.name === "subagent" && typeof child === "string"
        ? [child]
        : [];
    }),
  );
}

/**
 * Every OpenCode session in the sandbox, exported: `session list` names only the root sessions,
 * so each subagent's session is found through the `subagent` call that started it. Returns each
 * session's id and its export, roots first.
 */
export async function exportOpencodeSessions(
  sandbox: Sandbox,
): Promise<{ id: string; json: string }[]> {
  const list = await oc(sandbox, ["session", "list", "--format", "json"]);
  let roots: string[] = [];
  try {
    roots = (JSON.parse(list.stdout) as { id: string }[]).map((s) => s.id);
  } catch {}
  const out: { id: string; json: string }[] = [];
  const seen = new Set<string>();
  const queue = [...roots];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const json = (await oc(sandbox, ["session", "export", id])).stdout;
    out.push({ id, json });
    queue.push(...childSessions(messagesOf(json)));
  }
  return out;
}

async function readOpencode(
  sandbox: Sandbox,
  session: string | undefined,
  run: Exec,
): Promise<Turn> {
  const turn: Turn = {
    calls: [],
    text: "",
    models: [],
    subModels: [],
    compacted: false,
    ms: run.ms,
    timedOut: run.timedOut,
    raw: "",
    ...(session ? { session } : {}),
  };
  if (session === undefined) {
    turn.raw = `no session found\n${run.stdout}\n--- stderr\n${run.stderr}`;
    return turn;
  }
  const messages = await exported(sandbox, session);
  turn.raw = JSON.stringify({ session, messages, stdout: run.stdout, stderr: run.stderr });
  // Only what follows the last user message is this run's turn.
  const last = messages.map((m) => m.type).lastIndexOf("user");
  for (const [i, m] of messages.entries()) {
    if (m.type === "compaction") turn.compacted = true;
    const error = record(m.error);
    if (i > last && typeof error.message === "string") {
      turn.error = error.message;
      if (typeof error.retryAfterMs === "number") turn.retryAfterMs = error.retryAfterMs;
    }
    if (i <= last || m.type !== "assistant") continue;
    const model = record(m.model).id;
    if (typeof model === "string")
      turn.models.push(`${String(record(m.model).providerID)}/${model}`);
    for (const part of Array.isArray(m.content) ? m.content.map(record) : []) {
      if (part.type === "text") turn.text += String(part.text ?? "");
      if (part.type !== "tool") continue;
      const state = record(part.state);
      turn.calls.push({
        name: String(part.name),
        input: record(state.input),
        output: textOf(state.content),
      });
      const child = record(state.metadata).sessionID;
      if (part.name === "subagent" && typeof child === "string") {
        for (const cm of await exported(sandbox, child)) {
          const id = record(cm.model).id;
          if (typeof id === "string")
            turn.subModels.push(`${String(record(cm.model).providerID)}/${id}`);
        }
      }
    }
  }
  return turn;
}

/** Whether the run loaded `skill` with the host's skill tool. */
export function loadedSkill(turn: Turn, skill: string): boolean {
  return turn.calls.some(
    (c) =>
      (c.name === "Skill" && c.input.skill === skill) ||
      (c.name === "skill" && c.input.id === skill),
  );
}

/** Whether the run handed work to the subagent `agent`. */
export function delegatedTo(turn: Turn, agent: string): boolean {
  return turn.calls.some(
    (c) =>
      ((c.name === "Task" || c.name === "Agent") && c.input.subagent_type === agent) ||
      (c.name === "subagent" && c.input.agent === agent),
  );
}
