/** The Director knows what is missing, suggests one tool, and hears what the user made of it. */
import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";
import { ROOM_ORIGIN, type ToolEntry, type ToolSuggest } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { clientOn } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import type { Exit, Spawn } from "../../src/jobs/proc/index.ts";
import { test } from "../helpers/spawning.ts";
import { refusal, rig } from "./rig.ts";

const entry = (id: ToolEntry["id"], name: string, need: ToolEntry["need"]): ToolEntry => ({
  ...{ id, name, does: "It helps.", need, licence: "MIT", site: "https://example.com/" },
  ...{ by: "Its maker", detect: { programs: [id], args: ["--version"] } },
  darwin: { steps: [["brew", "install", id]], button: true, size: "2 GB" },
});
const noButton: ToolEntry = {
  ...entry("uv", "uv", "needed"),
  darwin: { steps: [], copy: "get uv" },
};
const LIST = [
  entry("ffmpeg", "ffmpeg", "needed"),
  noButton,
  entry("voices", "Voices", "voice"),
  entry("film-tools", "Film tools", "used"),
  entry("blender", "Blender", "used"),
];

let r: Awaited<ReturnType<typeof rig>>;
let has: Set<string>;
/** Ends the install that runs. */
let ends: (code: number) => void;

const spawn: Spawn = (argv) => {
  let end: (exit: Exit) => void = () => {};
  const exited = new Promise<Exit>((resolve) => {
    end = resolve;
  });
  const [, word, id = ""] = argv;
  const over = (code: number | null) => end({ code, signal: null, stderr: "" });
  if (word === "install") {
    ends = (code) => {
      if (code === 0) has.add(id);
      over(code);
    };
  } else over(0);
  return { pid: 1, exited, kill: () => over(null) } as unknown as ReturnType<Spawn>;
};
const tools = {
  ...{ list: LIST, spawn, platform: "darwin", arch: "arm64" },
  locate: (program: string) => (has.has(program) ? `/bin/${program}` : undefined),
};

beforeEach(async () => {
  has = new Set(["brew", "ffmpeg", "uv"]);
  r = await rig("lio", { tools });
  await r.begin();
});
afterEach(() => r.close());

const WHY = "A calm voice tells the story.";
const suggest = (tool = "voices", why = WHY) => r.client.suggest({ film: r.dir, tool, why });
const line = async () => {
  const now = await r.client.next({ film: r.dir });
  const lines = now && "lines" in now ? now.lines : [];
  return lines.find((l) => l.startsWith("Not on this computer"));
};
const inApp = async () => (await r.app("films/lio")).body.suggests as ToolSuggest | undefined;
/** A press in the app's own window. */
const press = async (path: string, body = {}, origin: string | undefined = ROOM_ORIGIN) => {
  const url = `http://127.0.0.1:${r.engine.pagePort}/room/v0/${path}?token=${r.token}`;
  const headers = origin ? { origin } : undefined;
  const reply = await fetch(url, { method: "POST", body: JSON.stringify(body), headers });
  return { status: reply.status, body: await reply.json() };
};
const decline = (tool = "voices") => press("films/lio/suggests/decline", { tool });
const wait = () => r.client.stepWait({ film: r.dir });

test("next names what is missing and matters for the step, or nothing", async () => {
  const says = " Promise nothing that needs it: the skill fv-tools says what to do.";
  assert.equal(await line(), `Not on this computer: Voices.${says}`);
  await suggest();
  assert.equal(await line(), `Not on this computer: Voices (suggested, no answer yet).${says}`);
  await decline();
  assert.equal(await line(), `Not on this computer: Voices (the user said no to it).${says}`);
  assert.equal((await wait()).status, "notes");
  has.add("voices");
  await r.client.tools({ again: true });
  assert.equal(await line(), undefined);
  await r.through("intent");
  assert.equal(await line(), `Not on this computer: Film tools.${says}`, "in Explore");
});

test("the Director may look at the tools, and never install one", async () => {
  assert.equal(await r.host.bash("framevise tools"), "");
  assert.equal(await r.host.bash("framevise tools --json"), "");
  const no = await r.host.bash("framevise tools install voices");
  assert.match(no, /^Only the user installs something\. Suggest it: framevise suggest <tool>/);
  assert.match(await r.host.bash("framevise tools && framevise tools install voices"), /^You lead/);
  assert.equal(await r.host.bash(`framevise suggest voices --why '${WHY}'`), "");
  const helper = { who: "helper" as const, agent: "fv-sound-maker" };
  assert.match(await r.host.bash("framevise suggest voices --why 'x'", helper), /^Only the Dir/);
  assert.equal(await r.host.bash("framevise tools", helper), "");
  // Looking is about no film: a conversation that leads none does not lead one from then on.
  assert.equal(await r.host.bash("framevise tools", { session: "other" }), "");
  assert.equal(await r.host.bash("git status", { session: "other" }), "");
});

