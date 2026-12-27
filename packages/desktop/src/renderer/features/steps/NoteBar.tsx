/**
 * The one bar of every step: his notes, and his answer. It is small until he writes: a press, a
 * letter or a thing he chooses opens it. Nothing he wrote leaves it but by his own hand.
 */
import {
  type FindMark,
  ROOM_TEXT_MAX,
  type RoomFilmResponse,
  type RoomTable,
  type Shown,
  STEP_NAMES,
  type Verdict,
} from "@framevise/spec";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { RoomClient } from "../../shared/engine/index.ts";
import { type About, bringBack, isWhole, type Mark, writeMark } from "../../shared/review/draft.ts";
import type { Size } from "../../shared/review/model.ts";
import { Button, Icon } from "../../shared/ui/index.ts";
import { looksOf, oneOf, type Thing } from "./explore/things.ts";
import {
  changeWords,
  counted,
  lacksPick,
  onYes,
  struck,
  waiting,
  wider,
  yesWords,
} from "./model.ts";
import type { BarState } from "./use-pen.ts";

/** How long "Sent" is there to be read. */
const SENT_MS = 2_600;
/** The same, where it says more. */
const LONG_MS = 7_000;

/** Any letter, an accent on its way to one, or a sign that a sentence starts with. */
const WRITES = /^(?:\p{L}|[¿¡“"'(]|Dead)$/u;

export function NoteBar(props: {
  bar: BarState;
  detail: RoomFilmResponse;
  client: RoomClient;
  /** Changes when the files must be loaded again. */
  revision: string;
  online: boolean;
  onOpen(gateId: string): void;
  /** What he answers is not before his eyes: a yes waits until it is. */
  aside?: boolean;
  /** What of the table he has open, to be answered with one press. */
  thing?: { thing: Thing; onMark(mark: FindMark): void } | undefined;
}) {
  const { thing, aside = false } = props;
  const { bar, detail, client, revision, online, onOpen } = props;
  const { at, draft, update, open, sending, error, held } = bar;
  const { turn, step } = at;
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [listed, setListed] = useState(false);
  const { writing, marks = [], earlier } = draft;
  const half = writing?.text.trim() ? writing : undefined;
  const { changes, notes } = counted({ marks });
  const waits = changes > 0 && notes === 0 ? "change" : "note";
  const list = listed && !open && marks.length + earlier.length > 0;
  const hint = useId();
  const off = !online || sending;
  const team = turn === "team";
  const sheetOf = (mark: About) =>
    detail.gates.find(({ gate }) => gate.stage === mark.at.step)?.submission?.shown;

  // The keyboard goes where the words go, after those that are there.
  const key = writing?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another note takes the keyboard again
  useLayoutEffect(() => {
    const text = field.current;
    if (!open || !text) return;
    text.focus({ preventScroll: true });
    text.setSelectionRange(text.value.length, text.value.length);
    setListed(false);
  }, [open, key]);

  const back = () => {
    // Space and the arrows are the player's again at once; elsewhere the bar keeps the keyboard.
    requestAnimationFrame(() => {
      const player = document.querySelector<HTMLElement>(".watch");
      (player ?? box.current?.querySelector<HTMLElement>(".bar-write"))?.focus({
        preventScroll: true,
      });
    });
  };
  const add = () => {
    bar.add();
    if (!team || !half) back();
  };

  const latest = useRef({ bar, half });
  latest.current = { bar, half };
  useEffect(() => {
    const type = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.repeat) return;
      if (event.altKey && event.key !== "Dead") return;
      const on = event.target as HTMLElement;
      if (!WRITES.test(event.key) || box.current?.closest("[inert]")) return;
      if (on.closest("textarea, input:not([type=range]), select")) return;
      // Before the letter is written, so that it is the first one in the field.
      if (latest.current.bar.open) field.current?.focus({ preventScroll: true });
      else flushSync(() => latest.current.bar.start());
    };
    const press = (event: PointerEvent) => {
      const on = event.target as Element;
      if (!latest.current.bar.open || box.current?.contains(on)) return;
      // He may play and look around with words in the bar. A press beside it all puts it away.
      const uses = on.closest("button, a, input, .frame, .deck, .track, [data-open]");
      if (!uses || !latest.current.half) latest.current.bar.close();
    };
    addEventListener("keydown", type);
    addEventListener("pointerdown", press);
    return () => {
      removeEventListener("keydown", type);
      removeEventListener("pointerdown", press);
    };
  }, []);

  const point = (region: Mark["region"]) =>
    update((d) => (d.writing ? { ...d, writing: { ...d.writing, region } } : d));
  const about = (mark: Mark) => (
    <Thumb
      mark={mark}
      file={fileFor(mark, sheetOf(mark), detail.table)}
      url={(path) => client.mediaUrl(detail.film, path, revision)}
    />
  );
  const onWhat = (mark: About) =>
    isWhole(mark) ? (team ? "To the team" : "On the whole film") : `On ${mark.on ?? "this"}`;
  const said = useSaid(bar, detail);
  // The button he sent it with is gone: the keyboard stays here.
  const told = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said && document.activeElement === document.body) told.current?.focus();
  }, [said]);

  if (open && writing) {
    const size = pictureOf(writing, sheetOf(writing));
    const wide = isWhole(writing);
    return (
      <Bar
        box={box}
        open
        strip={
          error ? (
            <p className="bar-strip" role="alert">
              {error}
            </p>
          ) : (
            held && (
              <p className="bar-strip" data-yours="" role="status">
                <span className="bar-dot" />
                <strong>{STEP_NAMES[held]} is ready</strong> No hurry, finish your note.
              </p>
            )
          )
        }
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          bar.close();
          back();
        }}
      >
        {wide ? (
          <span className="bar-on">{onWhat(writing)}</span>
        ) : (
          <button
            type="button"
            className="bar-on"
            title="Write on more than this"
            onClick={() => {
              const shown = sheetOf(writing);
              const { key: same, text } = writing;
              const next = shown ? wider(writing, shown.sheet) : { at: { step } };
              update((d) => ({ ...d, writing: { ...next, key: same, text } }));
              field.current?.focus({ preventScroll: true });
            }}
          >
            {about(writing)}
            <span dir="auto">{onWhat(writing)}</span>
          </button>
        )}
        {size && <Place mark={writing} size={size} onPlace={point} />}
        {marks.length > 0 && (
          <Count
            n={marks.length}
            of={waits}
            open={false}
            onPress={() => {
              bar.close();
              setListed(true);
            }}
          />
        )}
        <Words
          field={field}
          label={`Your note ${wide && team ? "to the team" : onWhat(writing).replace(/^O/, "o")}`}
          hint={hint}
          text={writing.text}
          onText={bar.type}
          onDone={add}
        />
        <span id={hint} className="sr-only">
          {team ? "Return sends it" : "Return adds it"}. Shift and Return start a new line. Escape
          puts it away and keeps your words.
        </span>
        {half && (
          <Button className="bar-send" disabled={off} onClick={add}>
            {team && !held ? "Send" : "Add"}
          </Button>
        )}
      </Bar>
    );
  }

  const shown = detail.gates.find(({ gate }) => gate.gate_id === at.gateId)?.submission?.shown;
  const lacks = shown && lacksPick(step, shown.sheet, draft);
  const answers = turn === "answer" || turn === "change";
  const news = turn === "elsewhere" || (turn === "answer" && bar.news);
  const plain = draft.earlier.length + marks.length === 0;
  // Before the first thing is shown he adds to his idea.
  const first = team && step === "intent" && !shown;
  const says = first
    ? "Add something"
    : team && !thing
      ? "Write to the team"
      : turn === "change" && plain && !thing
        ? "Ask for one more change"
        : plain && !thing
          ? "Write a note"
          : "Write";
  /** The film ends with a yes, so with notes that wait only the change is offered. */
  const film = step === "cut";
  const owed = film ? waiting(draft) : marks.length;
  const send = (verdict: Verdict) => () => {
    setListed(false);
    bar.answer(verdict);
  };
  return (
    <Bar
      box={box}
      open={list}
      strip={
        error && (
          <p className="bar-strip" role="alert">
            {error}
          </p>
        )
      }
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !list) return;
        event.stopPropagation();
        setListed(false);
        requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".bar-count")?.focus());
      }}
      above={
        list && (
          <List
            marks={marks}
            earlier={earlier}
            about={about}
            onWhat={(mark) => (mark.was === undefined ? onWhat(mark) : (mark.on ?? ""))}
            onEdit={bar.edit}
            onDelete={(mark) => update((d) => writeMark(d, { ...mark, text: "" }))}
            onAgain={(at) => update((d) => bringBack(d, at))}
            onDrop={(at) =>
              update((d) => ({ ...d, earlier: d.earlier.filter(({ key }) => key !== at) }))
            }
          />
        )
      }
    >
      <div className="bar-news" role="status">
        {said ? (
          <p ref={told} tabIndex={-1} className="bar-said" data-heard={said.heard ? "" : undefined}>
            {said.heard ? <span className="bar-dot" /> : <Icon name="done" />}
            {said.words}
          </p>
        ) : (
          news && (
            <p className="bar-ready">
              <span className="bar-dot" />
              {STEP_NAMES[step]} is ready
            </p>
          )
        )}
      </div>
      {!said && (
        <>
          {turn === "elsewhere" && (
            <Button className="bar-send" onClick={() => onOpen(at.gateId)}>
              Go there
            </Button>
          )}
          {thing && (
            <Press {...thing} url={(path) => client.mediaUrl(detail.film, path, revision)} />
          )}
          {!plain && !thing && (
            <Count
              n={marks.length}
              of={waits}
              before={earlier.length}
              open={list}
              onPress={() => setListed(!list)}
            />
          )}
          {half && !isWhole(half) && <span className="bar-on">{about(half)}</span>}
          <button
            type="button"
            className="bar-write"
            aria-label={half ? `Go on with your note: ${half.text}` : undefined}
            onClick={bar.start}
          >
            <Icon name="pencil" />
            {half ? <span className="bar-half">{half.text}</span> : says}
          </button>
          {half && (
            <button
              type="button"
              className="bar-square"
              aria-label="Throw this note away"
              title="Throw away"
              onClick={() => update(({ writing: _, ...d }) => d)}
            >
              <Icon name="bin" />
            </button>
          )}
          {list && <span className="bar-gap" />}
          {answers && !thing && !aside && owed > 0 && (
            <Button
              {...(film ? { variant: "decide" } : {})}
              className="bar-change"
              disabled={off}
              onClick={send("changes")}
            >
              {film ? changeWords(owed) : "Change this"}
            </Button>
          )}
          {turn === "answer" && shown && !thing && !aside && !(film && owed > 0) && (
            <Button
              variant="decide"
              className="bar-yes"
              disabled={off || lacks !== undefined}
              title={lacks ? undefined : onYes(step, shown.sheet)}
              onClick={send("approve")}
            >
              {sending ? "Sending" : (lacks ?? yesWords(step, shown.sheet, draft))}
            </Button>
          )}
        </>
      )}
      <span className="sr-only">
        {waiting(draft) > 0 && turn === "answer" && "Your notes go with either answer."}
      </span>
    </Bar>
  );
}

