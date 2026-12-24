/** Files of the largest size shown, each made to catch one kind of pattern that backtracks. */
const SIZE = 2_000_000;
const of = (part: string, head = "", tail = "") =>
  `${head}${part.repeat(Math.floor((SIZE - head.length - tail.length) / part.length))}${tail}`;

export const HOSTILE: Record<string, () => string> = {
  "a heading with a long gap": () => of(" ", "## a", "b"),
  "a heading closed by hashes": () => of(" #", "## a", "b"),
  "a heading with a line separator": () => of(" ", "## ", "\u2028x"),
  "a heading with a lone return": () => of(" ", "## ", "\rx"),
  "open brackets": () => of("["),
  "links that never close": () => of("[](a[]()"),
  "links with brackets inside": () => of("[a](b(c)"),
  "open pictures": () => of("![]("),
  "single stars": () => of("*a "),
  "double stars": () => of("**a "),
  "only stars": () => of("*"),
  backticks: () => of("` "),
  "open angles": () => of("<http://"),
  "an address ending in dots": () => of(".", "http://e.example/", "x"),
  "an address ending in brackets": () => of(")", "http://e.example/"),
  "a table of pipes": () => of("|", "|a|\n|-|\n"),
  "a table rule of spaces": () => of(" ", "|a|\n|", "x"),
  "a list mark and a gap": () => of(" ", "- a\n-", "x"),
  "a gap before a word": () => of(" ", "", "x"),
  "a quote and a gap": () => of(" ", ">", "x"),
  "a fence and a gap": () => of(" ", "```", "x"),
  "none and a gap": () => of(" ", "## Questions for you\n\nnone", "x"),
  "direction marks": () => of("\u202e"),
};
