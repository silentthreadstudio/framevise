/**
 * Animation that finds elements by their visible words (A8): `anim.js` selecting tickets by
 * `t.textContent === 'No.'` breaks the moment the text is translated or edited. Compositions
 * should select by `data-k` or `id`; the importer flags each such line for a person to fix, and
 * changes nothing.
 */
import type { ImportWarning } from "@framevise/spec";

/** A comparison of an element's visible text with a string literal, either way round. */
const TEXT_TEST = [
  /\.(?:textContent|innerText)\s*(?:===?|!==?)\s*(["'`])((?:(?!\1).)*)\1/,
  /(["'`])((?:(?!\1).)*)\1\s*(?:===?|!==?)\s*[\w$.[\]]+\.(?:textContent|innerText)\b/,
];

/** One warning per line of `text` (the file at `file`) that selects by visible text. */
export function textSelectors(file: string, text: string): ImportWarning[] {
  const out: ImportWarning[] = [];
  for (const [i, line] of text.split("\n").entries()) {
    const words = TEXT_TEST.map((re) => re.exec(line)?.[2]).find((w) => w !== undefined);
    if (words === undefined) continue;
    out.push({
      code: "text-selector",
      file,
      line: i + 1,
      message:
        `${file}:${i + 1} selects elements by their visible text (${JSON.stringify(words)}); ` +
        "select by data-k or id so a translation or a copy edit cannot break the animation (A8)",
    });
  }
  return out;
}
