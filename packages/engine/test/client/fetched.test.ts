/** The tools framevise fetches from their makers. The maker is a server on this computer. */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { ToolEntry, ToolFile, ToolSystem } from "@framevise/spec";
import { type ToolPlace, type ToolRun, toolFolder } from "../../src/client/fetched.ts";
import { audioFault, getTool, toolPlan, withTools } from "../../src/client/index.ts";
import { runMs } from "../helpers/spawning.ts";
import { type Maker, maker, says } from "../tools/maker.ts";

let home: string;
let google: Maker;

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "fv-fetched-"));
  google = await maker();
});
afterEach(() => {
  google.close();
  rmSync(home, { recursive: true, force: true });
});

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A tool of `files` with one program, `drawer`. */
function drawer(files: ToolFile[], more: Partial<ToolSystem> = {}): ToolPlace {
  const system: ToolSystem = {
    fetch: {
      ...{ by: "a test", site: "https://example.com/", files },
      tries: [["drawer", "--version"]],
    },
    ...{ steps: [], button: true, ...more },
  };
  const entry: ToolEntry = {
    ...{ id: "browser", name: "Drawer", does: "It draws.", need: "needed", licence: "MIT" },
    ...{ site: "https://example.com/", darwin: system },
    detect: { programs: ["drawer"], args: ["--version"] },
  };
  const folders = { audio: join(home, "audio"), libraries: join(home, "libraries") };
  return { entry, system, home, folders, locate: () => undefined };
}

const get = (place: ToolPlace, more: Partial<ToolRun> = {}) =>
  getTool(place, toolPlan(place), { env: {}, run: async () => undefined, ...more });

const own = () => toolFolder(home, "browser");
const drawn = () => readFileSync(join(own(), "drawer"), "utf8");

describe("the PATH with the fetched tools", () => {
  test("finds the person's own first and ours last, whatever is there already", () => {
    const env = { PATH: "/opt/homebrew/bin:/usr/bin", LANG: "C" };
    const more = withTools(env, "/home/fv");
    const path = "/opt/homebrew/bin:/usr/bin:/home/fv/tools/ffmpeg:/home/fv/tools/uv";
    assert.deepEqual(more, { PATH: path, LANG: "C" });
    assert.equal(withTools(more, "/home/fv").PATH, path, "added once");
    assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin", "the environment given stays as it is");
  });

  test("still finds the system's programs where the environment names none", () => {
    assert.match(String(withTools({}, "/fv").PATH), /^\/usr\/bin:\/bin:.*:\/fv\/tools\/uv$/);
  });
});

describe("a tool fetched from its maker", () => {
  test("lies in the engine home, can run, and leaves nothing else behind", async () => {
    const said: string[] = [];
    const bytes: number[] = [];
    const file = google.file("drawer 1", { "outer/drawer": says("1") }, { strip: 1 });

    await get(drawer([file]), {
      say: (line) => said.push(line),
      onBytes: (now, of) => bytes.push(now / of),
    });

    assert.equal(drawn(), says("1"));
    assert.equal(statSync(join(own(), "drawer")).mode & 0o111, 0o111);
    assert.deepEqual(readdirSync(join(home, "tools")), ["browser"]);
    assert.equal(bytes.at(-1), 1);
    assert.match(said.join("\n"), /^Fetching drawer 1 from 127\.0\.0\.1:\d+\n.*\nUnpacked into /s);
  });

  const broken: [name: string, breaks: (file: ToolFile) => ToolFile | undefined, says: RegExp][] = [
    [
      "is another file than the pinned one",
      (file) => ({ ...file, sum: `sha256-${"0".repeat(64)}` }),
      /^What 127\S+ sent is not the drawer 2 that framevise knows .*nothing was installed\.$/,
    ],
    [
      "breaks off",
      (file) => {
        google.instead(file, (response, body) => {
          response.writeHead(200, { "content-length": body.length });
          response.write(body.subarray(0, 40), () => setTimeout(() => response.destroy(), 20));
        });
        return undefined;
      },
      /^The download of drawer 2 broke off, so nothing was installed: .* network/,
    ],
    [
      "never ends",
      (file) => {
        google.instead(file, (response, body) => response.write(body.subarray(0, 40)));
        return undefined;
      },
      /^The download of drawer 2 broke off, so nothing was installed: /,
    ],
    [
      "is larger than it should be",
      (file) => {
        google.instead(file, (response, body) => response.end(Buffer.concat([body, body])));
        return undefined;
      },
      /its sum is another one/,
    ],
    [
      "is not there any more",
      (file) => {
        google.instead(file, (response) => response.writeHead(404).end());
        return undefined;
      },
      /^127\S+ did not give drawer 2 \(it answered 404\), so nothing was installed\.$/,
    ],
  ];
  for (const [name, breaks, message] of broken) {
    test(`that ${name} installs nothing, says so, and leaves the one that was there`, async () => {
      await get(drawer([google.file("drawer 1", { drawer: says("1") })]));
      const file = google.file("drawer 2", { drawer: says("2") });

      // Only the one that never ends is silent for good: no other may be taken for it.
      const quietMs = name === "never ends" ? 300 : runMs();
      await assert.rejects(get(drawer([breaks(file) ?? file]), { quietMs }), { message });

      assert.equal(drawn(), says("1"));
      assert.deepEqual(readdirSync(join(home, "tools")), ["browser"]);
    });
  }

  test("that does not run is not put in place", async () => {
    const file = google.file("drawer 1", { drawer: "#!/bin/sh\necho no such chip >&2\nexit 1\n" });

    await assert.rejects(get(drawer([file])), /does not run .*installed: no such chip$/);

    assert.deepEqual(readdirSync(join(home, "tools")), []);
  });

  test("can be stopped while it is fetched", async () => {
    const file = google.file("drawer 1", { drawer: says("1") });
    const stop = new AbortController();
    google.instead(file, (response, body) => {
      response.write(body.subarray(0, 40));
      setTimeout(() => stop.abort(new Error("enough")), 20);
    });

    await assert.rejects(get(drawer([file]), { signal: stop.signal }), /^Error: enough$/);

    assert.deepEqual(readdirSync(join(home, "tools")), []);
  });

  test("is whole when several fetch it at once", async () => {
    const files = [1, 2, 3, 4].map((n) =>
      google.file(`drawer ${n}`, { drawer: says("it"), [`only-${n}`]: "" }),
    );

    await Promise.all(files.map((file) => get(drawer([file]))));

    assert.equal(readdirSync(own()).length, 2, "of one of them, not a mixture");
    assert.deepEqual(readdirSync(join(home, "tools")), ["browser"]);
  });

  test("clears what an install left that was cut off, and not one that still runs", async () => {
    // No process has this number: they end far below it.
    write(join(home, "tools", ".work-99999999-a", "half"), "");
    write(join(home, "tools", `.work-${process.ppid}-b`, "half"), "");

    await get(drawer([google.file("drawer 1", { drawer: says("1") })]));

    const left = readdirSync(join(home, "tools")).sort();
    assert.deepEqual(left, [`.work-${process.ppid}-b`, "browser"]);
  });
});

