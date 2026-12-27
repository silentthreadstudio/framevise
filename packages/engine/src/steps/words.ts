/** Finding the words a Director quotes among what the user really wrote. */

/** Text that a host puts into a conversation by itself: it is not the user's. */
const NOT_THE_USER = /^\s*(?:<task-notification|\[SYSTEM|<system-reminder)/;

export const fromTheUser = (text: string): boolean => !NOT_THE_USER.test(text) && /\S/.test(text);

const APOSTROPHES = /['’‘‛`´ʼ′＇]/gu;
/** Alphabets that write no space between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Letters and digits of any alphabet, everything between them one space. */
const flat = (text: string) =>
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
