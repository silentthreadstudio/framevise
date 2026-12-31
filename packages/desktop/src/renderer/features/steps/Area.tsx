/**
 * A marked part of the picture. The one he writes on is moved by its middle, sized by its corners
 * and taken away with its cross; the arrow keys do the same.
 */
import type { Box } from "@framevise/spec";
import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import { regionWords, type Size } from "../../shared/review/model.ts";
import { Icon } from "../../shared/ui/index.ts";

export interface Marked {
  key: string;
  number: number;
  region: Box;
  text: string;
  /** His pencil is on it. */
  open: boolean;
}

export const percent = (box: Box, { w, h }: Size): CSSProperties => ({
  left: `${(box.x / w) * 100}%`,
  top: `${(box.y / h) * 100}%`,
  width: `${(box.w / w) * 100}%`,
  height: `${(box.h / h) * 100}%`,
});

const CORNERS = ["nw", "ne", "sw", "se"] as const;
export type Grip = "all" | (typeof CORNERS)[number];
/** Fewer points than this are a hand that shook. */
export const SHAKES = 5;

export function Area(props: {
  mark: Marked;
  size: Size;
  /** Absent where it cannot be changed. */
  onChange: ((region: Box | undefined) => void) | undefined;
  onMark(): void;
  /** As a press on the picture under it. */
  onHold(): boolean;
  onPress(wasPlaying: boolean): void;
}) {
  const { mark, size, onChange, onMark, onHold, onPress } = props;
  const { number, region, text, open } = mark;
  const hold = useRef<{ x: number; y: number; grip: Grip; playing: boolean }>(undefined);
  const [held, setHeld] = useState<Box>();
  const box = held ?? region;
  const read = (event: PointerEvent<HTMLElement>) => {
    const { current: from } = hold;
    const frame = event.currentTarget.closest(".frame")?.getBoundingClientRect();
    if (!from || !frame || from.playing) return undefined;
    const [x, y] = [event.clientX - from.x, event.clientY - from.y];
    if (!held && Math.hypot(x, y) < SHAKES) return undefined;
    const by = { x: (x / frame.width) * size.w, y: (y / frame.height) * size.h };
    return dragged(region, from.grip, by, size);
  };
  const hand = (grip: Grip) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      hold.current = { x: event.clientX, y: event.clientY, grip, playing: onHold() };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const next = read(event);
      if (next) setHeld(next);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const from = hold.current;
      const next = read(event);
      hold.current = undefined;
      setHeld(undefined);
      if (next) onChange?.(next);
      else if (from && grip === "all") onPress(from.playing);
    },
    onPointerCancel: () => {
      hold.current = undefined;
      setHeld(undefined);
    },
  });
  const field = () => document.querySelector<HTMLElement>(".bar-write")?.focus();
  return (
    <span className="mark" data-open={open ? "" : undefined} style={percent(box, size)}>
      {open && onChange && (
        <>
          <button
            type="button"
            className="bare mark-move"
            aria-label="The area. The arrow keys move it, with Shift they size it, Delete takes it away."
            {...hand("all")}
            onKeyDown={(event) => {
              const next = nudged(region, size, event.key, event.shiftKey);
              if (next) onChange(next);
              else if (event.key === "Backspace" || event.key === "Delete") {
                onChange(undefined);
                field();
              } else if (event.key === "Escape" || event.key === "Enter") field();
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
          {CORNERS.map((corner) => (
            <i key={corner} data-corner={corner} aria-hidden="true" {...hand(corner)} />
          ))}
          <button
            type="button"
            className="bare mark-drop"
            aria-label="Take the area away"
            title="Take the area away"
            onClick={() => {
              onChange(undefined);
              field();
            }}
          >
            <Icon name="no" />
          </button>
        </>
      )}
      <button
        type="button"
        className="badge"
        aria-label={`Comment ${number}, ${regionWords(region, size)}: ${text}`}
        onClick={onMark}
      >
        {number}
      </button>
    </span>
  );
}

const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** `region` after a drag by its middle or by one of its corners, in pixels of the picture. */
export function dragged(region: Box, grip: Grip, by: { x: number; y: number }, size: Size): Box {
  if (grip === "all") {
    return {
      ...region,
      x: Math.round(within(region.x + by.x, 0, size.w - region.w)),
      y: Math.round(within(region.y + by.y, 0, size.h - region.h)),
    };
  }
  /** One side stays, the other goes with the hand, and never so near that no box is left. */
  const axis = (low: number, long: number, move: number, first: boolean, full: number) => {
    const least = Math.min(long, full / 40);
    const high = low + long;
    const next = first
      ? within(low + move, 0, high - least)
      : within(high + move, low + least, full);
    const [a, b] = first ? [next, high] : [low, next];
    return [Math.round(a), Math.max(1, Math.round(b) - Math.round(a))] as const;
  };
  const [x, w] = axis(region.x, region.w, by.x, grip.endsWith("w"), size.w);
  const [y, h] = axis(region.y, region.h, by.y, grip.startsWith("n"), size.h);
  return { x, y, w, h };
}

/** `region` a step further that way, or that much larger or smaller, inside the picture. */
export function nudged(region: Box, size: Size, key: string, sizes: boolean): Box | undefined {
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    key
  ] as [number, number] | undefined;
  if (!way) return undefined;
  const [dx, dy] = [way[0] * Math.round(size.w / 40), way[1] * Math.round(size.h / 40)];
  return sizes
    ? {
        ...region,
        w: within(region.w + dx, 1, size.w - region.x),
        h: within(region.h + dy, 1, size.h - region.y),
      }
    : {
        ...region,
        x: within(region.x + dx, 0, size.w - region.w),
        y: within(region.y + dy, 0, size.h - region.h),
      };
}
