/**
 * Turns the source into checked agents and skills, rendered with the profile. Every frontmatter key
 * is known: mapped, dropped by a named rule, or an error (plan § 5.4), so nothing reaches a host by
 * accident.
 */
import { ReleaseAssetId, Version } from "@framevise/spec";
import { z } from "zod";
import { parseMarkdown, parseYaml, splitMarkdown } from "../frontmatter.ts";
import type { Profile } from "../profile.ts";
import { render, templateVersion } from "../render.ts";
import { type ColorName, type DeniableTool, isColorName, isDeniableTool } from "./capabilities.ts";
import type { Source } from "./source.ts";

/** Agent keys Claude reads that OpenCode has no field for; the converter drops them. */
export const CLAUDE_ONLY_AGENT_KEYS = [
  "effort",
  "maxTurns",
  "permissionMode",
  "mcpServers",
  "hooks",
  "memory",
  "background",
  "omitClaudeMd",
  "isolation",
  "initialPrompt",
  "autoCompactWindow",
] as const;

const MAPPED_AGENT_KEYS = ["name", "description", "disallowedTools", "skills", "color"];

/** Agent keys the source may not use, and why. */
const REFUSED_AGENT_KEYS: Record<string, string> = {
  tools: "capabilities are a deny list: use disallowedTools, never a tools allow-list",
  model: "agents inherit the session's model; a profile sets one per host",
};

/** Skill keys in the Agent Skills spec, plus `disable-model-invocation`, which both hosts read. */
export const PORTABLE_SKILL_KEYS = [
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "disable-model-invocation",
] as const;

/** Skill keys only Claude Code reads; the OpenCode copy drops them. */
export const CLAUDE_ONLY_SKILL_KEYS = [
  "allowed-tools",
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
] as const;

/** `agents/fv-<name>.fv.yaml`: what Claude's agent frontmatter cannot carry. Never installed. */
const AgentSidecar = z.strictObject({
  version: Version,
  role: z.enum(["primary", "subagent"]).default("subagent"),
  hidden: z.boolean().optional(),
  /** This agent answers the user in the folder: the host's settings name it, one per source. */
  answers: z.boolean().optional(),
  /** A shell command pattern such as `framevise *`: OpenCode applies it per agent, Claude cannot. */
  shell_scope: z.string().min(1).optional(),
});

export interface Agent {
  id: string;
  version: string;
  role: "primary" | "subagent";
  hidden: boolean;
  answers: boolean;
  shellScope?: string;
  description: string;
  deny: DeniableTool[];
  skills: string[];
  color?: ColorName;
  /** The rendered source file, which Claude Code gets as is. */
  text: string;
  body: string;
}

export interface SkillFile {
  /** From the skill folder: `SKILL.md`, `references/commands.md`. */
  path: string;
  content: string;
}

export interface Skill {
  id: string;
  version: string;
  front: Record<string, unknown>;
  body: string;
  /** Every file of the folder, rendered, `SKILL.md` included. */
  files: SkillFile[];
}

export interface Canon {
  agents: Agent[];
  skills: Skill[];
  loop: { version: string; text: string };
}

function fail(where: string, message: string): never {
  throw new Error(`${where}: ${message}`);
}

const stringList = (value: unknown, where: string, key: string): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    return fail(where, `${key} must be a list of names`);
  }
  return value;
};

function parseAgent(id: string, text: string, sidecarText: string | undefined): Agent {
  const where = `agents/${id}.md`;
  if (!ReleaseAssetId.safeParse(id).success) fail(where, "an agent file is named fv-<name>.md");
  const { front, body } = parseMarkdown(text, where);
  for (const key of Object.keys(front)) {
    const refused = REFUSED_AGENT_KEYS[key];
    if (refused) fail(where, `${key}: ${refused}`);
    if (
      !MAPPED_AGENT_KEYS.includes(key) &&
      !(CLAUDE_ONLY_AGENT_KEYS as readonly string[]).includes(key)
    ) {
      fail(where, `unknown frontmatter key "${key}": map it, drop it by name, or remove it`);
    }
  }
  if (front.name !== id) fail(where, `name must be "${id}", the file name`);
  const description = front.description;
  if (typeof description !== "string" || description.trim() === "") {
    fail(where, "description is required");
  }
  const deny = stringList(front.disallowedTools, where, "disallowedTools").map((tool) =>
    isDeniableTool(tool)
      ? tool
      : fail(where, `disallowedTools: "${tool}" is not a capability framevise maps`),
  );
  const color = front.color;
  if (color !== undefined && (typeof color !== "string" || !isColorName(color))) {
    fail(where, `color "${String(color)}" is not one of Claude's eight colour names`);
  }
  const sidecarWhere = `agents/${id}.fv.yaml`;
  // The sidecar is the only place an agent's version can live (plan § 5.5), so it is required.
  if (sidecarText === undefined) fail(sidecarWhere, "missing: it holds the agent's version");
  const sidecar = AgentSidecar.safeParse(parseYaml(sidecarText));
  if (!sidecar.success) {
    return fail(sidecarWhere, sidecar.error.issues.map((i) => i.message).join("; "));
  }
  const { version, role, hidden, answers, shell_scope } = sidecar.data;
  if (shell_scope && deny.some((t) => t === "Bash" || t === "Monitor")) {
    fail(sidecarWhere, "shell_scope allows a shell the agent's disallowedTools deny");
  }
  const skills = stringList(front.skills, where, "skills");
  if (skills.length > 0 && deny.includes("Skill")) {
    fail(where, "skills are preloaded but disallowedTools denies Skill");
  }
  return {
    id,
    version,
    role,
    hidden: hidden ?? false,
    answers: answers ?? false,
    ...(shell_scope ? { shellScope: shell_scope } : {}),
    description: description as string,
    deny,
    skills,
    ...(color ? { color: color as ColorName } : {}),
    text,
    body,
  };
}

