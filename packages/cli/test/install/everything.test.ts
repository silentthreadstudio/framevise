/**
 * `framevise uninstall --everything`, always on a HOME and an engine home of the test's own. What
 * must stay is compared byte for byte: films, what links lead to, and what others put there.
 */
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { enginePaths, writeRegistry } from "@framevise/engine/client";
import { engineFolder } from "../../src/commands/uninstall/engine-folder.ts";
import { everything } from "../../src/commands/uninstall/everything.ts";
import { framevise as run, stopEngine, toy } from "../core/helpers.ts";
import { test } from "../spawning.ts";
import { type Rig as Base, read, readJson, snapshot, withRig as withBase } from "./helpers.ts";

interface Rig extends Base {
  /** The engine home. */
  engine: string;
  /** Another place of the person's, which links in framevise's folders lead to. */
  outside: string;
  /** The link in `~/.local/bin`. */
  link: string;
  framevise: (args: string[], cwd?: string) => ReturnType<typeof run>;
}

interface Said {
  ok: boolean;
  message?: string;
  would_remove?: { folders: unknown[] };
  removed: string[];
  films: string[];
  stays: { path: string; why: string }[];
}

const put = (file: string, text = "x") => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};

/** A person's Mac: tools framevise fetched, links that lead outside, and things of his own. */
async function withRig(fn: (rig: Rig) => Promise<void>): Promise<void> {
  await withBase(async (base) => {
    const root = realpathSync(base.root);
    const at = (path: string) => join(root, path);
    const rig: Rig = {
      ...base,
      root,
      home: at("home"),
      project: at("project"),
      bin: at("bin"),
      engine: at("e"),
      outside: at("outside"),
      link: at("home/.local/bin/framevise"),
      // The PATH leads to this rig's hosts, and HOME and the engine home are its own.
      framevise: (args, cwd = at("project")) => {
        const { HOME, PATH } = process.env;
        Object.assign(process.env, { HOME: at("home"), PATH: `${at("bin")}:/usr/bin:/bin` });
        try {
          return run(args, cwd, at("e"));
        } finally {
          Object.assign(process.env, { HOME, PATH });
        }
      },
    };
    rig.ctx = { ...base.ctx, project: rig.project, home: rig.home };
    put(join(rig.outside, "keep.txt"), "mine");
    put(join(rig.outside, "voices", "model.bin"), "mine");
    put(join(rig.engine, "journal.sqlite"), "");
    put(join(rig.engine, "tools", "ffmpeg", "ffmpeg"));
    put(join(rig.engine, "libraries", "node_modules", "gsap", "index.js"));
    symlinkSync(rig.outside, join(rig.engine, "tools", "ffmpeg", "elsewhere"));
    symlinkSync(join(rig.outside, "voices"), join(rig.engine, "models"));
    mkdirSync(join(rig.home, ".local", "bin"), { recursive: true });
    symlinkSync(
      join(root, "gone", "Framevise.app/Contents/Resources/framevise/bin/framevise"),
      rig.link,
    );
    try {
      await fn(rig);
    } finally {
      await stopEngine(rig.engine);
    }
  });
}

/** In this process, with a person at a terminal who answers, or who said `--yes`. */
function asked(rig: Rig, answer: boolean, yes = false) {
  const questions: string[] = [];
  const lines: string[] = [];
  const ask = async (question: string) => {
    questions.push(question);
    return answer;
  };
  const place = {
    ctx: { ...rig.ctx, ask },
    home: rig.engine,
    person: true,
    apps: [],
    print: (line: string) => void lines.push(line),
  };
  return { questions, lines, run: () => everything(place, { yes }) };
}

