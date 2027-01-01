/**
 * The plugin that OpenCode gets, with a real engine behind it and a stand-in for OpenCode 2.6.6:
 * the same events, hooks and calls, and no model.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { enginePaths } from "@framevise/engine/client";
import { generate } from "@framevise/hosts";
import { type RoomFilmResponse, StepId } from "@framevise/spec";
import { test } from "../spawning.ts";
import { withRig } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const MAIN = join(REPO, "packages/cli/src/main.ts");
const FILE = ".opencode/plugins/fv-plugin.js";

// biome-ignore lint/suspicious/noExplicitAny: what OpenCode hands a plugin has no types here.
type Any = any;
interface Session {
  id: string;
  agent?: string;
  parentID?: string;
  location: { directory: string };
}

/** Writes the plugin of `scope` into `dir`. */
function pluginIn(dir: string, scope: "project" | "user"): string {
  const profile = {
    cli: { name: "framevise", fvLinked: false },
    permissions: true,
    scope,
  } as const;
  const plan = generate("opencode", { ...profile, stopHook: false }, join(REPO, "steps"));
  const file = plan.find((w) => w.kind === "file" && w.path === FILE);
  assert.ok(file?.kind === "file");
  mkdirSync(join(dir, ".opencode/plugins"), { recursive: true });
  writeFileSync(join(dir, FILE), file.content);
  return join(dir, FILE);
}

/** OpenCode in `directory` with the plugin in `file`. */
async function opencode(file: string, directory: string) {
  const plugin = (await import(pathToFileURL(file).href)).default;
  const hooks = new Map<string, (event: Any) => Promise<void>>();
  const sessions = new Map<string, Session>();
  const tools = new Map<string, Any>();
  const brought: { sessionID: string; text: string }[] = [];
  const events: Any[] = [];
  let wake = () => {};
  const stop = await plugin.setup({
    location: { directory },
    agent: {
      list: async () => ({ data: [{ id: "fv-scout", mode: "subagent", description: "Looks." }] }),
    },
    skill: { list: async () => ({ data: [{ id: "fv-svg", description: "Draws." }] }) },
    tool: {
      transform: async (edit: Any) => edit({ add: (tool: Any) => void tools.set(tool.name, tool) }),
      hook: async (name: string, run: Any) => void hooks.set(name, run),
    },
    session: {
      hook: async (name: string, run: Any) => void hooks.set(name, run),
      get: async ({ sessionID }: Any) => sessions.get(sessionID),
      context: async () => [{ type: "assistant", content: [{ type: "text", text: "I wait." }] }],
      synthetic: async (one: Any) => void brought.push(one),
    },
    event: {
      subscribe: async function* ({ signal }: { signal: AbortSignal }) {
        signal.addEventListener("abort", () => wake());
        while (!signal.aborted) {
          const next = events.shift();
          if (next) yield next;
          else {
            await new Promise<void>((go) => {
              wake = go;
            });
          }
        }
      },
    },
  });
  const fire = (name: string, event: Any) => hooks.get(name)?.(event) ?? Promise.resolve();
  let calls = 0;
  return {
    plugin,
    tools,
    brought,
    stop: () => stop?.(),
    session: (id: string, more: Partial<Session> = {}) =>
      void sessions.set(id, { id, location: { directory }, ...more }),
    says: (sessionID: string, text: string, more = {}) =>
      fire("prompt", { sessionID, prompt: { text }, ...more }),
    happens: (type: string, sessionID: string, more = {}) => {
      events.push({ type, data: { sessionID, ...more } });
      wake();
    },
    rests: async (sessionID: string, background: Any[] = []) => {
      await fire("experimental.idle", { sessionID, background });
      events.push({ type: "session.execution.succeeded", data: { sessionID } });
      wake();
    },
    asks: async (sessionID: string, agent: string) => {
      const names = ["shell", ...tools.keys()];
      const request = {
        ...{ sessionID, agent, system: [] as { text: string }[] },
        tools: Object.fromEntries(names.map((name) => [name, {}])) as Any,
      };
      await fire("context", request);
      return { tools: Object.keys(request.tools), system: request.system.map((s) => s.text) };
    },
    /** One use of a tool: what the agent reads, or why it was refused. */
    uses: async (sessionID: string, agent: string, tool: string, input: Any, run: Any = {}) => {
      const call = { sessionID, agent, tool, input, id: `call-${++calls}`, codemode: false };
      try {
        await fire("execute.before", call);
      } catch (e) {
        return `refused: ${(e as Error).message}`;
      }
      const own = tools.get(tool);
      const result = own ? await own.execute(input, { sessionID }) : { content: "ran", ...run };
      const after: Any = { ...call, status: "completed", result };
      await fire("execute.after", after);
      const { content } = after.result;
      return typeof content === "string" ? content : content.map((c: Any) => c.text).join("\n");
    },
  };
}