function Bar(props: {
  box: React.RefObject<HTMLElement | null>;
  open: boolean;
  strip: ReactNode;
  above?: ReactNode;
  onKeyDown(event: KeyboardEvent): void;
  children: ReactNode;
}) {
  return (
    <section
      ref={props.box}
      id="note-bar"
      className="note-bar"
      aria-label="Your notes and your answer"
      data-open={props.open ? "" : undefined}
      onKeyDown={props.onKeyDown}
    >
      {props.strip}
      {props.above}
      <div className="bar-row">{props.children}</div>
    </section>
  );
}

/** What was just sent, and whether the team has it: only the engine knows, and only then is it said. */
function useSaid(bar: BarState, { notes, work }: RoomFilmResponse) {
  const { sent } = bar;
  const mine = notes.find(({ id }) => id === sent?.note);
  const heard = Boolean(mine?.read);
  const alone = Boolean(mine) && !heard && work?.director === "away";
  const [over, setOver] = useState<string>();
  const now = sent && `${sent.note ?? "answer"} ${heard}`;
  useEffect(() => {
    if (!now) return;
    const timer = setTimeout(() => setOver(now), alone ? LONG_MS : SENT_MS);
    return () => clearTimeout(timer);
  }, [now, alone]);
  useEffect(() => {
    if (!sent) setOver(undefined);
  }, [sent]);
  if (!now || over === now) return undefined;
  return {
    heard,
    words: heard
      ? "The team has it"
      : alone
        ? "Sent. Nobody listens now, so it waits until you go on in the chat."
        : "Sent",
  };
}

