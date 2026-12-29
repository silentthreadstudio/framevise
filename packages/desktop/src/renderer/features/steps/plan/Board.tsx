/**
 * The storyboard: the parts of the film as drawings, numbered, in the order one reads. A part that
 * has no drawing yet is a card with its words, and the drawing comes into that card. A press opens
 * one large; by hand or with the keys it is moved.
 */
import { type MomentPut, momentChanges, putMoment, type SheetMoment, stamp } from "@framevise/spec";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { count } from "../../../shared/review/model.ts";
import { Icon, Tag } from "../../../shared/ui/index.ts";
import { GAP, gridOf } from "./grid.ts";
import { type Tile, tilesOf } from "./order.ts";

/** So far a press is a press, and no move. */
const STILL = 6;

/** "3.5 seconds", as it stands under a drawing. */
export const long = (seconds: number) => {
  const n = Math.round(seconds * 10) / 10;
  return `${n} ${n === 1 ? "second" : "seconds"}`;
};

/** How many cards of words stand in a row. */
export const cardsAcross = (width: number) => (width >= 760 ? 3 : width >= 380 ? 2 : 1);

/** What he changed of a part himself, a word for each. */
export function wordsOf(
  { of, at, now }: Tile,
  changes: ReturnType<typeof momentChanges>,
): string[] {
  return changes.flatMap(({ what, of: n }) => {
    if (of === undefined) return what === "added" && n === (at ?? -1) + 1 ? ["Added"] : [];
    if (n !== of || what === "added" || what === "removed") return [];
    if (what === "moved") return ["Moved"];
    return [now.seconds > (now.was?.seconds ?? 0) ? "Longer" : "Shorter"];
  });
}

