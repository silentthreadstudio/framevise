/** One still on screen, with the regions marked on it. A drag marks a new one. */
import type { Box, RoomMoment } from "@framevise/spec";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { FileNotice, type Source } from "../../shared/review/Files.tsx";
import { useWhole } from "../../shared/review/loads.ts";
import { regionWords, type Size, toSource } from "../../shared/review/model.ts";
import { wholePicture } from "../../shared/review/whole.ts";
import { Well } from "../../shared/ui/index.ts";
import { formatName } from "../../shared/words.ts";
import type { Scale } from "./Styleframes.tsx";

export interface Mark {
  key: string;
  box: Box;
  old: boolean;
  text: string;
}

const percent = (box: Box, { w, h }: Size): CSSProperties => ({
  left: `${(box.x / w) * 100}%`,
  top: `${(box.y / h) * 100}%`,
  width: `${(box.w / w) * 100}%`,
  height: `${(box.h / h) * 100}%`,
});

export function Still(props: {
  still: RoomMoment["stills"][number];
  /** What the picture is called. */
  name: string;
  /** The format's size in source pixels. */
  size: Size;
  marks: readonly Mark[];
  /** Where small text is not checked. */
  areas?: readonly Box[];
  drawing?: Box;
  onBox?: (box: Box) => void;
  media: Source;
  scale: Scale;
  ratio: number;
}) {
  const { still, name, size, marks, areas = [], drawing, onBox, media, scale, ratio } = props;
  const url = media.client.mediaUrl(media.film, still.path, media.revision);
  const { onShown, onFailed, broken } = useWhole(
    async () => wholePicture(await media.client.bytes(media.film, still.path, media.revision)),
    (load) => media.report(still.path, load, media.revision),
  );
  const [drag, setDrag] = useState<Box>();
  const from = useRef<{ x: number; y: number }>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setScrolls(element.scrollWidth > element.clientWidth));
    watch.observe(element);
    if (element.firstElementChild) watch.observe(element.firstElementChild);
    return () => watch.disconnect();
  }, []);

  const at = (event: PointerEvent<HTMLDivElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    return {
      point: { x: event.clientX - area.left, y: event.clientY - area.top },
      shown: { w: area.width, h: area.height },
    };
  };
  const boxTo = (event: PointerEvent<HTMLDivElement>) => {
    const { point, shown } = at(event);
    return from.current && toSource(from.current, point, shown, size);
  };

  return (
    <>
      <FileNotice load={media.loads.get(still.path)} />
      {/* A still wider than its column scrolls, and then takes focus to be moved by keyboard. */}
      <Well
        className="still-scroll"
        ref={scroller}
        {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": `${name} still` } : {})}
      >
        <div
          className="still"
          data-broken={broken ? "" : undefined}
          style={
            scale === "true"
              ? { width: still.width / ratio, height: still.height / ratio }
              : { aspectRatio: `${still.width} / ${still.height}` }
          }
        >
          <img
            crossOrigin="anonymous"
            src={url}
            alt={`${name} still, ${formatName(still.format)}`}
            draggable={false}
            onLoad={onShown}
            onError={onFailed}
            hidden={broken}
          />
          <div
            className="region-layer"
            aria-hidden="true"
            data-drawable={onBox && !broken ? "" : undefined}
            onPointerDown={(event) => {
              if (!onBox || broken || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              from.current = at(event).point;
            }}
            onPointerMove={(event) => from.current && setDrag(boxTo(event))}
            onPointerUp={(event) => {
              const box = boxTo(event);
              const start = from.current;
              from.current = undefined;
              setDrag(undefined);
              const { point } = at(event);
              // A click is not a region.
              if (box && start && Math.hypot(point.x - start.x, point.y - start.y) > 4)
                onBox?.(box);
            }}
          >
            {areas.map((box) => (
              <span key={JSON.stringify(box)} className="area" style={percent(box, size)} />
            ))}
            {marks.map((mark) => (
              <span
                key={mark.key}
                className="region"
                data-old={mark.old ? "" : undefined}
                style={percent(mark.box, size)}
              />
            ))}
            {(drag ?? drawing) && (
              <span
                className="region"
                data-new=""
                style={percent((drag ?? drawing) as Box, size)}
              />
            )}
          </div>
        </div>
      </Well>
      {/* The regions are pixels on the still; this is the same in words. */}
      {marks.length > 0 && (
        <ul className="sr-only">
          {marks.map((mark) => (
            <li key={mark.key}>
              {mark.old ? "Note on the film" : "Your note"}, {regionWords(mark.box, size)}:{" "}
              {mark.text}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
