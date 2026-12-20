/** Markdown with YAML frontmatter, parsed rather than matched line by line (plan § 5.4). */
import { parse, stringify } from "yaml";

export interface Markdown {
  front: Record<string, unknown>;
  body: string;
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

/**
 * Splits a markdown file into its raw frontmatter text and its body, unparsed, so an adapter can
 * add to the body and keep the frontmatter's bytes. `where` names the file in errors.
 */
export function splitMarkdown(text: string, where: string): { yaml: string; body: string } {
  const m = FRONTMATTER.exec(text);
  if (!m) throw new Error(`${where}: no YAML frontmatter between --- lines`);
  return { yaml: m[1] ?? "", body: m[2] ?? "" };
}

/** Splits and parses a markdown file. `where` names the file in errors. */
export function parseMarkdown(text: string, where: string): Markdown {
  const { yaml, body } = splitMarkdown(text, where);
  const front: unknown = parse(yaml);
  if (front === null || typeof front !== "object" || Array.isArray(front)) {
    throw new Error(`${where}: the frontmatter must be a YAML mapping`);
  }
  return { front: front as Record<string, unknown>, body };
}

/** Parses a YAML sidecar file into a plain value. */
export function parseYaml(text: string): unknown {
  return parse(text);
}

/**
 * Writes frontmatter and body back as markdown. Keys keep their insertion order and long lines are
 * never folded, so the same input always gives the same bytes. `comment` becomes a YAML comment on
 * the first line, which keeps it out of the model's prompt.
 */
export function writeMarkdown(front: Record<string, unknown>, body: string, comment?: string) {
  const yaml = stringify(front, { lineWidth: 0 });
  const head = comment ? `# ${comment}\n` : "";
  return `---\n${head}${yaml}---\n\n${body.trimStart()}`;
}
