/** Finding the words a Director quotes among what the user really wrote. */

/**
 * What a host sends into a conversation by itself, as if it were a message of the user: a helper's
 * report, the end of a task, a word of another session. It begins with a tag of two words or more,
 * which nobody types; `<pasted_content>` is no such tag, and holds what the user pasted.
 */
const FROM_THE_HOST = /^\s*(?:<[a-z]+(?:-[a-z]+)+[\s>]|\[SYSTEM)/i;
/** The same, after words of the user. */
const ADDED = /<(?:agent-message|task-notification|cross-session-message|system-reminder)[\s>]/i;

/** What the user wrote in `text`; nothing when it came from the host or from an agent. */
export function fromTheUser(text: string): string | undefined {
  if (FROM_THE_HOST.test(text)) return undefined;
  const [own = ""] = text.split(ADDED);
  return /\S/.test(own) ? own.trimEnd() : undefined;
}

/** The marks a host puts around what the user pasted; one that was cut at the end of a text too. */
const PASTED = /[ \t]*<\/?pasted_content\b[^>]*(?:>|$)[ \t]*\n?/gi;

/** What the user wrote, without the marks of the host: what was pasted stays. */
export const withoutMarks = (text: string): string =>
  text
    .replace(PASTED, (mark) => (mark.endsWith("\n") ? "\n" : " "))
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** What a film began with: the last of `said` that is more than an "ok", without a command before it. */
export function ideaIn(said: readonly string[]): string | undefined {
  const bare = said
    .map((text) => withoutMarks(text).replace(/^\s*\/[\w:-]+\s*/, ""))
    .filter(Boolean);
  return bare.findLast((text) => text.split(/\s+/).length > 3) ?? bare.at(-1);
}

const APOSTROPHES = /['’‘‛`´ʼ′＇]/gu;
/** Alphabets that write no space between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Letters and digits of any alphabet, everything between them one space. */
export const flat = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(APOSTROPHES, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/** Whether `said` holds `words`: quotes, apostrophes, capitals and spaces do not count. */
export function holds(said: string, words: string): boolean {
  const quoted = flat(words);
  if (quoted === "") {
    // A sign alone, such as a thumb up, has to be all that was written.
    const bare = (text: string) => text.normalize("NFKC").replace(/\s+/g, "");
    return bare(words) !== "" && bare(said) === bare(words);
  }
  const whole = flat(said);
  if (UNSPACED.test(quoted)) return whole.includes(quoted);
  return ` ${whole} `.includes(` ${quoted} `);
}

/** How long a message is that can hold a script or a plan itself, and not only ask for a film. */
const WHOLE_TEXT = 200;

/**
 * Whether the user can have brought a step with `text`: it names a file or a page of the web, or is
 * long enough to be the script itself. "A film about a snail" brings nothing.
 */
export const brings = (text: string): boolean =>
  text.trim().length >= WHOLE_TEXT ||
  /https?:\/\/\S|\[Pasted text|[\p{L}\p{N}_)-]\.[a-z][a-z0-9]{1,4}(?![\p{L}\p{N}])/iu.test(text);
