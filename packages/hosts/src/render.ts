/**
 * The small Handlebars subset source text may use: `{{profile.<path>}}` inserts a profile string,
 * `{{! … }}` is a comment, and in an agent `{{skill.<id>}}` inserts the body of a skill: no host
 * preloads one for the agent the user talks to. Anything else between braces fails, so a typo never
 * ships as literal text.
 */
import type { Profile } from "./profile.ts";

const TAG = /\{\{([\s\S]*?)\}\}/g;

/**
 * Renders `text` with the profile. `where` names the source file in errors; `skills` holds the
 * bodies an agent may insert, by skill id.
 */
export function render(
  text: string,
  profile: Profile,
  where: string,
  skills: ReadonlyMap<string, string> = new Map(),
): string {
  const withoutLineComments = text.replace(/^\{\{![\s\S]*?\}\}\n/gm, "");
  return withoutLineComments.replace(TAG, (_, inner: string) => {
    const tag = inner.trim();
    if (tag.startsWith("!")) return "";
    const skill = /^skill\.([a-z0-9-]+)$/.exec(tag)?.[1];
    if (skill !== undefined) {
      const body = skills.get(skill);
      if (body === undefined) throw new Error(`${where}: {{${tag}}} names no skill it may insert`);
      return body;
    }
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
