/**
 * The one line of time under what plays: a round key, the second, the film's small pictures and its
 * sound, and his notes on their seconds.
 */
import { type ReactNode, useRef } from "react";
import { type TimelineState, useTimelines } from "../../shared/engine/use-timeline.ts";
import { Timeline } from "../../shared/player/Timeline.tsx";
import { usePictures } from "../../shared/player/use-pictures.ts";
import { usePaint, useStanding } from "../../shared/player/use-transport.ts";
import type { Source } from "../../shared/review/Files.tsx";
import { Play } from "../../shared/ui/index.ts";
import { clock, words } from "../../shared/words.ts";
import type { Clips, Item } from "./use-clips.tsx";

export function Track(props: {
  clips: Clips;
  /** The one whose sound is drawn. */
  item: Item | undefined;
  source: Source;
  /** What Play starts. */
  plays: string;
  /** The film shows its small pictures too. */
  film?: boolean;
  /** Stands over the line. */
  children?: ReactNode;
}) {
  const { clips, item, source, plays, film } = props;
  const { group, rate, ready } = clips;
  const { client, film: slug, revision } = source;
  const path = item && /\.mp4$/i.test(item.path) ? item.path : undefined;
  const line = useTimelines(client, slug, path ? [{ path, revision }] : []).get(path ?? "");
  const pictures = usePictures(client, slug, film ? path : undefined, revision, line);
  const playing = useStanding(group, (p) => p.playing);
  const now = useRef<HTMLSpanElement>(null);
  usePaint(group, ({ shown, wanted, frames }) => {
    const out = now.current;
    if (!out) return;
    out.dataset.frame = shown === undefined ? "" : String(shown);
    out.textContent = clock(frames > 0 ? wanted / rate : 0);
  });
  const all = useStanding(group, (p) => p.frames);
  const sound = soundOf(line);
  return (
    <section
      className="track"
      aria-label="Player"
      data-strip={film ? "" : undefined}
      data-silent={sound.lanes?.length ? undefined : ""}
    >
      <Play
        className="track-play"
        name="the clip"
        playing={playing}
        title={playing ? "Stop (Space)" : `${plays} (Space)`}
        aria-label={playing ? "Stop" : plays}
        disabled={!ready}
        onClick={() => group.toggle()}
      />
      <span ref={now} className="track-now" />
      <div className="track-line">
        <Timeline
          transport={group}
          of="film"
          rate={rate}
          offset={0}
          enabled={clips.numbered}
          checking={clips.checking}
          scenes={[]}
          pictures={film && path ? pictures : { why: "" }}
          sound={sound}
          rows={1}
          folded={false}
          pins={clips.pins}
          holdsNotes
          selected={clips.selected}
          onPick={clips.onPin}
          onPickMany={clips.onPin}
        />
        {props.children}
      </div>
      <span className="track-end" aria-hidden="true">
        {all > 0 ? clock(all / rate) : ""}
      </span>
    </section>
  );
}

function soundOf(line: TimelineState | undefined) {
  if (typeof line !== "object" || "why" in line) return { say: "" };
  return {
    lanes: line.timeline.lanes.map(({ part, peaks }) => ({ key: part, label: words(part), peaks })),
  };
}