test("--everything takes its own out and leaves films, link targets and what others put there", () =>
  withRig(async (rig) => {
    // A film in a folder framevise set up, and a folder that was set up and holds none yet.
    const film = join(rig.project, "toy");
    put(join(film, "film.json"), JSON.stringify({ id: "toy" }));
    put(join(film, "research", "subject.md"), "the subject");
    put(join(rig.project, ".claude", "agents", "mine.md"), "mine");
    writeRegistry([{ dir: film, definition: toy() }], rig.engine);
    const second = join(rig.root, "second");
    mkdirSync(second);
    for (const dir of [rig.project, second]) {
      const set = await rig.framevise(["install", "--host", "claude", "--json"], dir);
      assert.equal(set.code, 0, set.stdout);
    }
    appendFileSync(join(second, ".claude/rules/fv-loop.md"), "Mine.\n");
    // Tools that were on the Mac before, and what a person put into the engine's folder.
    put(join(rig.home, ".local", "bin", "ffmpeg"), "his own");
    put(join(rig.engine, "tools", "my-tool", "tool"), "his own");
    put(join(rig.engine, "secrets.env"), "ELEVENLABS_API_KEY=his\n");
    const started = await rig.framevise(["status", "--json"], film);
    assert.equal(started.code, 0, started.stdout);
    const { pid } = readJson(enginePaths(rig.engine).lock) as { pid: number };
    const [films, outside] = [snapshot(film), snapshot(rig.outside)];
    const all = snapshot(rig.project);

    // An agent or a script has no terminal: it sees what would go, and `--yes` changes nothing.
    for (const more of [[], ["--yes"]]) {
      const refused = await rig.framevise(["uninstall", "--everything", ...more, "--json"]);
      assert.equal(refused.code, 3, refused.stdout);
      const { message = "", would_remove: would } = refused.json as Said;
      assert.match(message, /Nothing was removed.*a person, who types this in their own terminal/);
      assert.equal(would?.folders.length, 2);
      assert.deepEqual(snapshot(rig.project), all);
      assert.ok(snapshot(join(rig.home, ".local"))["bin/framevise"]);
      assert.ok(process.kill(pid, 0), "the engine was stopped");
    }

    const person = asked(rig, false, true);
    const done = await person.run();
    assert.equal(done.exit, 0, JSON.stringify(done.body));
    assert.deepEqual(person.questions, [], "--yes skips the question");
    assert.ok(person.lines.some((line) => line.includes(rig.engine)));
    const said = done.body as Said;

    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "the engine still runs");
    assert.deepEqual(snapshot(film), films);
    assert.deepEqual(snapshot(rig.outside), outside);
    assert.deepEqual(
      Object.keys(snapshot(rig.project)).filter((path) => !path.startsWith("toy")),
      [".claude/", ".claude/agents/", ".claude/agents/mine.md"],
    );
    assert.deepEqual(
      Object.keys(snapshot(second)).filter((path) => !path.endsWith("/")),
      [".fv/kept/claude/rules/fv-loop.md"],
    );
    assert.deepEqual(Object.keys(snapshot(rig.engine)), [
      "secrets.env",
      "tools/",
      "tools/my-tool/",
      "tools/my-tool/tool",
    ]);
    assert.deepEqual(Object.keys(snapshot(join(rig.home, ".local"))), ["bin/", "bin/ffmpeg"]);
    assert.deepEqual(said.films, [film]);
    const stays = said.stays.map(({ path }) => path);
    for (const path of [
      join(rig.engine, "secrets.env"),
      join(rig.engine, "tools/my-tool"),
      join(second, ".fv/kept/claude/rules/fv-loop.md"),
    ]) {
      assert.ok(stays.includes(path), path);
    }
  }));

test("an engine folder with nothing else in it goes whole, all that a real engine wrote with it", () =>
  withRig(async (rig) => {
    const made = await rig.framevise(["new", "a-film", "--json"]);
    assert.equal(made.code, 0, made.stdout);
    const film = snapshot(join(rig.project, "a-film"));
    const done = await asked(rig, false, true).run();
    const text = done.text?.join("\n") ?? "";
    assert.equal(done.exit, 0, text);
    assert.equal(existsSync(rig.engine), false, text);
    assert.deepEqual(snapshot(join(rig.project, "a-film")), film);
    assert.match(text, /^framevise is removed/);
    assert.match(text, /your films, untouched/);
    const again = await rig.framevise(["uninstall", "--everything", "--yes"]);
    assert.equal(again.code, 0);
    assert.match(again.stdout, /nothing of framevise left/);
  }));

test("it asks once, saying what goes and how big it is, and a no changes nothing", () =>
  withRig(async (rig) => {
    put(join(rig.engine, "tools", "browser", "chrome"), "x".repeat(3_000_000));
    const before = snapshot(rig.root);
    const no = asked(rig, false);
    assert.deepEqual((await no.run()).text, ["Nothing was removed."]);
    assert.equal(no.questions.length, 1);
    assert.match(no.lines.join("\n"), /3 MB of tools/);
    assert.ok(no.lines.some((line) => line.includes(rig.link)));
    assert.deepEqual(snapshot(rig.root), before);

    const yes = asked(rig, true);
    assert.equal((await yes.run()).exit, 0);
    assert.equal(yes.questions.length, 1);
    assert.equal(existsSync(rig.engine), false);
  }));

