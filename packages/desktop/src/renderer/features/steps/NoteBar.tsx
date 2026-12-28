/**
 * The one bar of every step: his notes, and his answer. It is small until he writes: a press, a
 * letter or a thing he chooses opens it. Nothing he wrote leaves it but by his own hand.
 */
import { type FindMark, ROOM_TEXT_MAX, type RoomFilmResponse, STEP_NAMES } from "@framevise/spec";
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
import { type About, isWhole, type Mark } from "../../shared/review/draft.ts";
import type { Size } from "../../shared/review/model.ts";
import { Button, Icon } from "../../shared/ui/index.ts";
import { looksOf, oneOf, type Thing } from "./explore/things.ts";
import { lacksPick, onYes, sendWords, waiting, wider, wrote, yesWords } from "./model.ts";
import { onNow } from "./plan/order.ts";
import { pictureOf, Still, shownFor, Thumb } from "./Thumb.tsx";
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
  const { writing, order } = draft;
  const half = writing?.text.trim() ? writing : undefined;
  const hint = useId();
  const off = !online || sending;
  const team = turn === "team";
  const moments = detail.gates.find(({ gate }) => gate.gate_id === at.gateId)?.submission?.shown
    ?.sheet.moments;

  // The keyboard goes where the words go, after those that are there.
  const key = writing?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another note takes the keyboard again
  useLayoutEffect(() => {
    const text = field.current;
    if (!open || !text) return;
    text.focus({ preventScroll: true });
    text.setSelectionRange(text.value.length, text.value.length);
  }, [open, key]);

  const back = () => {
    // Space and the arrows are the player's again at once; elsewhere the bar keeps the keyboard.
    requestAnimationFrame(() => {
      const player = document.querySelector<HTMLElement>(
        '.watch, .moment-key[aria-pressed="true"]',
      );
      (player ?? box.current?.querySelector<HTMLElement>(".bar-write"))?.focus({
        preventScroll: true,
      });
    });
  };
  const add = () => {
    bar.add();
    back();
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
  const url = (path: string) => client.mediaUrl(detail.film, path, revision);
  const about = (mark: Mark) => <Thumb mark={mark} detail={detail} url={url} />;
  const onWhat = (mark: About) =>
    // Its second may be another by now: he moved it, or one before it.
    mark.at.moment !== undefined && moments && order
      ? `On ${onNow(moments, order.put, { of: mark.at.moment, time: mark.time })}`
      : isWhole(mark)
        ? "On all of it"
        : `On ${mark.on ?? "this"}`;
  const said = useSaid(bar, detail);
  // The button he sent it with is gone: the keyboard stays here.
  const told = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said && document.activeElement === document.body) told.current?.focus();
  }, [said]);

  if (open && writing) {
    const size = pictureOf(writing, shownFor(detail, writing));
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
              const shown = shownFor(detail, writing);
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
        <Words
          field={field}
          asks={writing.fresh === undefined ? undefined : "What do we see?"}
          label={`Your note ${onWhat(writing).replace(/^O/, "o")}`}
          hint={hint}
          text={writing.text}
          onText={bar.type}
          onDone={add}
        />
        <span id={hint} className="sr-only">
          Return adds it to your notes. Shift and Return start a new line. Escape puts it away and
          keeps your words.
        </span>
        {half && (
          <Button className="bar-send" onClick={add}>
            Add
          </Button>
        )}
      </Bar>
    );
  }

  const shown = detail.gates.find(({ gate }) => gate.gate_id === at.gateId)?.submission?.shown;
  const lacks = shown && lacksPick(step, shown.sheet, draft);
  const answers = turn === "answer" || turn === "change";
  const news = turn === "elsewhere" || (turn === "answer" && bar.news);
  const owed = waiting(draft);
  // Before the first thing is shown he adds to his idea.
  const says =
    team && step === "intent" && !shown
      ? "Add something"
      : turn === "change" && owed + draft.earlier.length === 0 && !thing
        ? "Ask for one more change"
        : "Write a note";
  /** The film ends with a yes, so with notes that wait only the change is offered. */
  const film = step === "cut";
  const asks = answers && !thing && !aside;
  const sends = owed > 0 && (asks || team);
  const yes = turn === "answer" && shown !== undefined && asks && !(film && owed > 0);
  /** Notes are sent first of all; rows he only changed go with a yes. */
  const sendsFirst = team || film || wrote(draft);
  return (
    <Bar
      box={box}
      open={false}
      strip={
        error && (
          <p className="bar-strip" role="alert">
            {error}
          </p>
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
          {thing && <Press {...thing} url={url} />}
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
          {yes && (
            <Button
              variant={sends && sendsFirst ? "plain" : "decide"}
              className="bar-yes"
              disabled={off || lacks !== undefined}
              title={lacks ? undefined : onYes(step, shown.sheet)}
              onClick={() => bar.answer("approve")}
            >
              {sending ? "Sending" : (lacks ?? yesWords(step, shown.sheet, draft))}
            </Button>
          )}
          {sends && (
            <Button
              variant={sendsFirst ? "decide" : "plain"}
              className="bar-change"
              disabled={off}
              onClick={team ? bar.tell : () => bar.answer("changes")}
            >
              {sending && !yes ? "Sending" : sendWords(draft)}
            </Button>
          )}
        </>
      )}
      <span className="sr-only">{owed > 0 && yes && "Your notes go with either answer."}</span>
    </Bar>
  );
}

function Bar(props: {
  box: React.RefObject<HTMLElement | null>;
  open: boolean;
  strip: ReactNode;
  onKeyDown?(event: KeyboardEvent): void;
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
      <div className="bar-row">{props.children}</div>
    </section>
  );
}

/** What was just sent, and whether the team has it: only the engine knows, and only then is it said. */
function useSaid(bar: BarState, { notes, work }: RoomFilmResponse) {
  const { sent } = bar;
  const mine = notes.filter(({ id }) => sent?.notes.includes(id));
  const heard = mine.length > 0 && mine.every(({ read }) => read);
  // A helper that comes back wakes the Director, and he reads it then.
  const alone = mine.length > 0 && !heard && work?.away === true && work.director === "away";
  const [over, setOver] = useState<string>();
  const now = sent && `${sent.notes.join() || "answer"} ${heard}`;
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
        ? "Sent. Nobody is listening, so it is kept until you go on in the chat."
        : "Sent",
  };
}

function Words(props: {
  field: React.RefObject<HTMLTextAreaElement | null>;
  /** What stands in the empty field. */
  asks?: string | undefined;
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
      placeholder={props.asks ?? "What should change?"}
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
