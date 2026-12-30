/**
 * The tools list: what is found, and what a press runs. Nothing is installed on this computer: every
 * program is fake, and what is fetched comes from a server of the test into its own folder.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  commandLine,
  TOOLS,
  type Tool,
  type ToolEntry,
  type ToolFile,
  toolSteps,
} from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { clientOn } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { installHelp } from "../../src/jobs/local-voice.ts";
import { type Exit, runtimeSpawn, type Spawn } from "../../src/jobs/proc/index.ts";
import { createTools, type ToolsOptions } from "../../src/tools/index.ts";
import { maker, says } from "./maker.ts";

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
    ...{ platform: "darwin", arch: "arm64", person: home },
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
  const [program = ""] = argv;
  if (program === "ffmpeg") say("ffmpeg version 9.1-his-build Copyright (c)");
  else say(program === "blender" ? "Blender 5.3.1 LTS" : "11.4.0");
  end();
};

test("what is there is told with its version, and looked at once until asked again", () =>
  on(["ffmpeg", "ffprobe", "brew"], versions, async (tools, pc) => {
    const ffmpeg = await of(tools, "ffmpeg");
    assert.deepEqual(
      [ffmpeg.state, ffmpeg.version, ffmpeg.command, ffmpeg.install, ffmpeg.fetch],
      ["ready", "9.1", "brew install ffmpeg", undefined, undefined],
    );
    const films = await of(tools, "film-tools");
    assert.deepEqual([films.state, films.why, films.parts?.length], ["missing", undefined, 6]);
    assert.match(String(films.command), /^npm install --prefix /);
    const [uv, node] = [await of(tools, "uv"), await of(tools, "node")];
    assert.deepEqual([uv.onlyWhenMissing, uv.state], [true, "missing"]);
    assert.deepEqual([node.need, node.install?.runs], ["used", "brew install node"]);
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

test("with nothing on the computer all a film needs can be had by a press, and it says from whom", () =>
  on([], versions, async (tools, _pc, home) => {
    for (const id of ["ffmpeg", "browser", "uv", "film-tools"]) {
      const { install, fetch, blocked, command, state } = await of(tools, id);
      assert.deepEqual([state, blocked], ["missing", undefined]);
      assert.equal(install?.runs, `framevise tools install ${id}`);
      assert.ok(command && fetch, id);
      assert.ok(fetch.to.startsWith(home), id);
      const size = `${Math.round(fetch.bytes / 1e6)} MB`;
      for (const part of [size, fetch.by, new URL(fetch.site).host, fetch.to, "Licence: "]) {
        assert.ok(fetch.says.includes(part), `${id}: ${part} in ${fetch.says}`);
      }
    }
    const ffmpeg = await of(tools, "ffmpeg");
    assert.match(String(ffmpeg.fetch?.says), /ffmpeg 9\.1 and ffprobe 9\.1, 57 MB, .*Riedl.*GPL/);
  }));

test("a program that is there without the one that comes with it is not ready", () =>
  on(["ffmpeg"], versions, async (tools) => {
    const ffmpeg = await of(tools, "ffmpeg");
    assert.deepEqual(
      [ffmpeg.state, ffmpeg.why],
      ["missing", "ffmpeg is there, and ffprobe is not."],
    );
    assert.equal(ffmpeg.fetch?.files.length, 2);
  }));

test("a program that never answers is killed and told", () =>
  on(
    ["ffmpeg", "ffprobe"],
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
      say("==> Fetching blender\r==> Pouring \u001b[32mblender\u001b[0m");
      finish = end;
    },
    async (tools, pc) => {
      assert.equal((await tools.install("blender")).state, "installing");
      await assert.rejects(tools.install("node"), /Blender is being installed: one at a time/);
      assert.deepEqual((await of(tools, "blender")).output, [
        "$ brew install --cask blender",
        "==> Pouring blender",
      ]);
      pc.programs.add("blender");
      finish();
      const after = await ended(tools, "blender");
      assert.deepEqual([after.state, after.version, after.why], ["ready", "5.3.1", undefined]);
      assert.deepEqual(pc.ran[0], ["brew", "install", "--cask", "blender"]);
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
      await tools.install("blender");
      const failed = await ended(tools, "blender");
      assert.deepEqual(
        [failed.state, failed.why],
        ["failed", "“brew install --cask blender” ended with code 1."],
      );
      assert.equal(failed.output?.at(-1), "Error: no network");
      assert.equal(failed.install?.runs, "brew install --cask blender", "it can be tried again");
      code = 0;
      await tools.install("blender");
      assert.match(String((await ended(tools, "blender")).why), /still cannot find Blender/);
    },
  );
});

test("an install can be stopped, and what is left is missing, not failed", () =>
  on(
    ["brew"],
    () => {},
    async (tools, pc) => {
      await assert.rejects(tools.stop("blender"), /is not being installed/);
      await tools.install("blender");
      const stopped = await tools.stop("blender");
      assert.deepEqual(
        [stopped.state, stopped.why],
        ["missing", "You stopped it before it finished."],
      );
      assert.deepEqual(pc.signals, ["SIGTERM"]);
    },
  ));

test("with no installer, no button or an unknown id, nothing is run", () =>
  on([], versions, async (tools, pc) => {
    await assert.rejects(tools.install("blender"), /Homebrew \(brew\.sh\) is not on this computer/);
    await assert.rejects(tools.install("voices"), /^RefusalError: uv \(in this list too\) is not/);
    await assert.rejects(tools.install("rm -rf /"), /no tool/);
    assert.equal(pc.ran.length, 0);
  }));

test("a tool that is there is not installed again", () =>
  on(["ffmpeg", "ffprobe"], versions, async (tools) => {
    await assert.rejects(tools.install("ffmpeg"), /ffmpeg is there already/);
  }));

/** The entry `ffmpeg` with one small program, `fv-tested`, from a maker of the test. */
const tested = (file: ToolFile): ToolEntry => ({
  ...{ id: "ffmpeg", name: "Tested", does: "It is tested.", need: "needed", licence: "MIT" },
  site: "https://example.com/",
  darwin: {
    fetch: {
      ...{ by: "a test", site: "https://example.com/", files: [file] },
      tries: [["fv-tested", "--version"]],
    },
    ...{ steps: [], button: true },
  },
  detect: { programs: ["fv-tested"], args: ["--version"], version: "tested (\\S+)" },
});

