/** One change of the page of a step that is being made, played from what was to what is now. */
import * as acts from "./acts.ts";
import type { Album } from "./album.ts";
import { giftOf, type Hands, nameOf } from "./hands.ts";

/** The longest that a change without a brush takes. */
export const CHANGE_MS = 1_000;

/** Those who stand on it, by their key. */
export const itemsIn = (stage: HTMLElement | null) =>
  [...(stage?.querySelectorAll<HTMLElement>("ul:not(.crew-gone) > li") ?? [])].map(
    (item) => [item.dataset.key ?? "", item] as const,
  );

export interface Change {
  was: Hands;
  seats: Map<string, acts.Seat>;
  /** How the list was laid out, for those who leave it. */
  list: { style: string; hands: string | undefined; many: string | undefined };
  /** What has a later time than this is new. */
  known: number;
  /** The pictures that were handed over, and not seen so yet. */
  gifts: ReadonlySet<string>;
}

/** Plays what is different now, and says how long that takes. */
export function play(
  stage: HTMLElement,
  { was, seats, list, known, gifts }: Change,
  now: Hands,
  album: Album,
): { hold: number; end(): void } {
  const before = new Map(was.places.map((one) => [one.key, one]));
  const items = new Map(itemsIn(stage));
  const inHands = (of: Hands) =>
    new Map(of.places.flatMap(({ key, picture }) => (picture ? [[nameOf(picture), key]] : [])));
  const [had, has] = [inHands(was), inHands(now)];
  let hold = CHANGE_MS;
  const ends: (() => void)[] = [];
  /** Two who saved in the same moment do not move as one. */
  let apart = 0;
  /** The one place that all others look at. */
  let looked: string | undefined;

  // Whoever goes does so where he stood.
  for (const [key, { item, figure, words, shot }] of seats) {
    if (items.has(key)) continue;
    const ghost = document.createElement("ul");
    ghost.className = "crew-gone";
    ghost.setAttribute("aria-hidden", "true");
    ghost.style.cssText = list.style;
    if (list.hands !== undefined) ghost.dataset.hands = list.hands;
    if (list.many !== undefined) ghost.dataset.n = list.many;
    ghost.append(item);
    stage.append(ghost);
    const at = figure ?? shot ?? words;
    const lies = (acts.figureIn(item) ?? acts.shotIn(item))?.getBoundingClientRect();
    if (at && lies) {
      ghost.style.left = `${at.x - lies.x}px`;
      ghost.style.top = `${at.y - lies.y}px`;
    }
    const time = { duration: 260, easing: "ease-in", fill: "forwards" } as const;
    ghost
      .animate([{ opacity: 1 }, { opacity: 0 }], time)
      .finished.catch(() => {})
      .finally(() => ghost.remove());
  }

  const stays = now.places.some(({ key }) => before.has(key));
  let come = 0;
  for (const place of now.places) {
    const item = items.get(place.key);
    if (!item) continue;
    const old = before.get(place.key);
    const seat = seats.get(place.key);
    const spot = acts.shotIn(item);
    const shot = place.picture && album.get(place.picture);
    // It comes out of the hands of who gave it, also where another one of his was seen there.
    const gift = giftOf(place);
    const giver =
      (place.picture && had.get(nameOf(place.picture))) ??
      (gift !== undefined && gifts.has(gift) ? place.picture?.handed?.from : undefined);
    const given = giver !== undefined && giver !== place.key ? seats.get(giver)?.shot : undefined;
    if (seat) acts.goes(acts.seatOf(item), seat, given);
    else acts.comes(item, place.who, (stays ? 240 : 60) + 180 * come++);
    if (spot && shot && place.picture) {
      const same = old?.picture && nameOf(old.picture) === nameOf(place.picture);
      const saved = Date.parse(place.picture.at) > known;
      const under = old?.picture && album.get(old.picture);
      if (given) {
        acts.lay(spot, shot);
        acts.isGiven(item, given);
        looked = place.key;
      } else if (same || (!seat && !saved)) acts.lay(spot, shot);
      else if (!saved || !old) acts.appears(spot, shot, stays ? 460 : 120);
      else {
        looked = place.key;
        // Taken along, for the one before to lie under the new one.
        if (under && under.element.parentElement !== spot) acts.lay(spot, under);
        if (place.who === "art" && under && acts.isPainted(under, shot)) {
          ends.push(acts.paints(item, spot, [under, shot], apart));
          hold = Math.max(hold, acts.PAINT_MS + apart);
        } else if (place.who === "animator" && under) acts.jumps(item, spot, shot, apart);
        else {
          acts.appears(spot, shot, (under ? 260 : 320) + apart);
          acts.shows(item, apart);
        }
        apart += 620;
      }
    }
    if (place.says !== undefined && place.says !== old?.says) {
      acts.finds(item);
      hold = Math.max(hold, 3_200);
      looked = place.key;
    }
    // He has begun, and there is nothing of it to see yet.
    if (!old && place.who && place.works && has.size === 0) {
      acts.begins(item, place.who, 1_100);
      hold = Math.max(hold, 7_000);
    }
  }
  const at = looked === undefined ? undefined : items.get(looked)?.getBoundingClientRect();
  for (const place of now.places) {
    const item = items.get(place.key);
    if (!at || !item || place.key === looked || !place.who || !before.has(place.key)) continue;
    if (!place.works) continue;
    const own = item.getBoundingClientRect();
    acts.looks(item, Math.sign(at.x + at.width / 2 - own.x - own.width / 2), 220);
  }
  return {
    hold,
    end() {
      for (const one of ends) one();
    },
  };
}
