/**
 * `framevise hook guard`: what a host's hook or plugin runs at each message, tool and skill. It
 * reads Claude Code's own hook input, or a `HostEvent` (OpenCode's plugin), asks the engine and
 * prints the answer in the same host's words; with nothing to say to Claude Code it prints nothing.
 *
 * It starts the engine when none runs. When none can, what is plainly a film's waits, with one
 * sentence, and everything else goes on.
 */
import { existsSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { EngineUnavailableError } from "@framevise/engine/client";
import { type HostAnswer, HostEvent } from "@framevise/spec";
import { HOOK_WAIT_MS, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { hostProcess } from "./host-process.ts";

type Json = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * What the user answered in Claude Code's question box, one answer in a line: an option they pressed
 * counts as their words, as what they typed does. No message of theirs is sent for it. A box that
 * closed by itself, because nobody was there, holds no answer of theirs.
 */
function boxed(response: unknown): string {
  const { answers, response: typed, afkTimeoutMs } = (response ?? {}) as Json;
  if (afkTimeoutMs !== undefined && afkTimeoutMs !== null) return "";
  return [...Object.values(answers ?? {}).flat(), typed].map(text).filter(Boolean).join("\n");
}

/** A helper among the tasks that Claude Code still runs. */
function helperTask(task: Json) {
  if (task?.type !== "subagent") return [];
  const agent = text(task.agent_type);
  return [{ id: text(task.id), ...(agent ? { agent } : {}) }];
}

/** Claude Code's hook input as the engine takes it; undefined for an event that is not asked. */
function fromClaude(input: Json): HostEvent | undefined {
  const main = text(input.agent_id) === "";
  const pid = main ? hostProcess() : undefined;
  const asked = {
    ...(main ? { reads: true } : {}),
    ...(pid === undefined ? {} : { pid }),
    session: text(input.session_id),
    who: main ? "main" : "helper",
    cwd: text(input.cwd) || process.cwd(),
    ...(text(input.agent_type) ? { agent: text(input.agent_type) } : {}),
    ...(text(input.agent_id) ? { helper: text(input.agent_id) } : {}),
  };
  const call = text(input.tool_use_id);
  const tool = text(input.tool_name);
  const given = (input.tool_input ?? {}) as Json;
  switch (input.hook_event_name) {
    case "UserPromptSubmit":
      return HostEvent.safeParse({ ...asked, kind: "said", text: text(input.prompt) }).data;
    case "PreToolUse":
      return HostEvent.safeParse({
        ...{ ...asked, kind: "may", tool, input: given },
        ...(call ? { call } : {}),
      }).data;
    case "PostToolUse":
      if (tool === "AskUserQuestion") {
        const answer = boxed(input.tool_response);
        if (answer === "") return undefined;
        return HostEvent.safeParse({ ...asked, kind: "said", text: answer }).data;
      }
      if (tool === "Agent" || tool === "Task") {
        const { agentId, status } = (input.tool_response ?? {}) as Json;
        const started = text(agentId);
        // One in the background has only begun; its end comes with `SubagentStop`.
        const ended = status === "completed";
        return HostEvent.safeParse({
          ...{ ...asked, kind: "called", call, ended },
          ...(started ? { started } : {}),
        }).data;
      }
      if (tool !== "Skill") {
        return main ? HostEvent.safeParse({ ...asked, kind: "used" }).data : undefined;
      }
      return HostEvent.safeParse({ ...asked, kind: "opened", skill: text(given.skill) }).data;
    case "PostToolUseFailure":
      return HostEvent.safeParse({ ...asked, kind: "called", call, ended: true }).data;
    case "SubagentStop":
      return HostEvent.safeParse({ ...asked, kind: "ended" }).data;
    case "Stop":
      return HostEvent.safeParse({
        ...{ ...asked, kind: "rested", text: text(input.last_assistant_message) },
        ...(Array.isArray(input.background_tasks)
          ? { running: input.background_tasks.flatMap(helperTask) }
          : {}),
      }).data;
    // Instead of `Stop`, when the model gave an error: a limit, a payment, a server that is down.
    case "StopFailure":
      return HostEvent.safeParse({
        ...{ ...asked, kind: "rested" },
        stopped:
          text(input.last_assistant_message) || text(input.error) || "the model gave no answer",
      }).data;
    case "SessionEnd":
      return HostEvent.safeParse({ ...asked, kind: "rested", running: [], closed: true }).data;
    default:
      return undefined;
  }
}

/** The answer as Claude Code reads it from a hook. */
function toClaude(event: string, { deny, say }: HostAnswer): Json | undefined {
  if (deny !== undefined) {
    return {
      hookSpecificOutput: {
        hookEventName: event,
        permissionDecision: "deny",
        permissionDecisionReason: deny,
      },
    };
  }
  if (say === undefined) return undefined;
  return { hookSpecificOutput: { hookEventName: event, additionalContext: say } };
}

/** Whether the tool would do something for a film, as far as that shows without the engine. */
export function plainlyAFilms(event: HostEvent): boolean {
  if (event.kind !== "may") return false;
  const { input, cwd } = event;
  const tool = event.tool.toLowerCase();
  if (/^(?:bash|shell|monitor)$/.test(tool)) {
    return /(?:^|[\s;&|(/])(?:framevise|fv)\s+[a-z]/.test(text(input.command));
  }
  if (/^(?:agent|task|sendmessage|subagent)$/.test(tool)) {
    const agent = (text(input.subagent_type) || text(input.agent)).split(":").at(-1) ?? "";
    return agent.startsWith("fv-") || /^\s*Video:/.test(text(input.prompt) || text(input.message));
  }
  if (!/^(?:write|edit|multiedit|notebookedit|patch|apply_patch)$/.test(tool)) return false;
  const path =
    text(input.file_path) || text(input.filePath) || text(input.notebook_path) || text(input.path);
  if (path === "") return false;
  for (let dir = dirname(resolve(cwd, path)); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "film.json"))) return true;
    if (dirname(dir) === dir) return false;
  }
}

