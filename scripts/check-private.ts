/**
 * Refuses what must never reach the public repository, in every file git tracks:
 *
 *   - private notes and agent state, secrets files, film and sound files, databases;
 *   - anything that looks like a key;
 *   - a path into somebody's home folder;
 *   - a file above 1 MB.
 *
 * It prints the file and the line, never what it found there, so a log does not repeat a key.
 * Run: bun scripts/check-private.ts [root]. Exit 0 when clean, 1 with one line per finding.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MAX_BYTES = 1_000_000;
/** The readme's moving wall of films, the one picture worth more. */
const HEAVY = { path: "docs/pictures/films.webp", bytes: 3_500_000 };

const PATHS: [RegExp, string][] = [
  [/(^|\/)(\.docs|\.agentry|\.opencode|\.claude)\//, "private notes or agent state"],
  [/(^|\/)(CLAUDE|CLAUDE\.local|AGENTS)\.md$/, "private notes or agent state"],
  [/(^|\/)\.env(\.(?!example$)[^/]+)?$/, "a file for secrets"],
  [/\.(pem|key|p12|mobileprovision)$/i, "a file for secrets"],
  [/\.(mp4|mov|webm|mkv|wav|mp3|m4a|aiff?|flac)$/i, "a film or a sound"],
  [/\.(sqlite|db)(-shm|-wal)?$/i, "a database"],
];

const TEXTS: [RegExp, string][] = [
  [/\bsk-ant-[\w-]{20,}/, "looks like an Anthropic key"],
  [/\bsk-(proj-)?[A-Za-z0-9]{32,}/, "looks like an API key"],
  [/\bsk_(?!FAKE)[A-Za-z0-9]{24,}/, "looks like an API key"],
  [/\bAIza[\w-]{30,}/, "looks like a Google key"],
  [/\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,})/, "looks like a GitHub token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "looks like an AWS key"],
  [/\bxox[abps]-[\w-]{10,}/, "looks like a Slack token"],
  [/\bnvapi-[\w-]{20,}/, "looks like an NVIDIA key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "is a private key"],
  // The names our examples and tests use for a person who is nobody.
  [/\/Users\/(?!(a|one|you|me|someone|owner|Shared)\b)[A-Za-z][\w.-]*/, "names a home folder"],
];

export function findings(path: string, text: string | undefined, bytes: number): string[] {
  const found = PATHS.filter(([rule]) => rule.test(path)).map(([, why]) => `${path}: ${why}`);
  const most = path === HEAVY.path ? HEAVY.bytes : MAX_BYTES;
  if (bytes > most) found.push(`${path}: ${bytes} bytes, more than ${most}`);
  for (const [i, line] of (text ?? "").split("\n").entries()) {
    for (const [rule, why] of TEXTS) if (rule.test(line)) found.push(`${path}:${i + 1}: ${why}`);
  }
  return found;
}

function main(root: string): number {
  const listed = spawnSync("git", ["-C", root, "ls-files", "-z"], { maxBuffer: 1 << 28 });
  if (listed.status !== 0) {
    console.error(`private: git could not list the files: ${listed.stderr}`);
    return 1;
  }
  const paths = listed.stdout.toString("utf8").split("\0").filter(Boolean);
  const found = paths.flatMap((path) => {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isFile()) return findings(path, undefined, 0);
    const data = readFileSync(join(root, path));
    const binary = data.subarray(0, 4096).includes(0);
    return findings(path, binary ? undefined : data.toString("utf8"), stat.size);
  });
  for (const line of found) console.error(line);
  console.log(`private: ${paths.length} files, ${found.length} findings`);
  return found.length > 0 ? 1 : 0;
}

if (import.meta.main) process.exitCode = main(resolve(process.argv[2] ?? "."));