/** A folder with the plugin, and the real framevise on the PATH of this process. */
const withOpenCode = (
  work: (
    o: Awaited<ReturnType<typeof opencode>>,
    at: { home: string; folder: string; root: string },
  ) => Promise<void>,
  scope: "project" | "user" = "project",
) =>
  withRig(async ({ root, home }) => {
    const folder = join(root, "work");
    const bin = join(root, "bin");
    for (const dir of [folder, bin]) mkdirSync(dir);
    const run = `#!/bin/sh\nexec '${process.execPath}' '${MAIN}' "$@"\n`;
    writeFileSync(join(bin, "framevise"), run);
    chmodSync(join(bin, "framevise"), 0o755);
    const { PATH, FRAMEVISE_HOME } = process.env;
    Object.assign(process.env, { PATH: `${bin}${delimiter}${PATH}`, FRAMEVISE_HOME: home });
    const o = await opencode(
      pluginIn(scope === "user" ? join(root, "user") : folder, scope),
      folder,
    );
    try {
      await work(o, { home, folder, root });
    } finally {
      await o.stop();
      process.env.PATH = PATH;
      if (FRAMEVISE_HOME === undefined) delete process.env.FRAMEVISE_HOME;
      else process.env.FRAMEVISE_HOME = FRAMEVISE_HOME;
    }
  });

/** One request of the app. */
async function app(home: string, path: string, body?: Any): Promise<Any> {
  const { lock, token } = enginePaths(home);
  const { page } = JSON.parse(readFileSync(lock, "utf8"));
  const url = `http://127.0.0.1:${page}/room/v0/${path}?token=${readFileSync(token, "utf8").trim()}`;
  const reply = await fetch(url, body ? { method: "POST", body: JSON.stringify(body) } : {});
  assert.equal(reply.status, 200);
  return reply.json();
}

async function until(what: string, holds: () => boolean | Promise<boolean>): Promise<void> {
  // Far over what anything here takes, and just under the test's own limit.
  for (let i = 0; i < 1_000; i++) {
    if (await holds()) return;
    await new Promise((go) => setTimeout(go, 50));
  }
  assert.fail(`it never came: ${what}`);
}

const DIRECTOR = "fv-director";
const go = (agent: string) => ({
  ...{ agent, description: "Three sketches" },
  prompt: "Video: lio\nOpen: nothing new\nDraw three sketches.",
});

