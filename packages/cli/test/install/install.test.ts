/** `framevise install`: a working setup per host and scope, idempotent, refusing before it writes. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "@framevise/hosts";
import { InstallProfile, InstallRecord, validateInstall } from "@framevise/spec";
import { check, install, uninstall, update } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { test } from "../spawning.ts";
import {
  framevise,
  hostAt,
  type Rig,
  read,
  readJson,
  script,
  snapshot,
  withRig,
} from "./helpers.ts";

const claude = { permissions: true, stopHook: false };
const opencode = { permissions: true };

/** Every recorded file is on disk with the recorded hash, and the record passes validateInstall. */
function assertRecorded(base: string, root: (host: string) => string): InstallRecord {
  const json = readJson(join(base, ".fv", "install.json"));
  assert.deepEqual(validateInstall(json), []);
  const record = InstallRecord.parse(json);
  for (const [host, installed] of Object.entries(record.hosts)) {
    for (const file of installed.files) {
      assert.equal(sha256(read(join(root(host), file.path))), file.sha256, file.path);
    }
  }
  return record;
}

test("a fresh project gets a working Claude Code setup", () =>
  withRig(async ({ ctx, project }) => {
    const result = await install(ctx, { host: "claude", scope: "project", answers: claude });
    assert.equal(result.host_version, "2.1.353");
    for (const path of [
      ".claude/agents/fv-director.md",
      ".claude/skills/fv-directing/SKILL.md",
      ".claude/skills/fv-directing/references/commands.md",
      ".claude/rules/fv-loop.md",
    ]) {
      assert.ok(existsSync(join(project, path)), path);
    }
    assert.match(read(join(project, ".claude/rules/fv-loop.md")), /`framevise next --json`/);
    assert.deepEqual(readJson(join(project, ".claude/settings.json")), {
      permissions: { allow: ["Bash(framevise:*)", "Bash(fv:*)"] },
    });
    const record = assertRecorded(project, () => project);
    assert.equal(record.scope, "project");
    assert.deepEqual(
      record.hosts.claude?.merged.map((m) => m.pointer),
      ["/permissions/allow/0", "/permissions/allow/1"],
    );
    for (const shared of ["AGENTS.md", "CLAUDE.md"])
      assert.equal(existsSync(join(project, shared)), false);
  }));

test("a fresh project gets a working OpenCode setup", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, { host: "opencode", scope: "project", answers: opencode });
    for (const path of [
      ".opencode/agents/fv-director.md",
      ".opencode/skills/fv-directing/SKILL.md",
      ".opencode/fv-loop.md",
    ]) {
      assert.ok(existsSync(join(project, path)), path);
    }
    const config = readJson(join(project, "opencode.jsonc")) as Record<string, unknown>;
    assert.deepEqual(config.instructions, [".opencode/fv-loop.md"]);
    assert.deepEqual(config.permissions, [
      { action: "shell", resource: "framevise *", effect: "allow" },
      { action: "shell", resource: "fv *", effect: "allow" },
    ]);
    assertRecorded(project, () => project);
    for (const shared of ["AGENTS.md", "CLAUDE.md"])
      assert.equal(existsSync(join(project, shared)), false);
  }));

for (const [host, answers] of [
  ["claude", claude],
  ["opencode", opencode],
] as const) {
  test(`installing ${host} twice changes nothing`, () =>
    withRig(async ({ ctx, root }) => {
      await install(ctx, { host, scope: "project", answers });
      const before = snapshot(root);
      const again = await install(ctx, { host, scope: "project", answers });
      assert.deepEqual(again.changes, []);
      assert.deepEqual(snapshot(root), before);
    }));
}