export function Board(props: {
  moments: readonly SheetMoment[];
  order: readonly MomentPut[];
  ratio: number;
  /** The room that the page has for it. */
  size: { w: number; h: number };
  /** The address of a drawing; none until it is there. */
  picture(file: string): string | undefined;
  /** How many notes of his wait on each part. */
  notes(of: number): number;
  /** Those that the round before did not have. */
  fresh: ReadonlySet<number>;
  /** The place of the one that the song has reached. */
  lit: number | undefined;
  /** It plays now: the others stand back. */
  sounds: boolean;
  onOpen(tile: Tile): void;
  /** Absent where the order is not his to change. */
  onOrder?: ((order: MomentPut[]) => void) | undefined;
  /** What it would be if he let go now. */
  onTry(order: MomentPut[] | undefined): void;
  /** Absent where there is room for no more. */
  onAdd?: ((before: number) => void) | undefined;
}) {
  const { moments, order, ratio, size, picture, notes, fresh, lit, sounds } = props;
  const { onOpen, onOrder, onTry, onAdd } = props;
  const list = useRef<HTMLUListElement>(null);
  const [told, setTold] = useState("");
  const [held, setHeld] = useState<{ key: string; x: number; y: number }>();
  const [focused, setFocused] = useState<string>();
  const drag = useRef<{
    key: string;
    from: number;
    start: { x: number; y: number };
    /** Where in the drawing his hand is. */
    grip: { x: number; y: number };
    base: readonly MomentPut[];
    over: string | undefined;
    to: number;
    on: boolean;
  }>(undefined);
  /** A press that ended a move opens nothing. */
  const moved = useRef(false);

  const tiles = useMemo(
    () => tilesOf(moments, order).filter(({ at }) => at !== undefined),
    [moments, order],
  );
  const changes = useMemo(() => momentChanges(moments, order), [moments, order]);
  const fit = useMemo(
    () =>
      gridOf(
        tiles.map(({ now }) => now.title),
        { ...size, ratio },
      ),
    [tiles, size, ratio],
  );
  // Until each has its drawing they are cards of words, and a drawing comes into its own card.
  const cards = tiles.some(({ now }) => !(now.moment && picture(now.moment.file)));
  const columns = cards ? cardsAcross(size.w) : fit.columns;
  const stop = tiles.find(({ key }) => key === focused)?.key ?? tiles[0]?.key;

  // The one in his hand lies where the hand is, whatever place it has among the others by now.
  useLayoutEffect(() => {
    const own = held && list.current?.querySelector<HTMLElement>(`[data-key="${held.key}"]`);
    if (!own) return;
    own.style.translate = `${held.x - own.offsetLeft}px ${held.y - own.offsetTop}px`;
    return () => {
      own.style.translate = "";
    };
  });

  const tell = (tile: Tile, to: number, next: readonly MomentPut[]) => {
    const own = tilesOf(moments, next).find(({ key }) => key === tile.key)?.now;
    setTold(`${tile.now.title}, now ${to + 1} of ${next.length}, at ${stamp(own?.at ?? 0)}`);
  };
  const focus = (key: string | undefined) => {
    if (key === undefined) return;
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-key="${key}"] > .moment-key`)?.focus(),
    );
  };
  const steer = (tile: Tile, i: number) => (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
    const to = by === undefined ? i : i + by;
    if (by !== undefined) {
      event.preventDefault();
      if (!tiles[to]) return;
      if (!event.shiftKey) return focus(tiles[to]?.key);
      if (!onOrder) return;
      const next = putMoment(order, i, to);
      onOrder(next);
      tell(tile, to, next);
      focus(tile.key);
    } else if ((event.key === "Delete" || event.key === "Backspace") && onOrder) {
      event.preventDefault();
      if (order.length <= 1) return;
      onOrder(order.filter((_, n) => n !== i));
      setTold(`${tile.now.title} is taken out`);
      focus(tiles[i + 1]?.key ?? tiles[i - 1]?.key);
    } else if (event.key === "+" && onAdd) {
      event.preventDefault();
      onAdd(i + 1);
    }
  };

  const inList = ({ clientX, clientY }: PointerEvent) => {
    const { left = 0, top = 0 } = list.current?.getBoundingClientRect() ?? {};
    return { x: clientX - left, y: clientY - top };
  };
  const take = (tile: Tile, i: number) => (event: PointerEvent<HTMLElement>) => {
    moved.current = false;
    const own = event.currentTarget.parentElement;
    if (!onOrder || event.button !== 0 || !own) return;
    const start = inList(event);
    drag.current = {
      ...{ key: tile.key, from: i, to: i, start, base: order, over: undefined, on: false },
      grip: { x: start.x - own.offsetLeft, y: start.y - own.offsetTop },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const carry = (event: PointerEvent) => {
    const one = drag.current;
    if (!one) return;
    const { x, y } = inList(event);
    if (!one.on && Math.hypot(x - one.start.x, y - one.start.y) < STILL) return;
    one.on = true;
    setHeld({ key: one.key, x: x - one.grip.x, y: y - one.grip.y });
    const under = tiles.find(({ key }) => {
      const at = list.current?.querySelector<HTMLElement>(`[data-key="${key}"]`);
      return (
        at &&
        key !== one.key &&
        x > at.offsetLeft &&
        x < at.offsetLeft + at.offsetWidth &&
        y > at.offsetTop &&
        y < at.offsetTop + at.offsetHeight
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
    <>
      <span id="board-keys" className="sr-only">
        Return opens it large. The arrow keys go to the others
        {onOrder
          ? "; with Shift they move this one. Delete takes it out, plus adds one after it."
          : "."}
      </span>
      <ul
        ref={list}
        className="board"
        aria-label="The film, from its first part to its last"
        data-sounds={sounds ? "" : undefined}
        data-cards={cards ? "" : undefined}
        style={
          {
            "--columns": columns,
            "--w": `${fit.w}px`,
            "--ratio": ratio,
            columnGap: GAP.x,
            rowGap: GAP.y,
          } as CSSProperties
        }
      >
        {tiles.map((tile, i) => {
          const { key, of, now } = tile;
          const { title, seconds, see, moment } = now;
          const url = moment && picture(moment.file);
          const said = of === undefined ? 0 : notes(of);
          const words = wordsOf(tile, changes);
          const isNew = of !== undefined && fresh.has(of);
          return (
            <li
              key={key}
              className="moment"
              data-key={key}
              data-big={moment?.big ? "" : undefined}
              data-drawn={url ? "" : undefined}
              data-lit={lit === i ? "" : undefined}
              data-held={held?.key === key ? "" : undefined}
            >
              <button
                type="button"
                className="bare moment-key"
                aria-describedby="board-keys"
                aria-current={lit === i ? "true" : undefined}
                aria-label={[
                  `${i + 1}, ${title}`,
                  long(seconds),
                  ...(moment?.big ? ["the big moment"] : []),
                  ...(isNew ? ["new in this round"] : []),
                  ...words.map((word) => word.toLowerCase()),
                  ...(said > 0 ? [count(said, "note")] : []),
                  ...(url ? [] : ["no drawing yet", ...(see && of !== undefined ? [see] : [])]),
                ].join(", ")}
                tabIndex={stop === key ? 0 : -1}
                onFocus={() => setFocused(key)}
                onKeyDown={steer(tile, i)}
                onPointerDown={take(tile, i)}
                onPointerMove={carry}
                onPointerUp={drop(true)}
                onPointerCancel={drop(false)}
                onClick={() => {
                  if (!moved.current) onOpen(tile);
                  moved.current = false;
                }}
              >
                {url && <img src={url} crossOrigin="anonymous" alt="" draggable={false} />}
                <span className="moment-words">
                  <b>{i + 1}</b>
                  <strong dir="auto">{title}</strong>
                  <span className="moment-line">
                    <span>{long(seconds)}</span>
                    {moment?.big && <Tag tone="light">The big moment</Tag>}
                    {isNew && <Tag tone="agent">New</Tag>}
                    {words.map((word) => (
                      <Tag key={word} tone="owner">
                        {word}
                      </Tag>
                    ))}
                    {said > 0 && <Tag tone="owner">{count(said, "note")}</Tag>}
                  </span>
                  {/* Of one he added, the name is these words already. */}
                  {!url && of !== undefined && (
                    <span className="moment-see" dir="auto">
                      {see}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status">
        {told}
      </p>
    </>
  );
}

/** One drawing, as large as the room lets it be, and the ways to those beside it. */
export function Large(props: {
  tile: Tile;
  ratio: number;
  picture: string | undefined;
  before: Tile | undefined;
  after: Tile | undefined;
  onGo(tile: Tile): void;
}) {
  const { tile, ratio, picture, before, after, onGo } = props;
  const { title, see } = tile.now;
  return (
    <div className="drawing" tabIndex={-1} style={{ "--ratio": ratio } as CSSProperties}>
      <div className="drawing-see">
        {picture ? (
          <img src={picture} crossOrigin="anonymous" alt={`The drawing of ${title}`} />
        ) : (
          <p>
            {see && tile.of !== undefined ? "Its drawing comes here" : "It is drawn after your yes"}
          </p>
        )}
      </div>
      <nav aria-label="The parts beside it">
        {before && (
          <button type="button" className="quiet" onClick={() => onGo(before)}>
            <span className="sr-only">Before: </span>
            <Icon name="left" />
            <b>{(before.at ?? 0) + 1}</b> <span dir="auto">{before.now.title}</span>
          </button>
        )}
        {after && (
          <button type="button" className="quiet" data-after="" onClick={() => onGo(after)}>
            <span className="sr-only">After: </span>
            <b>{(after.at ?? 0) + 1}</b> <span dir="auto">{after.now.title}</span>
            <Icon name="right" />
          </button>
        )}
      </nav>
    </div>
  );
}
