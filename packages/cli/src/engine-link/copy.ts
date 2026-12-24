/**
 * Text a person copies into a shell. Every answer is printed as JSON, which writes a `"` or a `\`
 * with a `\` before it, so a command read off it does not run. Without `--json` such text is left
 * out of the answer and printed by itself on stderr, as it is to be typed; stdout stays one JSON
 * value.
 */
import { UsageError } from "../output/index.ts";

/** What a person gets instead: the answer without the text, and the lines on stderr. */
export interface Plain {
  body: unknown;
  lines: string[];
}

/** `text` as one word of a shell command, quoted only when a shell could read it otherwise. */
export function word(text: string): string {
  if (/^[A-Za-z0-9_./-]+$/.test(text)) return text;
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** A usage error whose answer holds text to copy: `message` for `--json`, `plain` for a person. */
export class CopyError extends UsageError {
  readonly plain: Plain;

  constructor(message: string, plain: Plain) {
    super(message);
    this.plain = plain;
  }
}