function Count(props: { n: number; of: string; before?: number; open: boolean; onPress(): void }) {
  const { n, of, before = 0, open, onPress } = props;
  return (
    <button type="button" className="bar-count" aria-expanded={open} onClick={onPress}>
      <b>{n || before}</b>
      {(n || before) === 1 ? of : `${of}s`}
      {n === 0 && " from before"}
      <Icon name={open ? "down" : "up"} />
    </button>
  );
}

function Words(props: {
  field: React.RefObject<HTMLTextAreaElement | null>;
  label: string;
  hint: string;
  text: string;
  onText(text: string): void;
  onDone(): void;
}) {
  const [cut, setCut] = useState(false);
  return (
    <textarea
      ref={props.field}
      className="bar-text"
      aria-label={props.label}
      aria-describedby={props.hint}
      placeholder="What should change?"
      rows={1}
      maxLength={ROOM_TEXT_MAX}
      value={props.text}
      // More stands above: the first line in view fades.
      data-cut={cut ? "" : undefined}
      onScroll={(event) => setCut(event.currentTarget.scrollTop > 4)}
      onChange={(event) => props.onText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        props.onDone();
      }}
    />
  );
}

/** What he says of the thing he has open: one press each, and another one takes it back. */
function Press(props: { thing: Thing; onMark(mark: FindMark): void; url(path: string): string }) {
  const { thing, onMark, url } = props;
  const { mark, kind } = thing;
  const [look] = looksOf(thing);
  if (thing.failed) return null;
  return (
    <>
      <span className="bar-on">
        {look && <Still file={look} url={url} />}
        <span>On {oneOf[kind]}</span>
      </span>
      <Button
        className="bar-like"
        aria-pressed={mark === "like"}
        onClick={() => onMark(mark === "like" ? "none" : "like")}
      >
        <Icon name="heart" />
        Like
      </Button>
      <Button
        className="bar-no"
        aria-pressed={mark === "no"}
        onClick={() => onMark(mark === "no" ? "none" : "no")}
      >
        No
      </Button>
      <span className="bar-part" />
    </>
  );
}

