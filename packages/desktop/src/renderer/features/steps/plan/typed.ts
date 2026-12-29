/**
 * What words in the field ask of the parts, where the whole of them is one of the menu's actions in
 * plain English. Anything else, and anything that could be meant two ways, stays a note.
 */

export type Asked =
  | { what: "move"; from: number; to: number; says: string }
  | { what: "add"; before: number; says: string }
  | { what: "remove"; from: number; says: string }
  | { what: "length"; from: number; seconds: number; says: string };

export interface Parts {
  /** The parts in their order now. */
  parts: readonly { title: string; seconds: number }[];
  /** The one he is on, which "this" and "it" mean. */
  at: number | undefined;
  /** One press of longer or shorter, and the most parts there can be. */
  step: number;
  most: number;
}

const THIS = /^(?:this|it|this part|this one)$/;
const NUMBER = /^(?:part )?(\d{1,2})$/;
const bare = (words: string) => words.replace(/^the /, "");

/** The part that `words` name, by its place; none where that is not one part and no other. */
function named(words: string, { parts, at }: Parts): number | undefined {
  if (THIS.test(words)) return at;
  const number = NUMBER.exec(words)?.[1];
  if (number) return parts[Number(number) - 1] ? Number(number) - 1 : undefined;
  const found = parts.flatMap(({ title }, i) =>
    bare(title.toLowerCase()) === bare(words) ? [i] : [],
  );
  return found.length === 1 ? found[0] : undefined;
}

export function typed(text: string, of: Parts): Asked | undefined {
  const said = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!]$/, "")
    .replace(/^please,? |,? please$/g, "");
  return moved(said, of) ?? added(said, of) ?? removed(said, of) ?? lasting(said, of);
}

function moved(said: string, of: Parts): Asked | undefined {
  const title = (i: number) => of.parts[i]?.title;
  const to = (from: number, to: number, where: string): Asked | undefined =>
    to === from || to < 0 || to >= of.parts.length
      ? undefined
      : { what: "move", from, to, says: `Move ${title(from)} ${where}` };

  const beside = /^(?:move|put) (.+?) (after|before) (.+)$/.exec(said);
  if (beside) {
    const [, one = "", side, other = ""] = beside;
    const from = named(one, of);
    const by = named(other, of);
    if (from === undefined || by === undefined || from === by) return undefined;
    const place = side === "after" ? (from < by ? by : by + 1) : from < by ? by - 1 : by;
    return to(from, place, `${side} ${by + 1}`);
  }
  const end = /^(?:move|put) (.+?) (?:to the (start|beginning|front|end)|(first|last))$/.exec(said);
  if (end) {
    const from = named(end[1] ?? "", of);
    if (from === undefined) return undefined;
    const last = end[2] === "end" || end[3] === "last";
    return to(from, last ? of.parts.length - 1 : 0, `to the ${last ? "end" : "start"}`);
  }
  const step = /^(?:move|put) (.+?) (earlier|later)$/.exec(said);
  if (step) {
    const from = named(step[1] ?? "", of);
    if (from === undefined) return undefined;
    return to(from, from + (step[2] === "later" ? 1 : -1), step[2] ?? "");
  }
  const place = /^(?:move|put) (.+?) to (?:place |position |number )?(\d{1,2})$/.exec(said);
  const from = place && named(place[1] ?? "", of);
  if (typeof from !== "number") return undefined;
  return to(from, Number(place?.[2]) - 1, `to place ${place?.[2]}`);
}

function added(said: string, of: Parts): Asked | undefined {
  const found = /^(?:add|insert) (?:a |a new )?part(?: (after|before) (.+))?$/.exec(said);
  if (!found || of.parts.length >= of.most) return undefined;
  const [, side = "after", words = "this"] = found;
  const by = named(words, of);
  if (by === undefined) return undefined;
  return {
    what: "add",
    before: side === "after" ? by + 1 : by,
    says: `Add a part ${side} ${by + 1}`,
  };
}

function removed(said: string, of: Parts): Asked | undefined {
  const found = /^(?:(?:remove|delete|take out) (.+)|take (.+) out)$/.exec(said);
  const from = found && named(found[1] ?? found[2] ?? "", of);
  if (typeof from !== "number" || of.parts.length <= 1) return undefined;
  return { what: "remove", from, says: `Remove ${of.parts[from]?.title}` };
}

function lasting(said: string, of: Parts): Asked | undefined {
  const exact =
    /^(?:make|set) (.+?) (?:to )?(\d{1,3}(?:\.\d)?) ?(?:s|sec|secs|seconds?)(?: long)?$/.exec(said);
  const more = /^make (.+?) (longer|shorter)$/.exec(said);
  const found = exact ?? more;
  const from = found && named(found[1] ?? "", of);
  const now = typeof from === "number" ? of.parts[from] : undefined;
  if (typeof from !== "number" || !now) return undefined;
  const seconds = exact
    ? Number(exact[2])
    : now.seconds + (more?.[2] === "longer" ? of.step : -of.step);
  if (seconds <= 0 || seconds > 600 || seconds === now.seconds) return undefined;
  const length = `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  return { what: "length", from, seconds, says: `Make ${now.title} ${length}` };
}
