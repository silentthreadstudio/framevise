/** The real `framevise install|update|uninstall` binary: flags, JSON and exit codes (plan § 4.1). */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "../spawning.ts";
import { framevise, homeOf, hostAt, readJson, snapshot, withRig } from "./helpers.ts";

test("install, --check (0, then 4 naming the path), update and uninstall end to end", () =>
  withRig(async (rig) => {
    const installed = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.equal(installed.code, 0, installed.stdout);
    assert.equal((installed.json as { cli: string }).cli, "framevise");
    assert.equal((await framevise(rig, ["install", "--check", "--json"])).code, 0);

    appendFileSync(join(rig.project, ".claude/agents/fv-director.md"), "Mine.\n");
    const drift = await framevise(rig, ["install", "--check", "--json"]);
    assert.equal(drift.code, 4);
    assert.deepEqual(drift.json, {
      ok: false,
      drift: [{ host: "claude", path: ".claude/agents/fv-director.md", state: "edited" }],
    });

    assert.equal((await framevise(rig, ["update", "--json"])).code, 0);
    const removed = await framevise(rig, ["uninstall", "--json"]);
    assert.equal(removed.code, 0);
    assert.deepEqual(
      Object.keys(snapshot(rig.project)),
      [
        ...[".fv/", ".fv/kept/", ".fv/kept/claude/", ".fv/kept/claude/agents/"],
        ".fv/kept/claude/agents/fv-director.md",
      ],
      "only the text of the edited file stays, where no host reads it",
    );
  }));

interface Ways {
  programs: { host: string; installed: boolean }[];
  ways: { scope: string; dir?: string; hosts: string[]; set_up?: { dir: string }[] }[];
  opens: string | null;
}

test("--scope folder, project and user each install, update, check and uninstall their own", () =>
  withRig(async (rig) => {
    const before = homeOf(rig);
    const own = join(rig.home, "Framevise");
    const places = [
      ["folder", own, "claude"],
      ["project", rig.project, "claude"],
      ["user", rig.home, "opencode"],
    ] as const;
    for (const [scope, dir, host] of places) {
      const run = await framevise(rig, ["install", "--host", host, "--scope", scope, "--json"]);
      assert.equal(run.code, 0, run.stdout);
      assert.equal((run.json as { scope: string }).scope, scope);
      assert.ok(existsSync(join(dir, ".fv/install.json")), scope);
    }
    const { json } = await framevise(rig, ["install", "--ways", "--json"]);
    const { programs, ways, opens } = json as Ways;
    assert.deepEqual(
      programs.map(({ host, installed }) => [host, installed]),
      [
        ["claude", true],
        ["opencode", true],
      ],
    );
    assert.deepEqual(
      ways.map(({ scope, dir, hosts }) => [scope, dir && realpathSync(dir), hosts]),
      [
        ["folder", realpathSync(own), ["claude"]],
        ["project", realpathSync(rig.project), ["claude"]],
        ["user", undefined, ["opencode"]],
      ],
    );
    assert.deepEqual(
      ways[1]?.set_up?.map(({ dir }) => dir),
      [realpathSync(rig.project)],
    );
    assert.equal(opens, null);

    for (const [scope, dir] of places) {
      const at = ["--scope", scope, "--json"];
      assert.equal((await framevise(rig, ["install", "--check", ...at])).code, 0, scope);
      assert.equal((await framevise(rig, ["update", ...at])).code, 0, scope);
      assert.equal((await framevise(rig, ["uninstall", ...at])).code, 0, scope);
      assert.equal(existsSync(join(dir, ".fv")), false, scope);
    }
    assert.deepEqual(snapshot(rig.project), {});
    assert.deepEqual(
      Object.keys(homeOf(rig)).filter((path) => !path.startsWith(".framevise")),
      [...Object.keys(before), "Framevise/"],
      "the folder itself stays, since his films would be in it",
    );
  }));

test("--scope folder takes the folder that is named, and remembers it", () =>
  withRig(async (rig) => {
    const named = join(rig.root, "films");
    const first = ["install", "--host", "claude", "--scope", "folder", "--film", named, "--json"];
    assert.equal((await framevise(rig, first)).code, 0);
    assert.equal((await framevise(rig, ["update", "--scope", "folder", "--json"])).code, 0);
    const more = await framevise(rig, ["install", "--host", "opencode", "--scope", "folder"]);
    assert.equal(more.code, 0, more.stdout);
    assert.ok(existsSync(join(named, "opencode.jsonc")));
    assert.equal(existsSync(join(rig.home, "Framevise")), false);

    const all = [...first.slice(0, 6), rig.home, "--json"];
    const refused = await framevise(rig, all);
    assert.equal(refused.code, 3, refused.stdout);
    assert.match((refused.json as { message: string }).message, /holds everything you have/);
  }));

