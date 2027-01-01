/**
 * `framevise hook guard`, which holds the steps of a new film, and
 * `framevise hook stop`, the Claude Code Stop hook, through a real engine: it exits 2 (Claude's
 * "block the stop") only while a gate of the film is pending, and 0 in every other case.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { enginePaths } from "@framevise/engine/client";
import { RoomFilmResponse } from "@framevise/spec";
import { plainlyAFilms } from "../../src/commands/hook/guard.ts";
import { answersOnce } from "../../src/commands/hook/host-process.ts";
import { test } from "../spawning.ts";
import { framevise, SLUG, withRig } from "./helpers.ts";

const RESEARCH = `${SLUG}.research`;

/** What Claude Code sends a Stop hook on stdin. */
function stopInput(active: boolean): string {
  return JSON.stringify({
    session_id: "s1",
    transcript_path: "/tmp/t.jsonl",
    cwd: "/tmp",
    hook_event_name: "Stop",
    stop_hook_active: active,
  });
}

test("listens for a conversation that goes on, not for a run with one answer", () => {
  assert.equal(answersOnce("claude -p do this"), true);
  assert.equal(answersOnce("claude --model haiku --print"), true);
  assert.equal(answersOnce("claude -p --input-format stream-json --verbose"), false);
  assert.equal(answersOnce("claude --continue"), false);
});

test("knows a film's work without the engine, by the names of OpenCode's tools too", () =>
  withRig(async ({ film, root }) => {
    const may = (tool: string, input: Record<string, unknown>, cwd = root) =>
      plainlyAFilms({ kind: "may", session: "s1", who: "main", cwd, tool, input });
    assert.equal(may("subagent", { agent: "fv-scout", prompt: "Look." }), true);
    assert.equal(may("subagent", { agent: "explore", prompt: "Look." }), false);
    assert.equal(may("write", { path: "page.html" }, film), true);
    assert.equal(may("write", { path: "page.html" }), false);
  }));

