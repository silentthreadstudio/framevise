/**
 * A picture or a clip with the owner's marks on it. A press plays or stops; on a paused picture a
 * drag marks a part of it.
 */
import type { Box } from "@framevise/spec";
import { type CSSProperties, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { type Size, toSource } from "../../shared/review/model.ts";
import { Area, type Marked, percent, SHAKES } from "./Area.tsx";

/** So often the line that says how to mark a part is there, unless he has done it before. */
const TIMES = 3;
const TOLD = "framevise.drags";
const told = () => {
  try {
    return Number(localStorage.getItem(TOLD) ?? 0);
  } catch {
    return TIMES;
  }
};
const tell = (times: number) => {
  try {
    localStorage.setItem(TOLD, String(times));
  } catch {}
};

export function Frame(props: {
  size: Size;
  marks: readonly Marked[];
  /** Holds the clip where it is; says whether it was playing. */
  onHold(): boolean;
  /** Pressed without a drag. */
  onPress(wasPlaying: boolean): void;
  /** A drag over what played: it plays on. */
  onLet(): void;
  /** Absent once the step is answered. */
  onPlace?: ((box: Box) => void) | undefined;
  /** He said that his comment is about the picture: it is lit, and says how to mark a part of it. */
  asks?: boolean | undefined;
  onMark(key: string): void;
  /** Moves or sizes the part of an open mark, or takes it away. */
  onArea?: ((key: string, region: Box | undefined) => void) | undefined;
  children: ReactNode;
}) {
  const { size, marks, onHold, onPress, onLet, onPlace, onMark, onArea, asks } = props;
  const [drag, setDrag] = useState<Box>();
  const [hints, setHints] = useState(false);
  const from = useRef<{ x: number; y: number; playing: boolean }>(undefined);
  const read = (event: PointerEvent<HTMLElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    const point = { x: event.clientX - area.left, y: event.clientY - area.top };
    const start = from.current;
    // A hand that shook is no drag.
    const far = start && Math.hypot(point.x - start.x, point.y - start.y) > SHAKES;
    const box =
      start && far ? toSource(start, point, { w: area.width, h: area.height }, size) : undefined;
    return { point, box };
  };
  return (
    <div
      className="frame"
      style={{ "--ratio": size.w / size.h } as CSSProperties}
      data-open={marks.some((mark) => mark.open) ? "" : undefined}
      data-asks={asks && onPlace ? "" : undefined}
    >
      {props.children}
      {/* The list of what a comment is about does for the keyboard what is done here by hand. */}
      <div
        className="frame-hand"
        aria-hidden="true"
        data-draws={onPlace ? "" : undefined}
        onPointerEnter={() => {
          if (!onPlace || told() >= TIMES) return;
          tell(told() + 1);
          setHints(true);
        }}
        onPointerLeave={() => setHints(false)}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          setHints(false);
          event.currentTarget.setPointerCapture(event.pointerId);
          from.current = { ...read(event).point, playing: onHold() };
        }}
        onPointerMove={(event) => {
          if (from.current && !from.current.playing && onPlace) setDrag(read(event).box);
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
          if (!box) return onPress(start.playing);
          if (start.playing) return onLet();
          if (onPlace) tell(TIMES);
          onPlace?.(box);
        }}
      >
        {drag && <span className="mark" data-open="" style={percent(drag, size)} />}
      </div>
      {asks && onPlace && !drag ? (
        <button
          type="button"
          className="bare frame-asks"
          aria-label="Mark a part of the picture. Return puts a box in the middle, the arrow keys then move it."
          onClick={() => {
            // On the second he sees, as a press by hand is.
            onHold();
            onPlace({
              ...{ x: Math.round(size.w * 0.35), y: Math.round(size.h * 0.35) },
              ...{ w: Math.round(size.w * 0.3), h: Math.round(size.h * 0.3) },
            });
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                document.querySelector<HTMLElement>(".mark-move")?.focus(),
              ),
            );
          }}
        >
          <span>Drag over the part you mean</span>
          <span>Return puts a box here</span>
        </button>
      ) : (
        hints &&
        !drag && (
          <span className="frame-asks" aria-hidden="true">
            Drag to mark a part
          </span>
        )
      )}
      {marks.map((mark) => (
        <Area
          key={mark.key}
          {...{ mark, size, onHold, onPress }}
          onMark={() => onMark(mark.key)}
          onChange={onArea && ((region) => onArea(mark.key, region))}
        />
      ))}
    </div>
  );
}