/** The picture or clip that a note is on. */
function fileFor({ at }: About, shown: Shown | undefined, table?: RoomTable) {
  if (at.find) {
    const media = table?.finds.find(({ id }) => id === at.find)?.media;
    return media?.find(({ w }) => w);
  }
  const path = at.answer
    ? shown?.sheet.answers?.find(({ id }) => id === at.answer)?.file
    : at.row
      ? undefined
      : shown?.sheet.file;
  return shown?.media.find((one) => one.path === path);
}

/** The size of the picture a place can be marked on. */
function pictureOf(mark: About, shown: Shown | undefined): Size | undefined {
  const { w, h } = fileFor(mark, shown) ?? {};
  // Only the steps that are watched have a picture to point at.
  const watched = ["looks", "moment", "cut"].includes(mark.at.step);
  return watched && w && h && !isWhole(mark) ? { w, h } : undefined;
}

/** The thing itself, small: a clip at the second of the note. */
function Thumb({
  mark,
  file,
  url,
}: {
  mark: Mark;
  file: ReturnType<typeof fileFor>;
  url(path: string): string;
}) {
  return file && !isWhole(mark) ? <Still file={file} time={mark.time} url={url} /> : null;
}

function Still({
  file,
  time,
  url,
}: {
  file: { path: string; seconds?: number | undefined };
  time?: number | undefined;
  url(path: string): string;
}) {
  return (
    <span className="bar-thumb">
      {file.seconds === undefined ? (
        <img crossOrigin="anonymous" src={url(file.path)} alt="" />
      ) : (
        <video
          key={time}
          crossOrigin="anonymous"
          src={`${url(file.path)}#t=${time ?? 0}`}
          muted
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
        />
      )}
    </span>
  );
}