/** What only tells the engine something: with no engine running there is nobody to tell. */
const TELLS = new Set<HostEvent["kind"]>(["called", "used", "ended", "rested"]);

async function ask(event: HostEvent): Promise<HostAnswer> {
  try {
    const engine = await linkEngine(!TELLS.has(event.kind), HOOK_WAIT_MS);
    return await engine.host(event);
  } catch (e) {
    if (!plainlyAFilms(event)) return {};
    const deny =
      e instanceof EngineUnavailableError
        ? "framevise could not be started, so nothing for a film can go on: ask the user to open the framevise app, then try again."
        : "The framevise that is running does not answer this, so nothing for a film can go on: ask the user to quit the framevise app and open it again, then try again.";
    return { deny };
  }
}

async function tell(event: HostEvent): Promise<void> {
  try {
    await (await linkEngine(false)).host(event);
  } catch {
    // The engine hands the notes over again.
  }
}

export function guard(readInput: () => Promise<unknown>): Command {
  return {
    usage: "< <the host's event, as JSON>",
    run: async () => {
      const input = (await readInput().catch(() => undefined)) as Json | undefined;
      if (typeof input !== "object" || input === null) return { body: {}, text: [] };
      const name = input.hook_event_name;
      if (typeof name === "string") {
        const event = fromClaude(input);
        const answer = event && (await ask(event));
        const body = answer && toClaude(name, answer);
        if (!event || !body) return { body: {}, text: [] };
        const { notes } = answer;
        if (!notes) return { body };
        // Told as arrived only once it is out: a note is never shown as read before that.
        writeSync(1, `${JSON.stringify(body)}\n`);
        const { session, who, cwd } = event;
        await tell({ kind: "handed", session, who, cwd, notes });
        return { body: {}, text: [] };
      }
      const event = HostEvent.safeParse(input);
      return { body: event.success ? await ask(event.data) : {} };
    },
  };
}
