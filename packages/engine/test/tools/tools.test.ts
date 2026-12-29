/** The tools list: what is found, and what a press runs. Nothing is installed: every program is fake. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { commandLine, TOOLS, type Tool, toolSteps } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { clientOn } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { installHelp } from "../../src/jobs/local-voice.ts";
import type { Exit, Spawn } from "../../src/jobs/proc/index.ts";
import { createTools, type ToolsOptions } from "../../src/tools/index.ts";

const ENDED: Exit = { code: 0, signal: null, stderr: "" };

/** A computer on which `has` are the programs, and `answer` says how each run goes. */
function computer(
  has: string[],
  answer: (
    argv: string[],
    end: (exit?: Partial<Exit>) => void,
    say: (line: string) => void,
  ) => void,
) {
  const ran: string[][] = [];
  const signals: string[] = [];
  const programs = new Set(has);
  const spawn: Spawn = (argv, options = {}) => {
    ran.push([...argv]);
    let end: (exit: Exit) => void = () => {};
    const exited = new Promise<Exit>((resolve) => {
      end = resolve;
    });
    const say = (line: string) => options.onErrorLine?.(line);
    const stdout = (line: string) => options.onLine?.(line);
    const version = /-version|--version/.test(argv[1] ?? "");
    answer([...argv], (more) => end({ ...ENDED, ...more }), version ? stdout : say);
    return {
      pid: 1,
      exited,
      kill: (signal) => {
        signals.push(signal);
        end({ code: null, signal, stderr: "" });
        return true;
      },
    };
  };
  const locate = (program: string) => (programs.has(program) ? program : undefined);
  return { spawn, locate, ran, signals, programs };
}

const root = () => mkdtempSync(join(tmpdir(), "fv-tools-"));

async function on(
  has: string[],
  answer: Parameters<typeof computer>[1],
  use: (
    tools: ReturnType<typeof createTools>,
    pc: ReturnType<typeof computer>,
    home: string,
  ) => Promise<void>,
  more: Partial<ToolsOptions> = {},
) {
  const home = root();
  const pc = computer(has, answer);
  const tools = createTools({
    ...{ spawn: pc.spawn, locate: pc.locate, home, audio: join(home, "my audio") },
    ...{ platform: "darwin", arch: "arm64" },
    ...more,
  });
  try {
    await use(tools, pc, home);
  } finally {
    await tools.close();
    rmSync(home, { recursive: true, force: true });
  }
}

const of = async (tools: ReturnType<typeof createTools>, id: string, again = false) =>
  (await tools.list(again)).tools.find((t) => t.id === id) as Tool;

/** Waits until the install of `id` has ended. */
async function ended(tools: ReturnType<typeof createTools>, id: string): Promise<Tool> {
  for (;;) {
    const tool = await of(tools, id);
    if (tool.state !== "installing") return tool;
    await new Promise((done) => setTimeout(done, 5));
  }
}

const versions = (argv: string[], end: () => void, say: (line: string) => void) => {
  say(argv[0] === "ffmpeg" ? "ffmpeg version 9.1 Copyright (c)" : "11.4.0");
  end();
};

test("what is there is told with its version, and looked at once until asked again", () =>
  on(["ffmpeg", "brew"], versions, async (tools, pc) => {
    const ffmpeg = await of(tools, "ffmpeg");
    assert.deepEqual(
      [ffmpeg.state, ffmpeg.version, ffmpeg.command, ffmpeg.install],
      ["ready", "9.1", "brew install ffmpeg", undefined],
    );
    const films = await of(tools, "film-tools");
    assert.deepEqual([films.state, films.why, films.parts?.length], ["missing", undefined, 6]);
    assert.match(String(films.blocked), /^Node .* is not on this computer/);
    const [uv, node] = [await of(tools, "uv"), await of(tools, "node")];
    assert.deepEqual(
      [uv.onlyWhenMissing, uv.state, uv.install?.runs],
      [true, "missing", "brew install uv"],
    );
    assert.deepEqual([node.need, node.command], ["needed", "brew install node"]);
    const blender = await of(tools, "blender");
    assert.deepEqual(
      [blender.state, blender.install?.runs],
      ["missing", "brew install --cask blender"],
    );
    assert.match(String((await of(tools, "voices")).blocked), /^uv .* is not on this computer/);
    const looked = pc.ran.length;
    await tools.list();
    assert.equal(pc.ran.length, looked);
    pc.programs.delete("ffmpeg");
    assert.equal((await of(tools, "ffmpeg", true)).state, "missing");
  }));

