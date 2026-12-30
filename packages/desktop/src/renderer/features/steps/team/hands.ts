/**
 * Who stands on the page of a step that is being made, and which picture of the film is in whose
 * hands: read from what the engine tells, nothing added. What changed since the last look is what
 * moves (use-hands.ts); a page that is opened moves nothing.
 */
import type { RoomFilmResponse, RoomHelper, RoomWorkPicture } from "@framevise/spec";
import { type Member, memberOf, SHOWN, TEAM, type Worker } from "./team.ts";

/** So many pictures are seen at once. */
export const PICTURES = 2;

/** What a viewer found is there to be read at least so long, and until somebody saved a new picture. */
const READ_MS = 30_000;
/** A picture gives its place to one of somebody else once nothing was saved over it for so long. */
const OLD_MS = 90_000;
/** Between two helpers the Director is at work for a moment: he comes once it is more than that. */
const BETWEEN_MS = 30_000;

/** One place on the page: somebody, a picture, or somebody with a picture. */
export interface Place {
  /** The helper's id, so that he keeps his place when he is called again. */
  key: string;
  who?: Member;
  name?: string;
  task?: string | undefined;
  since?: string | undefined;
  /** At work now: blue. Whoever only stands by what he made is at rest. */
  works: boolean;
  picture?: RoomWorkPicture;
  /** What he found, in his own words. */
  says?: string | undefined;
}

export interface Hands {
  places: readonly Place[];
  /** At work, with no place on the page. */
  more: number;
}

/** One picture of one moment: the same file saved again is another one. */
export const nameOf = ({ path, at }: Pick<RoomWorkPicture, "path" | "at">) => `${path} ${at}`;

/** Which handing over brought him what he holds; none where it is his own. */
export const giftOf = ({ key, picture }: Place): string | undefined =>
  picture?.handed?.to === key ? `${nameOf(picture)} ${picture.handed.at}` : undefined;

const time = (at: string | undefined) => (at === undefined ? 0 : Date.parse(at));
const isViewer = (one: RoomHelper | undefined) => one && memberOf(one.agent).id === "viewer";

interface Held {
  picture: RoomWorkPicture;
  /** Whose it is; none where nothing says it. */
  by?: RoomHelper | undefined;
  /** When it came into his hands. */
  at: number;
}

/**
 * Whose hands it is in. A viewer watches it beside the one who shows it to him: it does not become
 * his.
 */
function held(picture: RoomWorkPicture, helpers: ReadonlyMap<string, RoomHelper>): Held {
  const { by, handed, at } = picture;
  const maker = by === undefined ? undefined : helpers.get(by);
  const to = handed && helpers.get(handed.to);
  if (handed && to && !isViewer(to)) {
    return { picture, by: to, at: Math.max(time(at), time(handed.at)) };
  }
  const from = handed && helpers.get(handed.from);
  return { picture, by: from && !isViewer(from) ? from : maker, at: time(at) };
}

const FOUND = "Found something";
/** Of a viewer whose name nobody told. */
const WATCHES = TEAM.find(({ id }) => id === "viewer")?.does;

/**
 * Those who were there keep their order, and whoever comes stands after them: first who brings a
 * picture. Viewers stand last, beside what they watch.
 */
function inOrder(places: Place[], before: readonly Place[]): Place[] {
  const was = new Map(before.map(({ key }, i) => [key, i]));
  const at = (one: Place) =>
    (one.who === "viewer" ? 1_000 : 0) +
    (was.get(one.key) ?? before.length + (one.picture ? 0 : 0.5));
  return places.toSorted((a, b) => at(a) - at(b));
}

/**
 * At most three places, two of them with a picture. `workers` are those at work, or the one who
 * stands there while nobody is known to be (`still`).
 */
