/**
 * @framevise/hosts: compiles canonical agents and skills into each host's format
 * (Claude Code, OpenCode). Imports @framevise/spec only.
 */
export { allowRulesWaitOnTrust } from "./adapters/claude/index.ts";
export { COLORS, DENIABLE_TOOLS } from "./canon/capabilities.ts";
export { REPO_ROOT, readSource, type Source, type SourceFile } from "./canon/source.ts";
export {
  canonicalJson,
  type FileEntry,
  type Files,
  type FileWrite,
  type JsonValue,
  type MergeEntry,
  plannedPointer,
  sha256,
} from "./files.ts";
export { generate, plan } from "./plan.ts";
export { Profile } from "./profile.ts";
export { type Action, type Disk, reconcile } from "./reconcile.ts";
