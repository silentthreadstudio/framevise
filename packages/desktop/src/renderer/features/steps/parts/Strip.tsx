/**
 * The strip: the parts of a step side by side, all in view, the chosen one in the yellow ring. A
 * press or an arrow key chooses; where their order is his, one is dragged, or moved with Shift and an
 * arrow.
 */
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";

export interface Part {
  key: string;
  /** All that is said of it, for who does not see it. */
  label: string;
  src?: string | undefined;
  /** Its name, and a few words under it, beside its picture: parts of this kind are not numbered. */
  name?: string | undefined;
  sub?: string | undefined;
  /** Width by height of this one's picture, where they differ. */
  ratio?: number | undefined;
  /** The team is at it, in the agent's blue, or it waits for him, in his coral. */
  tone?: "agent" | "yours" | undefined;
  /** What stands for its picture: a clip that plays small. */
  node?: ReactNode;
  /** It is no part of the row that is counted and moved: it stands at the end, with its name. */
  place?: string | undefined;
  /** A word or two under its picture, each on a line, for parts that are numbered. */
  short?: readonly string[] | undefined;
  /** It is hard to make, and so it is tried before the film is. */
  hard?: boolean | undefined;
  /** Notes wait on it, or he changed it. */
  marked?: boolean | undefined;
}

/** What a hard one is marked with, in words. */
export const TRIED = "Tried first";

/** So far a press is a press, and no move. */
const STILL = 6;

