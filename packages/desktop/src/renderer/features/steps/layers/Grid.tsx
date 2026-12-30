/** The frames for who wants nothing to move: side by side in rows, and the arrow keys go one by one. */
import { useEffect, useRef } from "react";
import { usePaint, useStanding } from "../../../shared/player/use-transport.ts";
import { moment } from "../../../shared/words.ts";
import { stopAt } from "./every.ts";
import type { FramesProps } from "./Frames.tsx";
import { openSource, type Source } from "./source.ts";

/** So many stand there: more would be too small to tell one from the next. */
const MOST = 40;
const HEIGHT = 420;

export function Grid(
  props: FramesProps & {
    frames: number;
    rate: number;
    url: string;
    bytes: number;
    /** Only these stand there. */
    stops: readonly number[] | undefined;
  },
) {
  const { clips, item, source, open, picked, onPick, frames, rate, url, bytes, stops } = props;
  const { group } = clips;
  const { client, film, revision } = source;
  const count = stops?.length ?? Math.min(MOST, frames);
  const first = (cell: number) => stops?.[cell] ?? Math.floor((cell * frames) / count);
  const cellOf = (frame: number) =>
    stops
      ? stops.indexOf(stopAt(stops, frame))
      : Math.min(count - 1, Math.floor(((frame + 1) * count - 1) / frames));
  const toClip = (wanted: number) =>
    Math.min(frames - 1, Math.floor((wanted / group.rate()) * rate + 1e-3));
  const go = (frame: number) => group.go(Math.ceil((frame / rate) * group.rate() - 1e-3));
  const list = useRef<HTMLUListElement>(null);
  const real = useRef<Source>(undefined);
  const at = useRef<number>(undefined);
  const now = useStanding(group, ({ wanted }) => cellOf(toClip(wanted)));

  const paint = (frame: number) => {
    const cell = cellOf(frame);
    real.current?.want([
      frame,
      ...Array.from({ length: count }, (_, i) => first(i)).filter((_, i) => i !== cell),
    ]);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: one for each clip
  useEffect(() => {
    if (!open) return;
    group.look(true);
    const page = list.current?.closest<HTMLElement>(".page-see");
    if (page) page.dataset.frames = "";
    const made = openSource({
      ...{ frames, rate, size: bytes, src: url },
      read: (from, to) => client.bytes(film, item.path, revision, [from, to]),
      give(frame, picture) {
        const canvas = list.current?.querySelectorAll("canvas")[cellOf(frame)];
        const [w, h] =
          picture instanceof HTMLVideoElement
            ? [picture.videoWidth, picture.videoHeight]
            : [picture.displayWidth, picture.displayHeight];
        if (!canvas || !w || !h) return;
        canvas.width = Math.round((HEIGHT * w) / h);
        canvas.height = HEIGHT;
        canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      },
    });
    real.current = made;
    paint(toClip(group.current().wanted));
    return () => {
      made.close();
      group.look(false);
      if (page) delete page.dataset.frames;
    };
  }, [open, url, stops]);
  usePaint(group, ({ wanted }) => {
    const frame = toClip(wanted);
    if (at.current === frame) return;
    at.current = frame;
    paint(frame);
    const says = list.current?.querySelectorAll("small")[cellOf(frame)];
    if (says) says.textContent = moment(frame / rate, 1);
  });
  return (
    <ul ref={list} className="frames-grid" aria-label="Frames">
      {Array.from({ length: count }, (_, i) => {
        const from = first(i);
        const mine = picked.some((second) => cellOf(Math.floor(second * rate + 1e-3)) === i);
        return (
          <li key={from}>
            <button
              type="button"
              className="bare"
              aria-current={i === now}
              data-picked={mine ? "" : undefined}
              onClick={() => {
                if (i !== now) go(from);
                onPick?.();
              }}
            >
              <canvas />
              <small>{moment(from / rate, 1)}</small>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