test("one project is never the home folder or one above it, by whatever path it is named", () =>
  withRig(async (rig) => {
    const link = join(rig.root, "link");
    symlinkSync(rig.home, link);
    mkdirSync(join(rig.home, "below"));
    const before = homeOf(rig);
    for (const dir of [rig.home, rig.root, "/", link, `${rig.home}/below/..`, "../home"]) {
      const { code, json } = await framevise(rig, ["install", "--host", "claude", "--film", dir]);
      assert.equal(code, 3, dir);
      const { message } = json as { message: string };
      assert.match(message, /holds everything you have\. .*--scope folder .*--scope user/);
    }
    assert.deepEqual(homeOf(rig), before);
    const below = ["install", "--host", "claude", "--film", join(link, "below"), "--json"];
    assert.equal((await framevise(rig, below)).code, 0, "a project below it is one");
  }));

test("--opens keeps the program that framevise opens; an install without it leaves that", () =>
  withRig(async (rig) => {
    const opens = async () =>
      ((await framevise(rig, ["install", "--ways", "--json"])).json as Ways).opens;
    const install = (...more: string[]) =>
      framevise(rig, ["install", "--scope", "folder", "--json", "--host", ...more]);
    assert.equal((await install("claude")).code, 0);
    assert.equal(await opens(), null);
    assert.equal((await install("claude", "--opens")).code, 0);
    assert.equal(await opens(), "claude");
    assert.equal((await install("opencode")).code, 0);
    assert.equal(await opens(), "claude");
    // One that is refused changes nothing.
    hostAt(rig, "opencode", "2.5.0");
    assert.equal((await install("opencode", "--opens")).code, 3);
    assert.equal(await opens(), "claude");
  }));

test("an OpenCode below the floor exits 3 with a message naming both versions", () =>
  withRig(async (rig) => {
    hostAt(rig, "opencode", "2.5.0");
    const run = await framevise(rig, ["install", "--host", "opencode", "--json"]);
    assert.equal(run.code, 3);
    assert.deepEqual(Object.keys(run.json as object), ["error", "message"]);
    assert.match(
      (run.json as { message: string }).message,
      /OpenCode 2\.5\.0 is older than 2\.6\.4/,
    );
    assert.deepEqual(snapshot(rig.project), {});
  }));

test("usage errors exit 2 and write nothing", () =>
  withRig(async (rig) => {
    for (const args of [
      ["install"],
      ["install", "--host", "cursor"],
      ["install", "--host", "claude", "--scope", "machine"],
      ["install", "--host", "claude", "--model", "anthropic/claude-sonnet-4-5"],
      ["install", "--host", "opencode", "--model", "sonnet"],
      ["install", "--host", "opencode", "--stop-hook"],
      ["install", "--host", "opencode", "--no-stop-hook"],
      ["install", "--host", "claude", "--permissions", "--no-permissions"],
      ["install", "--host", "claude", "--stop-hook", "--no-stop-hook"],
      ["install", "--host", "claude", "--model", "opus", "--no-model"],
      ["install", "--host", "claude", "extra"],
      ["update", "now"],
      ["uninstall", "--host", "nope"],
      ["install", "--host", "claude", "--scope", "user", "--film", "."],
    ]) {
      const run = await framevise(rig, [...args, "--json"]);
      assert.equal(run.code, 2, `${args.join(" ")}: ${run.stdout}`);
    }
    assert.deepEqual(snapshot(rig.project), {});
  }));

test("a full claude- model id is accepted for Claude Code", () =>
  withRig(async (rig) => {
    const run = await framevise(rig, [
      "install",
      "--host",
      "claude",
      "--model",
      "claude-opus-4-1",
      "--json",
    ]);
    assert.equal(run.code, 0, run.stdout);
  }));

test("update with nothing installed exits 3", () =>
  withRig(async (rig) => {
    assert.equal((await framevise(rig, ["update", "--json"])).code, 3);
  }));

test("a flag left out on a second install keeps the saved answer", () =>
  withRig(async (rig) => {
    const first = [
      "install",
      "--host",
      "claude",
      "--model",
      "opus",
      "--stop-hook",
      "--no-permissions",
    ];
    assert.equal((await framevise(rig, [...first, "--json"])).code, 0);
    const before = snapshot(rig.project);
    const again = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.equal(again.code, 0, again.stdout);
    assert.deepEqual((again.json as { changes: unknown[] }).changes, []);
    assert.deepEqual(snapshot(rig.project), before);
    assert.deepEqual(
      (readJson(join(rig.project, ".fv/profile.json")) as { hosts: unknown }).hosts,
      {
        claude: { permissions: false, stopHook: true, model: "opus" },
      },
    );
  }));

test("--permissions, --no-stop-hook and --no-model reset the saved answers", () =>
  withRig(async (rig) => {
    const first = [
      "install",
      "--host",
      "claude",
      "--model",
      "opus",
      "--stop-hook",
      "--no-permissions",
    ];
    assert.equal((await framevise(rig, [...first, "--json"])).code, 0);
    const reset = ["install", "--host", "claude", "--permissions", "--no-stop-hook", "--no-model"];
    const run = await framevise(rig, [...reset, "--json"]);
    assert.equal(run.code, 0, run.stdout);
    assert.deepEqual(
      (readJson(join(rig.project, ".fv/profile.json")) as { hosts: unknown }).hosts,
      { claude: { permissions: true, stopHook: false } },
    );
  }));
