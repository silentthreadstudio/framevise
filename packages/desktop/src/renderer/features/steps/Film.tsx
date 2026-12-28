/**
 * The film: as large as the window lets it, over its pictures, its sound and his notes. From the
 * second round he sees what came of each thing he asked for, at its second, in both rounds. Once it
 * has its yes, its files are here.
 */
import type { SheetAsked } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Icon, Segmented } from "../../shared/ui/index.ts";
import { clock } from "../../shared/words.ts";
import { BigPlay } from "./BigPlay.tsx";
import { Done, PhoneCopy } from "./Done.tsx";
import { Hear } from "./Moment.tsx";
import { question } from "./model.ts";
import { Doubt, type JudgeProps, Side, useShown } from "./Side.tsx";
import { TALL } from "./Stage.tsx";
import { Track } from "./Track.tsx";
import { held, type Item, ratioOf, useClips } from "./use-clips.tsx";

type View = "before" | "now" | "both";

export function Film(props: JudgeProps) {
  const { step, detail, pen, row } = props;
  const of = useShown(props);
  const { sheet, round, decision, source, files, notes } = of;
  const now = filmItem(sheet.file, files, round);
  const last = row.earlier?.at(-1);
  const before =
    last?.shown &&
    filmItem(
      last.shown.sheet.file,
      { files: last.files, media: last.shown.media },
      last.shown.round,
    );
  const [view, setView] = useState<View>("now");
  /** The round before is loaded when he first asks for it, and then kept. */
  const [opened, setOpened] = useState(false);
  const show = (next: View) => {
    if (next !== "now") setOpened(true);
    setView(next);
  };
  const items = [...(before && opened ? [before] : []), ...(now ? [now] : [])];
  const inView = ({ key }: Item) => view === "both" || key === (view === "now" ? now : before)?.key;
  const { asked } = sheet;
  const clips = useClips({
    ...{ step, round, items, source, pen, inView },
    // What came of the notes on the round before is said by the list.
    notes: asked ? notes.filter(({ where }) => (where.at?.round ?? round) === round) : notes,
    first: now?.key,
    chosen: view === "before" ? undefined : now?.key,
    onKey: ({ key }) => {
      if (key !== "0" || !before) return false;
      show(view === "now" ? "before" : "now");
      return true;
    },
  });

  /** The thing he asked for that he looks at, once both rounds are there to be played. */
  const [chosen, setChosen] = useState<number>();
  const wanted = useRef<number>(undefined);
  const play = (index: number, time: number | undefined) => {
    setChosen(index);
    if (before) show("both");
    if (time === undefined) return;
    wanted.current = time;
    begin.current();
  };
  const begin = useRef(() => {});
  begin.current = () => {
    const both = !before || (opened && view === "both");
    if (wanted.current === undefined || !both || clips.checking || !clips.ready) return;
    clips.group.go(Math.floor(wanted.current * clips.group.rate() + 1e-3));
    clips.group.toggle();
    wanted.current = undefined;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the rounds have come
  useEffect(() => begin.current(), [clips.checking, clips.ready, opened, view]);

  const finished = detail.stage === null && decision?.verdict === "approve";
  const shape = ratioOf(now);
  const tall = shape < TALL;
  const done = finished ? detail.finished : undefined;
  const seen = items.filter(inView);
  const length = now?.media?.seconds;
  return (
    <main className="step-page two">
      <Side
        page={props}
        of={of}
        heading={question(step, sheet)}
        asks={!asked}
        said={!finished}
        instead={
          finished ? (
            <Done page={props} sheet={sheet} decision={decision} small={!tall} />
          ) : undefined
        }
      >
        {before && <Rounds {...{ before, now, view, show }} />}
        {asked && <Asked of={asked} chosen={chosen} onPlay={play} />}
        <Doubt text={sheet.weak} />
      </Side>
      <section
        className="watch judged"
        tabIndex={-1}
        aria-label="The film"
        style={{ "--ratio": shape, "--n": Math.max(1, seen.length) } as CSSProperties}
      >
        <div className="film-room">
          <ul className="looks moments" data-tall={tall ? "" : undefined}>
            {items.map((item) => (
              <li key={item.key} hidden={!inView(item)}>
                {clips.picture(item)}
                {view !== "both" && <BigPlay clips={clips} name="the film" />}
                {view === "both" && (
                  <>
                    <span className="look-number">{item.title}</span>
                    <Hear clips={clips} item={item} />
                  </>
                )}
              </li>
            ))}
          </ul>
          {done && tall && <PhoneCopy page={props} of={done} />}
        </div>
        <Track
          clips={clips}
          source={source}
          item={view === "before" ? before : now}
          plays="Play"
          film
        >
          {asked && !finished && length !== undefined && (
            <Dots of={asked} length={length} chosen={chosen} onPlay={play} />
          )}
        </Track>
      </section>
    </main>
  );
}

export function filmItem(
  path: string | undefined,
  files: Item["files"],
  round: number,
): Item | undefined {
  return path
    ? { key: `round-${round}`, title: `Round ${round}`, ...held(files, path), round }
    : undefined;
}

function Rounds(props: {
  before: Item;
  now: Item | undefined;
  view: View;
  show(view: View): void;
}) {
  const { before, now, view, show } = props;
  const ways = [
    ["before", before.title],
    ["now", now?.title ?? "The new one"],
    ["both", "Both"],
  ] as const;
  return (
    <Segmented label="Round">
      {ways.map(([of, title]) => (
        <button
          key={of}
          type="button"
          aria-pressed={view === of}
          title={of === "both" ? undefined : "0 shows the other one at the same second"}
          // The keyboard stays the player's.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => show(of)}
        >
          {title}
        </button>
      ))}
    </Segmented>
  );
}

type Play = (index: number, time: number | undefined) => void;

function Asked(props: { of: readonly SheetAsked[]; chosen: number | undefined; onPlay: Play }) {
  const { of, chosen, onPlay } = props;
  return (
    <>
      <h2>You asked for</h2>
      <ul className="versions asked">
        {of.map(({ time, what, done, why }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list of a round never changes
          <li key={i}>
            <button
              type="button"
              className="version"
              aria-pressed={chosen === i}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPlay(i, time)}
            >
              <span className="asked-time">{time === undefined ? "" : clock(time)}</span>
              <strong dir="auto">{what}</strong>
              <em data-not={done ? undefined : ""}>
                {done && <Icon name="done" />}
                {done ? "Done" : "Not done"}
              </em>
              {why && (
                <span className="version-line" dir="auto">
                  {why}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What he asked for, on the line of time; the list says the same, so they are for the hand alone. */
function Dots(props: {
  of: readonly SheetAsked[];
  length: number;
  chosen: number | undefined;
  onPlay: Play;
}) {
  const { of, length, chosen, onPlay } = props;
  return (
    <div className="track-dots" aria-hidden="true">
      {of.map(
        ({ time, what }, i) =>
          time !== undefined && (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the list of a round never changes
              key={i}
              type="button"
              className="track-dot"
              tabIndex={-1}
              title={what}
              data-now={chosen === i ? "" : undefined}
              style={{ left: `${Math.min(100, (time / length) * 100)}%` }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPlay(i, time)}
            />
          ),
      )}
    </div>
  );
}
