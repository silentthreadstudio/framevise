/**
 * The small Handlebars subset source text may use: `{{profile.<path>}}` inserts a profile string and
 * `{{! … }}` is a comment. Anything else between braces fails, so a typo never ships as literal text.
 */
import type { Profile } from "./profile.ts";

const TAG = /\{\{([\s\S]*?)\}\}/g;

/** Renders `text` with the profile. `where` names the source file in errors. */
export function render(text: string, profile: Profile, where: string): string {
  const withoutLineComments = text.replace(/^\{\{![\s\S]*?\}\}\n/gm, "");
  return withoutLineComments.replace(TAG, (_, inner: string) => {
    const tag = inner.trim();
    if (tag.startsWith("!")) return "";
    const m = /^profile((?:\.[A-Za-z]\w*)+)$/.exec(tag);
    if (!m?.[1]) throw new Error(`${where}: unknown template tag {{${tag}}}`);
    let value: unknown = profile;
    for (const key of m[1].slice(1).split(".")) {
      value =
        value !== null && typeof value === "object" && Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined;
    }
    if (typeof value !== "string") {
      throw new Error(`${where}: {{${tag}}} is not a string in the profile`);
    }
    return value;
  });
}

/** The version a template declares in its first line: `{{! version: 1.2.3 … }}`. */
export function templateVersion(text: string, where: string): string {
  const m = /^\{\{!\s*version:\s*(\S+)[\s\S]*?\}\}\n/.exec(text);
  if (!m?.[1])
    throw new Error(`${where}: the first line must be {{! version: MAJOR.MINOR.PATCH }}`);
  return m[1];
}