test("a program that never answers is killed and told", () =>
  on(
    ["ffmpeg"],
    () => {},
    async (tools, pc) => {
      const ffmpeg = await of(tools, "ffmpeg");
      assert.equal(ffmpeg.state, "failed");
      assert.match(String(ffmpeg.why), /did not answer/);
      assert.deepEqual(pc.signals, ["SIGKILL"]);
    },
    { detectMs: 20 },
  ));

test("a press runs the list's command, shows what it writes and looks again", () => {
  let finish = () => {};
  return on(
    ["brew"],
    (argv, end, say) => {
      if (argv[0] !== "brew") return versions(argv, end, say);
      say("==> Fetching ffmpeg\r==> Pouring \u001b[32mffmpeg\u001b[0m");
      finish = end;
    },
    async (tools, pc) => {
      assert.equal((await tools.install("ffmpeg")).state, "installing");
      await assert.rejects(tools.install("blender"), /ffmpeg is being installed: one at a time/);
      assert.deepEqual((await of(tools, "ffmpeg")).output, [
        "$ brew install ffmpeg",
        "==> Pouring ffmpeg",
      ]);
      pc.programs.add("ffmpeg");
      finish();
      const after = await ended(tools, "ffmpeg");
      assert.deepEqual([after.state, after.version, after.why], ["ready", "9.1", undefined]);
      assert.deepEqual(pc.ran[0], ["brew", "install", "ffmpeg"]);
    },
  );
});

test("a failed install says why and keeps the output, and one that found nothing is no success", () => {
  let code = 1;
  return on(
    ["brew"],
    (_argv, end, say) => {
      say("Error: no network");
      setImmediate(() => end({ code }));
    },
    async (tools) => {
      await tools.install("ffmpeg");
      const failed = await ended(tools, "ffmpeg");
      assert.deepEqual(
        [failed.state, failed.why],
        ["failed", "“brew install ffmpeg” ended with code 1."],
      );
      assert.equal(failed.output?.at(-1), "Error: no network");
      assert.equal(failed.install?.runs, "brew install ffmpeg", "it can be tried again");
      code = 0;
      await tools.install("ffmpeg");
      assert.match(String((await ended(tools, "ffmpeg")).why), /still cannot find ffmpeg/);
    },
  );
});

test("an install can be stopped, and what is left is missing, not failed", () =>
  on(
    ["brew"],
    () => {},
    async (tools, pc) => {
      await assert.rejects(tools.stop("ffmpeg"), /is not being installed/);
      await tools.install("ffmpeg");
      const stopped = await tools.stop("ffmpeg");
      assert.deepEqual(
        [stopped.state, stopped.why],
        ["missing", "You stopped it before it finished."],
      );
      assert.deepEqual(pc.signals, ["SIGTERM"]);
    },
  ));

test("with no installer, no button or an unknown id, nothing is run", () =>
  on([], versions, async (tools, pc) => {
    await assert.rejects(tools.install("ffmpeg"), /Homebrew \(brew\.sh\) is not on this computer/);
    await assert.rejects(
      tools.install("film-tools"),
      /Node \(nodejs\.org\), which brings npm, is not/,
    );
    await assert.rejects(tools.install("rm -rf /"), /no tool/);
    assert.equal(pc.ran.length, 0);
  }));

test("only copied commands where there is no button: Linux, and a voice on an Intel Mac", async () => {
  await on(
    ["brew"],
    versions,
    async (tools) => {
      const ffmpeg = await of(tools, "ffmpeg");
      assert.deepEqual([ffmpeg.command, ffmpeg.install], ["sudo apt install ffmpeg", undefined]);
      const uv = await of(tools, "uv");
      assert.deepEqual([uv.command?.startsWith("curl "), uv.install], [true, undefined]);
      const blender = await of(tools, "blender");
      assert.equal(blender.where, "framevise does not run it yet.");
    },
    { platform: "linux" },
  );
  await on(
    ["uv"],
    versions,
    async (tools) => {
      const voices = await of(tools, "voices");
      assert.deepEqual([voices.command, voices.install], [undefined, undefined]);
    },
    { arch: "x64" },
  );
});