const StringMap = z.record(z.string(), z.string());

function parseSkill(id: string, files: SkillFile[]): Skill {
  const where = `skills/${id}/SKILL.md`;
  if (!ReleaseAssetId.safeParse(id).success) fail(where, "a skill folder is named fv-<name>");
  for (const f of files) {
    if (f.path === "fv.yaml") fail(`skills/${id}/fv.yaml`, "skill sidecars are not supported yet");
    if (f.path.startsWith("references/") && f.path.split("/").length > 2) {
      fail(`skills/${id}/${f.path}`, "references stay one level deep");
    }
  }
  const skillMd = files.find((f) => f.path === "SKILL.md") ?? fail(where, "missing");
  const { front, body } = parseMarkdown(skillMd.content, where);
  for (const key of Object.keys(front)) {
    if (
      !(PORTABLE_SKILL_KEYS as readonly string[]).includes(key) &&
      !(CLAUDE_ONLY_SKILL_KEYS as readonly string[]).includes(key)
    ) {
      fail(where, `unknown frontmatter key "${key}"`);
    }
  }
  if (front.name !== id) fail(where, `name must be "${id}", the folder name`);
  const description = front.description;
  if (typeof description !== "string" || description.trim() === "" || description.length > 1024) {
    fail(where, "description is required, at most 1,024 characters");
  }
  const metadata = StringMap.safeParse(front.metadata ?? {});
  if (!metadata.success) fail(where, "metadata maps strings to strings");
  const version = Version.safeParse(metadata.data?.version);
  if (!version.success) fail(where, "metadata.version must be MAJOR.MINOR.PATCH");
  return { id, version: version.data as string, front, body, files };
}

/**
 * A skill's body as an agent's page holds it: without its title, and with its links to files of the
 * skill written from the folder the host works in (`skillsDir`), where the agent can open them.
 */
function inserted(id: string, skillMd: string, skillsDir: string): string {
  const { body } = splitMarkdown(skillMd, `skills/${id}/SKILL.md`);
  return body
    .trim()
    .replace(/^# .*\n+/, "")
    .replace(/\]\((?![a-z]+:|[#/])/g, `](${skillsDir}/${id}/`);
}

/**
 * Parses and checks the whole source, rendered with the profile. `skillsDir` is where the host keeps
 * the skills, from the project folder.
 */
export function parseSource(source: Source, profile: Profile, skillsDir: string): Canon {
  const agentSources = new Map<string, string>();
  const sidecars = new Map<string, string>();
  const skillFiles = new Map<string, SkillFile[]>();
  for (const { path, content } of source.files) {
    const agent = /^agents\/([^/]+)\.md$/.exec(path);
    const sidecar = /^agents\/([^/]+)\.fv\.yaml$/.exec(path);
    const skill = /^skills\/([^/]+)\/(.+)$/.exec(path);
    if (agent?.[1]) agentSources.set(agent[1], content);
    else if (sidecar?.[1]) sidecars.set(sidecar[1], content);
    else if (skill?.[1] && skill[2]) {
      const rendered = skill[2].endsWith(".md") ? render(content, profile, path) : content;
      const list = skillFiles.get(skill[1]) ?? [];
      list.push({ path: skill[2], content: rendered });
      skillFiles.set(skill[1], list);
    } else fail(path, "not an agent, an agent sidecar or a skill file");
  }
  const bodies = new Map<string, string>();
  for (const [id, files] of skillFiles) {
    const skillMd = files.find((f) => f.path === "SKILL.md");
    if (skillMd) bodies.set(id, inserted(id, skillMd.content, skillsDir));
  }
  const agentFiles = new Map(
    [...agentSources].map(([id, text]) => [id, render(text, profile, `agents/${id}.md`, bodies)]),
  );
  for (const id of sidecars.keys()) {
    if (!agentFiles.has(id)) fail(`agents/${id}.fv.yaml`, `no agents/${id}.md to go with it`);
  }
  const agents = [...agentFiles.keys()]
    .sort()
    .map((id) => parseAgent(id, agentFiles.get(id) as string, sidecars.get(id)));
  const skills = [...skillFiles.keys()]
    .sort()
    .map((id) => parseSkill(id, skillFiles.get(id) as SkillFile[]));
  const answering = agents.filter((a) => a.answers).map((a) => a.id);
  if (answering.length > 1) fail("agents", `only one may answer the user, not ${answering}`);
  for (const agent of agents) {
    for (const s of agent.skills) {
      if (!skillFiles.has(s)) fail(`agents/${agent.id}.md`, `skills: no skill named "${s}"`);
    }
  }
  const loopWhere = "packages/hosts/templates/fv-loop.md.hbs";
  const loopVersion = Version.safeParse(templateVersion(source.loopTemplate, loopWhere));
  if (!loopVersion.success) fail(loopWhere, "the version must be MAJOR.MINOR.PATCH");
  return {
    agents,
    skills,
    loop: {
      version: loopVersion.data as string,
      text: render(source.loopTemplate, profile, loopWhere),
    },
  };
}
