/**
 * A clip of Explore, large: the same player as in Look and in the big moment. Its picture stands
 * where the page has it, and its line of time in the foot, under everything.
 */
import type { Note } from "@framevise/spec";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStanding } from "../../../shared/player/use-transport.ts";
import type { About } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { useLoads } from "../../../shared/review/loads.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { type Clips, type Item, ratioOf, useClips } from "../use-clips.tsx";
import type { Pen } from "../use-pen.ts";
import { TimeLine } from "../watch/TimeLine.tsx";
import type { Thing, ThingFile } from "./things.ts";

/** The line of time of what plays here, in the foot of the page. */
export function InFoot(props: { foot: HTMLElement | null; clips: Clips; name: string }) {
  const { foot, clips, name } = props;
  return foot && createPortal(<TimeLine clips={clips} name={name} />, foot);
}

/** The large key in the middle of the picture; it goes while the clip plays. */
export function BigPlay({ clips, name }: { clips: Clips; name: string }) {
  const playing = useStanding(clips.group, (p) => p.playing);
  return (
    <button
      type="button"
      className="bare look-play"
      data-playing={playing ? "" : undefined}
      aria-label={playing ? "Stop" : `Play ${name}`}
      title={playing ? "Stop (Space)" : "Play (Space)"}
      disabled={!clips.ready}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => clips.group.toggle()}
    >
      <Icon name={playing ? "pause" : "play"} />
    </button>
  );
}

export function FindPlayer(props: {
  thing: Thing;
  file: ThingFile;
  source: Source;
  pen: Pen;
  notes: readonly Note[];
  foot: HTMLElement | null;
  children: ReactNode;
}) {
  const { thing, file, pen, foot } = props;
  const { id, title } = thing;
  const revision = thing.version;
  const [loads, report] = useLoads(revision);
  const on = (about: About): About => ({ ...about, at: { step: "explore", find: id }, on: title });
  const own = pen.write;
  const { bytes: _, kind: __, ...media } = file;
  const item: Item = {
    ...{ key: id, title, path: file.path, media, round: 1 },
    files: { files: [file], media: [media] },
  };
  const clips = useClips({
    ...{ step: "explore", round: 1, items: [item], chosen: id, inView: () => true, telling: true },
    source: { ...props.source, revision, loads, report },
    pen: {
      ...pen,
      write: own && ((about) => own(on(about))),
      marks: pen.marks.filter(({ at }) => at.find === id),
      open: pen.open?.at.find === id ? pen.open : undefined,
    },
    notes: props.notes
      .filter(({ where }) => where.at?.find === id && !where.at.mark)
      .map((note) => ({
        ...note,
        where: { ...note.where, at: { ...note.where.at, step: "explore" as const, round: 1 } },
      })),
  });
  // What he writes is on this find, at the second he sees.
  const seen = pen.chosen.current;
  pen.chosen.current = () => {
    const about = seen?.();
    return about && on(about);
  };
  return (
    <section className="open-clip open-thing" aria-label={title}>
      <div className="see-card" style={{ "--ratio": ratioOf(item), "--n": 1 } as CSSProperties}>
        <div className="see-one" data-on="">
          {clips.picture(item)}
        </div>
        <BigPlay clips={clips} name={title} />
      </div>
      {props.children}
      <InFoot foot={foot} clips={clips} name={title} />
    </section>
  );
}
