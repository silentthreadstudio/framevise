/**
 * The film as sketches in their order, all of them in view. A press chooses one; it is moved by hand
 * or with the keys, taken out, and another is put between two.
 */
import {
  type MomentChange,
  type MomentPut,
  momentChanges,
  putMoment,
  type SheetMoment,
  stamp,
} from "@framevise/spec";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { count } from "../../../shared/review/model.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { lay, type Place } from "./lay.ts";
import { type Tile, tilesOf, undo } from "./order.ts";
import { useSize } from "./use-size.ts";

export const GAP = 12;
/** So far a press is a press, and no move. */
const STILL = 6;
/** Narrower than this, a moment says its name alone. */
const NARROW = 150;

/** The most lines that say what one sees where the sketch is still to come. */
const LINES = 3;
/** How many of them stand between its sign and its name, which may take two lines itself. */
export function linesIn(place: Place, title: string, big: boolean, signed: boolean): number {
  const letter = big ? 10 : 8;
  const wraps = (title.length + 6) * letter > place.w - 30;
  const name = (big ? 46 : 32) + (wraps ? (big ? 24 : 18) : 0);
  const room = place.h - (signed ? 42 : 12) - name - 8;
  return Math.max(0, Math.min(LINES, Math.floor(room / 20.25)));
}

export const short = (seconds: number) => `${Math.round(seconds * 10) / 10} s`;

