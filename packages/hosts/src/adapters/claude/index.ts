/**
 * Claude Code (plan § 5.2): the source as is, rendered with the profile, under `.claude/`; the loop
 * rules as a framevise-owned rule file (D26); the CLI allowed in `.claude/settings.json`; and the
 * Stop hook only when the profile opts in (D6).
 */
import type { Canon } from "../../canon/parse.ts";
import type { FileWrite } from "../../files.ts";
import type { Profile } from "../../profile.ts";

const SETTINGS = ".claude/settings.json";

/** Adds `model: <m>` as the last frontmatter key of a source agent file. */
function withModel(text: string, model: string): string {
  const end = text.indexOf("\n---", 4);
  return `${text.slice(0, end)}\nmodel: ${JSON.stringify(model)}${text.slice(end)}`;
}

export function planClaude(canon: Canon, profile: Profile): FileWrite[] {
  const out: FileWrite[] = [];
  for (const agent of canon.agents) {
    out.push({
      kind: "file",
      path: `.claude/agents/${agent.id}.md`,
      content: profile.model ? withModel(agent.text, profile.model) : agent.text,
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
  out.push({
    kind: "file",
    path: ".claude/rules/fv-loop.md",
    content: canon.loop.text,
    asset: "fv-loop",
    version: canon.loop.version,
  });
  const allowed = profile.cli.fvLinked ? [profile.cli.name, "fv"] : [profile.cli.name];
  for (const bin of allowed) {
    out.push({
      kind: "merge",
      file: SETTINGS,
      pointer: "/permissions/allow",
      value: `Bash(${bin}:*)`,
    });
  }
  // `framevise hook stop` honours `stop_hook_active`, so the hook cannot loop.
  if (profile.stopHook) {
    out.push({
      kind: "merge",
      file: SETTINGS,
      pointer: "/hooks/Stop",
      value: { hooks: [{ type: "command", command: `${profile.cli.name} hook stop` }] },
    });
  }
  return out;
}
