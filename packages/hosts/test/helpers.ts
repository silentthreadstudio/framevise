/** Shared test inputs: profiles, and small in-memory sources next to the real repo source. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type FileEntry,
  type FileWrite,
  type MergeEntry,
  type Profile,
  REPO_ROOT,
  type Source,
  type SourceFile,
} from "../src/index.ts";

const LOOP_TEMPLATE = readFileSync(new URL("../templates/fv-loop.md.hbs", import.meta.url), "utf8");

/** What every profile below shares: a project install with the CLI allowed. */
const granted = { permissions: true, scope: "project" } as const;

export const profiles = {
  /** `fv` not linked, no Stop hook. */
  plain: { cli: { name: "framevise", fvLinked: false }, ...granted, stopHook: false },
  /** `fv` linked and the Stop hook opted in. */
  linkedHook: { cli: { name: "framevise", fvLinked: true }, ...granted, stopHook: true },
} satisfies Record<string, Profile>;

/** Every `fvLinked` and `stopHook` combination, plus one with a model, by name. */
export const everyProfile: Record<string, Profile> = Object.fromEntries([
  ...[false, true].flatMap((fvLinked) =>
    [false, true].map((stopHook): [string, Profile] => [
      `fvLinked=${fvLinked} stopHook=${stopHook}`,
      { cli: { name: "framevise", fvLinked }, ...granted, stopHook },
    ]),
  ),
  ["model=sonnet", { ...profiles.plain, model: "sonnet" }],
]);

/** The source of the agents and skills for the six steps of a new film. */
export const STEPS = join(REPO_ROOT, "steps");

export const HOSTS = ["claude", "opencode"] as const;

const SKILL = `---
name: fv-test
description: A test skill.
metadata:
  version: 1.0.0
---

Body.
`;

/** An agent markdown file from frontmatter lines and a body. */
export const agentMd = (front: string[], body = "Do the work.\n") =>
  `---\n${front.join("\n")}\n---\n\n${body}`;

/** A source holding the given files, a test skill unless one is given, and the real loop template. */
export function source(files: Record<string, string>): Source {
  const all: Record<string, string> = { "skills/fv-test/SKILL.md": SKILL, ...files };
  const list: SourceFile[] = Object.entries(all).map(([path, content]) => ({ path, content }));
  return { files: list, loopTemplate: LOOP_TEMPLATE };
}

/** A source with one agent `fv-a`, built from frontmatter lines past `name` and a sidecar. */
export function agentSource(front: string[], sidecar = "version: 1.0.0\n", body?: string): Source {
  return source({
    "agents/fv-a.md": agentMd(["name: fv-a", "description: A test agent.", ...front], body),
    "agents/fv-a.fv.yaml": sidecar,
  });
}

export const fileAt = (plan: FileWrite[], path: string): FileEntry => {
  const found = plan.find((w): w is FileEntry => w.kind === "file" && w.path === path);
  if (!found) throw new Error(`no planned file ${path}`);
  return found;
};

export const merges = (plan: FileWrite[]): MergeEntry[] =>
  plan.filter((w): w is MergeEntry => w.kind === "merge");
