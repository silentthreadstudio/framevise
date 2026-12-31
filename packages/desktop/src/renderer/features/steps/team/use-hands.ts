/**
 * Lets the page of a step that is being made change with what the engine tells: one change after the
 * other, with a rest between them, each picture loaded before it is seen. The page he opens, and the
 * one he comes back to from another window, stand as things are now: only what happens before his
 * eyes moves.
 */
import type { RoomFilmResponse, RoomWorkPicture } from "@framevise/spec";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { still } from "../../../shared/ui/move.ts";
import * as acts from "./acts.ts";
import { Album } from "./album.ts";
import { giftOf, type Hands, handsOf, type Place, shapeOf } from "./hands.ts";
import type { Small } from "./moves.ts";
import { CHANGE_MS, type Change, itemsIn, play } from "./play.ts";
import type { Worker } from "./team.ts";

/** So long nothing else changes once a change is done: many pictures in a row are one of them. */
const REST_MS = 7_000;
/** The next small thing of somebody comes after so long and up to so much longer. */
const SMALL_MS = [2_600, 4_200] as const;
/** Two do not move at once: whoever finds another one moving waits so long, or up to twice that. */
const AGAIN_MS = 700;

/** Most often he looks at his picture or blinks; a stroke comes less often. */
function smallThing(): Small {
  const k = Math.random();
  return k < 0.4 ? "look" : k < 0.7 ? "blink" : "stroke";
}

/** What went out of their hands is kept so long: it may still lie under the brush. */
const KEPT_MS = 6_000;

/** A picture that was handed over longer ago than this is simply there. */
const GIFT_MS = 90_000;

const picturesOf = ({ places }: Hands) =>
  places.flatMap(({ picture }) => (picture ? [picture] : []));

const hears = (tell: () => void) => {
  document.addEventListener("visibilitychange", tell);
  return () => document.removeEventListener("visibilitychange", tell);
};
const isSeen = () => !document.hidden;

/** Whether the window is seen at all. */
export const useAwake = () => useSyncExternalStore(hears, isSeen, () => true);

/** The last time at which anything happened, of all that was told. */
const lastOf = ({
  pictures = [],
  found,
}: Pick<NonNullable<RoomFilmResponse["work"]>, "pictures" | "found">) =>
  Math.max(
    0,
    ...pictures.flatMap(({ at, handed }) => [Date.parse(at), Date.parse(handed?.at ?? at)]),
    Date.parse(found?.at ?? "1970-01-01T00:00:00Z"),
  );