export function Board(props: {
  moments: readonly SheetMoment[];
  order: readonly MomentPut[];
  ratio: number;
  /** The address of a sketch; none until it is there. */
  picture(file: string): string | undefined;
  chosen: string | undefined;
  /** How many notes of his wait on each moment. */
  notes(of: number): number;
  /** What stands where a sketch is not drawn yet. */
  drawing: boolean;
  onChoose(tile: Tile): void;
  /** Absent where the order is not his to change. */
  onOrder?: ((order: MomentPut[]) => void) | undefined;
  /** What it would be if he let go now. */
  onTry(order: MomentPut[] | undefined): void;
  /** Absent where there is room for no more. */
  onAdd?: ((before: number) => void) | undefined;
}) {
  const { moments, order, ratio, picture, chosen, notes, drawing } = props;
  const { onChoose, onOrder, onTry, onAdd } = props;
  const [room, box] = useSize<HTMLUListElement>();
  const [told, setTold] = useState("");
  const [held, setHeld] = useState<{ key: string; x: number; y: number }>();
  const [focused, setFocused] = useState<string>();
  const drag = useRef<{
    key: string;
    from: number;
    start: { x: number; y: number };
    /** Where in the sketch his hand is. */
    grip: { x: number; y: number };
    base: readonly MomentPut[];
    over: string | undefined;
    to: number;
    on: boolean;
  }>(undefined);
  /** A press that ended a move chooses nothing. */
  const moved = useRef(false);

  const tiles = useMemo(() => tilesOf(moments, order), [moments, order]);
  const changes = useMemo(() => momentChanges(moments, order), [moments, order]);
  const big = tiles.findIndex(({ now, at }) => now.moment?.big && at !== undefined);
  const places = useMemo(
    () => lay(tiles.length, big < 0 ? undefined : big, { ...room, ratio, gap: GAP }),
    [tiles.length, big, room, ratio],
  );
  const kept = tiles.filter(({ at }) => at !== undefined);
  const stop = [focused, chosen].find((key) => kept.some((t) => t.key === key)) ?? kept[0]?.key;

  const tell = (tile: Tile, to: number, next: readonly MomentPut[]) => {
    const now = tilesOf(moments, next).find(({ key }) => key === tile.key)?.now;
    setTold(`${tile.now.title}, now ${to + 1} of ${next.length}, at ${stamp(now?.at ?? 0)}`);
  };
  const focus = (key: string | undefined) => {
    if (key === undefined) return;
    requestAnimationFrame(() =>
      box.current?.querySelector<HTMLElement>(`[data-key="${key}"] > .moment-key`)?.focus(),
    );
  };
  const move = (tile: Tile, by: number) => {
    const to = (tile.at ?? 0) + by;
    if (!onOrder || tile.at === undefined || to < 0 || to >= order.length) return;
    const next = putMoment(order, tile.at, to);
    onOrder(next);
    tell(tile, to, next);
    focus(tile.key);
  };
  const remove = (tile: Tile) => {
    if (!onOrder || tile.at === undefined || order.length <= 1) return;
    onOrder(order.filter((_, i) => i !== tile.at));
    setTold(`${tile.now.title} is taken out`);
    focus(kept[tile.at + 1]?.key ?? kept[tile.at - 1]?.key);
  };
  const back = (change: Pick<MomentChange, "what" | "of">, tile: Tile) => {
    onOrder?.(undo(order, change));
    focus(tile.at === undefined || change.what !== "added" ? tile.key : kept[0]?.key);
  };

  const steer = (tile: Tile) => (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || tile.at === undefined) return;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by !== undefined) {
      event.preventDefault();
      if (event.shiftKey) move(tile, by);
      else focus(kept[tile.at + by]?.key);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const own = places[tiles.indexOf(tile)];
      focus(own && next(own, event.key === "ArrowUp" ? -1 : 1));
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove(tile);
    } else if (event.key === "+" && onAdd) {
      event.preventDefault();
      onAdd(tile.at + 1);
    }
  };
  /** The one over or under `own`. */
  const next = (own: Place, way: number): string | undefined => {
    const middle = (p: Place) => p.x + p.w / 2;
    const others = tiles.flatMap(({ key, at }, i) => {
      const place = places[i];
      const off = place && (place.y + place.h - own.y - own.h) * way;
      return place && at !== undefined && off !== undefined && off > 4 ? [{ key, place, off }] : [];
    });
    const near = Math.min(...others.map(({ off }) => off));
    return others
      .filter(({ off }) => off < near + 4)
      .sort(
        (a, b) => Math.abs(middle(a.place) - middle(own)) - Math.abs(middle(b.place) - middle(own)),
      )[0]?.key;
  };

  const inBox = (event: PointerEvent) => {
    const { left = 0, top = 0 } = box.current?.getBoundingClientRect() ?? {};
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const take = (tile: Tile, place: Place) => (event: PointerEvent<HTMLElement>) => {
    moved.current = false;
    if (!onOrder || tile.at === undefined || event.button !== 0) return;
    const start = inBox(event);
    drag.current = {
      ...{
        key: tile.key,
        from: tile.at,
        to: tile.at,
        start,
        base: order,
        over: undefined,
        on: false,
      },
      grip: { x: (start.x - place.x) / place.w, y: (start.y - place.y) / place.h },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const carry = (event: PointerEvent) => {
    const one = drag.current;
    if (!one) return;
    const { x, y } = inBox(event);
    if (!one.on && Math.hypot(x - one.start.x, y - one.start.y) < STILL) return;
    one.on = true;
    const own = places[tiles.findIndex(({ key }) => key === one.key)];
    if (!own) return;
    setHeld({ key: one.key, x: x - one.grip.x * own.w, y: y - one.grip.y * own.h });
    const under = tiles.find((tile, i) => {
      const p = places[i];
      return (
        p &&
        tile.key !== one.key &&
        tile.at !== undefined &&
        x > p.x &&
        x < p.x + p.w &&
        y > p.y &&
        y < p.y + p.h
      );
    });
    // The one that just made room may still lie under his hand.
    if (under?.key === one.over) return;
    one.over = under?.key;
    if (under?.at === undefined) return;
    one.to = under.at;
    onTry(putMoment(one.base, one.from, one.to));
  };
  const drop = (letGo: boolean) => () => {
    const one = drag.current;
    drag.current = undefined;
    if (!one?.on) return;
    moved.current = true;
    setHeld(undefined);
    onTry(undefined);
    if (!letGo || one.to === one.from) return;
    const next = putMoment(one.base, one.from, one.to);
    onOrder?.(next);
    const tile = tiles.find(({ key }) => key === one.key);
    if (tile) tell(tile, one.to, next);
  };

  return (
    <div className="board" data-held={held ? "" : undefined}>
      <span id="board-keys" className="sr-only">
        Return chooses it. The arrow keys go to the others
        {onOrder
          ? "; with Shift they move this one. Delete takes it out, plus adds one after it."
          : "."}
      </span>
      <ul ref={box} aria-label="The moments, from the first to the last">
        {tiles.map((tile, i) => {
          const place = places[i];
          if (!place) return null;
          const { key, at, of, now } = tile;
          const { title, seconds, see, moment, was } = now;
          const at_ = held?.key === key ? { ...place, x: held.x, y: held.y } : place;
          const style = { left: at_.x, top: at_.y, width: at_.w, height: at_.h };
          const narrow = place.w < NARROW;
          if (at === undefined) {
            return (
              <li key={key} className="moment" data-gone="" style={style}>
                <b>Removed</b>
                <span>{title}</span>
                {onOrder && (
                  <button
                    type="button"
                    aria-label={`Undo: put ${title} back`}
                    onClick={() => back({ what: "removed", of: of ?? 0 }, tile)}
                  >
                    Undo
                  </button>
                )}
              </li>
            );
          }
          const own = changes.filter((c) =>
            of === undefined
              ? c.what === "added" && c.of === at + 1
              : c.what !== "added" && c.of === of,
          );
          const url = moment && picture(moment.file);
          const said = of === undefined ? 0 : notes(of);
          const words = own.map(({ what }) =>
            what === "seconds"
              ? seconds > (was?.seconds ?? 0)
                ? "Longer"
                : "Shorter"
              : what === "added"
                ? "New"
                : "Moved",
          );
          const tagged = moment?.big && place.w > 190 && own.length === 0 && said === 0;
          const signed = tagged || own.length > 0 || said > 0;
          const lines = narrow ? 0 : linesIn(place, title, Boolean(moment?.big), signed);
          return (
            <li
              key={key}
              className="moment"
              data-key={key}
              data-big={moment?.big ? "" : undefined}
              data-narrow={narrow ? "" : undefined}
              data-first={place.x < GAP ? "" : undefined}
              data-chosen={chosen === key ? "" : undefined}
              data-changed={own.length > 0 ? "" : undefined}
              data-held={held?.key === key ? "" : undefined}
              style={style}
            >
              <button
                type="button"
                className="bare moment-key"
                aria-pressed={chosen === key}
                aria-describedby="board-keys"
                aria-label={[
                  `${at + 1}, ${title}`,
                  `at ${stamp(now.at)}`,
                  short(seconds).replace("s", seconds === 1 ? "second" : "seconds"),
                  ...(moment?.big ? ["the big moment"] : []),
                  ...words.map((word) => word.toLowerCase()),
                  ...(said > 0 ? [count(said, "note")] : []),
                  ...(url ? [] : ["no sketch yet"]),
                ].join(", ")}
                tabIndex={stop === key ? 0 : -1}
                onFocus={() => setFocused(key)}
                onKeyDown={steer(tile)}
                onPointerDown={take(tile, place)}
                onPointerMove={carry}
                onPointerUp={drop(true)}
                onPointerCancel={drop(false)}
                onClick={() => {
                  if (!moved.current) onChoose(tile);
                  moved.current = false;
                }}
              >
                {url ? (
                  <img src={url} crossOrigin="anonymous" alt="" draggable={false} />
                ) : (
                  <span
                    className="moment-words"
                    data-drawing={drawing ? "" : undefined}
                    data-signed={signed ? "" : undefined}
                    dir="auto"
                  >
                    {/* Of one he added, the name is these words already. */}
                    {of !== undefined && lines > 0 && (
                      <span style={{ "--lines": lines } as CSSProperties}>{see}</span>
                    )}
                  </span>
                )}
                <span className="moment-name" dir="auto">
                  <span>
                    {title} {place.w > 184 && <i>{short(seconds)}</i>}
                  </span>
                </span>
              </button>
              <span className="moment-signs">
                {own.map((change, n) =>
                  n > 0 && narrow ? null : (
                    <span key={change.what} className="moment-sign">
                      {words[n]}
                      {onOrder && (
                        <button
                          type="button"
                          aria-label={`Undo: ${title}, ${words[n]?.toLowerCase()}`}
                          onClick={() => back(change, tile)}
                        >
                          Undo
                        </button>
                      )}
                    </span>
                  ),
                )}
                {said > 0 && <span className="moment-sign">{count(said, "note")}</span>}
                {tagged && (
                  <span className="moment-sign" data-big="">
                    The big moment
                  </span>
                )}
              </span>
              {onAdd && (
                <button
                  type="button"
                  className="moment-add"
                  tabIndex={-1}
                  aria-label={
                    at === 0 ? "Add a moment at the start" : `Add a moment before ${title}`
                  }
                  title="Add a moment here"
                  onClick={() => onAdd(at)}
                >
                  <Icon name="plus" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status">
        {told}
      </p>
    </div>
  );
}
