/**
 * Big moment and Film, one screen: the clip large, the line of time with his notes under it, and the
 * bar about the second he stands on. Where there is more to judge than the picture, its words stand
 * at the left; else they are one press away.
 */
import type { Box, SheetAsked } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { clock } from "../../../shared/words.ts";
import { useHeading } from "../Around.tsx";
import { Done } from "../Done.tsx";
import { question } from "../model.ts";
import { StripClip } from "../page/StripClip.tsx";
import { ofRound, type PageProps, parted, useShown } from "../page/shown.ts";
import { Head } from "../page/Words.tsx";
import type { Action } from "../parts/Menu.tsx";
import { Page } from "../parts/Page.tsx";
import { StepBar } from "../parts/StepBar.tsx";
import { Say } from "../Say.tsx";
import { held, type Item, itemsOf, ratioOf, useClips } from "../use-clips.tsx";
import { Now, Small } from "./Selected.tsx";
import { TimeLine } from "./TimeLine.tsx";

/** Below this the clip is tall, and words have room beside it. */
const TALL = 1.2;

type View = "before" | "now" | "both";

export function Watch(props: PageProps) {
  const { step, detail, pen, row, draft, update, bar, back } = props;
  const of = useShown(props);
  const { sheet, round, decision, source, files, answers, pick, onPick } = of;
  const film = step === "cut";

  // The clips: the film and its round before, or the versions of the big moment.
  const now = film ? filmItem(sheet.file, files, round) : undefined;
  const last = film ? row.earlier?.at(-1) : undefined;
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
  const several = !film && answers.length > 1;
  const items: Item[] = film
    ? [...(before && opened ? [before] : []), ...(now ? [now] : [])]
    : itemsOf(answers, files, round);
  /** The one version that is large; to look is not to pick. */
  const [looked, setLooked] = useState<string>();
  const large = film ? now : (items.find(({ key }) => key === (looked ?? pick)) ?? items[0]);
  const shownKey = film ? (view === "before" ? before?.key : now?.key) : large?.key;
  const inView = ({ key }: Item) => (film && view === "both") || key === shownKey;
  const { asked } = sheet;
  const clips = useClips({
    ...{ step, round, items, source, pen, inView },
    // What came of the notes on the round before is said by the list.
    notes: asked ? ofRound(of.notes, round, round) : of.notes,
    first: film ? now?.key : (looked ?? pick),
    chosen: film ? (view === "before" ? undefined : now?.key) : large?.key,
    onKey: ({ key }) => {
      if (key !== "0" || !before) return false;
      show(view === "now" ? "before" : "now");
      return true;
    },
    onNudge: (region) => point(region),
  });
  const see = (id: string) => {
    setLooked(id);
    clips.hear(id);
  };
  const take = (id: string) => {
    see(id);
    onPick?.(id);
  };
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(list, several ? answers.map(({ id }) => id) : [], onPick && take);

  /** The thing he asked for that he looks at, once both rounds are there to be played. */
  const [chosen, setChosen] = useState<number>();
  const wanted = useRef<number>(undefined);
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
  const play = (index: number, time: number | undefined) => {
    setChosen(index);
    if (before) show("both");
    if (time === undefined) return;
    wanted.current = time;
    begin.current();
  };

  const finished = film && detail.stage === null && decision?.verdict === "approve";
  const item = film ? (view === "before" ? before : now) : large;
  const shape = ratioOf(item);
  const tall = shape < TALL;
  const heading = useHeading(round);
  const title = sheet.title ?? question(step, sheet);
  const beside = Boolean(
    tall || several || asked || finished || decision || of.asked || before || back,
  );

  // The bar: the second he stands on, or the one his words are on.
  const writing = draft.writing;
  const words = writing && (writing.text.trim() || writing.region) ? writing : undefined;
  const marks = pen.write && !decision && view !== "before" && !back;
  const point = (region: Box | undefined) =>
    update((d) => (d.writing ? { ...d, writing: { ...d.writing, region } } : d));
  const area = () => {
    if (writing?.region) return point(undefined);
    if (!item) return;
    clips.group.pause();
    const { w = 1920, h = 1080 } = item.media ?? {};
    const region = {
      x: Math.round(w * 0.35),
      y: Math.round(h * 0.35),
      w: Math.round(w * 0.3),
      h: Math.round(h * 0.3),
    };
    const about = clips.about(item, region);
    // Words that are there already are now about this place.
    if (writing?.text.trim()) {
      update((d) =>
        d.writing ? { ...d, writing: { ...about, key: d.writing.key, text: d.writing.text } } : d,
      );
    } else pen.write?.(about);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".bar-write")?.focus());
  };
  const actions: Action[] =
    marks && item
      ? [
          {
            id: "area",
            icon: "place",
            label: "Mark an area",
            pressed: Boolean(writing?.region),
            onPress: area,
          },
        ]
      : [];
  const second = words?.time;
  const where = [
    second === undefined ? (words ? "All of it" : undefined) : clock(second),
    words?.region ? "one area" : undefined,
  ]
    .filter(Boolean)
    .join(", ");
  const selected = {
    name: where || (film ? "The film" : title),
    picture: <Small clips={clips} path={item?.path} />,
    live: where ? undefined : <Now clips={clips} />,
    onWider:
      words && (words.time !== undefined || words.region)
        ? () => {
            update(({ writing: one, ...d }) =>
              one ? { ...d, writing: { key: one.key, at: { step }, text: one.text } } : d,
            );
            document.querySelector<HTMLElement>(".bar-write")?.focus();
          }
        : undefined,
  };

  const versions = several && (
    <ul ref={list} className="versions-list" aria-label="The versions">
      {items.map((one, i) => {
        const answer = answers.find(({ id }) => id === one.answer);
        if (!answer) return null;
        const mine = pick === answer.id && !of.decision;
        return (
          <li key={one.key}>
            <button
              type="button"
              id={`pick-${answer.id}`}
              className="bare version-one"
              aria-current={large?.key === one.key}
              aria-pressed={pick === answer.id}
              aria-keyshortcuts={String(i + 1)}
              // The keyboard stays the player's, so that Space plays what he took.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (onPick ? take(answer.id) : see(answer.id))}
            >
              <StripClip src={of.url(one.path)} group={clips.group} />
              <span>
                <strong dir="auto">{answer.title}</strong>
                <small dir="auto">{answer.line}</small>
                {answer.weak && <small dir="auto">Not sure: {answer.weak}</small>}
                {mine && (
                  <em>
                    <Icon name="done" />
                    Your pick
                  </em>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  const told = (
    <>
      {sheet.title && sheet.ask && <p className="see-p">{sheet.ask}</p>}
      {sheet.say && <Say key={round} text={sheet.say} />}
      {sheet.weak && (
        <p className="see-quiet" dir="auto">
          <strong>Not sure yet:</strong> {sheet.weak}
        </p>
      )}
    </>
  );

  return (
    <>
      <Page
        wide={!beside}
        picture={
          item && {
            src: of.url(item.path),
            alt: "",
            video: (item.media?.seconds ?? 0) * 0.8,
            card: 0.08,
          }
        }
        see={
          <div
            className="see-card"
            data-both={film && view === "both" && before ? "" : undefined}
            style={{ "--ratio": shape, "--n": view === "both" && before ? 2 : 1 } as CSSProperties}
          >
            {items.map((one) => (
              <div key={one.key} className="see-one" data-on={inView(one) ? "" : undefined}>
                {clips.picture(one)}
                {view === "both" && before && <span className="see-name">{one.title}</span>}
              </div>
            ))}
          </div>
        }
      >
        {beside ? (
          <Head page={props} of={of} asks={!asked} said={!finished}>
            {finished && decision ? (
              <Done page={props} sheet={sheet} decision={decision} small />
            ) : (
              <>
                {several && (
                  <p className="see-n">{`${answers.findIndex(({ id }) => id === large?.key) + 1} of ${answers.length}`}</p>
                )}
                <h1 ref={heading} tabIndex={-1} className="see-title" dir="auto">
                  {several ? parted(title)[0] : title}
                </h1>
                {before && now && <Rounds {...{ before, now, view, show }} />}
                {asked && <AskedFor of={asked} chosen={chosen} onPlay={play} />}
                {versions}
                {told}
              </>
            )}
          </Head>
        ) : (
          <>
            <Head page={props} of={of}>
              <h1 ref={heading} tabIndex={-1} className="sr-only">
                {title}
              </h1>
            </Head>
            <About doubt={Boolean(sheet.weak)} name="About it">
              <h2 dir="auto">{title}</h2>
              {told}
            </About>
          </>
        )}
      </Page>
      <div className="step-dock">
        <TimeLine clips={clips} name={film ? "the film" : "the big moment"}>
          {asked && !finished && item?.media?.seconds !== undefined && (
            <Dots of={asked} length={item.media.seconds} chosen={chosen} onPlay={play} />
          )}
        </TimeLine>
        <StepBar
          bar={back ? undefined : bar}
          {...{ detail, selected, actions, back }}
          online={props.online}
          asks={finished ? "Ask for one more change" : "Write a note about this second"}
          onOpen={props.onOpen}
        />
      </div>
    </>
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

/** The words, where the picture has all of the page: a quiet line that opens them over it. */
function About(props: { name: string; doubt: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const press = (event: PointerEvent) => {
      const on = event.target as Node;
      if (!box.current?.contains(on) && !button.current?.contains(on)) setOpen(false);
    };
    addEventListener("pointerdown", press);
    return () => removeEventListener("pointerdown", press);
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from anything in it
    <div
      className="about"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
    >
      {open && (
        <div ref={box} className="about-open" tabIndex={-1}>
          {props.children}
        </div>
      )}
      <button
        ref={button}
        type="button"
        className="bare about-key"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Close" : props.doubt ? "One doubt" : props.name}
      </button>
    </div>
  );
}

function Rounds(props: { before: Item; now: Item; view: View; show(view: View): void }) {
  const { before, now, view, show } = props;
  const ways = [
    ["before", before.title],
    ["now", now.title],
    ["both", "Both"],
  ] as const;
  return (
    <fieldset className="rounds">
      <legend className="sr-only">Round</legend>
      {ways.map(([one, title]) => (
        <button
          key={one}
          type="button"
          className="bare"
          aria-pressed={view === one}
          title={one === "both" ? undefined : "0 shows the other one at the same second"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => show(one)}
        >
          {title}
        </button>
      ))}
    </fieldset>
  );
}

type Play = (index: number, time: number | undefined) => void;

function AskedFor(props: { of: readonly SheetAsked[]; chosen: number | undefined; onPlay: Play }) {
  const { of, chosen, onPlay } = props;
  return (
    <section className="asked-for" aria-label="You asked for">
      <h2>You asked for</h2>
      <ul>
        {of.map(({ time, what, done, why }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list of a round never changes
          <li key={i}>
            <button
              type="button"
              className="bare asked-one"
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
              {why && <small dir="auto">{why}</small>}
            </button>
          </li>
        ))}
      </ul>
    </section>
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
    <span aria-hidden="true">
      {of.map(
        ({ time, what }, i) =>
          time !== undefined && (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the list of a round never changes
              key={i}
              type="button"
              className="bare time-asked"
              tabIndex={-1}
              title={what}
              data-now={chosen === i ? "" : undefined}
              style={{ left: `${Math.min(100, (time / length) * 100)}%` }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPlay(i, time)}
            />
          ),
      )}
    </span>
  );
}
