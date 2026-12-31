/**
 * The generated Claude frontmatter, checked in the repo: `claude plugin validate` passes a bad
 * colour, an unknown key and malformed YAML, so this AC cannot rest on the CLI alone.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseDocument } from "yaml";
import { type FileEntry, generate, plan } from "../src/index.ts";
import { agentSource, everyProfile, profiles, STEPS } from "./helpers.ts";

/** Claude Code's agent frontmatter keys (research § 1, `sub-agents.md`). */
const CLAUDE_AGENT_KEYS = new Set([
  "name",
  "description",
  "tools",
  "disallowedTools",
  "model",
  "permissionMode",
  "maxTurns",
  "autoCompactWindow",
  "skills",
  "mcpServers",
  "hooks",
  "memory",
  "background",
  "omitClaudeMd",
  "effort",
  "isolation",
  "color",
  "initialPrompt",
]);

/** The Agent Skills keys plus Claude Code's skill extensions (research § 2). */
const CLAUDE_SKILL_KEYS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
  "disable-model-invocation",
  "user-invocable",
  "when_to_use",
  "arguments",
  "argument-hint",
  "context",
  "agent",
  "model",
  "effort",
  "hooks",
  "paths",
  "shell",
  "disallowed-tools",
]);

const CLAUDE_COLORS = new Set([
  "red",
  "blue",
  "green",
  "yellow",
  "purple",
  "orange",
  "pink",
  "cyan",
]);

/** Parses a file's frontmatter strictly: any YAML error or warning fails. */
function frontmatter(file: FileEntry): Record<string, unknown> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(file.content);
  assert.ok(m, `${file.path}: no frontmatter`);
  const doc = parseDocument(m[1] ?? "");
  assert.deepEqual([...doc.errors, ...doc.warnings].map(String), [], file.path);
  const value: unknown = doc.toJS();
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), file.path);
  return value as Record<string, unknown>;
}

const claudeFiles = (profile: (typeof everyProfile)[string]) =>
  generate("claude", profile, STEPS).filter((w): w is FileEntry => w.kind === "file");

describe("generated Claude frontmatter", () => {
  for (const [name, profile] of Object.entries(everyProfile)) {
    test(`agents use only Claude agent keys and a named colour (${name})`, () => {
      const agents = claudeFiles(profile).filter((f) => f.path.startsWith(".claude/agents/"));
      assert.ok(agents.length > 0);
      for (const agent of agents) {
        const front = frontmatter(agent);
        for (const key of Object.keys(front)) {
          assert.ok(CLAUDE_AGENT_KEYS.has(key), `${agent.path}: unknown key ${key}`);
        }
        if (front.color !== undefined) {
          assert.ok(
            CLAUDE_COLORS.has(front.color as string),
            `${agent.path}: colour ${front.color}`,
          );
        }
        assert.equal(typeof front.description, "string", agent.path);
      }
    });

    test(`skills use only Claude skill keys (${name})`, () => {
      const skills = claudeFiles(profile).filter((f) => f.path.endsWith("/SKILL.md"));
      assert.ok(skills.length > 0);
      for (const skill of skills) {
        for (const key of Object.keys(frontmatter(skill))) {
          assert.ok(CLAUDE_SKILL_KEYS.has(key), `${skill.path}: unknown key ${key}`);
        }
      }
    });
  }

  test("a colour Claude does not name is refused at plan time", () => {
    assert.throws(
      () => plan("claude", profiles.plain, agentSource(["color: magenta"])),
      /not one of Claude's eight colour names/,
    );
  });

  test("malformed frontmatter YAML is refused at plan time", () => {
    assert.throws(() => plan("claude", profiles.plain, agentSource(["color: [purple"])));
  });
});
