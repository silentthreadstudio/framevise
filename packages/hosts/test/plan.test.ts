import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, test } from "node:test";
import { parse } from "yaml";
import {
  allowRulesWaitOnTrust,
  DENIABLE_TOOLS,
  type FileWrite,
  generate,
  type Profile,
  plan,
  sha256,
} from "../src/index.ts";
import { agentMd, agentSource, fileAt, HOSTS, merges, profiles, STEPS, source } from "./helpers.ts";

const PLUGIN = ".opencode/plugins/fv-plugin.js";
const GOLDEN = join(import.meta.dirname, "golden");

/** The frontmatter of a generated markdown file, parsed. */
const frontOf = (content: string) => parse(/^---\n([\s\S]*?)\n---\n/.exec(content)?.[1] ?? "");

/**
 * Golden files hold the whole plan per host and profile, except that a skill's file is kept as its
 * path, version and hash: its text is the file under `steps/skills/`, reviewed there, and the
 * plugin's under `steps/opencode/`. Run with
 * UPDATE_GOLDEN=1 to rewrite them after a deliberate change, then review the diff.
 */
function assertGolden(name: string, actual: FileWrite[]): void {
  const file = join(GOLDEN, `${name}.json`);
  const kept = actual.map((w) => {
    if (w.kind !== "file" || !/\/(skills|plugins)\//.test(w.path)) return w;
    const { content, ...rest } = w;
    return { ...rest, sha256: sha256(content) };
  });
  if (process.env.UPDATE_GOLDEN === "1") writeFileSync(file, `${JSON.stringify(kept, null, 2)}\n`);
  assert.ok(existsSync(file), `${file} is missing: run with UPDATE_GOLDEN=1`);
  assert.deepEqual(kept, JSON.parse(readFileSync(file, "utf8")));
}

describe("golden plans of what ships", () => {
  for (const host of HOSTS) {
    for (const [name, profile] of Object.entries(profiles)) {
      test(`${host} with the ${name} profile matches its golden file`, () => {
        assertGolden(`${host}-${name}`, generate(host, profile, STEPS));
      });
    }
  }

  test("generating twice yields identical files", () => {
    for (const host of HOSTS) {
      assert.deepEqual(
        generate(host, profiles.linkedHook, STEPS),
        generate(host, profiles.linkedHook, STEPS),
      );
    }
  });

  test("each host gets one agent, one skill and the loop rules", () => {
    const claude = generate("claude", profiles.plain, STEPS).map((w) =>
      w.kind === "file" ? w.path : "",
    );
    const opencode = generate("opencode", profiles.plain, STEPS).map((w) =>
      w.kind === "file" ? w.path : "",
    );
    for (const path of [
      ".claude/agents/fv-director.md",
      ".claude/skills/fv-directing/SKILL.md",
      ".claude/rules/fv-loop.md",
    ]) {
      assert.ok(claude.includes(path), path);
    }
    for (const path of [
      ".opencode/agents/fv-director.md",
      ".opencode/skills/fv-directing/SKILL.md",
      ".opencode/fv-loop.md",
    ]) {
      assert.ok(opencode.includes(path), path);
    }
  });

  test("no output holds a profile tag or a ${CLAUDE_ variable", () => {
    for (const host of HOSTS) {
      for (const w of generate(host, profiles.linkedHook, STEPS)) {
        const text = w.kind === "file" ? w.content : JSON.stringify(w.value);
        assert.ok(!text.includes("{{"), `${host}: a template tag is left`);
        assert.ok(!text.includes("${CLAUDE_"), `${host}: a Claude variable is left`);
      }
    }
  });
});

describe("the agents and skills of the six steps", () => {
  const steps = (host: (typeof HOSTS)[number]) => generate(host, profiles.plain, STEPS);
  const files = (host: (typeof HOSTS)[number]) => steps(host).filter((w) => w.kind === "file");

  test("installs 7 agents and 30 skills, every one of them text", () => {
    for (const host of HOSTS) {
      const paths = files(host).map((f) => f.path);
      assert.equal(paths.filter((p) => dirname(p) === `.${host}/agents`).length, 7, host);
      assert.equal(paths.filter((p) => basename(p) === "SKILL.md").length, 30, host);
      for (const p of paths) assert.match(p, /\.(md|js|py|html)$/, p);
    }
  });

  test("the Director's page holds the process of fv-directing, whole and from one source", () => {
    const written = readFileSync(join(STEPS, "skills/fv-directing/SKILL.md"), "utf8");
    const process = written.slice(written.indexOf("## What it is")).trim();
    for (const host of HOSTS) {
      const { content } = fileAt(steps(host), `.${host}/agents/fv-director.md`);
      const link = `(.${host}/skills/fv-directing/references/`;
      assert.ok(content.includes("## The steps"), host);
      assert.ok(content.includes(process.replaceAll("(references/", link)), host);
      assert.equal(frontOf(content).tools, undefined);
      assert.doesNotMatch(content, /Before you start, load/, "no host preloads for who answers");
    }
  });

  test("every link and every file a page names is installed", () => {
    for (const host of HOSTS) {
      const paths = new Set(files(host).map((f) => f.path));
      for (const { path, content } of files(host)) {
        if (!path.endsWith(".md")) continue;
        const root = path.split("/").slice(0, 3).join("/");
        for (const [, to = ""] of content.matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
          const target = to.startsWith(`.${host}/`) ? to : join(dirname(path), to);
          assert.ok(paths.has(target), `${path} links ${to}`);
        }
        if (!path.includes("/skills/")) continue;
        const named = content.matchAll(/`((?:scripts|references|examples)\/[\w./-]+\.\w+)`/g);
        for (const [line, to = ""] of named) {
          const at = content.indexOf(line);
          const elsewhere = /^`? of `(fv-[a-z0-9-]+)`/.exec(content.slice(at + line.length))?.[1];
          const from = elsewhere ? `.${host}/skills/${elsewhere}` : root;
          assert.ok(paths.has(join(from, to)), `${path} names ${to}`);
        }
      }
    }
  });

  test("every agent and skill that a page names is installed", () => {
    for (const host of HOSTS) {
      const ships = new Set(["fv-loop", "fv-plugin"]);
      for (const { path } of files(host)) {
        const name = /\/(?:agents|skills)\/(fv-[a-z0-9-]+)/.exec(path)?.[1];
        if (name) ships.add(name);
      }
      for (const { path, content } of files(host)) {
        for (const [name] of content.matchAll(/\bfv-[a-z0-9]+(?:-[a-z0-9]+)*\b/g)) {
          assert.ok(ships.has(name), `${path}: ${name} does not ship`);
        }
      }
    }
  });

  test("a skill's first page stays short", () => {
    for (const { path, content } of files("claude")) {
      if (!path.endsWith("/SKILL.md")) continue;
      const lines = content.trimEnd().split("\n").length;
      assert.ok(lines <= 150, `${path}: ${lines} lines`);
    }
  });

  test("names no command but those of the six steps, and nobody's folder", () => {
    const known =
      "new next show yes change wait answer picture clip say python export tools suggest".split(
        " ",
      );
    for (const host of HOSTS) {
      for (const { path, content } of files(host)) {
        if (path === PLUGIN) continue;
        for (const [, name = ""] of content.matchAll(/`framevise ([a-z]+)/g)) {
          assert.ok(known.includes(name), `${path} names framevise ${name}`);
        }
        assert.doesNotMatch(content, /tools\/|`fv |python3|\/Users\/|~\/|videos\//, path);
      }
    }
  });

  test("Claude: the Director answers, and message, tool and skill ask the guard", () => {
    const entries = merges(steps("claude"));
    const agent = entries.find((m) => m.pointer === "/agent");
    assert.deepEqual([agent?.value, agent?.single], ["fv-director", true]);
    const guard = [{ type: "command", command: "framevise hook guard" }];
    const hook = (event: string) => entries.find((m) => m.pointer === `/hooks/${event}`)?.value;
    assert.deepEqual(hook("UserPromptSubmit"), { hooks: guard });
    assert.deepEqual(hook("PostToolUse"), {
      matcher: "Skill|AskUserQuestion|Agent|Task|Read",
      hooks: guard,
    });
    assert.deepEqual(hook("PostToolUseFailure"), { matcher: "Agent|Task", hooks: guard });
    for (const event of ["SubagentStop", "Stop", "SessionEnd"]) {
      assert.deepEqual(hook(event), { hooks: guard });
    }
    const listen = { type: "command", command: "framevise hook listen" };
    const stops = entries.filter((m) => m.pointer === "/hooks/Stop").map((m) => m.value);
    assert.deepEqual(stops[1], { hooks: [{ ...listen, asyncRewake: true, timeout: 86_400 }] });
    assert.deepEqual(hook("PreToolUse"), {
      matcher:
        "Agent|Task|SendMessage|Bash|Monitor|Write|Edit|NotebookEdit|CronCreate|ScheduleWakeup",
      hooks: guard,
    });
  });

  test("a set where no agent answers the user sets no agent and no guard", () => {
    for (const host of HOSTS) {
      const text = JSON.stringify(merges(plan(host, profiles.plain, agentSource([]))));
      assert.doesNotMatch(text, /default_agent|"\/agent"|guard/, host);
    }
  });
});

describe("permissions for the linked binary", () => {
  test("Claude allows Bash(framevise:*), and Bash(fv:*) only when fv is linked", () => {
    const allowed = (profile: Profile) =>
      merges(generate("claude", profile, STEPS))
        .filter((m) => m.file === ".claude/settings.json" && m.pointer === "/permissions/allow")
        .map((m) => m.value);
    assert.deepEqual(allowed(profiles.plain), ["Bash(framevise:*)"]);
    assert.deepEqual(allowed(profiles.linkedHook), ["Bash(framevise:*)", "Bash(fv:*)"]);
  });

  test("OpenCode allows the shell for framevise, and for fv only when linked", () => {
    const rules = (profile: Profile) =>
      merges(generate("opencode", profile, STEPS))
        .filter((m) => m.file === "opencode.jsonc" && m.pointer === "/permissions")
        .map((m) => m.value);
    assert.deepEqual(rules(profiles.plain), [
      { action: "shell", resource: "framevise *", effect: "allow" },
    ]);
    assert.deepEqual(rules(profiles.linkedHook), [
      { action: "shell", resource: "framevise *", effect: "allow" },
      { action: "shell", resource: "fv *", effect: "allow" },
    ]);
  });

  test("declined permissions leave every allow rule out, on both hosts", () => {
    for (const host of HOSTS) {
      const pointers = merges(
        generate(host, { ...profiles.linkedHook, permissions: false }, STEPS),
      ).map((m) => m.pointer);
      assert.ok(pointers.length > 0, host);
      assert.ok(!pointers.some((p) => p.startsWith("/permissions")), `${host}: ${pointers}`);
    }
  });

  test("OpenCode lists the framevise-owned loop file in instructions", () => {
    const instructions = merges(generate("opencode", profiles.plain, STEPS)).filter(
      (m) => m.pointer === "/instructions",
    );
    assert.deepEqual(instructions, [
      {
        kind: "merge",
        file: "opencode.jsonc",
        pointer: "/instructions",
        value: ".opencode/fv-loop.md",
      },
    ]);
  });
});

describe("the Stop hook", () => {
  /** What holds a session back from stopping; the guard and the listener are there always. */
  const stopHooks = (host: (typeof HOSTS)[number], profile: Profile) =>
    merges(generate(host, profile, STEPS)).filter((m) =>
      JSON.stringify(m.value).includes("hook stop"),
    );

  test("Claude gets it only when the profile opts in", () => {
    assert.deepEqual(stopHooks("claude", profiles.plain), []);
    assert.deepEqual(stopHooks("claude", profiles.linkedHook), [
      {
        kind: "merge",
        file: ".claude/settings.json",
        pointer: "/hooks/Stop",
        value: { hooks: [{ type: "command", command: "framevise hook stop" }] },
      },
    ]);
  });

  test("OpenCode never gets one, even when opted in", () => {
    const plan = generate("opencode", profiles.linkedHook, STEPS);
    assert.deepEqual(stopHooks("opencode", profiles.linkedHook), []);
    assert.ok(!JSON.stringify(plan).includes("hook stop"));
  });
});

describe("the Claude agents", () => {
  describe("the load line lands below the fence, as its own paragraph", () => {
    const FRONT = "---\nname: fv-a\ndescription: A test agent.\nskills: [fv-test]\n---";
    const LINE = "Before you start, load `fv-test` with the Skill tool.\n";
    const claudeAgent = (text: string, model?: string) => {
      const files = { "agents/fv-a.md": text, "agents/fv-a.fv.yaml": "version: 1.0.0\n" };
      const profile = model ? { ...profiles.plain, model } : profiles.plain;
      return fileAt(plan("claude", profile, source(files)), ".claude/agents/fv-a.md").content;
    };

    test("an agent with no body and no newline after its closing fence", () => {
      assert.equal(claudeAgent(FRONT), `${FRONT}\n\n${LINE}`);
    });

    test("an agent with no body after a closing fence and its newline", () => {
      assert.equal(claudeAgent(`${FRONT}\n`), `${FRONT}\n\n${LINE}`);
    });

    test("a body that starts on the line after the fence gets a blank line before it", () => {
      assert.equal(claudeAgent(`${FRONT}\nBody.\n`), `${FRONT}\n\n${LINE}\nBody.\n`);
    });

    test("an indented first body line keeps its indent; only blank lines before it go", () => {
      const code = `${FRONT}\n\n  \n    indented code\n\nText.\n`;
      assert.equal(claudeAgent(code), `${FRONT}\n\n${LINE}\n    indented code\n\nText.\n`);
      assert.equal(claudeAgent(`${FRONT}\n\tTabbed.\n`), `${FRONT}\n\n${LINE}\n\tTabbed.\n`);
    });

    test("a model still lands in the frontmatter of a body-less agent", () => {
      const text = claudeAgent(FRONT, "sonnet");
      assert.equal(frontOf(text).model, "sonnet");
      assert.ok(text.endsWith(`---\n\n${LINE}`), text);
    });
  });

  test("an agent with no skills gets no load line, and a model still lands in the frontmatter", () => {
    const out = plan("claude", { ...profiles.plain, model: "sonnet" }, agentSource([]));
    const text = fileAt(out, ".claude/agents/fv-a.md").content;
    assert.doesNotMatch(text, /Before you start/);
    assert.equal(frontOf(text).model, "sonnet");
  });
});

describe("the loop rules", () => {
  test("Claude's say its allow rules wait on a trusted folder; OpenCode's do not", () => {
    const claude = fileAt(
      generate("claude", profiles.plain, STEPS),
      ".claude/rules/fv-loop.md",
    ).content;
    assert.match(claude, /ignores this project's allow rules until the owner trusts the folder/);
    assert.match(claude, /`framevise` call asks for permission until then/);
    const opencode = fileAt(
      generate("opencode", profiles.plain, STEPS),
      ".opencode/fv-loop.md",
    ).content;
    assert.doesNotMatch(opencode, /trust/i);
  });

  const claudeRules = (profile: Profile) =>
    fileAt(generate("claude", profile, STEPS), ".claude/rules/fv-loop.md").content;

  test("Claude's carry the trust caveat exactly when allowRulesWaitOnTrust says so", () => {
    for (const permissions of [false, true]) {
      const profile = { ...profiles.plain, permissions };
      assert.equal(/trust/i.test(claudeRules(profile)), allowRulesWaitOnTrust(profile));
    }
    assert.equal(allowRulesWaitOnTrust(profiles.plain), true);
    assert.equal(allowRulesWaitOnTrust({ permissions: true, scope: "user" }), false);
  });

  test("Claude's leave the trust caveat out when permissions are declined", () => {
    const declined = claudeRules({ ...profiles.plain, permissions: false });
    assert.doesNotMatch(declined, /trust/i);
    // Only the caveat goes: the loop rules before it are the same bytes.
    assert.ok(claudeRules(profiles.plain).startsWith(declined));
  });
});

describe("an install for the user", () => {
  const root = "/Users/one/.claude";
  const user = { ...profiles.plain, scope: "user", root } as const;

  for (const host of HOSTS) {
    test(`${host}: only files of ours, so no setting of the user changes`, () => {
      const others = generate(host, user, STEPS).flatMap((w) => {
        if (w.kind !== "file") return [w.pointer];
        return /^\.(claude|opencode)\/(agents|skills)\/fv-/.test(w.path) ? [] : [w.path];
      });
      assert.deepEqual(others, host === "opencode" ? [PLUGIN] : []);
    });

    test(`${host}: every agent brings what the folder's page would tell it`, () => {
      const pages = generate(host, user, STEPS).flatMap((w) =>
        w.kind === "file" && w.path.includes("/agents/") ? [w] : [],
      );
      assert.ok(pages.length > 1);
      for (const { path, content } of pages) {
        assert.match(content, /`framevise picture /, path);
        assert.doesNotMatch(content, /This folder makes videos|until the owner trusts/, path);
        const leads = path.endsWith("fv-director.md");
        assert.equal(content.includes("# Where you are"), leads, path);
      }
    });
  }

  test("OpenCode: another conversation is offered no skill and no helper, only the Director", () => {
    const shown = (profile: Profile) => {
      const out = generate("opencode", profile, STEPS).flatMap((w) =>
        w.kind === "file" && /\/agents\/|\/SKILL\.md$/.test(w.path) ? [w] : [],
      );
      return out
        .filter(({ content }) => {
          const { hidden, metadata } = frontOf(content);
          return !hidden && metadata?.["opencode/autoinvoke"] !== "false";
        })
        .map(({ path }) => path);
    };
    assert.deepEqual(shown(user), [".opencode/agents/fv-director.md"]);
    assert.equal(shown(profiles.plain).length, 37, "a folder for videos lists them all");
  });

  test("OpenCode's plugin knows whether it stands in the user's own folder", () => {
    const plugin = (profile: Profile) => fileAt(generate("opencode", profile, STEPS), PLUGIN);
    assert.match(plugin(user).content, /^const EVERYWHERE = true;$/m);
    assert.match(plugin(profiles.plain).content, /^const EVERYWHERE = false;$/m);
  });

  const director = (profile: Profile) =>
    fileAt(generate("claude", profile, STEPS), ".claude/agents/fv-director.md").content;

  test("Claude's Director brings the hooks a project has in its settings, and nobody else does", () => {
    for (const stopHook of [false, true]) {
      const inFolder: Record<string, unknown[]> = {};
      for (const { pointer, value } of merges(
        generate("claude", { ...profiles.plain, stopHook }, STEPS),
      )) {
        const event = /^\/hooks\/(\w+)$/.exec(pointer)?.[1];
        if (event) inFolder[event] = [...(inFolder[event] ?? []), value];
      }
      const page = director({ ...user, stopHook, model: "opus" });
      assert.deepEqual(frontOf(page).hooks, inFolder);
      assert.equal(frontOf(page).model, "opus");
    }
    assert.equal(frontOf(director(profiles.plain)).hooks, undefined, "a project has them once");
    const helper = fileAt(generate("claude", user, STEPS), ".claude/agents/fv-animator.md");
    assert.equal(frontOf(helper.content).hooks, undefined);
  });

  test("the Director's links lead to the user's own skills folder", () => {
    assert.match(director(user), /\]\(\/Users\/one\/\.claude\/skills\/fv-directing\/references\//);
  });
});

describe("capabilities map as a deny list", () => {
  const ALL_TOOLS = Object.keys(DENIABLE_TOOLS);

  test("every deniable tool becomes an OpenCode deny rule, each action once", () => {
    const out = plan("opencode", profiles.plain, agentSource([`disallowedTools: [${ALL_TOOLS}]`]));
    const { permissions } = frontOf(fileAt(out, ".opencode/agents/fv-a.md").content);
    assert.deepEqual(
      permissions,
      [
        "read",
        "grep",
        "glob",
        "edit",
        "shell",
        "webfetch",
        "websearch",
        "skill",
        "subagent",
        "question",
      ].map((action) => ({ action, resource: "*", effect: "deny" })),
    );
  });

  test("Claude keeps the deny list as disallowedTools", () => {
    const out = plan("claude", profiles.plain, agentSource(["disallowedTools: [Edit, Write]"]));
    assert.deepEqual(frontOf(fileAt(out, ".claude/agents/fv-a.md").content).disallowedTools, [
      "Edit",
      "Write",
    ]);
  });

  test("a shell scope denies the shell, then allows the scope", () => {
    const out = plan(
      "opencode",
      profiles.plain,
      agentSource(["disallowedTools: [Edit]"], "version: 1.0.0\nshell_scope: framevise *\n"),
    );
    assert.deepEqual(frontOf(fileAt(out, ".opencode/agents/fv-a.md").content).permissions, [
      { action: "edit", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "deny" },
      { action: "shell", resource: "framevise *", effect: "allow" },
    ]);
  });

  test("there is no browser capability", () => {
    assert.ok(!Object.values(DENIABLE_TOOLS).includes("browser" as never));
    assert.throws(
      () => plan("opencode", profiles.plain, agentSource(["disallowedTools: [Browser]"])),
      /"Browser" is not a capability/,
    );
  });

  test("a tools allow-list is refused", () => {
    for (const host of HOSTS) {
      assert.throws(
        () => plan(host, profiles.plain, agentSource(["tools: [Read]"])),
        /capabilities are a deny list/,
      );
    }
  });

  test("a scoped tool such as Bash(git push *) is refused", () => {
    assert.throws(
      () => plan("claude", profiles.plain, agentSource(['disallowedTools: ["Bash(git push *)"]'])),
      /is not a capability/,
    );
  });

  test("a shell scope with the shell denied is refused", () => {
    assert.throws(
      () =>
        plan(
          "opencode",
          profiles.plain,
          agentSource(["disallowedTools: [Bash]"], "version: 1.0.0\nshell_scope: framevise *\n"),
        ),
      /shell_scope allows a shell/,
    );
  });
});

describe("the OpenCode agent converter", () => {
  const director = () =>
    fileAt(generate("opencode", profiles.plain, STEPS), ".opencode/agents/fv-director.md").content;

  test("writes only V2 keys: no name, tools or permission", () => {
    const src = agentSource(["disallowedTools: [Edit]", "color: red"]);
    const out = plan("opencode", profiles.plain, src);
    const front = frontOf(fileAt(out, ".opencode/agents/fv-a.md").content);
    assert.deepEqual(Object.keys(front).sort(), ["color", "description", "mode", "permissions"]);
  });

  test("fv-director is primary, from its sidecar; an agent with none is a subagent", () => {
    assert.equal(frontOf(director()).mode, "primary");
    const out = plan("opencode", profiles.plain, agentSource([]));
    assert.equal(frontOf(fileAt(out, ".opencode/agents/fv-a.md").content).mode, "subagent");
  });

  test("a preloaded skill becomes a body line and a skill allow rule", () => {
    const out = plan("opencode", profiles.plain, agentSource(["skills: [fv-test]"]));
    const text = fileAt(out, ".opencode/agents/fv-a.md").content;
    assert.match(text, /\n---\n\nBefore you start, load `fv-test` with the `skill` tool\./);
    assert.deepEqual(frontOf(text).permissions, [
      { action: "skill", resource: "fv-test", effect: "allow" },
    ]);
  });

  test("maps the colour name to hex and keeps hidden from the sidecar", () => {
    const out = plan(
      "opencode",
      profiles.plain,
      agentSource(["color: cyan"], "version: 1.0.0\nhidden: true\n"),
    );
    const front = frontOf(fileAt(out, ".opencode/agents/fv-a.md").content);
    assert.equal(front.color, "#22d3ee");
    assert.equal(front.hidden, true);
  });

  test("drops Claude-only keys by name", () => {
    const out = plan("opencode", profiles.plain, agentSource(["effort: high", "maxTurns: 5"]));
    const front = frontOf(fileAt(out, ".opencode/agents/fv-a.md").content);
    assert.equal(front.effort, undefined);
    assert.equal(front.maxTurns, undefined);
  });

  test("an agent without a sidecar is refused: the sidecar holds its version", () => {
    const src = source({ "agents/fv-a.md": agentMd(["name: fv-a", "description: A."]) });
    assert.throws(() => plan("claude", profiles.plain, src), /fv-a\.fv\.yaml: missing/);
  });

  test("an unknown frontmatter key is an error", () => {
    assert.throws(
      () => plan("opencode", profiles.plain, agentSource(["temperature: 0.2"])),
      /unknown frontmatter key "temperature"/,
    );
  });

  test("rewrites AskUserQuestion to question", () => {
    const out = plan(
      "opencode",
      profiles.plain,
      agentSource([], undefined, "Use AskUserQuestion.\n"),
    );
    assert.match(fileAt(out, ".opencode/agents/fv-a.md").content, /Use question\./);
  });

  test("a profile model is written for each host, and never by default", () => {
    const claude = plan("claude", { ...profiles.plain, model: "sonnet" }, agentSource([]));
    assert.equal(frontOf(fileAt(claude, ".claude/agents/fv-a.md").content).model, "sonnet");
    const opencode = plan(
      "opencode",
      { ...profiles.plain, model: "anthropic/claude-sonnet-5-5" },
      agentSource([]),
    );
    assert.equal(
      frontOf(fileAt(opencode, ".opencode/agents/fv-a.md").content).model,
      "anthropic/claude-sonnet-5-5",
    );
    assert.equal(frontOf(director()).model, undefined);
  });

  test("a model in the source is refused", () => {
    assert.throws(
      () => plan("claude", profiles.plain, agentSource(["model: opus"])),
      /inherit the session's model/,
    );
  });
});

describe("skills", () => {
  test("the OpenCode copy keeps only portable keys", () => {
    const skill = `---
name: fv-test
description: A test skill.
license: Apache-2.0
allowed-tools: Bash
when_to_use: Always.
disable-model-invocation: true
metadata:
  version: 1.0.0
---

Body.
`;
    const src = source({ "skills/fv-test/SKILL.md": skill });
    const opencode = frontOf(
      fileAt(plan("opencode", profiles.plain, src), ".opencode/skills/fv-test/SKILL.md").content,
    );
    assert.deepEqual(opencode, {
      name: "fv-test",
      description: "A test skill.",
      license: "Apache-2.0",
      metadata: { version: "1.0.0" },
      "disable-model-invocation": true,
    });
    const claude = fileAt(plan("claude", profiles.plain, src), ".claude/skills/fv-test/SKILL.md");
    assert.equal(claude.content, skill);
  });

  test("references are copied and sidecars never installed", () => {
    const out = plan(
      "opencode",
      profiles.plain,
      source({ "skills/fv-test/references/notes.md": "# Notes\n" }),
    );
    assert.equal(fileAt(out, ".opencode/skills/fv-test/references/notes.md").content, "# Notes\n");
    assert.throws(
      () => plan("claude", profiles.plain, source({ "skills/fv-test/fv.yaml": "knowledge: []\n" })),
      /skill sidecars are not supported yet/,
    );
  });

  test("a skill whose name is not its folder is refused", () => {
    const bad = "---\nname: fv-other\ndescription: X.\nmetadata:\n  version: 1.0.0\n---\n";
    assert.throws(
      () => plan("claude", profiles.plain, source({ "skills/fv-test/SKILL.md": bad })),
      /name must be "fv-test"/,
    );
  });

  test("files carry their asset id and version", () => {
    const out = generate("claude", profiles.plain, STEPS);
    const versions = out.flatMap((w) => (w.kind === "file" ? [[w.path, w.asset, w.version]] : []));
    for (const [path, asset, version] of versions) {
      assert.match(version as string, /^\d+\.\d+\.\d+$/, path);
      assert.match(asset as string, /^fv-/, path);
    }
  });
});

describe("host tokens fail loudly", () => {
  test("a ${CLAUDE_ variable left in an agent fails the plan for both hosts", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal Claude variable is the input under test
    const src = agentSource([], undefined, "Read ${CLAUDE_SKILL_DIR}/notes.md.\n");
    for (const host of HOSTS) {
      assert.throws(() => plan(host, profiles.plain, src), /\$\{CLAUDE_…\} variable is left/);
    }
  });

  test("a ${CLAUDE_ variable in a skill reference fails too", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal Claude variable is the input under test
    const src = source({ "skills/fv-test/references/x.md": "See ${CLAUDE_PROJECT_DIR}.\n" });
    for (const host of HOSTS) assert.throws(() => plan(host, profiles.plain, src), /CLAUDE_/);
  });

  test("an unknown template tag fails", () => {
    assert.throws(
      () =>
        plan("claude", profiles.plain, agentSource([], undefined, "Run {{profile.cli.nmae}}.\n")),
      /is not a string in the profile/,
    );
  });
});

describe("voice and music", () => {
  test("a profile's voice and music render into an agent", () => {
    const profile: Profile = { ...profiles.plain, voice: "elevenlabs", music: "none" };
    const src = agentSource([], undefined, "Voice {{profile.voice}}, music {{profile.music}}.\n");
    for (const host of HOSTS) {
      const agent = fileAt(plan(host, profile, src), `.${host}/agents/fv-a.md`);
      assert.match(agent.content, /Voice elevenlabs, music none\./, host);
    }
  });

  test("a voice or music outside the v1 providers is refused", () => {
    for (const extra of [{ voice: "openai" }, { music: "kokoro" }]) {
      const profile = { ...profiles.plain, ...extra } as never;
      for (const host of HOSTS)
        assert.throws(() => plan(host, profile, agentSource([])), Error, host);
    }
  });
});