test("a command that is not framevise's link stays", () =>
  withRig(async (rig) => {
    const own = join(rig.home, ".local/bin/fv");
    symlinkSync(join(rig.outside, "keep.txt"), own);
    unlinkSync(rig.link);
    symlinkSync(join(rig.outside, "keep.txt"), rig.link);
    const result = await asked(rig, true).run();
    assert.equal(read(rig.link), "mine");
    assert.equal(read(own), "mine");
    assert.ok((result.body as Said).stays.some(({ path }) => path === rig.link));
  }));

test("a folder that cannot be cleared keeps the command, and a second run ends the work", () =>
  withRig(async (rig) => {
    const set = await rig.framevise(["install", "--host", "claude", "--json"]);
    assert.equal(set.code, 0, set.stdout);
    const settings = join(rig.project, ".claude/settings.json");
    const good = read(settings);
    writeFileSync(settings, `// mine\n${good}`);
    const first = await asked(rig, true).run();
    assert.equal(first.exit, 4);
    assert.match(JSON.stringify(first.body), /not plain JSON/);
    assert.ok(snapshot(join(rig.home, ".local"))["bin/framevise"], "the command is gone");
    assert.ok(existsSync(join(rig.engine, "folders.json")));
    writeFileSync(settings, good);
    assert.equal((await asked(rig, true).run()).exit, 0);
    assert.equal(existsSync(rig.engine), false);
    assert.deepEqual(snapshot(rig.project), {});
  }));

test("a record that names a file framevise never writes removes nothing in its folder", () =>
  withRig(async (rig) => {
    const set = await rig.framevise(["install", "--host", "claude", "--json"]);
    assert.equal(set.code, 0, set.stdout);
    const file = join(rig.project, ".fv/install.json");
    const record = readJson(file) as { hosts: { claude: { files: { path: string }[] } } };
    (record.hosts.claude.files[0] as { path: string }).path = "film/film.json";
    writeFileSync(file, JSON.stringify(record));
    const before = snapshot(rig.project);
    assert.equal((await asked(rig, true).run()).exit, 4);
    assert.deepEqual(snapshot(rig.project), before);
  }));

test("an engine folder that is a link, holds a film or is the person's own is left alone", () =>
  withRig(async (rig) => {
    const linked = join(rig.root, "linked");
    symlinkSync(rig.engine, linked);
    assert.deepEqual(engineFolder(linked, [], rig.home)?.goes, []);
    assert.deepEqual(engineFolder(rig.engine, [], rig.engine)?.goes, []);
    assert.deepEqual(engineFolder(rig.engine, [], join(rig.engine, "tools"))?.goes, []);

    // A film nobody wrote down, deep in a folder that would go.
    const film = join(rig.engine, "tools", "python", "films", "one");
    put(join(film, "film.json"), "{}");
    const found = engineFolder(rig.engine, [], rig.home);
    assert.ok(!found?.goes.includes(join(rig.engine, "tools", "python")));
    assert.ok(found?.goes.includes(join(rig.engine, "tools", "ffmpeg")));
    // One it knows, whose folder is empty.
    const known = join(rig.engine, "libraries", "film");
    mkdirSync(known);
    const goes = engineFolder(rig.engine, [known], rig.home)?.goes ?? [];
    assert.ok(!goes.includes(join(rig.engine, "libraries")));

    put(join(rig.engine, "film.json"), "{}");
    assert.deepEqual(engineFolder(rig.engine, [], rig.home)?.goes, []);

    const other = join(rig.root, "other");
    put(join(other, "tools", "ffmpeg", "ffmpeg"), "his own");
    assert.equal(engineFolder(other, [], rig.home), undefined);
  }));

test("an engine that does not answer is not killed, and nothing is removed", () =>
  withRig(async (rig) => {
    const server = createServer((socket) => void socket.resume());
    await new Promise<void>((done) => server.listen(enginePaths(rig.engine).socket, () => done()));
    try {
      const before = Object.keys(snapshot(join(rig.engine, "tools")));
      await assert.rejects(asked(rig, false, true).run(), /does not answer/);
      assert.deepEqual(Object.keys(snapshot(join(rig.engine, "tools"))), before);
      assert.ok(snapshot(join(rig.home, ".local"))["bin/framevise"]);
    } finally {
      await new Promise((done) => server.close(done));
    }
  }));

test("usage: --yes needs --everything, which takes no host, scope or film", () =>
  withRig(async (rig) => {
    for (const args of [
      ["--yes"],
      ["--everything", "--host", "claude"],
      ["--everything", "--film", "."],
    ]) {
      const run = await rig.framevise(["uninstall", ...args, "--yes", "--json"]);
      assert.equal(run.code, 2, run.stdout);
    }
    assert.ok(existsSync(join(rig.engine, "tools")));
  }));