test("the voice's three steps are those the voice job asks for, and its files are looked for", () =>
  on(
    ["uv"],
    (_argv, end) => end(),
    async (tools, _pc, home) => {
      const voices = await of(tools, "voices");
      const audio = join(home, "my audio");
      assert.ok(
        voices.command?.startsWith(`uv sync --project '${audio}' --inexact --group speaking && `),
      );
      for (const step of String(voices.command).split(" && ")) {
        assert.ok(installHelp(audio).includes(step), step);
      }
      const entry = TOOLS.find((t) => t.id === "voices");
      assert.ok(entry && "files" in entry.detect);
      for (const file of entry.detect.files) {
        const path = file
          .replace("{audio}", audio)
          .replace("{models}", join(home, "models"))
          .replace("*", "python3.12");
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, "");
      }
      assert.equal((await of(tools, "voices", true)).state, "ready");
    },
  ));

test("the voice's models are the ones the audio worker pins", () => {
  const python = readFileSync(
    new URL("../../../../workers/audio/fv_audio/models.py", import.meta.url),
    "utf8",
  );
  const voices = TOOLS.find((t) => t.id === "voices");
  assert.ok(voices && "files" in voices.detect && voices.darwin);
  const pinned = voices.detect.files.flatMap(
    (f) => /models\}\/(.+?)--(.+?)\/([0-9a-f]{40})/.exec(f) ?? [],
  );
  assert.ok(pinned.length > 0);
  for (const file of voices.detect.files) {
    const [, org, name, revision] = /models\}\/(.+?)--(.+?)\/([0-9a-f]{40})/.exec(file) ?? [];
    if (!org) continue;
    assert.ok(python.includes(`"${org}/${name}"`) && python.includes(`"${revision}"`), file);
  }
  for (const megabytes of ["342", "1,277"]) {
    assert.ok(voices.darwin.size?.includes(megabytes));
    assert.ok(python.includes(`    ${megabytes.replace(",", "")},\n`));
  }
  const folders = { audio: "/a", libraries: "/l" };
  assert.equal(commandLine(toolSteps(voices.darwin, folders)).split(" && ").length, 3);
});

test("only the app's own window presses install; agents have no route, and pages are refused", async () => {
  const home = join(root(), "home");
  const pc = computer(["brew"], (argv, end, say) => {
    if (argv[0] !== "brew") return versions(argv, end, say);
  });
  const engine = await serve({
    home,
    log: () => {},
    tools: { spawn: pc.spawn, locate: pc.locate, platform: "darwin", arch: "arm64" },
  });
  try {
    const client = clientOn(enginePaths(home));
    const token = readFileSync(enginePaths(home).token, "utf8");
    const base = `http://127.0.0.1:${engine.pagePort}`;
    const post = async (path: string, origin?: string, body = "{}") => {
      const headers: Record<string, string> = origin ? { origin } : {};
      const url = `${base}/room/v0/${path}?token=${token}`;
      return (await fetch(url, { method: "POST", headers, body })).status;
    };
    const app = "framevise-room://app";
    assert.equal(await post("tools/ffmpeg/install"), 403);
    assert.equal(await post("tools/ffmpeg/install", base), 403);
    assert.equal(await post("tools/ffmpeg/install", app, '{"command":"rm"}'), 422);
    assert.equal(pc.ran.length, 0);
    assert.equal((await client.tools({})).tools.length, 6);
    assert.ok(!pc.ran.some((argv) => argv[0] === "brew"));
    assert.equal(await post("tools/ffmpeg/install", app), 200);
    assert.equal((await client.tools({})).tools[0]?.state, "installing");
    assert.equal(await post("tools/ffmpeg/stop"), 403);
    assert.equal(await post("tools/ffmpeg/stop", app), 200);
  } finally {
    await engine.stop();
    rmSync(dirname(home), { recursive: true, force: true });
  }
});
