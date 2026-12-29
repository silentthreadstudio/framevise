/**
 * A picture or a clip with the owner's marks on it. A press holds the clip on the picture he sees;
 * a drag from there marks a place, and a press alone plays or stops.
 */
import type { Box } from "@framevise/spec";
import { type CSSProperties, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { regionWords, type Size, toSource } from "../../shared/review/model.ts";

export interface Marked {
  key: string;
  number: number;
  region: Box;
  text: string;
  /** His pencil is on it. */
  open: boolean;
}

const percent = (box: Box, { w, h }: Size): CSSProperties => ({
  left: `${(box.x / w) * 100}%`,
  top: `${(box.y / h) * 100}%`,
  width: `${(box.w / w) * 100}%`,
  height: `${(box.h / h) * 100}%`,
});

export function Frame(props: {
  size: Size;
  marks: readonly Marked[];
  /** Holds the clip where it is; says whether it was playing. */
  onHold(): boolean;
  /** Pressed without a drag. */
  onPress(wasPlaying: boolean): void;
  /** Absent once the step is answered. */
  onPlace?: ((box: Box) => void) | undefined;
  onMark(key: string): void;
  /** Moves or sizes the open place by a step. */
  onNudge?: ((region: Box) => void) | undefined;
  children: ReactNode;
}) {
  const { size, marks, onHold, onPress, onPlace, onMark, onNudge } = props;
  const [drag, setDrag] = useState<Box>();
  const from = useRef<{ x: number; y: number; playing: boolean }>(undefined);
  const read = (event: PointerEvent<HTMLElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    const point = { x: event.clientX - area.left, y: event.clientY - area.top };
    const start = from.current;
    // A hand that shook is no drag.
    const far = start && Math.hypot(point.x - start.x, point.y - start.y) > 5;
    const box =
      start && far ? toSource(start, point, { w: area.width, h: area.height }, size) : undefined;
    return { point, box };
  };
  return (
    <div
      className="frame"
      style={{ "--ratio": size.w / size.h } as CSSProperties}
      data-open={marks.some((mark) => mark.open) ? "" : undefined}
    >
      {props.children}
      {/* The Note button, and the keys, do for the keyboard what is done here by hand. */}
      <div
        className="frame-hand"
        aria-hidden="true"
        data-draws={onPlace ? "" : undefined}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          from.current = { ...read(event).point, playing: onHold() };
        }}
        onPointerMove={(event) => {
          if (from.current && onPlace) setDrag(read(event).box);
        }}
        onPointerCancel={() => {
          from.current = undefined;
          setDrag(undefined);
        }}
        onPointerUp={(event) => {
          const start = from.current;
          if (!start) return;
          const { box } = read(event);
          from.current = undefined;
          setDrag(undefined);
          if (!box) onPress(start.playing);
          else onPlace?.(box);
        }}
      >
        {drag && <span className="mark" data-open="" style={percent(drag, size)} />}
      </div>
      {marks.map(({ key, number, region, text, open }) => (
        <span
          key={key}
          className="mark"
          data-open={open ? "" : undefined}
          style={percent(region, size)}
        >
          {open && onNudge && (
            <button
              type="button"
              className="bare mark-move"
              aria-label="The area. Arrow keys move it, with Shift they size it."
              onKeyDown={(event) => {
                const next = nudged(region, size, event.key, event.shiftKey);
                if (!next) return;
                event.preventDefault();
                event.stopPropagation();
                onNudge(next);
              }}
            />
          )}
          <button
            type="button"
            className="badge"
            aria-label={`Note ${number}, ${regionWords(region, size)}: ${text}`}
            onClick={() => onMark(key)}
          >
            {number}
          </button>
        </span>
      ))}
    </div>
  );
}

/** `region` a step further that way, or that much larger or smaller, inside the picture. */
export function nudged(region: Box, size: Size, key: string, sizes: boolean): Box | undefined {
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    key
  ] as [number, number] | undefined;
  if (!way) return undefined;
  const [dx, dy] = [way[0] * Math.round(size.w / 40), way[1] * Math.round(size.h / 40)];
  const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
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