test("a suggestion is in the room's answer, and most others are refused", async () => {
  assert.equal(await inApp(), undefined);
  assert.match(await refusal(suggest("ffmpeg")), /^ffmpeg is on this computer already/);
  assert.match(await refusal(suggest("blender")), /^No new film uses Blender\. What can be sugg/);
  assert.match(await refusal(suggest("piano")), /^There is no tool piano\./);
  assert.match(await refusal(suggest("voices", "one\ntwo")), /in one line of at most 200 letters/);
  has.delete("uv");
  assert.match(await refusal(suggest("uv")), /^framevise cannot install uv here/);
  const { suggests } = await suggest();
  const { at, ...rest } = suggests;
  assert.deepEqual(rest, {
    ...{ tool: "voices", why: WHY, size: "2 GB", by: "Its maker", state: "open" },
  });
  assert.deepEqual(await inApp(), suggests);
  assert.ok(Date.parse(at) <= Date.now());
  assert.match(await refusal(suggest("film-tools")), /^Voices waits for the user: one suggestion/);
});

test("a no is the user's alone, stands for this film, and ends the wait", async () => {
  await suggest();
  const held = wait();
  assert.equal((await press("films/lio/suggests/decline", { tool: "voices" }, "")).status, 403);
  assert.equal((await decline("film-tools")).status, 409, "not the one that is suggested");
  assert.equal((await decline()).status, 200);
  const no =
    "Video lio: The user said no to Voices, and that stands for this film. Go on without it.";
  assert.deepEqual(await held, { status: "notes", say: no, tool: true });
  assert.equal((await inApp())?.state, "declined");
  assert.match(await refusal(suggest()), /^The user said no to Voices for this film/);
  assert.equal((await suggest("film-tools")).suggests.state, "open", "another one may come");
});

test("it is installed: the app sees it at each point, and the wait ends when it is ready", async () => {
  await suggest();
  const held = wait();
  assert.equal((await press("tools/voices/install")).status, 200);
  assert.equal((await inApp())?.state, "installing");
  assert.equal((await decline()).status, 409, "too late to say no");
  ends(0);
  assert.deepEqual(await held, {
    ...{ status: "notes", tool: true },
    say: `Video lio: Voices is installed and ready. Go on with what you suggested it for: ${WHY}`,
  });
  assert.equal((await inApp())?.state, "ready");
});

test("a failed install is told with its reason, and can be tried again", async () => {
  await suggest();
  await press("tools/voices/install");
  ends(1);
  const first = await wait();
  assert.match(first.status === "notes" ? first.say : "", /^Video lio: Voices could not be inst/);
  assert.equal((await inApp())?.state, "failed");
  await press("tools/voices/install");
  assert.equal((await inApp())?.state, "installing");
  const held = wait();
  ends(0);
  const second = await held;
  assert.match(second.status === "notes" ? second.say : "", /^Video lio: Voices is installed/);
});

test("one that the user stopped is open again, and nobody is told", async () => {
  await suggest();
  await press("tools/voices/install");
  assert.equal((await press("tools/voices/stop")).status, 200);
  assert.equal((await inApp())?.state, "open");
  assert.deepEqual(await r.client.stepWait({ film: r.dir, maxMs: 50 }), { status: "pending" });
});

test("while a step waits for its yes, the Director is told to wait on", async () => {
  await r.show("intent");
  await suggest();
  await decline();
  const answer = await wait();
  assert.match(answer.status === "notes" ? answer.say : "", /\nRun framevise wait in the backgr/);
});

test("an answer from before the suggestion does not end the wait for it", async () => {
  await r.through("intent");
  assert.equal((await wait()).status, "answered");
  await suggest();
  assert.equal((await r.client.stepWait({ film: r.dir, maxMs: 50 })).status, "pending");
  await decline();
  assert.equal((await wait()).status, "notes");
  assert.equal((await wait()).status, "answered", "told once");
});

test("the host brings it to a Director at work, once, also after a restart", async () => {
  await r.host.bash("framevise next");
  await suggest();
  await r.engine.stop();
  has.add("voices");
  const quiet = { log: () => {}, pictureOf: async () => undefined };
  const again = await serve({ home: r.home, ...quiet, tools });
  try {
    const client = clientOn(enginePaths(r.home));
    await client.info().catch(() => {});
    await client.next({ film: r.dir });
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    const used = () => client.host({ ...main, kind: "used" });
    const { say, notes = [] } = await used();
    assert.match(String(say), /^Video lio: Voices is installed and ready/);
    await client.host({ ...main, kind: "handed", notes });
    assert.deepEqual(await used(), {});
  } finally {
    await again.stop();
  }
});