test("links fv when it is free, yet records and returns framevise, the name the text calls", () =>
  withRig(async ({ ctx, project, bin }) => {
    const result = await install(ctx, { host: "claude", scope: "project", answers: claude });
    assert.equal(result.cli, "framevise");
    assert.equal(readlinkSync(join(bin, "fv")), "framevise");
    const profile = InstallProfile.parse(readJson(join(project, ".fv/profile.json")));
    assert.equal(profile.cli, "framevise");
    assert.deepEqual(profile.hosts, { claude });
    assert.deepEqual(readJson(join(project, ".claude/settings.json")), {
      permissions: { allow: ["Bash(framevise:*)", "Bash(fv:*)"] },
    });
    for (const path of [
      ".claude/rules/fv-loop.md",
      ".claude/agents/fv-director.md",
      ".claude/skills/fv-directing/SKILL.md",
    ]) {
      const text = read(join(project, path));
      assert.match(text, /\bframevise (?:next|submit|gate|status|job)\b/, path);
      assert.doesNotMatch(text, /`fv (?:next|submit|gate|status)\b/, path);
    }
  }));

test("a Claude Code install says its allow rules wait on a trusted folder; OpenCode's not", () =>
  withRig(async ({ ctx }) => {
    const claudeRun = await install(ctx, { host: "claude", scope: "project", answers: claude });
    assert.equal(claudeRun.notes.length, 1);
    assert.match(claudeRun.notes[0] ?? "", /allow rules until you trust the folder/);
    assert.match(claudeRun.notes[0] ?? "", /every framevise call asks for permission/);
    const openRun = await install(ctx, { host: "opencode", scope: "project", answers: opencode });
    assert.deepEqual(openRun.notes, []);
  }));

test("with --no-permissions Claude Code gets no trust note and no trust rule", () =>
  withRig(async ({ ctx, project }) => {
    const answers = { ...claude, permissions: false };
    const run = await install(ctx, { host: "claude", scope: "project", answers });
    assert.deepEqual(run.notes, []);
    const rules = read(join(project, ".claude/rules/fv-loop.md"));
    assert.match(rules, /`framevise next --json`/);
    assert.doesNotMatch(rules, /trust/i);
  }));

/** The allow rules in a Claude Code settings file. */
const allowIn = (file: string) =>
  (readJson(file) as { permissions?: { allow?: string[] } }).permissions?.allow ?? [];

test("with --scope user Claude Code gets no trust note and no trust rule, only allow rules", () =>
  withRig(async ({ ctx, home }) => {
    const run = await install(ctx, { host: "claude", scope: "user", answers: claude });
    assert.deepEqual(run.notes, []);
    assert.doesNotMatch(read(join(home, ".claude/rules/fv-loop.md")), /trust/i);
    assert.ok(allowIn(join(home, ".claude/settings.json")).includes("Bash(framevise:*)"));
  }));

test("granting permissions again brings the trust note and rule back", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, { host: "claude", scope: "project", answers: { permissions: false } });
    const run = await install(ctx, {
      host: "claude",
      scope: "project",
      answers: { permissions: true },
    });
    assert.equal(run.notes.length, 1);
    assert.match(
      read(join(project, ".claude/rules/fv-loop.md")),
      /until the owner trusts the folder/,
    );
    assert.ok(allowIn(join(project, ".claude/settings.json")).includes("Bash(framevise:*)"));
  }));

test("uses framevise when another fv is on the PATH, and allows only framevise", () =>
  withRig(async (rig) => {
    const other = join(rig.root, "other");
    mkdirSync(other);
    script(join(other, "fv"), "exit 0");
    const ctx = { ...rig.ctx, env: { PATH: `${other}:${rig.bin}` } };
    const result = await install(ctx, { host: "claude", scope: "project", answers: claude });
    assert.equal(result.cli, "framevise");
    assert.equal(existsSync(join(rig.bin, "fv")), false);
    assert.deepEqual(readJson(join(rig.project, ".claude/settings.json")), {
      permissions: { allow: ["Bash(framevise:*)"] },
    });
  }));

test("declining permissions leaves the allow rules out; the Stop hook is opt-in", () =>
  withRig(async ({ ctx, project }) => {
    const answers = { permissions: false, stopHook: true };
    await install(ctx, { host: "claude", scope: "project", answers });
    assert.deepEqual(readJson(join(project, ".claude/settings.json")), {
      hooks: { Stop: [{ hooks: [{ type: "command", command: "framevise hook stop" }] }] },
    });
    await install(ctx, { host: "opencode", scope: "project", answers: { permissions: false } });
    assert.deepEqual(readJson(join(project, "opencode.jsonc")), {
      instructions: [".opencode/fv-loop.md"],
    });
  }));

test("each host keeps its own model", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, { host: "claude", scope: "project", answers: { ...claude, model: "opus" } });
    await install(ctx, {
      host: "opencode",
      scope: "project",
      answers: { permissions: true, model: "anthropic/claude-sonnet-4-5" },
    });
    assert.match(read(join(project, ".claude/agents/fv-director.md")), /^model: "opus"$/m);
    assert.match(
      read(join(project, ".opencode/agents/fv-director.md")),
      /^model: anthropic\/claude-sonnet-4-5$/m,
    );
    const profile = InstallProfile.parse(readJson(join(project, ".fv/profile.json")));
    assert.equal(profile.hosts.claude?.model, "opus");
    assert.equal(profile.hosts.opencode?.model, "anthropic/claude-sonnet-4-5");
  }));

test("adding a second host keeps the saved voice and music and renders skills with them", () =>
  withRig(async ({ ctx, project, source }) => {
    await install(ctx, { host: "claude", scope: "project", answers: claude });
    const file = join(project, ".fv/profile.json");
    const saved = InstallProfile.parse(readJson(file));
    writeFileSync(file, JSON.stringify({ ...saved, voice: "kokoro", music: "none" }));
    const reference = "skills/fv-directing/references/defaults.md";
    writeFileSync(join(source, reference), "Voice {{profile.voice}}, music {{profile.music}}.\n");

    await install(ctx, { host: "opencode", scope: "project", answers: opencode });

    assert.deepEqual(InstallProfile.parse(readJson(file)), {
      specVersion: 0,
      cli: "framevise",
      hosts: { claude, opencode },
      voice: "kokoro",
      music: "none",
    });
    assert.equal(
      read(join(project, ".opencode/skills/fv-directing/references/defaults.md")),
      "Voice kokoro, music none.\n",
    );
  }));

/**
 * Runs `fn`, expects a refusal whose message matches, and checks that neither the project nor the
 * bin folder changed: a refused install links no `fv` either.
 */
async function refuses(rig: Rig, message: RegExp, fn: () => Promise<unknown>): Promise<void> {
  const before = snapshot(rig.project);
  const bin = snapshot(rig.bin);
  await assert.rejects(fn, (e: unknown) => e instanceof Refusal && message.test(e.message));
  assert.deepEqual(snapshot(rig.project), before);
  assert.deepEqual(snapshot(rig.bin), bin, "no fv link is left behind");
}

test("refuses OpenCode below 2.6.4, naming the version and the floor, and writes nothing", () =>
  withRig(async (rig) => {
    hostAt(rig, "opencode", "opencode 2.6.3");
    await refuses(rig, /OpenCode 2\.6\.3 is older than 2\.6\.4/, () =>
      install(rig.ctx, { host: "opencode", scope: "project", answers: opencode }),
    );
    hostAt(rig, "opencode", "2.6.4");
    await install(rig.ctx, { host: "opencode", scope: "project", answers: opencode });
  }));

test("refuses a host that is not installed", () =>
  withRig(async (rig) => {
    const ctx = { ...rig.ctx, env: { PATH: join(rig.root, "empty") } };
    await refuses(rig, /Claude Code is not installed/, () =>
      install(ctx, { host: "claude", scope: "project", answers: claude }),
    );
  }));

test("takes the OpenCode floor from a shipped release.json", () =>
  withRig(async (rig) => {
    const release = {
      specVersion: 0,
      agents: [],
      skills: [],
      floors: { opencode: "2.7.0", claude: "2.1.0" },
      requirements: { hyperframes: "0.4.2", blender: "4.2.3", workflows: {} },
    };
    writeFileSync(join(rig.source, "release.json"), JSON.stringify(release));
    hostAt(rig, "opencode", "2.6.9");
    await refuses(rig, /older than 2\.7\.0/, () =>
      install(rig.ctx, { host: "opencode", scope: "project", answers: opencode }),
    );
  }));

test("refuses a release.json that validateRelease rejects (an id listed twice)", () =>
  withRig(async (rig) => {
    const asset = { id: "fv-directing", version: "1.0.0", sha256: "a".repeat(64) };
    const release = {
      specVersion: 0,
      agents: [],
      skills: [asset, asset],
      floors: { opencode: "2.6.4", claude: "2.1.0" },
      requirements: { hyperframes: "0.4.2", blender: "4.2.3", workflows: {} },
    };
    writeFileSync(join(rig.source, "release.json"), JSON.stringify(release));
    await refuses(rig, /listed twice/, () =>
      install(rig.ctx, { host: "claude", scope: "project", answers: claude }),
    );
  }));

test("refuses an install.json that validateInstall rejects (a path recorded twice)", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "project", answers: claude });
    const file = join(rig.project, ".fv/install.json");
    const record = InstallRecord.parse(readJson(file));
    const first = record.hosts.claude?.files[0];
    assert.ok(first);
    record.hosts.claude?.files.push({ ...first, path: first.path.toUpperCase() });
    writeFileSync(file, JSON.stringify(record));
    await refuses(rig, /recorded twice/, () =>
      install(rig.ctx, { host: "claude", scope: "project", answers: claude }),
    );
  }));

test("refuses an opencode.jsonc holding comments, and writes nothing", () =>
  withRig(async (rig) => {
    writeFileSync(join(rig.project, "opencode.jsonc"), '{\n  // mine\n  "theme": "dark"\n}\n');
    await refuses(rig, /opencode\.jsonc is not plain JSON/, () =>
      install(rig.ctx, { host: "opencode", scope: "project", answers: opencode }),
    );
  }));

test("refuses to write through a symbolic link", () =>
  withRig(async (rig) => {
    const outside = join(rig.root, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(rig.project, ".claude"));
    await refuses(rig, /symbolic link/, () =>
      install(rig.ctx, { host: "claude", scope: "project", answers: claude }),
    );
    assert.deepEqual(snapshot(outside), {});
  }));

test("keeps the user's own settings and an equal permission they wrote", () =>
  withRig(async ({ ctx, project }) => {
    mkdirSync(join(project, ".claude"));
    const mine = { model: "opus", permissions: { allow: ["Bash(framevise:*)", "Read"] } };
    writeFileSync(join(project, ".claude/settings.json"), JSON.stringify(mine));
    await install(ctx, { host: "claude", scope: "project", answers: claude });
    assert.deepEqual(readJson(join(project, ".claude/settings.json")), {
      model: "opus",
      permissions: { allow: ["Bash(framevise:*)", "Read", "Bash(fv:*)"] },
    });
    const record = InstallRecord.parse(readJson(join(project, ".fv/install.json")));
    assert.deepEqual(
      record.hosts.claude?.merged.map((m) => m.pointer),
      ["/permissions/allow/2"],
      "the user's equal element is theirs, not recorded",
    );
  }));

test("--scope user writes to the temp HOME's config folders, never the project", () =>
  withRig(async ({ ctx, project, home }) => {
    await install(ctx, { host: "claude", scope: "user", answers: claude });
    await install(ctx, { host: "opencode", scope: "user", answers: opencode });
    assert.deepEqual(snapshot(project), {});
    assert.ok(existsSync(join(home, ".claude/agents/fv-director.md")));
    assert.ok(existsSync(join(home, ".claude/rules/fv-loop.md")));
    assert.ok(existsSync(join(home, ".config/opencode/agents/fv-director.md")));
    assert.ok(existsSync(join(home, ".config/opencode/skills/fv-directing/SKILL.md")));
    const config = readJson(join(home, ".config/opencode/opencode.jsonc")) as Record<
      string,
      unknown
    >;
    assert.deepEqual(config.instructions, [join(home, ".config/opencode/fv-loop.md")]);
    assert.ok(existsSync(join(home, ".claude/settings.json")));
    const record = assertRecorded(home, (host) =>
      host === "claude" ? join(home, ".claude") : join(home, ".config/opencode"),
    );
    assert.equal(record.scope, "user");
    assert.ok(record.hosts.claude?.files.some((f) => f.path === "agents/fv-director.md"));
    assert.ok(existsSync(join(home, ".fv/profile.json")));
  }));

test("--scope user follows XDG_CONFIG_HOME for OpenCode", () =>
  withRig(async (rig) => {
    const xdg = join(rig.root, "xdg");
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, XDG_CONFIG_HOME: xdg } };
    await install(ctx, { host: "opencode", scope: "user", answers: opencode });
    assert.ok(existsSync(join(xdg, "opencode/agents/fv-director.md")));
    assert.equal(existsSync(join(rig.home, ".config")), false);
  }));

test("--scope user follows CLAUDE_CONFIG_DIR for Claude Code, still as user settings", () =>
  withRig(async (rig) => {
    const dir = join(rig.root, "claude-work");
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: dir } };
    const run = await install(ctx, { host: "claude", scope: "user", answers: claude });
    for (const file of [
      "agents/fv-director.md",
      "skills/fv-directing/SKILL.md",
      "rules/fv-loop.md",
      "settings.json",
    ]) {
      assert.ok(existsSync(join(dir, file)), file);
    }
    assert.ok(allowIn(join(dir, "settings.json")).includes("Bash(framevise:*)"));
    assert.deepEqual(run.notes, [], "user settings: the allow rules wait on no trust");
    assert.doesNotMatch(read(join(dir, "rules/fv-loop.md")), /trust/i);
    assert.equal(existsSync(join(rig.home, ".claude")), false);
    assert.equal(assertRecorded(rig.home, () => dir).hosts.claude?.root, dir);
  }));

test("an empty CLAUDE_CONFIG_DIR leaves Claude Code in ~/.claude", () =>
  withRig(async (rig) => {
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: "" } };
    await install(ctx, { host: "claude", scope: "user", answers: claude });
    assert.ok(existsSync(join(rig.home, ".claude/rules/fv-loop.md")));
  }));

test("refuses a relative CLAUDE_CONFIG_DIR for Claude Code, and writes nothing", () =>
  withRig(async (rig) => {
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: "~/.claude-work" } };
    const before = snapshot(rig.root);
    await refuses(rig, /CLAUDE_CONFIG_DIR is "~\/\.claude-work": set it to an absolute path/, () =>
      install(ctx, { host: "claude", scope: "user", answers: claude }),
    );
    assert.deepEqual(snapshot(rig.root), before, "HOME, the project and bin are unchanged");
    await install(ctx, { host: "opencode", scope: "user", answers: opencode });
    assert.ok(existsSync(join(rig.home, ".config/opencode/fv-loop.md")), "OpenCode is not held");
  }));

test("refuses a CLAUDE_CONFIG_DIR holding a control character, and writes nothing", () =>
  withRig(async (rig) => {
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: join(rig.root, "a\tb") } };
    const before = snapshot(rig.root);
    await refuses(rig, /CLAUDE_CONFIG_DIR is ".*a\\tb": it may not hold a control character/, () =>
      install(ctx, { host: "claude", scope: "user", answers: claude }),
    );
    assert.deepEqual(snapshot(rig.root), before);
  }));

test("re-running install without a flag keeps the saved answer; a flag given overrides it", () =>
  withRig(async ({ ctx, project }) => {
    const first = { permissions: false, stopHook: true, model: "opus" };
    await install(ctx, { host: "claude", scope: "project", answers: first });
    await install(ctx, { host: "opencode", scope: "project", answers: { model: "a/b" } });
    const before = snapshot(project);
    const again = await install(ctx, { host: "claude", scope: "project", answers: {} });
    assert.deepEqual(again.changes, []);
    assert.deepEqual(snapshot(project), before);
    const profile = () => InstallProfile.parse(readJson(join(project, ".fv/profile.json")));
    assert.deepEqual(profile().hosts, {
      claude: first,
      opencode: { permissions: true, model: "a/b" },
    });

    await install(ctx, { host: "claude", scope: "project", answers: { model: "haiku" } });
    assert.deepEqual(profile().hosts.claude, { ...first, model: "haiku" });
    assert.match(read(join(project, ".claude/agents/fv-director.md")), /^model: "haiku"$/m);
  }));

test("--permissions, --no-stop-hook and --no-model put saved answers back to their defaults", () =>
  withRig(async ({ ctx, project }) => {
    const first = { permissions: false, stopHook: true, model: "opus" };
    await install(ctx, { host: "claude", scope: "project", answers: first });
    const reset = { permissions: true, stopHook: false, model: null };
    await install(ctx, { host: "claude", scope: "project", answers: reset });
    const profile = InstallProfile.parse(readJson(join(project, ".fv/profile.json")));
    assert.deepEqual(profile.hosts.claude, { permissions: true, stopHook: false });
    assert.deepEqual(readJson(join(project, ".claude/settings.json")), {
      permissions: { allow: ["Bash(framevise:*)", "Bash(fv:*)"] },
    });
    assert.doesNotMatch(read(join(project, ".claude/agents/fv-director.md")), /^model:/m);
  }));

test("--no-model drops a saved OpenCode model and keeps the other answers", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, {
      host: "opencode",
      scope: "project",
      answers: { permissions: false, model: "a/b" },
    });
    await install(ctx, { host: "opencode", scope: "project", answers: { model: null } });
    const profile = InstallProfile.parse(readJson(join(project, ".fv/profile.json")));
    assert.deepEqual(profile.hosts.opencode, { permissions: false });
    assert.doesNotMatch(read(join(project, ".opencode/agents/fv-director.md")), /^model:/m);
  }));

const steps = { host: "claude", scope: "project", answers: {}, steps: true } as const;

/** The parts of a Claude Code settings file the new set touches. */
interface Settings {
  agent?: string;
  model?: string;
  hooks?: Record<string, unknown[]>;
  permissions?: { allow?: string[] };
}
const settingsIn = (project: string) =>
  readJson(join(project, ".claude/settings.json")) as Settings;

test("--new: the Director answers in the folder, and uninstall leaves nothing of it", () =>
  withRig(async ({ ctx, project }) => {
    const before = snapshot(project);
    const run = await install(ctx, steps);
    assert.deepEqual(run.kept, []);
    assert.match(run.next, /^open Claude Code in .* and tell it your idea$/);
    const settings = settingsIn(project);
    assert.equal(settings.agent, "fv-director");
    assert.deepEqual(Object.keys(settings.hooks ?? {}).sort(), [
      "PostToolUse",
      "PostToolUseFailure",
      "PreToolUse",
      "SessionEnd",
      "Stop",
      "SubagentStop",
      "UserPromptSubmit",
    ]);
    assert.ok(existsSync(join(project, ".claude/agents/fv-scout.md")));
    assertRecorded(project, () => project);
    assert.deepEqual((await install(ctx, steps)).changes, [], "a second time changes nothing");

    await uninstall(ctx, "project");
    assert.deepEqual(snapshot(project), before);
  }));

test("--new leaves the user's agent and hooks as they are, says so, and uninstall gives them back", () =>
  withRig(async ({ ctx, project }) => {
    mkdirSync(join(project, ".claude"));
    const mine = {
      agent: "my-agent",
      model: "opus",
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "mine" }] }] },
    };
    writeFileSync(join(project, ".claude/settings.json"), `${JSON.stringify(mine, null, 2)}\n`);
    const before = snapshot(project);

    const run = await install(ctx, steps);
    const settings = settingsIn(project);
    assert.equal(settings.agent, "my-agent");
    assert.equal(settings.model, "opus");
    assert.deepEqual(settings.hooks?.PreToolUse?.[0], mine.hooks.PreToolUse[0]);
    assert.equal(settings.hooks?.PreToolUse?.length, 2);
    assert.match(run.kept[0]?.why ?? "", /"agent" is already "my-agent" and stays/);
    assert.match(run.next, /run claude --agent fv-director/);
    assert.deepEqual(check(ctx, { scope: "project", answers: {} }), { ok: true, drift: [] });

    await uninstall(ctx, "project");
    assert.deepEqual(snapshot(project), before);
  }));

test("uninstall takes away what waited beside the user's own skill of the same name", () =>
  withRig(async ({ ctx, project }) => {
    mkdirSync(join(project, ".claude/skills/fv-film"), { recursive: true });
    writeFileSync(join(project, ".claude/skills/fv-film/SKILL.md"), "mine");
    const before = snapshot(project);
    await install(ctx, steps);
    assert.ok(existsSync(join(project, ".fv/pending/.claude/skills/fv-film/SKILL.md")));
    await uninstall(ctx, "project");
    assert.deepEqual(snapshot(project), before);
  }));

test("an agent the user sets after --new stays through update and uninstall", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, steps);
    const file = join(project, ".claude/settings.json");
    writeFileSync(file, JSON.stringify({ ...settingsIn(project), agent: "my-agent" }));
    await update(ctx, "project");
    assert.equal(settingsIn(project).agent, "my-agent");
    assert.ok(existsSync(join(project, ".claude/agents/fv-scout.md")), "update keeps the new set");
    await uninstall(ctx, "project");
    assert.deepEqual(readJson(file), { agent: "my-agent" });
  }));

test("install without --new puts today's set back, as in a fresh folder", () =>
  withRig(async (rig) => {
    const { ctx, project } = rig;
    await install(ctx, { host: "claude", scope: "project", answers: claude });
    const today = snapshot(join(project, ".claude"));
    await install(ctx, steps);
    await install(ctx, { host: "claude", scope: "project", answers: claude });
    assert.deepEqual(snapshot(join(project, ".claude")), today);
  }));

test("the command takes --new for a folder, and not for a user's own settings", () =>
  withRig(async (rig) => {
    const refused = await framevise(rig, [
      "install",
      "--host",
      "claude",
      "--scope",
      "user",
      "--new",
    ]);
    assert.equal(refused.code, 2);
    assert.match(refused.stdout, /the Director would answer in every folder/);
    const run = await framevise(rig, ["install", "--host", "claude", "--new", "--json"]);
    assert.equal(run.code, 0);
    assert.equal(settingsIn(rig.project).agent, "fv-director");
    const plain = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.deepEqual(JSON.parse(plain.stdout).changes, [], "without --new it is the same set");
  }));