/** A place in the picture, without the mouse: the arrow keys move it, and with Shift they size it. */
function Place(props: { mark: Mark; size: Size; onPlace(region: Mark["region"]): void }) {
  const { mark, size, onPlace } = props;
  const { region } = mark;
  const steer = (event: KeyboardEvent) => {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ] as [number, number] | undefined;
    if (!way || !region) return;
    event.preventDefault();
    const [dx, dy] = [way[0] * Math.round(size.w / 40), way[1] * Math.round(size.h / 40)];
    const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
    onPlace(
      event.shiftKey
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
    );
  };
  return (
    <button
      type="button"
      className="bar-square bar-place"
      aria-pressed={region !== undefined}
      aria-label="A place in the picture. Arrow keys move it, with Shift they size it."
      title={region ? "Leave the place out" : "Point at a place, or drag on the picture"}
      onKeyDown={steer}
      onClick={() =>
        onPlace(
          region
            ? undefined
            : {
                x: Math.round(size.w * 0.35),
                y: Math.round(size.h * 0.35),
                w: Math.round(size.w * 0.3),
                h: Math.round(size.h * 0.3),
              },
        )
      }
    >
      <Icon name="place" />
    </button>
  );
}

function List(props: {
  marks: readonly Mark[];
  earlier: BarState["draft"]["earlier"];
  about(mark: Mark): ReactNode;
  onWhat(mark: Mark): string;
  onEdit(mark: Mark): void;
  onDelete(mark: Mark): void;
  onAgain(key: string): void;
  onDrop(key: string): void;
}) {
  const { marks, earlier, about, onWhat } = props;
  return (
    <div className="bar-list">
      <ul aria-label="Your notes">
        {marks.map((mark) =>
          mark.was !== undefined ? (
            <li key={mark.key} data-change="">
              <span className="bar-on">
                <span dir="auto">{onWhat(mark)}</span>
              </span>
              <p dir="auto">
                <s>
                  <span className="sr-only">not </span>
                  {struck(mark.was, mark.text)}
                </s>{" "}
                {mark.text}
              </p>
              <Button
                className="bar-again"
                aria-label={`Undo: ${onWhat(mark)} is ${mark.was} again`}
                onClick={() => props.onDelete(mark)}
              >
                Undo
              </Button>
            </li>
          ) : (
            <li key={mark.key}>
              <span className="bar-on">
                {about(mark)}
                <span dir="auto">{onWhat(mark)}</span>
              </span>
              <p dir="auto">{mark.text}</p>
              <button
                type="button"
                className="bar-square"
                aria-label={`Change your note ${onWhat(mark)}`}
                title="Change"
                onClick={() => props.onEdit(mark)}
              >
                <Icon name="pencil" />
              </button>
              <button
                type="button"
                className="bar-square"
                aria-label={`Delete your note ${onWhat(mark)}`}
                title="Delete"
                onClick={() => props.onDelete(mark)}
              >
                <Icon name="bin" />
              </button>
            </li>
          ),
        )}
        {/* Words on what is no longer there are not sent unless he says so. */}
        {earlier.map(({ key, on, text }) => (
          <li key={key} data-before="">
            <span className="bar-on" dir="auto">
              From before{on && `, ${on}`}
            </span>
            <p dir="auto">{text}</p>
            <Button className="bar-again" onClick={() => props.onAgain(key)}>
              Use it
            </Button>
            <button
              type="button"
              className="bar-square"
              aria-label={`Delete: ${text}`}
              title="Delete"
              onClick={() => props.onDrop(key)}
            >
              <Icon name="bin" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