export function useHands(
  detail: RoomFilmResponse,
  crew: { all: readonly Worker[]; still: boolean },
  now: number,
  urlOf: (path: string, at: string) => string,
): { hands: Hands; stage: RefObject<HTMLDivElement | null> } {
  const stage = useRef<HTMLDivElement>(null);
  const awake = useAwake();
  const url = useRef(urlOf);
  url.current = urlOf;
  const [late, came] = useReducer((n: number) => n + 1, 0);
  const [album] = useState(() => new Album(({ path, at }) => url.current(path, at), came));
  const asked = { workers: crew.all, still: crew.still };
  const [seen, setSeen] = useState(() => handsOf(detail, asked, now));
  const want = handsOf(detail, asked, now, seen.places);
  const [shape, stands] = [shapeOf(want), shapeOf(seen)];
  const known = useRef<number>(undefined);
  known.current ??= lastOf(detail.work ?? {});
  /** Until then nothing changes. */
  const free = useRef(0);
  /** He did not see what was before: it is as it is now, without a movement. */
  const away = useRef(true);
  const change = useRef<Change>(undefined);
  const waiting = useRef<RoomWorkPicture[]>([]);
  /** Every handing over that was seen: none is played twice. */
  const given = useRef(new Set<string>());
  waiting.current = picturesOf(want);
  const ends = useRef<() => void>(() => {});

  const apply = useRef(() => {});
  apply.current = () => {
    const ready = want.places.flatMap((place): Place[] => {
      if (!place.picture || album.has(place.picture)) return [place];
      // What cannot be shown is not there: the one before stays, else his hands are empty.
      const { picture: _, ...rest } = place;
      const old = seen.places.find(({ key }) => key === place.key)?.picture;
      if (old && album.has(old)) return [{ ...rest, picture: old }];
      return place.works || place.says ? [rest] : [];
    });
    const next = { ...want, places: ready };
    const before = known.current ?? 0;
    known.current = Math.max(before, lastOf(detail.work ?? {}));
    for (const place of seen.places) given.current.add(giftOf(place) ?? "");
    const gifts = ready.flatMap((place) => {
      const [gift, at] = [giftOf(place), place.picture?.handed?.at];
      const late = !gift || !at || now - Date.parse(at) > GIFT_MS || given.current.has(gift);
      return late ? [] : [gift];
    });
    const moves = !away.current && !still();
    away.current = false;
    if (shapeOf(next) === stands) return;
    const list = stage.current?.querySelector<HTMLElement>("ul:not(.crew-gone)");
    ends.current();
    change.current =
      !moves || !list
        ? undefined
        : {
            was: seen,
            seats: new Map(itemsIn(stage.current).map(([key, item]) => [key, acts.seatOf(item)])),
            list: { style: list.style.cssText, hands: list.dataset.hands, many: list.dataset.n },
            known: before,
            gifts: new Set(gifts),
          };
    free.current = performance.now() + CHANGE_MS + REST_MS;
    setSeen(next);
  };

  // `shape` and `stands` are what `want` and `seen` come down to; `late` is one that loads after all.
  // biome-ignore lint/correctness/useExhaustiveDependencies: said by those
  useEffect(() => {
    if (!awake) {
      away.current = true;
      ends.current();
      return;
    }
    let off = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void Promise.all(picturesOf(want).map((one) => album.load(one))).then((there) => {
      if (off) return;
      // The first ones have their place, and come into it softly.
      for (const [key, item] of itemsIn(stage.current)) {
        const picture = seen.places.find((one) => one.key === key)?.picture;
        const place = acts.shotIn(item);
        const shot = picture && album.get(picture);
        if (!place || !shot?.there || place.childElementCount > 0) continue;
        if (still()) acts.lay(place, shot);
        else acts.appears(place, shot);
      }
      if (shape === stands && there.every(Boolean)) {
        away.current = false;
        return;
      }
      const wait = away.current ? 0 : Math.max(0, free.current - performance.now());
      timer = setTimeout(() => apply.current(), wait);
    });
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [shape, stands, awake, late, album]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each change
  useLayoutEffect(() => {
    const { current: made } = change;
    change.current = undefined;
    if (made && stage.current) {
      const { hold, end } = play(stage.current, made, seen, album);
      ends.current = end;
      free.current = performance.now() + hold + REST_MS;
    } else {
      for (const [key, item] of itemsIn(stage.current)) {
        const picture = seen.places.find((one) => one.key === key)?.picture;
        const shot = picture && album.get(picture);
        const place = acts.shotIn(item);
        if (place && shot?.there) acts.lay(place, shot);
      }
    }
    const timer = setTimeout(() => album.keep([...picturesOf(seen), ...waiting.current]), KEPT_MS);
    return () => clearTimeout(timer);
  }, [seen]);

  // A clip plays in the hands of somebody at work, and stands in all others.
  const works = !crew.still;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `late` is one that loads after all
  useEffect(() => {
    const moves = awake && !still();
    const watched = new Set(
      detail.work?.helpers.flatMap(({ id, state }) => (state === "working" ? [id] : [])),
    );
    for (const { picture, works: at } of seen.places) {
      const shot = picture && album.get(picture);
      if (!shot) continue;
      if (!moves) shot.halt();
      else shot.play(works && (at || watched.has(picture.handed?.to ?? "")));
    }
  }, [seen, awake, late, works, detail, album]);

  useEffect(() => () => album.keep([]), [album]);
  useEffect(() => () => ends.current(), []);

  // Whoever is at work does a small thing now and then, each at his own times.
  const busy = seen.places.flatMap(({ key, who, works }) => (who && works ? [key] : [])).join("\n");
  useEffect(() => {
    if (!awake || !busy) return;
    const timers = busy.split("\n").map((key, i) => {
      const own = { timer: undefined as ReturnType<typeof setTimeout> | undefined };
      const after = (ms: number) => {
        own.timer = setTimeout(() => {
          const all = itemsIn(stage.current);
          const item = all.find(([one]) => one === key)?.[1];
          const beside = all.map(([, one]) => one);
          const waits = item && !still() && !acts.lives(item, beside, smallThing());
          after(waits ? AGAIN_MS * (1 + Math.random()) : SMALL_MS[0] + Math.random() * SMALL_MS[1]);
        }, ms);
      };
      after(SMALL_MS[0] * (0.5 + i * 0.6) + Math.random() * AGAIN_MS);
      return own;
    });
    return () => {
      for (const { timer } of timers) clearTimeout(timer);
    };
  }, [awake, busy]);

  return { hands: seen, stage };
}
