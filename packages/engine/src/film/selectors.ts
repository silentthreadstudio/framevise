/**
 * Animation that finds elements by their visible words (A8): `anim.js` selecting tickets by
 * `t.textContent === 'No.'` breaks the moment the text is translated or edited. Compositions
 * should select by `data-k` or `id`; the importer flags each such line for a person to fix, and
 * changes nothing.
 */
import type { ImportWarning } from "@framevise/spec";

/**
 * A comparison (`==`, `===`, `!=`, `!==`) of an element's visible text with anything, either way
 * round: a literal, a variable, another element's text. A call chained on the text
 * (`.trim()`, `.toLowerCase()`) is still the text. Setting the text (`=`) is not a comparison.
 */
const TEXT = String.raw`\.(?:textContent|innerText)\b(?:\s*\??\.\s*[\w$]+\s*\([^()]*\))*`;
const TEXT_TEST = [
  new RegExp(String.raw`${TEXT}\s*(?:===?|!==?)`),
  new RegExp(String.raw`(?:===?|!==?)\s*[\w$.?[\]()'"\x60]*${TEXT}`),
];

/** Longest excerpt of a flagged line quoted in its warning. */
const EXCERPT = 100;

/** One warning per line of `text` (the file at `file`) that selects by visible text. */
export function textSelectors(file: string, text: string): ImportWarning[] {
  const out: ImportWarning[] = [];
  for (const [i, line] of text.split("\n").entries()) {
    if (!TEXT_TEST.some((re) => re.test(line))) continue;
    const code = line.trim();
    const excerpt = code.length > EXCERPT ? `${code.slice(0, EXCERPT - 1)}…` : code;
    out.push({
      code: "text-selector",
      file,
      line: i + 1,
      message:
        `${file}:${i + 1} selects elements by their visible text (${excerpt}); ` +
        "select by data-k or id so a translation or a copy edit cannot break the animation (A8)",
    });
  }
  return out;
}