describe("framevise hook stop", () => {
  test("lets the stop through when no gate is pending", () =>
    withRig(async ({ home, film }) => {
      const run = await framevise(["hook", "stop"], film, home, stopInput(false));
      assert.equal(run.code, 0, run.stdout);
      assert.deepEqual(run.json, {});
    }));

  test("blocks the stop while a gate is pending, naming the wait, until it is decided", () =>
    withRig(async ({ home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      assert.equal((await run("submit", "research")).code, 0);
      assert.equal((await run("gate", "open", "research")).code, 0);

      const blocked = await framevise(["hook", "stop"], film, home, stopInput(false));
      assert.equal(blocked.code, 2, blocked.stdout);
      assert.match(blocked.stderr, new RegExp(`framevise gate wait ${RESEARCH} --json`));

      assert.equal((await run("gate", "decide", RESEARCH, "approve")).code, 0);
      const after = await framevise(["hook", "stop"], film, home, stopInput(false));
      assert.equal(after.code, 0, after.stderr);
    }));

  test("still blocks on a pending gate when stdin is not JSON", () =>
    withRig(async ({ home, film }) => {
      await framevise(["submit", "research"], film, home);
      await framevise(["gate", "open", "research"], film, home);
      const run = await framevise(["hook", "stop"], film, home, "not json");
      assert.equal(run.code, 2, run.stdout);
    }));

  test("lets the stop through when Claude is already continuing because of the hook", () =>
    withRig(async ({ home, film }) => {
      await framevise(["submit", "research"], film, home);
      await framevise(["gate", "open", "research"], film, home);
      const run = await framevise(["hook", "stop"], film, home, stopInput(true));
      assert.equal(run.code, 0, run.stderr);
    }));

  test("lets the stop through outside any film, starting no engine", () =>
    withRig(async ({ root, home }) => {
      const run = await framevise(["hook", "stop"], root, home, stopInput(false));
      assert.equal(run.code, 0, run.stderr);
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("lets the stop through for a --film folder with no film.json, starting no engine", () =>
    withRig(async ({ root, home }) => {
      const nope = join(root, "nope");
      const run = await framevise(["hook", "stop", "--film", nope], root, home, stopInput(false));
      assert.equal(run.code, 0, run.stderr);
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("lets the stop through when the engine cannot be reached", () =>
    withRig(async ({ root, film }) => {
      const tooLong = join(root, "h".repeat(120));
      const run = await framevise(["hook", "stop"], film, tooLong, stopInput(false));
      assert.equal(run.code, 0, run.stderr);
    }));
});

describe("framevise hook guard", () => {
  const input = (cwd: string, more: Record<string, unknown>) =>
    JSON.stringify({ session_id: "s1", transcript_path: "/tmp/t.jsonl", cwd, ...more });
  const denied = (json: unknown) =>
    (json as { hookSpecificOutput?: { permissionDecisionReason?: string } } | undefined)
      ?.hookSpecificOutput?.permissionDecisionReason;

  test("starts the engine and answers Claude Code for a message, a tool and a skill", () =>
    withRig(async ({ root, home }) => {
      const hook = (more: Record<string, unknown>) =>
        framevise(["hook", "guard"], root, home, input(root, more));
      const bash = (command: string) =>
        hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
      const maker = () =>
        hook({
          hook_event_name: "PreToolUse",
          tool_name: "Agent",
          tool_input: {
            subagent_type: "framevise:fv-art-director",
            prompt: "Video: lio\nOpen: nothing new\nDraw.",
          },
        });

      const free = await bash("ls");
      assert.deepEqual([free.code, free.stdout], [0, ""]);
      assert.equal(existsSync(enginePaths(home).lock), true);
      assert.equal((await bash("framevise new lio")).stdout, "");
      assert.equal((await framevise(["new", "lio"], root, home)).code, 0);

      assert.match(denied((await bash("ls")).json) ?? "", /You lead the film lio/);
      assert.match(denied((await maker()).json) ?? "", /Open the skill fv-intent first/);
      const skill = { tool_name: "Skill", tool_input: { skill: "fv-intent" } };
      assert.equal((await hook({ hook_event_name: "PostToolUse", ...skill })).stdout, "");
      assert.equal((await maker()).stdout, "");
      const said = await hook({ hook_event_name: "UserPromptSubmit", prompt: "he is a baker" });
      assert.match(said.stdout, /"additionalContext": ?"Video lio\. Step: Intent\./);
    }));

  test("hears an answer in Claude Code's question box as the user's words", () =>
    withRig(async ({ root, home }) => {
      const run = (...args: string[]) => framevise(args, root, home);
      const hook = (more: Record<string, unknown>) =>
        framevise(["hook", "guard"], root, home, input(root, more));
      const command = "framevise new lio";
      await hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
      await run("new", "lio");
      mkdirSync(join(root, "lio", "show"), { recursive: true });
      const sheet = { say: "An old man.", title: "Lío" };
      writeFileSync(join(root, "lio", "show", "intent.json"), JSON.stringify(sheet));
      assert.equal((await run("show", "intent")).code, 0);
      const questions = [{ question: "Is this it?", options: [{ label: "Yes, exactly him" }] }];
      const box = { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion" };
      const answers = { "Is this it?": "Yes, exactly him" };
      const alone = { questions, answers, afkTimeoutMs: 60_000 };
      await hook({ ...box, tool_input: { questions }, tool_response: alone });
      const nobody = await run("yes", "intent", "Yes, exactly him");
      assert.match(nobody.stdout, /never wrote these words/);
      const heard = await hook({
        ...{ ...box, tool_input: { questions } },
        tool_response: { questions, answers },
      });
      assert.match(heard.stdout, /"hookEventName": ?"PostToolUse"/);
      const yes = await run("yes", "intent", "Yes, exactly him");
      assert.equal(yes.code, 0, yes.stdout);
    }));

  test("tells the room of a helper that Claude Code calls and that ends", () =>
    withRig(async ({ root, home }) => {
      const hook = async (event: string, more: object) => {
        const input = { session_id: "s1", cwd: root, hook_event_name: event, ...more };
        const run = await framevise(["hook", "guard"], root, home, JSON.stringify(input));
        assert.equal(run.stdout.trim(), "", run.stdout);
      };
      const call = (id: string, description: string) => ({
        tool_name: "Agent",
        tool_use_id: id,
        tool_input: {
          subagent_type: "fv-art-director",
          description,
          prompt: "Video: snail\nOpen: nothing new\nRead.",
        },
      });
      await hook("PreToolUse", {
        tool_name: "Bash",
        tool_input: { command: "framevise new snail" },
      });
      assert.equal((await framevise(["new", "snail"], root, home)).code, 0);
      const opened = { tool_name: "Skill", tool_input: { skill: "fv-intent" } };
      await hook("PostToolUse", opened);
      await hook("PreToolUse", call("t1", "How snails see"));
      const started = { status: "async_launched", agentId: "h1" };
      await hook("PostToolUse", { ...call("t1", "How snails see"), tool_response: started });
      await hook("PreToolUse", call("t2", "How snails sleep"));
      await hook("SubagentStop", { agent_id: "h1", agent_type: "fv-art-director" });
      const running = [{ id: "t2", type: "subagent", agent_type: "fv-art-director" }];
      const last = { last_assistant_message: "Two are looking.", background_tasks: running };
      await hook("Stop", last);

      const paths = enginePaths(home);
      const token = readFileSync(paths.token, "utf8");
      const { page } = JSON.parse(readFileSync(paths.lock, "utf8")) as { page: number };
      const at = `http://127.0.0.1:${page}/room/v0/films/snail?token=${token}`;
      const room = async () => RoomFilmResponse.parse(await (await fetch(at)).json());
      const { work } = await room();
      assert.deepEqual(
        work?.helpers.map(({ task, state }) => [task, state]),
        [
          ["How snails sleep", "working"],
          ["How snails see", "back"],
        ],
      );
      assert.equal(work?.told?.text, "Two are looking.");

      const done = { ...call("t2", "How snails sleep"), tool_response: { status: "completed" } };
      await hook("PostToolUse", done);
      const limit = { error: "rate_limit", last_assistant_message: "You've hit your limit" };
      await hook("StopFailure", limit);
      const { who } = await room();
      assert.deepEqual([who?.state, who?.stopped], ["unheard", "You've hit your limit"]);
    }));

  test("hands a note from the app to the Director at work, and wakes one at rest with it", () =>
    withRig(async ({ root, home }) => {
      const hook = (name: string, event: string, more: object = {}) => {
        const input = { session_id: "s1", cwd: root, hook_event_name: event, ...more };
        return framevise(["hook", name], root, home, JSON.stringify(input));
      };
      const next = { tool_name: "Bash", tool_input: { command: "framevise next" } };
      const make = { tool_name: "Bash", tool_input: { command: "framevise new snail" } };
      await hook("guard", "PreToolUse", make);
      assert.equal((await framevise(["new", "snail"], root, home)).code, 0);
      const paths = enginePaths(home);
      const token = readFileSync(paths.token, "utf8");
      const { page } = JSON.parse(readFileSync(paths.lock, "utf8")) as { page: number };
      const room = async (path: string, body?: object) => {
        const init = body ? { method: "POST", body: JSON.stringify(body) } : {};
        const reply = await fetch(`http://127.0.0.1:${page}/room/v0/${path}?token=${token}`, init);
        assert.equal(reply.status, 200);
        return reply.json();
      };
      const film = async () => RoomFilmResponse.parse(await room("films/snail"));

      await room("notes", { film: "snail", text: "A braver snail." });
      const { json } = await hook("guard", "PreToolUse", next);
      const { hookSpecificOutput } = json as { hookSpecificOutput: Record<string, string> };
      assert.equal(hookSpecificOutput.permissionDecision, undefined);
      assert.match(hookSpecificOutput.additionalContext ?? "", /A braver snail\./);
      assert.ok((await film()).notes[0]?.read);

      const listening = hook("listen", "Stop");
      while ((await film()).work?.director !== "resting")
        await new Promise((r) => setTimeout(r, 50));
      await room("notes", { film: "snail", text: "And slower." });
      const woken = await listening;
      assert.equal(woken.code, 2, woken.stdout);
      assert.match(woken.stderr, /And slower\./);
      assert.doesNotMatch(woken.stderr, /braver/);
      assert.ok((await film()).notes.every((n) => n.read));
    }));

  test("listens on when the engine is started again, as an update does", () =>
    withRig(async ({ root, home }) => {
      const hook = (name: string, event: string, more: object = {}) => {
        const input = { session_id: "s1", cwd: root, hook_event_name: event, ...more };
        return framevise(["hook", name], root, home, JSON.stringify(input));
      };
      const paths = enginePaths(home);
      const lock = () =>
        JSON.parse(readFileSync(paths.lock, "utf8")) as { page: number; pid: number };
      const room = async (path: string, body?: object) => {
        const init = body ? { method: "POST", body: JSON.stringify(body) } : {};
        const token = readFileSync(paths.token, "utf8");
        const at = `http://127.0.0.1:${lock().page}/room/v0/${path}?token=${token}`;
        return (await fetch(at, init)).json();
      };
      const rests = async () => {
        for (;;) {
          const { work } = RoomFilmResponse.parse(await room("films/snail"));
          if (work?.director === "resting") return;
          await new Promise((r) => setTimeout(r, 50));
        }
      };
      const make = { tool_name: "Bash", tool_input: { command: "framevise new snail" } };
      await hook("guard", "PreToolUse", make);
      assert.equal((await framevise(["new", "snail"], root, home)).code, 0);
      const listening = hook("listen", "Stop");
      await rests();
      const first = lock().pid;
      process.kill(first, "SIGTERM");
      while (existsSync(paths.lock)) await new Promise((r) => setTimeout(r, 20));
      assert.equal((await framevise(["next", "--film", "snail"], root, home)).code, 0);
      assert.notEqual(lock().pid, first);
      await rests();
      await room("notes", { film: "snail", text: "A slower snail." });
      const woken = await listening;
      assert.equal(woken.code, 2, woken.stdout);
      assert.match(woken.stderr, /A slower snail\./);
    }));

  test("starts no engine only to tell it something", () =>
    withRig(async ({ root }) => {
      const home = join(root, "none");
      const input = { session_id: "s1", cwd: root, hook_event_name: "Stop" };
      const run = await framevise(["hook", "guard"], root, home, JSON.stringify(input));
      assert.equal(run.code, 0, run.stderr);
      assert.equal(existsSync(enginePaths(home).socket), false);
    }));

  test("answers an event as OpenCode's plugin sends it", () =>
    withRig(async ({ root, home }) => {
      const event = {
        ...{ kind: "may", session: "s2", who: "main", cwd: root, tool: "task" },
        input: { subagent_type: "fv-animator", prompt: "Make a film" },
      };
      const run = await framevise(["hook", "guard"], root, home, JSON.stringify(event));
      assert.match((run.json as { deny: string }).deny, /No film is open for this helper/);
      const other = { ...event, input: { subagent_type: "general", prompt: "Read it" } };
      const free = await framevise(["hook", "guard"], root, home, JSON.stringify(other));
      assert.deepEqual(free.json, {});
    }));

  test("without an engine refuses only what is plainly a film's", () =>
    withRig(async ({ root }) => {
      const film = join(root, "films", "lio");
      mkdirSync(film, { recursive: true });
      writeFileSync(join(film, "film.json"), "{}");
      const tooLong = join(root, "h".repeat(120));
      const hook = (tool_name: string, tool_input: Record<string, unknown>) =>
        framevise(
          ["hook", "guard"],
          root,
          tooLong,
          input(root, { hook_event_name: "PreToolUse", tool_name, tool_input }),
        );
      for (const [tool, given] of [
        ["Bash", { command: "framevise show intent" }],
        ["Agent", { subagent_type: "fv-animator", prompt: "x" }],
        ["SendMessage", { to: "a1", message: "Video: lio\nGo on." }],
        ["Write", { file_path: join(film, "intent.md") }],
      ] as const) {
        const run = await hook(tool, given);
        assert.match(denied(run.json) ?? "", /could not be started/, tool);
      }
      for (const [tool, given] of [
        ["Bash", { command: "npm test" }],
        ["Agent", { subagent_type: "code-reviewer", prompt: "x" }],
        ["Write", { file_path: join(root, "a.ts") }],
      ] as const) {
        const run = await hook(tool, given);
        assert.deepEqual([run.code, run.stdout], [0, ""], tool);
      }
    }));
});

/** What the hook sees and what the command does, as in a conversation on a host. */
test("the Director's commands lead a film through Intent, Explore and Film Plan", () =>
  withRig(async ({ root, home }) => {
    const event = (more: Record<string, unknown>) =>
      framevise(
        ["hook", "guard"],
        root,
        home,
        JSON.stringify({ session: "s1", who: "main", cwd: root, ...more }),
      );
    const said = (text: string) => event({ kind: "said", text });
    const run = (...args: string[]) => framevise(args, root, home);
    const put = (path: string, data: unknown) => {
      mkdirSync(join(root, "lio", "show"), { recursive: true });
      const text = typeof data === "string" ? data : JSON.stringify(data);
      writeFileSync(join(root, "lio", path), text);
    };
    const answers = ["a", "b", "c"].map((id) => ({ id, title: `Way ${id}`, line: "One line." }));

    await event({ kind: "may", tool: "bash", input: { command: "framevise new lio" } });
    assert.match((await run("new", "lio")).stdout, /Step: Intent\./);
    assert.match((await run("next")).stdout, /Closed until the user's yes: Explore, Film Plan/);

    put("show/intent.json", { say: "An old man.", title: "Lío", question: "Which?" });
    const wrong = await run("show", "intent");
    assert.notEqual(wrong.code, 0);
    assert.match(wrong.stdout, /Write: "ask": "Which\?"/);
    put("show/intent.json", { say: "An old man.", title: "Lío", ask: "Which?" });
    assert.match((await run("show", "intent")).stdout, /framevise:\/\/gate\/lio\.intent/);
    assert.match((await run("yes", "intent", "Yes, that's him")).stdout, /never wrote these words/);
    await said("Yes, that’s him\nand he sings");
    const first = await run("yes", "intent", "yes, thats him\nand he sings");
    assert.equal(first.code, 0, first.stdout);
    assert.match(first.stdout, /Step: Explore\./);

    put("show/explore.json", { say: "Three ways.", answers });
    assert.equal((await run("show", "explore")).code, 0);
    await said("no, something quieter");
    const changed = (await run("change", "explore", "something quieter")).stdout;
    assert.match(changed, /show Explore again/);
    const [, note] = /\[(w-\w+)\]: no, something quieter/.exec(changed) ?? [];
    const came = [{ note, done: true, what: "Quieter." }];
    put("show/explore.json", { say: "Three ways.", answers, came });
    assert.equal((await run("show", "explore")).code, 0);
    const waiting = run("wait");
    await said("b please");
    assert.equal((await run("yes", "explore", "b please", "--pick", "b")).code, 0);
    const answered = await waiting;
    assert.equal(answered.code, 0, answered.stdout);
    assert.match(answered.stdout, /Explore: yes, in the chat\.\nThe user picked b: Way b\n/);
    assert.match(answered.stdout, /The user's words: b please/);

    const moment = (n: number) => ({
      ...{ title: `Moment ${n}`, seconds: 2, see: "An umbrella.", file: `tried/plan-${n}.svg` },
      ...(n === 2 ? { big: true } : {}),
    });
    mkdirSync(join(root, "lio", "tried"), { recursive: true });
    for (const n of [1, 2, 3])
      put(
        `tried/plan-${n}.svg`,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"></svg>',
      );
    const rows = [{ name: "Length", value: "6 seconds" }];
    put("show/plan.json", { say: "The film.", rows, moments: [1, 2, 3].map(moment) });
    const plan = await run("show", "plan");
    assert.equal(plan.code, 0, plan.stdout);
    await said("go");
    assert.match((await run("yes", "plan", "go")).stdout, /Step: Look\./);
  }));