export function Strip(props: {
  label: string;
  parts: readonly Part[];
  chosen: string | undefined;
  /** Width by height of a picture. */
  ratio: number;
  /** The one that a song has reached. */
  lit?: string | undefined;
  /** It plays now: the others stand back. */
  sounds?: boolean;
  onChoose(key: string): void;
  /** Absent where the order is not his to change. */
  onMove?: ((from: number, to: number) => void) | undefined;
  onRemove?: ((at: number) => void) | undefined;
  onAdd?: ((before: number) => void) | undefined;
}) {
  const { label, parts, chosen, ratio, lit, sounds, onChoose, onMove, onRemove, onAdd } = props;
  const list = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<{ key: string; x: number; to: number }>();
  const drag = useRef<{ key: string; from: number; x: number; grip: number; on: boolean }>(
    undefined,
  );
  /** A press that ended a move chooses nothing. */
  const moved = useRef(false);
  const counted = parts.filter(({ place }) => place === undefined);
  const shown = [...parts];
  if (held) {
    const from = shown.findIndex(({ key }) => key === held.key);
    const [one] = shown.splice(from, 1);
    if (one) shown.splice(held.to, 0, one);
  }
  const stop = parts.some(({ key }) => key === chosen) ? chosen : parts[0]?.key;
  const tab = (key: string | undefined) =>
    list.current?.querySelector<HTMLElement>(`[data-key="${key}"]`);

  // The one in his hand lies where the hand is, whatever place it has among the others by now.
  useLayoutEffect(() => {
    const own = held && tab(held.key);
    if (!own) return;
    own.style.translate = `${held.x - own.offsetLeft}px 0`;
    return () => {
      own.style.translate = "";
    };
  });

  const steer = (key: string, i: number) => (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const by = { ArrowLeft: -1, ArrowRight: 1, Home: -parts.length, End: parts.length }[event.key];
    const within = (n: number, last: number) => Math.min(Math.max(n, 0), last);
    if (by !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        const to = within(i + by, counted.length - 1);
        if (onMove && i < counted.length && to !== i) onMove(i, to);
        requestAnimationFrame(() => tab(key)?.focus());
        return;
      }
      const next = parts[within(i + by, parts.length - 1)];
      if (!next) return;
      onChoose(next.key);
      tab(next.key)?.focus();
    } else if ((event.key === "Delete" || event.key === "Backspace") && onRemove) {
      event.preventDefault();
      if (i >= counted.length) return;
      onRemove(i);
      requestAnimationFrame(() =>
        list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(),
      );
    } else if (event.key === "+" && onAdd && i < counted.length) {
      event.preventDefault();
      onAdd(i + 1);
    }
  };

  const at = (event: PointerEvent) =>
    event.clientX - (list.current?.getBoundingClientRect().left ?? 0);
  const take = (key: string, i: number) => (event: PointerEvent<HTMLElement>) => {
    moved.current = false;
    if (!onMove || event.button !== 0 || i >= counted.length) return;
    const x = at(event);
    drag.current = { key, from: i, x, grip: x - event.currentTarget.offsetLeft, on: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const carry = (event: PointerEvent) => {
    const one = drag.current;
    if (!one) return;
    const x = at(event);
    if (!one.on && Math.abs(x - one.x) < STILL) return;
    one.on = true;
    const first = tab(counted[0]?.key);
    const wide = (first?.offsetWidth ?? 1) + Number.parseFloat(getGap(list.current));
    const to = Math.floor((x - (first?.parentElement?.offsetLeft ?? 0)) / wide);
    setHeld({ key: one.key, x: x - one.grip, to: Math.min(Math.max(to, 0), counted.length - 1) });
  };
  const drop = (letGo: boolean) => () => {
    const one = drag.current;
    drag.current = undefined;
    if (!one?.on) return;
    moved.current = true;
    setHeld(undefined);
    if (letGo && held && held.to !== one.from) onMove?.(one.from, held.to);
  };

  return (
    <div
      ref={list}
      className="parts-strip"
      role="tablist"
      aria-label={label}
      data-sounds={sounds ? "" : undefined}
      data-many={parts.length > 11 ? "" : undefined}
      data-named={parts.some(({ name }) => name !== undefined) ? "" : undefined}
      data-short={parts.some(({ short, hard }) => short || hard) ? "" : undefined}
      style={{ "--ratio": ratio } as CSSProperties}
    >
      {shown.map((part) => {
        const i = parts.indexOf(part);
        const own = part.key === chosen;
        return (
          <button
            key={part.key}
            type="button"
            role="tab"
            className="bare strip-part"
            data-key={part.key}
            data-place={part.place === undefined ? undefined : ""}
            data-tone={part.tone}
            data-full={part.name}
            style={part.ratio ? ({ "--own": part.ratio } as CSSProperties) : undefined}
            data-lit={lit === part.key ? "" : undefined}
            data-held={held?.key === part.key ? "" : undefined}
            aria-selected={own}
            aria-label={part.label}
            tabIndex={stop === part.key ? 0 : -1}
            onClick={() => {
              if (!moved.current) onChoose(part.key);
              moved.current = false;
            }}
            onKeyDown={steer(part.key, i)}
            onPointerDown={take(part.key, i)}
            onPointerMove={carry}
            onPointerUp={drop(true)}
            onPointerCancel={drop(false)}
          >
            {part.node ? (
              part.node
            ) : part.src ? (
              <Picture src={part.src} alt="" draggable={false} />
            ) : (
              <span className="strip-blank">
                {part.place !== undefined && <Icon name="song" />}
                <span>{part.place}</span>
              </span>
            )}
            {part.name === undefined ? (
              part.place === undefined && <b>{shown.indexOf(part) + 1}</b>
            ) : (
              <span className="strip-name" dir="auto">
                <span className="strip-title">{part.name}</span>
                {part.sub && <small>{part.sub}</small>}
              </span>
            )}
            {part.short && (
              <small className="strip-short">
                {part.short.map((word) => (
                  <span key={word}>{word}</span>
                ))}
              </small>
            )}
            {part.hard && (
              <span className="strip-hard" title={TRIED}>
                <Icon name="flask" />
              </span>
            )}
            {part.marked && <i className="strip-mark" />}
          </button>
        );
      })}
    </div>
  );
}

const getGap = (of: HTMLElement | null) => (of ? getComputedStyle(of).columnGap : "0") || "0";
