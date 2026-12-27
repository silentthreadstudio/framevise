/**
 * What is judged by eye and ear: looks and clips side by side, or the film with an earlier round in
 * its place. All of it plays as one (group.ts), so a second is the same second in each, and his
 * notes lie on the picture where he marked it.
 */
import type { Box, Note, SheetAnswer, ShownMedia, StepId } from "@framevise/spec";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type TimelineState, useTimelines } from "../../shared/engine/use-timeline.ts";
import { Controls } from "../../shared/player/Controls.tsx";
import { type Clip, createGroup } from "../../shared/player/group.ts";
import { command } from "../../shared/player/keys.ts";
import { Screen, type Seen } from "../../shared/player/Screen.tsx";
import { type Pin, Timeline } from "../../shared/player/Timeline.tsx";
import { usePictures } from "../../shared/player/use-pictures.ts";
import { useStanding } from "../../shared/player/use-transport.ts";
import type { Mark } from "../../shared/review/draft.ts";
import { FileMedia, FileNotice, type Source } from "../../shared/review/Files.tsx";
import { Button, Icon, Segmented } from "../../shared/ui/index.ts";
import { words } from "../../shared/words.ts";
import { Choices } from "./Choices.tsx";
import { Frame, type Marked } from "./Frame.tsx";
import { type Files, fileOf } from "./files.ts";
import { NoteField } from "./NoteField.tsx";
import { type Listed, NoteList } from "./NoteList.tsx";

/** One picture or clip on screen. */
interface Item {
  key: string;
  /** The answer it stands for; the film stands for none. */
  answer?: string;
  title: string;
  path: string;
  files: Files;
  media: ShownMedia | undefined;
  round: number;
}

/** A round of the film before the one on screen. */
export interface Before {
  round: number;
  path: string;
  files: Files;
}

const isClip = ({ path, files }: Item) => fileOf(files, path).kind === "video";
const sizeOf = ({ media }: Item) => ({ w: media?.w ?? 1920, h: media?.h ?? 1080 });

/** The film of round `round`, among the answers' ids. */
const filmKey = (round: number) => `round-${round}`;

export interface WatchProps {
  step: StepId;
  round: number;
  /** What is chosen from; without answers, the film's own file. */
  answers: readonly SheetAnswer[];
  film: string | undefined;
  files: Files;
  source: Source;
  earlier: readonly Before[];
  picked: string | undefined;
  onPick?: ((id: string) => void) | undefined;
  /** What he has written and not sent. */
  marks: readonly Mark[];
  /** Absent once the step is answered. */
  onMark?: ((mark: Mark) => void) | undefined;
  /** His notes on this step that the engine has, of every round. */
  notes: readonly Note[];
  /** Where the controls stand: held over his answer, at the foot of the window. */
  foot: HTMLElement | null;
}