test("the Director's conversation keeps the rules, and hears the user at work and at rest, once", () =>
  withOpenCode(async (o, { home, folder }) => {
    const use = (tool: string, input: Any, run?: Any) => o.uses("s1", DIRECTOR, tool, input, run);
    const room = async () => (await app(home, "films/lio")) as RoomFilmResponse;
    // OpenCode does not say who answers where it took its default agent, until he does.
    o.session("s1");
    await o.says("s1", "A film about rain");
    assert.match((await o.asks("s1", DIRECTOR)).system[0] ?? "", /No film is open/);

    const made = await begins(o, folder);
    assert.doesNotMatch(made, /refused|framevise wait/);
    const { system, tools } = await o.asks("s1", DIRECTOR);
    assert.match(system[0] ?? "", /Film lio, in .*Open step: Intent\. Its skill: fv-intent\./);
    assert.ok(tools.includes("framevise_next"));
    assert.equal((await room()).work?.idea, "A film about rain");

    // A step that is not open, and work that is not the Director's.
    assert.match(await use("subagent", go("fv-animator")), /refused: fv-animator has no work in/);
    assert.match(await use("subagent", go("fv-art-director")), /refused: Open the skill fv-intent/);
    assert.match(await use("shell", { command: "rm -rf ." }), /refused: You lead the film lio/);
    const patch = "*** Begin Patch\n*** Add File: lio/page.html\n+x\n*** End Patch";
    assert.match(await use("patch", { patchText: patch }), /refused: You write words only/);
    await use("skill", { id: "fv-intent" });

    const started = { output: { sessionID: "h1", status: "running" } };
    assert.equal(await use("subagent", go("fv-art-director"), started), "ran");
    o.session("h1", { agent: "fv-art-director", parentID: "s1" });
    const helpers = async () =>
      (await room()).work?.helpers.map(({ agent, state }) => [agent, state]);
    assert.deepEqual(await helpers(), [["fv-art-director", "working"]]);
    const write = { path: "lio/show/intent.json", content: "{}" };
    const helps = (tool: string, input: Any) => o.uses("h1", "fv-art-director", tool, input);
    assert.match(await helps("write", write), /refused: The Director writes what the user is/);
    assert.match(await helps("shell", { command: "framevise show intent" }), /refused: Only the/);

    // At work: with the answer of the next tool, and not with the one after it.
    await app(home, "notes", { film: "lio", text: "Make it rain harder." });
    assert.match(await use("read", { path: "a" }), /^ran\n<framevise>[\s\S]*rain harder/);
    assert.equal(await use("read", { path: "a" }), "ran");
    await until("read", async () => (await room()).notes.every((n) => n.read !== undefined));

    // At rest: it wakes the conversation.
    const busy = { kind: "subagent", sessionID: "s1", childSessionID: "h1", agent: "x" };
    await o.rests("s1", [busy]);
    await until("rest", async () => (await room()).work?.director === "resting");
    assert.equal((await room()).work?.told?.text, "I wait.");
    assert.deepEqual(await helpers(), [["fv-art-director", "working"]]);
    await app(home, "notes", { film: "lio", text: "And a red umbrella." });
    await until("the note", () => o.brought.length > 0);
    assert.equal(o.brought.length, 1);
    assert.equal(o.brought[0]?.sessionID, "s1");
    assert.match(o.brought[0]?.text ?? "", /red umbrella/);
    await until("read", async () => (await room()).notes.every((n) => n.read !== undefined));
    o.happens("session.execution.started", "s1");
    await until("work", async () => (await room()).work?.director === "working");

    // Asked for the same again and again while the helper works, the Director waits for its end.
    const again = { ...go("fv-art-director"), sessionID: "h1" };
    assert.equal(await use("subagent", again), "ran");
    let refused = "";
    const asked = use("subagent", again).then((said) => {
      refused = said;
    });
    // Another use of a tool goes on meanwhile.
    assert.equal(await use("read", { path: "a" }), "ran");
    assert.equal(refused, "", "held");

    // A helper whose own command still runs has not ended.
    await o.rests("h1", [{ kind: "shell", sessionID: "h1", shellID: "x", command: "make" }]);
    await o.rests("h1");
    await until("the end", async () => (await helpers())?.[0]?.[1] !== "working");
    await asked;
    assert.match(refused, /refused: This helper has the same message/);

    // OpenCode stopped the Director: the user who looks at the app reads why.
    const error = { type: "provider.free-limit", message: "Free usage limit reached." };
    o.happens("session.execution.failed", "s1", { error });
    await until("the stop", async () => (await room()).who?.stopped === error.message);
    o.happens("session.execution.started", "s1");
    await until("work again", async () => (await room()).work?.director === "working");
    assert.equal((await room()).who?.stopped, undefined);

    o.happens("session.deleted", "s1");
    await until("the close", async () => (await room()).work?.director === "away");
    assert.equal(o.brought.length, 1);
  }));

