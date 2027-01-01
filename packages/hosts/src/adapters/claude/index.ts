/**
 * Claude Code: the source rendered with the profile under `.claude/`, each agent told to load its
 * skills first; the loop rules as a framevise-owned rule file; the CLI allowed in
 * `.claude/settings.json` unless the owner declined; and the Stop hook only when the profile opts
 * in. A source with an agent that answers the user also gets that agent as the folder's own and the
 * hooks that ask the engine before a step is skipped.
 *
 * For a user there are only the agents and the skills: his settings and rules stay as they are, and
 * the hooks and the loop rules are in the agents' own pages.
 */
import { stringify } from "yaml";
import type { Canon } from "../../canon/parse.ts";
import { travels } from "../../canon/travels.ts";
import type { FileWrite, JsonValue } from "../../files.ts";
import { splitMarkdown } from "../../frontmatter.ts";
import type { Profile } from "../../profile.ts";

const SETTINGS = ".claude/settings.json";

/**
 * What `framevise hook guard` is asked about: every message of the user, every tool with which a step
 * could be skipped, every skill that was opened and every answer in the question box. It is also
 * told when a helper starts or ends and when the conversation rests, so that the app can show the
 * user what happens. A file that was read asks nothing: a note from the app may come with it.
 */
const GUARDED = [
  ["UserPromptSubmit", undefined],
  [
    "PreToolUse",
    "Agent|Task|SendMessage|Bash|Monitor|Write|Edit|NotebookEdit|CronCreate|ScheduleWakeup",
  ],
  ["PostToolUse", "Skill|AskUserQuestion|Agent|Task|Read"],
  ["PostToolUseFailure", "Agent|Task"],
  ["SubagentStop", undefined],
  ["Stop", undefined],
  ["StopFailure", undefined],
  ["SessionEnd", undefined],
] as const;

/** What runs at one event, as Claude Code's settings and an agent's frontmatter both write it. */
interface Hook {
  [key: string]: JsonValue;
}

/** The longest `framevise hook listen` may hold, in seconds: a day. */
const LISTENS_S = 86_400;

/**
 * Puts a line telling the agent to load `skills` first at the top of its body, as its own paragraph.
 * Claude preloads an agent's `skills:` only when it runs as a subagent, not as the main session
 * (fv-director). The frontmatter keeps its bytes; the body may be empty or start on the fence line.
 */
function withPreload(id: string, text: string, skills: string[]): string {
  if (skills.length === 0) return text;
  const { yaml, body } = splitMarkdown(text, `agents/${id}.md`);
  const names = skills.map((s) => `\`${s}\``).join(", ");
  // Only blank lines go: the first body line keeps its indent (an indented code block, a tab).
  const rest = body.trim() === "" ? "" : body.replace(/^(?:[ \t]*\n)+/, "");
  const line = `Before you start, load ${names} with the Skill tool.\n`;
  return `---\n${yaml}\n---\n\n${line}${rest === "" ? "" : `\n${rest}`}`;
}

/**
 * Whether Claude Code holds this install's allow rules until the owner trusts the folder: only a
 * project's are held. With none allowed every call asks anyway, and user settings apply in every
 * folder. The installer's note and the loop rule below both follow it.
 */
export function allowRulesWaitOnTrust(profile: Pick<Profile, "permissions" | "scope">): boolean {
  return profile.permissions && profile.scope === "project";
}

/** The loop rule only Claude Code needs, when its allow rules wait on the folder being trusted. */
function trustRule(profile: Profile): string {
  if (!allowRulesWaitOnTrust(profile)) return "";
  return (
    "- Claude Code ignores this project's allow rules until the owner trusts the folder, so every\n" +
    `  \`${profile.cli.name}\` call asks for permission until then. If the owner asks why, say so.\n`
  );
}

/** Adds `yaml` as the last frontmatter lines of a source agent file. */
function withFront(text: string, yaml: string): string {
  const end = text.indexOf("\n---", 4);
  return `${text.slice(0, end)}\n${yaml.trimEnd()}${text.slice(end)}`;
}

/** The hooks of the process, in the shape of the settings: an event, and what runs at it. */
function hooksOf(profile: Profile, leads: boolean): [string, Hook][] {
  const command = (words: string) => ({ type: "command", command: `${profile.cli.name} ${words}` });
  const guards = GUARDED.map(([event, matcher]): [string, Hook] => {
    const hooks = [command("hook guard")];
    return [event, matcher === undefined ? { hooks } : { matcher, hooks }];
  });
  // Held in the background while the conversation rests: a note from the app wakes it.
  const listen = { ...command("hook listen"), asyncRewake: true, timeout: LISTENS_S };
  return [
    ...(leads ? [...guards, ["Stop", { hooks: [listen] }] satisfies [string, Hook]] : []),
    // `framevise hook stop` honours `stop_hook_active`, so the hook cannot loop.
    ...(profile.stopHook
      ? [["Stop", { hooks: [command("hook stop")] }] satisfies [string, Hook]]
      : []),
  ];
}

/**
 * The hooks as a part of the page of the agent who answers. Claude Code runs them while he leads the
 * conversation, for his helpers too, and in no other chat. In a project with an install of its own
 * the project's agent of the same name comes first, so nothing runs twice there.
 */
function hooksInFront(profile: Profile): string {
  const hooks: Record<string, Hook[]> = {};
  for (const [event, hook] of hooksOf(profile, true)) {
    hooks[event] = [...(hooks[event] ?? []), hook];
  }
  return stringify({ hooks }, { lineWidth: 0 });
}

export function planClaude(canon: Canon, profile: Profile): FileWrite[] {
  const out: FileWrite[] = [];
  const own = profile.scope === "user";
  for (const agent of canon.agents) {
    let text = withPreload(agent.id, agent.text, agent.skills);
    if (profile.model) text = withFront(text, `model: ${JSON.stringify(profile.model)}`);
    if (own) {
      if (agent.answers) text = withFront(text, hooksInFront(profile));
      text += travels(agent, canon.loop);
    }
    out.push({
      kind: "file",
      path: `.claude/agents/${agent.id}.md`,
      content: text,
      asset: agent.id,
      version: agent.version,
    });
  }
  for (const skill of canon.skills) {
    for (const file of skill.files) {
      out.push({
        kind: "file",
        path: `.claude/skills/${skill.id}/${file.path}`,
        content: file.content,
        asset: skill.id,
        version: skill.version,
      });
    }
  }
  if (own) return out;
  out.push({
    kind: "file",
    path: ".claude/rules/fv-loop.md",
    content: `${canon.loop.text}${trustRule(profile)}`,
    asset: "fv-loop",
    version: canon.loop.version,
  });
  const allowed = profile.cli.fvLinked ? [profile.cli.name, "fv"] : [profile.cli.name];
  for (const bin of profile.permissions ? allowed : []) {
    out.push({
      kind: "merge",
      file: SETTINGS,
      pointer: "/permissions/allow",
      value: `Bash(${bin}:*)`,
    });
  }
  const lead = canon.agents.find((a) => a.answers);
  if (lead) {
    out.push({ kind: "merge", file: SETTINGS, pointer: "/agent", value: lead.id, single: true });
  }
  for (const [event, value] of hooksOf(profile, lead !== undefined)) {
    out.push({ kind: "merge", file: SETTINGS, pointer: `/hooks/${event}`, value });
  }
  return out;
}