/** Tools with that entry alone, looked for and run as they are on a computer. */
async function onTested(
  use: (at: {
    tools: ReturnType<typeof createTools>;
    home: string;
    server: Awaited<ReturnType<typeof maker>>;
    file: ToolFile;
  }) => Promise<void>,
  change: (file: ToolFile) => ToolFile = (file) => file,
) {
  const home = root();
  const server = await maker();
  const file = server.file("tested 2", { "fv-tested": says("tested 2.0") });
  const tools = createTools({
    ...{ spawn: runtimeSpawn, home, audio: join(home, "audio"), person: home },
    ...{ platform: "darwin", arch: "arm64", list: [tested(change(file))] },
  });
  try {
    await use({ tools, home, server, file });
  } finally {
    await tools.close();
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
}

test("a press fetches the file, and all that the engine starts finds the program from then on", () =>
  onTested(async ({ tools, home, server, file }) => {
    let send = () => {};
    server.instead(file, (response, body) => {
      response.write(body.subarray(0, 60));
      send = () => response.end(body.subarray(60));
    });
    const before = await of(tools, "ffmpeg");
    assert.deepEqual(before.fetch?.files, [{ name: file.name, url: file.url, bytes: file.bytes }]);

    assert.equal((await tools.install("ffmpeg")).state, "installing");
    let now = await of(tools, "ffmpeg");
    for (; !now.progress; now = await of(tools, "ffmpeg"))
      await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(now.progress, { bytes: 60, of: file.bytes });
    send();

    const after = await ended(tools, "ffmpeg");
    assert.deepEqual([after.state, after.version, after.why], ["ready", "2.0", undefined]);
    // What he deletes to be rid of it again.
    assert.deepEqual(after.kept, [join(home, "tools", "ffmpeg")]);
    assert.equal(after.progress, undefined);
    assert.ok(process.env.PATH?.split(":").includes(join(home, "tools", "ffmpeg")));
    await tools.close();
    assert.ok(!process.env.PATH?.includes(home));
  }));

test("a file with another sum is told in one sentence, and can be tried again", () =>
  onTested(
    async ({ tools, home }) => {
      await tools.install("ffmpeg");
      const failed = await ended(tools, "ffmpeg");
      assert.equal(failed.state, "failed");
      assert.match(String(failed.why), /^What 127\S+ sent is not the tested 2 .*was installed\.$/);
      assert.equal(failed.install?.runs, "framevise tools install ffmpeg");
      assert.ok(!existsSync(join(home, "tools", "ffmpeg")));
    },
    (file) => ({ ...file, sum: `sha256-${"0".repeat(64)}` }),
  ));

test("a fetched program that does not run any more is fetched again", () =>
  onTested(async ({ tools, home }) => {
    const program = join(home, "tools", "ffmpeg", "fv-tested");
    mkdirSync(dirname(program), { recursive: true });
    writeFileSync(program, "#!/bin/sh\nexit 1\n");
    chmodSync(program, 0o755);
    assert.equal((await of(tools, "ffmpeg")).state, "failed");
    await tools.install("ffmpeg");
    assert.equal((await ended(tools, "ffmpeg")).version, "2.0");
  }));

test("the person's own program that does not run is his to mend", () =>
  on(
    ["ffmpeg", "ffprobe"],
    (_argv, end) => end({ code: 1 }),
    async (tools) => {
      const ffmpeg = await of(tools, "ffmpeg");
      assert.deepEqual([ffmpeg.state, ffmpeg.install], ["failed", undefined]);
      await assert.rejects(tools.install("ffmpeg"), /ffmpeg is there, and does not run\./);
    },
  ));

/** The Python packages in `audio`, beside a lock file that wants numpy 2.0.0. */
function packages(audio: string, numpy: string) {
  const site = join(audio, ".venv/lib/python3.12/site-packages", `numpy-${numpy}.dist-info`);
  mkdirSync(site, { recursive: true });
  mkdirSync(join(audio, ".venv/bin"), { recursive: true });
  writeFileSync(join(audio, ".venv/bin/python"), "");
  const own =
    'name = "fv-audio"\nversion = "0.0.0"\ndependencies = [\n    { name = "numpy" },\n]\n';
  const lock = `[[package]]\n${own}\n[[package]]\nname = "numpy"\nversion = "2.0.0"\n`;
  writeFileSync(join(audio, "uv.lock"), lock);
}

test("uv is ready with the packages of this framevise, which a press brings up to date once", () =>
  on(
    ["uv"],
    (argv, end) => {
      if (argv[1] === "sync") {
        const audio = argv[3] ?? "";
        rmSync(join(audio, ".venv"), { recursive: true });
        packages(audio, "2.0.0");
      }
      end();
    },
    async (tools, pc, home) => {
      const audio = join(home, "my audio");
      const none = await of(tools, "uv");
      assert.deepEqual([none.state, none.fetch], ["missing", undefined]);
      assert.match(String(none.why), /packages are not there yet/);
      packages(audio, "1.9.0");
      const old = await of(tools, "uv", true);
      assert.deepEqual([old.state, old.fetch], ["missing", undefined]);
      assert.match(String(old.why), /numpy is 1\.9\.0 there, and 2\.0\.0 is wanted/);
      assert.equal(old.install?.runs, `uv sync --project '${audio}' --inexact --frozen --no-dev`);
      await tools.install("uv");
      assert.equal((await ended(tools, "uv")).state, "ready");
      assert.equal(pc.ran.filter((argv) => argv[1] === "sync").length, 1);
    },
  ));

test("the browser is the one that new pages are drawn in, ours or the one of HyperFrames", () =>
  on([], versions, async (tools, _pc, home) => {
    const shell = "chrome-headless-shell-mac-arm64/chrome-headless-shell";
    const put = (folder: string) => {
      const program = join(home, folder, shell);
      mkdirSync(dirname(program), { recursive: true });
      writeFileSync(program, "");
      chmodSync(program, 0o755);
    };
    put("tools/browser/159.0.0.1");
    assert.equal((await of(tools, "browser")).state, "missing", "of another version");
    put(".cache/hyperframes/chrome/chrome-headless-shell/mac_arm-158.0.8127.107");
    const { state, version } = await of(tools, "browser", true);
    assert.deepEqual([state, version], ["ready", "158.0.8127.107"]);
    rmSync(join(home, ".cache"), { recursive: true });
    put("tools/browser/158.0.8127.107");
    assert.equal((await of(tools, "browser", true)).state, "ready");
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
      assert.match(String(uv.command), / sync --project '.*my audio' --inexact /);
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
      const ffmpeg = await of(tools, "ffmpeg");
      assert.deepEqual([ffmpeg.command, ffmpeg.install], ["brew install ffmpeg", undefined]);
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
        voices.command?.startsWith(
          `uv sync --project '${audio}' --inexact --frozen --no-dev --group speaking && `,
        ),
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
      assert.equal((await of(tools, "voices", true)).state, "missing", "without its packages");
      packages(audio, "2.0.0");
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
  assert.equal(commandLine(toolSteps(voices.darwin.steps, folders)).split(" && ").length, 3);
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
    assert.equal(await post("tools/blender/install"), 403);
    assert.equal(await post("tools/blender/install", base), 403);
    assert.equal(await post("tools/blender/install", app, '{"command":"rm"}'), 422);
    assert.equal(pc.ran.length, 0);
    assert.equal((await client.tools({})).tools.length, 7);
    assert.ok(!pc.ran.some((argv) => argv[0] === "brew"));
    assert.equal(await post("tools/blender/install", app), 200);
    assert.equal(
      (await client.tools({})).tools.find((t) => t.id === "blender")?.state,
      "installing",
    );
    assert.equal(await post("tools/blender/stop"), 403);
    assert.equal(await post("tools/blender/stop", app), 200);
  } finally {
    await engine.stop();
    rmSync(dirname(home), { recursive: true, force: true });
  }
});