/** The Director starts the film lio as the shell tool would: the command runs between the hooks. */
async function begins(o: Awaited<ReturnType<typeof opencode>>, folder: string) {
  const command = "framevise new lio --title 'Lio'";
  const content = execFileSync("sh", ["-c", command], { cwd: folder, encoding: "utf8" });
  return o.uses("s1", DIRECTOR, "shell", { command }, { content });
}

test("the Director's own tools are the commands, and nobody is told to wait", () =>
  withOpenCode(async (o, { folder }) => {
    const { input } = o.tools.get("framevise_show");
    assert.deepEqual(input.properties.step.enum, StepId.options);
    assert.ok(o.tools.size <= 5);
    o.session("s1", { agent: DIRECTOR });
    const first = await o.uses("s1", DIRECTOR, "framevise_next", {});
    assert.match(first, /^No video is open here yet\..* run framevise new <short-name>/);
    await begins(o, folder);
    const next = await o.uses("s1", DIRECTOR, "framevise_next", {});
    assert.match(next, /^Video lio\. Step: Intent\./);
    assert.doesNotMatch(next, /framevise wait/);
    const shown = await o.uses("s1", DIRECTOR, "framevise_show", { step: "looks" });
    assert.match(shown, /Look/);
    const words = { step: "intent", words: "It's perfect, 'go' on" };
    assert.doesNotMatch(await o.uses("s1", DIRECTOR, "framevise_yes", words), /^refused/);
    // A yes counts in the chat, in the words that the user wrote there and in no others.
    writeFileSync(join(folder, "lio/intent.md"), "# Lio\n\nA film about rain.\n");
    await o.says("s1", "My intent is in intent.md, go on");
    const yes = (said: string) => {
      const command = `framevise yes intent '${said}' --brought --size small --film lio`;
      try {
        return execFileSync("sh", ["-c", command], { cwd: folder, encoding: "utf8" });
      } catch (e) {
        return String((e as { stdout?: string }).stdout);
      }
    };
    assert.doesNotMatch(yes("Perfect, do it"), /Written down/);
    assert.match(yes("My intent is in intent.md, go on"), /^Written down\./);

    const waits = { command: "framevise wait --notes" };
    assert.match(
      await o.uses("s1", DIRECTOR, "shell", waits),
      /refused: .*come to you by themselves/,
    );
  }));

test("another conversation is left alone: nothing is asked, offered or said", () =>
  withOpenCode(async (o, { home }) => {
    o.session("s2", { agent: "build" });
    await o.says("s2", "Fix the login");
    assert.equal(await o.uses("s2", "build", "shell", { command: "rm -rf dist" }), "ran");
    assert.deepEqual(await o.asks("s2", "build"), { tools: ["shell"], system: [] });
    await o.rests("s2");
    // One that OpenCode cannot tell about goes on too.
    assert.equal(await o.uses("gone", "build", "shell", { command: "ls" }), "ran");
    // What another conversation sends the Director is not the user's word.
    o.session("s1", { agent: DIRECTOR });
    await o.says("s1", "Yes, go on", { metadata: { sessionOrigin: { sessionID: "s2" } } });
    assert.equal(existsSync(enginePaths(home).lock), false, "no engine was started for it");

    const { system } = await o.asks("s1", DIRECTOR);
    assert.match(system[0] ?? "", /- fv-svg: Draws\.[\s\S]*- fv-scout: Looks\./);
  }, "user"));

test("the user's own plugin steps back where the project brings one", () =>
  withOpenCode(async (o, { folder, root }) => {
    assert.equal(o.plugin.id, "framevise.user");
    assert.equal(o.tools.size, 5);
    pluginIn(folder, "project");
    const again = await opencode(join(root, "user", FILE), join(folder));
    assert.equal(again.tools.size, 0);
  }, "user"));
