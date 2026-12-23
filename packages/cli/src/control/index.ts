/**
 * The characters the CLI never sends to the engine: no step, gate, path or note holds one. It lives
 * apart from `main.ts` so a command module can use it at run time (importing the entry module would
 * deadlock against its top-level await on Node).
 */

/**
 * A C0 control, DEL, a C1 control, a bidi embedding, override or isolate (U+202A-U+202E,
 * U+2066-U+2069), the zero width space (U+200B) or a line or paragraph separator (U+2028, U+2029).
 */
function isControl(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x200b ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * U+061C, U+200E and U+200F: ordinary, invisible characters of Hebrew and Arabic text. They are
 * taken as input and only printed as escapes.
 */
function isMark(code: number): boolean {
  return code === 0x061c || code === 0x200e || code === 0x200f;
}

/** True when `value` holds a character the CLI refuses. */
export function hasControl(value: string): boolean {
  for (const char of value) {
    if (isControl(char.codePointAt(0) ?? 0)) return true;
  }
  return false;
}

/**
 * `text` with every refused character and every direction mark written as its escape (`\u202e`), so
 * none is printed.
 */
export function escaped(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += isControl(code) || isMark(code) ? `\\u${code.toString(16).padStart(4, "0")}` : char;
  }
  return out;
}

/**
 * `value` as a JSON string with every refused character escaped, so a refusal never prints the
 * character it names: JSON.stringify escapes C0 controls only.
 */
export function quoted(value: string): string {
  return escaped(JSON.stringify(value));
}
