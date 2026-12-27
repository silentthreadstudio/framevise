import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "yaml";
import {
  canonicalJson,
  type FileWrite,
  generate,
  type JsonValue,
  plan,
  readSource,
  sha256,
} from "../src/index.ts";
import { agentSource, merges, profiles, STEPS } from "./helpers.ts";

/** OpenCode's published config schema, vendored on 2026-12-19 (see test/vendor/README.md). */
const SCHEMA_FILE = join(import.meta.dirname, "vendor", "opencode-config.schema.json");
const SCHEMA_PIN = "331f1fe33a99299a3f044b8f8eb1428968d12159c6f852ce8be0ebe409b288ea";
const schema = JSON.parse(readFileSync(SCHEMA_FILE, "utf8")) as Record<string, JsonValue>;

/**
 * Only the agent definition and the definitions it reaches are compiled: other parts of the schema
 * point at models.dev, which a test must not fetch.
 */
const validateAgent = new Ajv2020({ strict: true, allErrors: true }).compile({
  $defs: schema.$defs as JsonValue,
  $ref: "#/$defs/Config.AgentEncoded",
});

/** An agent file as OpenCode reads it: the frontmatter keys, with the body as `system`. */
function agentConfig(content: string): unknown {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(content);
  assert.ok(m, "frontmatter");
  return { ...parse(m[1] ?? ""), system: m[2] };
}

const agentsOf = (plan: FileWrite[]) =>
  plan.filter((w) => w.kind === "file" && w.path.startsWith(".opencode/agents/"));

/** The agents the repo ships, as the files OpenCode gets. */
const SHIPPED = readSource()
  .files.map((f) => /^agents\/([^/]+\.md)$/.exec(f.path)?.[1])
  .filter((name) => name !== undefined)
  .map((name) => `.opencode/agents/${name}`)
  .sort();

describe("generated OpenCode agents against Config.AgentEncoded (OpenCode 2.6.4)", () => {
  test("the vendored schema is the pinned copy", () => {
    assert.equal(sha256(canonicalJson(schema)), SCHEMA_PIN);
  });

  for (const [name, profile] of Object.entries(profiles)) {
    test(`every shipped agent validates with the ${name} profile`, () => {
      const agents = agentsOf(generate("opencode", profile));
      assert.ok(SHIPPED.length > 0);
      assert.deepEqual(agents.map((a) => (a.kind === "file" ? a.path : "")).sort(), SHIPPED);
      for (const a of agents) {
        if (a.kind !== "file") continue;
        assert.ok(validateAgent(agentConfig(a.content)), JSON.stringify(validateAgent.errors));
      }
    });
  }

  test("the new set's agents validate, and default_agent is a key of the schema", () => {
    const out = generate("opencode", profiles.plain, STEPS);
    const agents = agentsOf(out);
    assert.equal(agents.length, 7);
    for (const a of agents) {
      assert.ok(a.kind === "file" && validateAgent(agentConfig(a.content)), JSON.stringify(a));
    }
    const lead = merges(out).find((m) => m.value === "fv-director");
    assert.equal(lead?.pointer, "/default_agent");
    const { default_agent } = schema.properties as Record<string, { type?: string }>;
    assert.equal(default_agent?.type, "string");
  });

  test("an agent with every mapped field validates", () => {
    const src = agentSource(
      [
        "disallowedTools: [Edit, Bash, WebFetch, Agent, AskUserQuestion]",
        "color: red",
        "effort: low",
      ],
      "version: 1.0.0\nhidden: true\n",
    );
    const out = plan(
      "opencode",
      { ...profiles.plain, model: "anthropic/claude-sonnet-5-5#high" },
      src,
    );
    const [agent] = agentsOf(out);
    assert.ok(agent?.kind === "file");
    assert.ok(validateAgent(agentConfig(agent.content)), JSON.stringify(validateAgent.errors));
  });

  test("the schema refuses a V1 key, so the check has teeth", () => {
    assert.equal(validateAgent({ description: "x", tools: { bash: false } }), false);
  });
});
