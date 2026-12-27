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

/** What the note's field is held at. */
export const ANCHOR = "--note" as const;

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
  children: ReactNode;
}) {
  const { size, marks, onHold, onPress, onPlace, onMark } = props;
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
          style={{ ...percent(region, size), ...(open ? { anchorName: ANCHOR } : {}) }}
        >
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
