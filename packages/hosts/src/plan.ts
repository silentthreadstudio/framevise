/**
 * `plan(host, profile, source)`: the files and config entries one host gets (seam S8, ADR 003). Pure:
 * it reads nothing and writes nothing, so the installer, `install --check` and the tests share it.
 */
import { join } from "node:path";
import { FilePath, type Host, ReleaseAssetId, Version } from "@framevise/spec";
import { planClaude } from "./adapters/claude/index.ts";
import { planOpenCode } from "./adapters/opencode/index.ts";
import { parseSource } from "./canon/parse.ts";
import { readSource, type Source } from "./canon/source.ts";
import type { Files, FileWrite } from "./files.ts";
import { Profile } from "./profile.ts";

const ADAPTERS = { claude: planClaude, opencode: planOpenCode } as const;

/** Where each host keeps the skills, from the project folder. */
const SKILLS = { claude: ".claude/skills", opencode: ".opencode/skills" } as const;

/** A Claude path variable no other host substitutes (research § 2). */
const CLAUDE_TOKEN = "${CLAUDE_";

const where = (w: FileWrite) => (w.kind === "file" ? w.path : `${w.file} ${w.pointer}`);

function check(write: FileWrite): void {
  const path = write.kind === "file" ? write.path : write.file;
  const text = write.kind === "file" ? write.content : JSON.stringify(write.value);
  if (!FilePath.safeParse(path).success) throw new Error(`${where(write)}: not a canonical path`);
  if (text.includes(CLAUDE_TOKEN)) {
    throw new Error(
      `${where(write)}: a \${CLAUDE_…} variable is left; bodies use plain relative links`,
    );
  }
  if (write.kind === "file") {
    if (!ReleaseAssetId.safeParse(write.asset).success) throw new Error(`${path}: bad asset id`);
    if (!Version.safeParse(write.version).success) throw new Error(`${path}: bad asset version`);
  }
}

/** Files first, then merged entries, each in path order, so one input always gives one plan. */
function order(a: FileWrite, b: FileWrite): number {
  if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;
  const ka = where(a);
  const kb = where(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export function plan(host: Host, profile: Profile, source: Source): FileWrite[] {
  const checked = Profile.parse(profile);
  const skills = checked.root === undefined ? SKILLS[host] : join(checked.root, "skills");
  const writes = ADAPTERS[host](parseSource(source, checked, skills), checked);
  for (const w of writes) check(w);
  // A stable sort keeps the adapter's order among merges into one array (rule order matters).
  return writes.sort(order);
}

/** Plans one host from a source root: this repo (`agents/`, `skills/`, the loop template) or its `steps/`. */
export function generate(host: Host, profile: Profile, root?: string): Files {
  return plan(host, profile, root === undefined ? readSource() : readSource(root));
}