describe("the steps after a fetch", () => {
  test("keep what they load in the engine home, and their caches are cleared", async () => {
    const seen: NodeJS.ProcessEnv[] = [];
    const place = drawer([], { steps: [["uv", "sync", "--project", "{audio}"]] });
    const argvs: string[][] = [];

    await get(
      { ...place, locate: (program) => `/bin/${program}` },
      {
        env: { PATH: "/usr/bin" },
        run: async (argv, env) => {
          argvs.push([...argv]);
          seen.push(env);
          write(join(env.UV_CACHE_DIR ?? "", "wheel"), "");
          return undefined;
        },
      },
    );

    const [env = {}] = seen;
    assert.deepEqual(argvs, [["/bin/uv", "sync", "--project", join(home, "audio")]]);
    for (const name of ["UV_CACHE_DIR", "HF_HOME", "UV_PYTHON_INSTALL_DIR"]) {
      assert.ok(env[name]?.startsWith(join(home, "tools")), name);
    }
    assert.equal(env.UV_PYTHON_PREFERENCE, "only-managed");
    assert.ok(!existsSync(env.UV_CACHE_DIR ?? ""));
  });

  test("never have a Python environment that is there made anew", async () => {
    mkdirSync(join(home, "audio", ".venv"), { recursive: true });
    const place = drawer([], { steps: [["uv", "sync"]] });
    let env: NodeJS.ProcessEnv = {};

    await get(
      { ...place, locate: (program) => program },
      {
        run: async (_, given) => {
          env = given;
          return undefined;
        },
      },
    );

    assert.equal(env.UV_PYTHON_PREFERENCE, undefined);
  });

  test("say how they ended when it was not well", async () => {
    const place = drawer([], { steps: [["uv", "sync"]] });
    const run = get({ ...place, locate: (program) => program }, { run: async () => "code 2" });
    await assert.rejects(run, /^Error: “uv sync” ended with code 2\.$/);
  });
});

describe("the Python packages of the audio tools", () => {
  const LOCK = `version = 1

[[package]]
name = "fv-audio"
version = "0.0.0"
dependencies = [
    { name = "numpy" },
    { name = "scipy" },
]

[package.dev-dependencies]
dev = [
    { name = "pytest" },
]

[[package]]
name = "numpy"
version = "2.0.0"

[[package]]
name = "scipy"
version = "1.1.0"

[[package]]
name = "mlx-audio"
version = "0.6.0"
`;
  /** Audio tools whose environment holds these packages. */
  function audio(...packages: string[]): string {
    const dir = join(home, "audio");
    write(join(dir, "uv.lock"), LOCK);
    write(join(dir, ".venv/bin/python"), "");
    const site = join(dir, ".venv/lib/python3.12/site-packages");
    mkdirSync(site, { recursive: true });
    for (const name of packages) mkdirSync(join(site, `${name}.dist-info`));
    return dir;
  }

  test("are right at the versions of the lock file, whatever else is there", () => {
    const dir = audio("fv_audio-0.0.0", "numpy-2.0.0", "scipy-1.1.0", "his_own-1.0");
    assert.equal(audioFault(dir), undefined);
  });

  test("are none before the first install", () => {
    assert.equal(audioFault(join(home, "nowhere")), "");
    assert.equal(audioFault(audio()), "");
  });

  test("are told by name once an update brought another lock file", () => {
    const old = audioFault(audio("numpy-1.9.0"));
    assert.match(String(old), /: numpy is 1\.9\.0 there, and 2\.0\.0 is wanted, and 1 more\.$/);
  });

  test("of the voice count only for the voice", () => {
    const dir = audio("numpy-2.0.0", "scipy-1.1.0", "mlx_audio-0.5.0");
    assert.equal(audioFault(dir), undefined);
    assert.match(String(audioFault(dir, true)), /mlx-audio is 0\.5\.0 there, and 0\.6\.0/);
  });
});
