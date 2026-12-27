/**
 * The field he writes in, held beside the place he marked. It is kept as he writes: Return or a
 * press anywhere else puts it away, and a field with no words leaves nothing behind.
 */
import { ROOM_TEXT_MAX } from "@framevise/spec";
import { type KeyboardEvent, useEffect, useRef } from "react";
import type { Mark } from "../../shared/review/draft.ts";
import type { Size } from "../../shared/review/model.ts";
import { Button, Icon } from "../../shared/ui/index.ts";
import { moment } from "../../shared/words.ts";
import { ANCHOR } from "./Frame.tsx";

export function NoteField(props: {
  mark: Mark;
  /** What it is on, for a reader. */
  on: string;
  size: Size;
  /** The second it was opened at; none for a picture. */
  second: number | undefined;
  onWrite(mark: Mark): void;
  /** `back`: by the keyboard, which then belongs to the player again. */
  onDone(back: boolean): void;
  onRemove(): void;
}) {
  const { mark, on, size, second, onWrite, onDone, onRemove } = props;
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // Over everything, so that no edge of the page cuts it.
    box.current?.showPopover();
    field.current?.focus({ preventScroll: true });
  }, []);
  const { time: _, region: __, ...bare } = mark;
  const timed = mark.time !== undefined;
  const { region } = mark;
  const change = (part: Partial<Pick<Mark, "time" | "region">>) => {
    const next = { time: mark.time, region: mark.region, ...part };
    onWrite({
      ...bare,
      ...(next.time === undefined ? {} : { time: next.time }),
      ...(next.region ? { region: next.region } : {}),
    });
  };
  /** The arrow keys move the place, and with Shift they size it. */
  const steer = (event: KeyboardEvent) => {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ] as [number, number] | undefined;
    if (!way || !region) return;
    event.preventDefault();
    const [dx, dy] = [way[0] * Math.round(size.w / 40), way[1] * Math.round(size.h / 40)];
    const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
    change({
      region: event.shiftKey
        ? {
            ...region,
            w: within(region.w + dx, 1, size.w - region.x),
            h: within(region.h + dy, 1, size.h - region.y),
          }
        : {
            ...region,
            x: within(region.x + dx, 0, size.w - region.w),
            y: within(region.y + dy, 0, size.h - region.h),
          },
    });
  };
  const centre = {
    x: Math.round(size.w * 0.35),
    y: Math.round(size.h * 0.35),
    w: Math.round(size.w * 0.3),
    h: Math.round(size.h * 0.3),
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only sees the focus leave
    <div
      ref={box}
      popover="manual"
      className="note-field"
      style={{ positionAnchor: ANCHOR }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onDone(true);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        // Another app came to the front: he will come back to his words.
        if (document.hasFocus()) onDone(false);
      }}
    >
      <textarea
        ref={field}
        className="pencil-text"
        aria-label={`Your note on ${on}`}
        placeholder="What should change here?"
        rows={1}
        maxLength={ROOM_TEXT_MAX}
        value={mark.text}
        onChange={(event) => onWrite({ ...mark, text: event.target.value })}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onDone(true);
          }
        }}
      />
      <div className="note-on">
        {second !== undefined && (
          <Button
            variant="quiet"
            aria-pressed={timed}
            title={timed ? "Say it of the whole clip" : "Say it of this second"}
            onClick={() => change({ time: timed ? undefined : second })}
          >
            {!timed && "+ "}
            {moment(mark.time ?? second)}
          </Button>
        )}
        <Button
          variant="quiet"
          aria-pressed={region !== undefined}
          aria-label="A place in the picture. Arrow keys move it, with Shift they size it."
          title={region ? "Leave the place out" : "Point at a place"}
          onKeyDown={steer}
          onClick={() => change({ region: region ? undefined : centre })}
        >
          {region ? "Place" : "+ Place"}
        </Button>
        {mark.text && (
          <Button variant="quiet" className="note-remove" onClick={onRemove}>
            Remove
          </Button>
        )}
        <Button
          variant="light"
          className="note-done"
          aria-label="Done"
          title="Done (Return)"
          onClick={() => onDone(true)}
        >
          <Icon name="done" />
        </Button>
      </div>
    </div>
  );
}