export function handsOf(
  { work }: Pick<RoomFilmResponse, "work">,
  { workers, still }: { workers: readonly Worker[]; still: boolean },
  now: number,
  before: readonly Place[] = [],
): Hands {
  const helpers = new Map(work?.helpers.map((one) => [one.id, one]));
  const newest = new Map<string, Held>();
  for (const picture of work?.pictures ?? []) {
    const one = held(picture, helpers);
    const key = one.by?.id ?? "";
    const had = newest.get(key);
    // Of what is as new, the first in the list was saved last.
    if (!had || one.at > had.at) newest.set(key, one);
  }
  const working = new Set(still ? [] : workers.map(({ key }) => key));
  const seen = new Set(before.flatMap(({ key, picture }) => (picture ? [key] : [])));
  const keyOf = ({ by, picture }: Held) => by?.id ?? `of ${picture.path}`;
  const stays = (one: Held) =>
    seen.has(keyOf(one)) && working.has(keyOf(one)) && now - one.at < OLD_MS;
  const rank = (one: Held) => (stays(one) ? 0 : working.has(keyOf(one)) ? 1 : one.by ? 2 : 3);
  const pictures = [...newest.values()]
    .toSorted((a, b) => rank(a) - rank(b) || b.at - a.at)
    .slice(0, PICTURES);
  const inHand = new Map(pictures.map((one) => [keyOf(one), one]));

  const places: (Place & { rank: number })[] = [];
  const { found } = work ?? {};
  const last = Math.max(0, ...(work?.pictures ?? []).map(({ at }) => time(at)));
  if (found && (time(found.at) > last || now - time(found.at) < READ_MS)) {
    const one = found.by === undefined ? undefined : helpers.get(found.by);
    const { words } = found;
    places.push({
      ...{ key: one?.id ?? "viewer", who: "viewer", name: "Viewer", rank: 0 },
      ...{ task: words ? FOUND : (one?.task ?? WATCHES), since: undefined },
      ...{ works: one?.state === "working" && !still, says: words ?? FOUND },
    });
  }
  const there = new Set(places.map(({ key }) => key));
  const back = Math.max(0, ...[...helpers.values()].map(({ until }) => time(until)));
  for (const { key, who, name, task, since } of workers) {
    if (there.has(key)) continue;
    const mine = inHand.get(key);
    // The Director takes the word between two of his helpers, and does not run in and out for it.
    if (!helpers.has(key) && !still && inHand.size > 0 && now - back < BETWEEN_MS) continue;
    there.add(key);
    const place = { key, who, name, task, since, works: !still };
    places.push({ ...place, rank: mine ? 1 : 2, ...(mine ? { picture: mine.picture } : {}) });
  }
  for (const [i, one] of pictures.entries()) {
    const key = keyOf(one);
    if (there.has(key)) continue;
    const { by, picture } = one;
    // One of them is always seen, also where three others have nothing to show.
    const place = { key, works: false, picture, rank: i === 0 ? 1 : 3 };
    const maker = by && memberOf(by.agent);
    const task = picture.by === by?.id ? "Made this" : "Worked on this";
    places.push(maker ? { ...place, who: maker.id, name: maker.name, task } : place);
  }
  const was = new Set(before.map(({ key }) => key));
  const shown = places
    .toSorted((a, b) => a.rank - b.rank || Number(was.has(b.key)) - Number(was.has(a.key)))
    .slice(0, SHOWN);
  const has = new Set(shown.map(({ key }) => key));
  return {
    places: inOrder(
      shown.map(({ rank: _, ...place }) => place),
      before,
    ),
    more: [...working].filter((key) => helpers.has(key) && !has.has(key)).length,
  };
}

/** What of it can be seen to change: words and minutes change where they stand. */
export const shapeOf = ({ places }: Hands) =>
  places
    .map(({ key, works, picture, says }) =>
      [key, works ? "works" : "rests", picture && nameOf(picture), says].join("|"),
    )
    .join("\n");

/** What there is to see of the film, and what was found, for who does not see it. */
export function saidOf({ places }: Hands): string[] {
  const names = places.flatMap(({ picture, name }) => (picture ? [name ?? "team"] : []));
  const [one, other] = names;
  const whose = one === other ? `each ${one}` : names.map((name) => `the ${name}`).join(" and of ");
  const what = names.length > 1 ? "the newest pictures" : "the newest picture";
  return [
    ...(names.length > 0 ? [`You see ${what} of ${whose}, not finished yet.`] : []),
    ...places.flatMap(({ says }) =>
      says === undefined
        ? []
        : [says === FOUND ? "A viewer found something." : `A viewer says: ${says}`],
    ),
  ];
}

/**
 * How alike two pictures are drawn, from 0 to 1, whatever their colours: `a` and `b` are the light of
 * the same small raster. Only what shows the same frame is painted over.
 */
export function likeness(a: ArrayLike<number>, b: ArrayLike<number>, wide: number): number {
  const edges = (of: ArrayLike<number>) => {
    const out: number[] = [];
    for (let i = 0; i + wide < of.length; i++) {
      if (i % wide === wide - 1) continue;
      const here = of[i] ?? 0;
      out.push(Math.abs((of[i + 1] ?? 0) - here), Math.abs((of[i + wide] ?? 0) - here));
    }
    // A strong edge in one and a weak one in the other are the same edge.
    const mean = out.reduce((sum, x) => sum + x, 0) / Math.max(1, out.length);
    return out.map((x) => x / (x + mean + 1));
  };
  const [x, y] = [edges(a), edges(b)];
  const mid = (of: number[]) => of.reduce((sum, v) => sum + v, 0) / Math.max(1, of.length);
  const [mx, my] = [mid(x), mid(y)];
  let [both, xx, yy] = [0, 0, 0];
  x.forEach((v, i) => {
    const [dx, dy] = [v - mx, (y[i] ?? 0) - my];
    both += dx * dy;
    xx += dx * dx;
    yy += dy * dy;
  });
  return xx * yy === 0 ? 0 : Math.max(0, both / Math.sqrt(xx * yy));
}