export function Watch(props: WatchProps) {
  const { step, round, answers, film, files, source, earlier, picked, onPick, onMark } = props;
  const { client, revision, loads, report, film: slug } = source;
  const now: Item[] = [
    ...answers.flatMap(({ id, title, file }) =>
      file ? [{ key: id, answer: id, title, ...held(files, file), round }] : [],
    ),
    ...(film
      ? [{ key: filmKey(round), title: `Round ${round}`, ...held(files, film), round }]
      : []),
  ];
  const before = earlier.map(
    (one): Item => ({
      key: filmKey(one.round),
      title: `Round ${one.round}`,
      ...held(one.files, one.path),
      round: one.round,
    }),
  );
  /** An earlier round is loaded when he first asks for it, and then kept beside this one. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const items = [...before.filter(({ key }) => opened.has(key)), ...now];
  const clips = items.filter(isClip);
  const alone = film ? now[0]?.key : undefined;
  /** The one that has the page to itself; none while they lie side by side. */
  const [large, setLarge] = useState<string | undefined>(alone);
  const main = useRef<HTMLDivElement>(null);

  const group = useMemo(() => createGroup(), []);
  const [seen, setSeen] = useState<ReadonlyMap<string, Seen>>(new Map());
  const onSeen = useCallback((path: string, of: string, part: Seen) => {
    const key = `${of} ${path}`;
    setSeen((last) => new Map(last).set(key, { ...last.get(key), ...part }));
  }, []);
  const [elements, setElements] = useState<ReadonlyMap<string, HTMLVideoElement>>(new Map());
  const onElement = useCallback((path: string, element: HTMLVideoElement | null) => {
    setElements((last) => {
      const next = new Map(last);
      if (element) next.set(path, element);
      else next.delete(path);
      return next;
    });
  }, []);
  const factsOf = ({ path }: Item) => seen.get(`${revision} ${path}`)?.facts;
  const settled = (item: Item) => Boolean(factsOf(item) || loads.get(item.path));
  const broken = ({ path }: Item) => ["failed", "unshown"].includes(loads.get(path) ?? "");
  const checking = clips.some((item) => !settled(item));
  const playable = checking ? [] : clips.filter((item) => !broken(item));
  const ready = new Map<string, Clip>(
    playable.flatMap((item): [string, Clip][] => {
      const video = elements.get(item.path);
      const facts = factsOf(item);
      const rate = facts?.rate ?? 30;
      const frames = facts?.frames ?? Math.round((item.media?.seconds ?? 0) * rate);
      return video && frames > 0 ? [[item.key, { video, rate, frames }]] : [];
    }),
  );
  // It compares what it is given with what it has: the same clips are no change.
  useEffect(() => group.set(ready));
  useEffect(() => () => group.set(new Map()), [group]);
  const rate = Math.max(1, ...[...ready.values()].map((clip) => clip.rate));
  const numbered = ready.size > 0 && playable.every((item) => factsOf(item)?.exact);

  /** The clip he hears, until he asks for another: the first that has sound. */
  const sounding = clips.filter(({ media }) => media?.sound !== false);
  const [asked, setAsked] = useState<string>();
  const [quiet, setQuiet] = useState(false);
  const heard = (sounding.find(({ key }) => key === (large ?? asked)) ?? sounding[0])?.key;
  const audible = large !== undefined && heard !== large ? undefined : heard;
  useEffect(() => group.lead(audible), [group, audible]);

  /** The note under his pencil. It joins the others with its first letter. */
  const [open, setOpen] = useState<{ mark: Mark; second: number | undefined }>();
  const all = [
    ...props.marks.map((mark) => ({ mark, round, own: true, reply: undefined })),
    ...(open && !props.marks.some(({ key }) => key === open.mark.key)
      ? [{ mark: open.mark, round, own: true, reply: undefined }]
      : []),
    ...props.notes.map((note) => ({
      mark: { key: note.id, text: note.text, ...note.where, at: note.where.at ?? { step } },
      round: note.where.at?.round ?? round,
      own: false,
      reply: note.reply,
    })),
  ];
  const lies = (item: Item) =>
    all.filter((one) => one.round === item.round && one.mark.at.answer === item.answer);
  // Counted in the order one meets them: by their second, over all that is on screen.
  const order = items
    .flatMap((item) => lies(item).map((one) => ({ ...one, item })))
    .sort((a, b) => (a.mark.time ?? -1) - (b.mark.time ?? -1));
  const numberOf = new Map(order.map(({ mark }, i) => [mark.key, i + 1]));
  /** Those whose second is on screen, as one word, so that playing draws nothing anew. */
  const near = useStanding(group, ({ wanted }) =>
    order
      .filter(({ mark: { time } }) => {
        const past = time === undefined ? 0 : wanted / group.rate() - time;
        return past > -0.04 && past < 0.6;
      })
      .map(({ mark }) => mark.key)
      .join(" "),
  ).split(" ");

  const inView = (item: Item) => large === undefined || large === item.key;
  const go = (mark: Mark, item: Item) => {
    if (large !== undefined && large !== item.key) setLarge(item.key);
    if (mark.time !== undefined) group.go(Math.floor(mark.time * group.rate() + 1e-3));
    else group.pause();
  };
  const secondOf = (item: Item) =>
    isClip(item) && ready.has(item.key) ? group.seconds(item.key) : undefined;
  const write = (mark: Mark) => {
    setOpen((last) => last && { ...last, mark });
    onMark?.(mark);
  };
  const begin = (item: Item, region?: Box) => {
    group.pause();
    const second = secondOf(item);
    // At its very start, nothing says yet that he means this second and not the whole clip.
    const time = second !== undefined && (region || second > 0) ? { time: second } : {};
    const at = item.answer ? { step, answer: item.answer } : { step };
    setOpen({
      second,
      mark: {
        key: `mark-${crypto.randomUUID()}`,
        at,
        ...time,
        ...(region ? { region } : {}),
        text: "",
      },
    });
  };
  const reopen = (mark: Mark, item: Item) => {
    go(mark, item);
    if (onMark && props.marks.some(({ key }) => key === mark.key))
      setOpen({ mark, second: mark.time ?? secondOf(item) });
  };
  const done = (back: boolean) => {
    setOpen(undefined);
    // Space and the arrows are the player's again at once.
    if (back) requestAnimationFrame(() => main.current?.focus({ preventScroll: true }));
  };

  const show = (key: string | undefined) => {
    if (key && !items.some((item) => item.key === key)) {
      setOpened((last) => new Set(last).add(key));
    }
    setLarge(key);
  };
  const others = film ? [...before, ...now] : items;
  const flip = () => {
    const at = others.findIndex(({ key }) => key === large);
    const next = others[(at + 1) % others.length];
    if (others.length > 1 && next) show(next.key);
  };

  const run = useRef<(event: KeyboardEvent) => void>(() => {});
  run.current = (event) => {
    const at = document.activeElement;
    const tag = at?.tagName.toLowerCase() ?? "body";
    const chord = event.ctrlKey || event.metaKey || event.altKey;
    if (event.defaultPrevented || chord || tag === "textarea") return;
    const lower = event.key.toLowerCase();
    if (lower === "x" && others.length > 1) return flip();
    if (lower === "n" && onMark) {
      const item = items.find(({ key }) => key === (large ?? picked ?? heard)) ?? now[0];
      if (item && item.round === round) {
        event.preventDefault();
        begin(item);
      }
      return;
    }
    if (event.key === "Escape" && !film) return setLarge(undefined);
    if (clips.length === 0) return;
    const type = at instanceof HTMLInputElement ? { type: at.type } : {};
    const told = command({ key: event.key, shift: event.shiftKey, chord, tag, ...type });
    if (!told) return;
    if (told.do === "toggle" && !event.repeat) group.toggle();
    else if (told.do === "step") group.step(told.by * (told.second ? Math.round(rate) : 1));
    else if (told.do === "first") group.go(0);
    else if (told.do === "last") group.go(group.current().frames - 1);
    else if (told.do === "mute") setQuiet((q) => !q);
    else return;
    event.preventDefault();
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => run.current(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  const picture = (item: Item) => {
    const { key, path, title, media } = item;
    const size = sizeOf(item);
    const clip = isClip(item);
    const marks = lies(item).flatMap(({ mark }): Marked[] =>
      mark.region && (near.includes(mark.key) || mark.key === open?.mark.key)
        ? [
            {
              key: mark.key,
              number: numberOf.get(mark.key) ?? 1,
              region: mark.region,
              text: mark.text,
              open: mark.key === open?.mark.key,
            },
          ]
        : [],
    );
    const file = fileOf(item.files, path);
    return (
      <Frame
        key={key}
        size={size}
        marks={marks}
        onHold={() => {
          const { playing } = group.current();
          if (playing) group.pause();
          return playing;
        }}
        onPress={(wasPlaying) => {
          if (!clip) show(large === undefined ? key : film ? key : undefined);
          else if (!wasPlaying) group.toggle();
        }}
        onPlace={onMark && item.round === round ? (box) => begin(item, box) : undefined}
        onMark={(id) => {
          const mark = lies(item).find((one) => one.mark.key === id)?.mark;
          if (mark) reopen(mark, item);
        }}
      >
        {clip ? (
          <>
            <Screen
              key={client.mediaUrl(slug, path, revision)}
              client={client}
              film={slug}
              file={file}
              label={film ? `The film, ${title}` : `Clip: ${title}`}
              revision={revision}
              active={inView(item)}
              muted={quiet || audible !== key}
              report={report}
              onSeen={onSeen}
              onElement={onElement}
            />
            <FileNotice load={loads.get(path)} />
          </>
        ) : (
          <FileMedia file={file} source={source} alt={`Picture: ${title}`} />
        )}
        {media?.sound === false && clip && <span className="sr-only">This clip has no sound.</span>}
      </Frame>
    );
  };

  const noteKey = (item: Item) =>
    onMark &&
    item.round === round && (
      <Button
        variant="quiet"
        className="clip-key"
        title="Write on this second (N), or drag on the picture to mark a place"
        style={
          open && !open.mark.region && open.mark.at.answer === item.answer
            ? ({ anchorName: "--note" } as CSSProperties)
            : undefined
        }
        onClick={() => begin(item)}
      >
        <Icon name="pencil" />
        <span>Note</span>
        {!film && <span className="sr-only"> on {item.title}</span>}
      </Button>
    );

  const together = now.length === 2 ? "Both" : "All three";
  const keys = (item: Item) => (
    <div className="clip-keys">
      {large !== undefined && (
        <Segmented label="Which one is on screen">
          {now.map(({ key, title }, i) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === large}
              aria-label={title}
              title={`${title} (X for the next)`}
              onClick={() => show(key)}
            >
              {i + 1}
            </button>
          ))}
        </Segmented>
      )}
      <Button
        variant="quiet"
        className="clip-key"
        title={large === undefined ? "Alone and large (X)" : `${together} again (Esc)`}
        onClick={() => {
          show(large === undefined ? item.key : undefined);
          if (large === undefined) scrollTo({ top: 0 });
        }}
      >
        <Icon name={large === undefined ? "large" : "films"} />
        <span>{large === undefined ? "Large" : together}</span>
        <span className="sr-only">, {item.title}</span>
      </Button>
      {isClip(item) && (
        <Button
          variant="quiet"
          className="clip-key clip-sound"
          disabled={item.media?.sound === false}
          aria-pressed={!quiet && audible === item.key}
          title={
            item.media?.sound === false
              ? "This clip has no sound"
              : audible === item.key && !quiet
                ? "You hear this one (M for silence)"
                : "Hear this one"
          }
          onClick={() => {
            if (audible === item.key) return setQuiet(!quiet);
            setAsked(item.key);
            setQuiet(false);
          }}
        >
          <Icon name={!quiet && audible === item.key ? "sound" : "muted"} />
          <span>{item.media?.sound === false ? "No sound" : "Sound"}</span>
          <span className="sr-only"> of {item.title}</span>
        </Button>
      )}
      {noteKey(item)}
    </div>
  );

  const list = (item: Item) => (
    <NoteList
      notes={order
        .filter((one) => one.item.key === item.key && one.mark.text.trim())
        .map(
          ({ mark, own, reply }): Listed => ({
            ...{ mark, own, reply },
            number: numberOf.get(mark.key) ?? 1,
          }),
        )}
      onOpen={(mark) => reopen(mark, item)}
      {...(onMark && item.round === round
        ? { onRemove: (mark: Mark) => onMark({ ...mark, text: "" }) }
        : {})}
    />
  );

  const one = (id: string) => items.find(({ key }) => key === id);
  const current = one(large ?? "") ?? now[0];
  const under = open && now.find(({ answer }) => answer === open.mark.at.answer);

  const mp4 = film && current && /\.mp4$/i.test(current.path) ? current.path : undefined;
  const timelines = useTimelines(client, slug, mp4 ? [{ path: mp4, revision }] : []);
  const line = timelines.get(mp4 ?? "");
  const pictures = usePictures(client, slug, mp4, revision, line);
  const pins = order.flatMap(({ mark, item }): Pin[] => {
    if (mark.time === undefined || !inView(item) || !mark.text.trim()) return [];
    const note: Note = {
      id: mark.key,
      kind: "frame",
      where: { time: mark.time },
      text: mark.text,
      state: "open",
    };
    return [{ note, number: numberOf.get(mark.key) ?? 1, from: mark.time }];
  });
  const toPin = ({ note }: Pin) => {
    const at = order.find(({ mark }) => mark.key === note.id);
    if (at) go(at.mark, at.item);
  };

  const deck = clips.length > 0 && (
    <section className="deck" aria-label="Player">
      <Controls
        transport={group}
        fps={rate}
        numbered={numbered}
        checking={checking}
        offset={0}
        muted={quiet}
        onMute={setQuiet}
        silent={false}
        disabled={ready.size === 0}
        {...(large === undefined && clips.length > 1
          ? { plays: clips.length === 2 ? "Play both" : "Play all three" }
          : {})}
      />
      <Timeline
        transport={group}
        of={film ? "film" : "clips"}
        rate={rate}
        offset={0}
        enabled={numbered}
        checking={checking}
        scenes={[]}
        pictures={mp4 ? pictures : { why: "No small pictures of this one." }}
        sound={soundOf(line)}
        rows={1}
        folded={false}
        pins={pins}
        holdsNotes={order.some(({ mark }) => mark.time !== undefined && mark.text.trim())}
        selected={open?.mark.key}
        onPick={toPin}
        onPickMany={toPin}
      />
    </section>
  );

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the focus where it is */}
      <div
        ref={main}
        className="watch"
        tabIndex={-1}
        data-of={film ? "film" : "answers"}
        data-large={large === undefined ? undefined : ""}
        // A press on a key leaves the keyboard where it was, so that Space stays the player's.
        onMouseDown={(event) => {
          if (!open && (event.target as Element).closest(".clip-key, .segmented")) {
            event.preventDefault();
          }
        }}
      >
        {film ? (
          <>
            <div className="film-frames">
              {items.map((item) => (
                <div key={item.key} className="film-frame" data-now={inView(item) ? "" : undefined}>
                  {picture(item)}
                </div>
              ))}
            </div>
            <div className="clip-keys">
              {before.length > 0 && (
                <Segmented label="Round">
                  {others.map(({ key, title, round: of }) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={key === large}
                      title="X shows the other one at the same second"
                      onClick={() => show(key)}
                    >
                      {title}
                      {of === round && <span className="sr-only">, the new one</span>}
                    </button>
                  ))}
                </Segmented>
              )}
              {current && noteKey(current)}
              {onMark && current?.round === round && (
                <p className="muted clip-hint">Or drag on the picture to mark a place.</p>
              )}
            </div>
          </>
        ) : (
          <Choices
            step={step}
            answers={answers}
            files={files}
            source={source}
            picked={picked}
            onPick={
              onPick &&
              ((id) => {
                // Nothing is picked out of sight.
                if (large !== undefined) setLarge(id);
                onPick(id);
              })
            }
            pens={{ text: () => "", sent: [] }}
            large={large}
            watched={{
              picture: (id) => {
                const item = one(id);
                return (
                  item && (
                    <>
                      {picture(item)}
                      {keys(item)}
                    </>
                  )
                );
              },
              notes: (id) => {
                const item = one(id);
                return item && list(item);
              },
            }}
          />
        )}
        {open && under && onMark && (
          <NoteField
            key={open.mark.key}
            mark={open.mark}
            on={film ? "the film" : under.title}
            size={sizeOf(under)}
            second={open.second}
            onWrite={write}
            onDone={done}
            onRemove={() => {
              onMark({ ...open.mark, text: "" });
              done(true);
            }}
          />
        )}
      </div>
      {film && current && <div className="film-notes">{list(current)}</div>}
      {deck && props.foot && createPortal(deck, props.foot)}
    </>
  );
}

const held = (files: Files, path: string) => ({
  path,
  files,
  media: files.media.find((one) => one.path === path),
});

const NO_LINE = { say: "Drawing the sound." };
function soundOf(line: TimelineState | undefined) {
  if (!line || line === "making") return NO_LINE;
  if ("why" in line) return { say: line.why };
  return {
    lanes: line.timeline.lanes.map(({ part, peaks }) => ({ key: part, label: words(part), peaks })),
  };
}
