/**
 * His comments and his answer, on every step: a small box at the bottom right that opens into the
 * panel at the right. The step says what is selected, what may be done to it and what words in the
 * field may mean; this works out the buttons, and both the box and the panel show the same ones.
 */
import { type CameAt, type RoomFilmResponse, STEP_NAMES, type StepId } from "@framevise/spec";
import {
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { type Draft, says } from "../../../shared/review/draft.ts";
import { move, moved, onTheSpot, still } from "../../../shared/ui/move.ts";
import { cameLine, numbersIn, roundNow, sentLine, threadOf, WRITES } from "../comments.ts";
import type { Door } from "../compare/use-stage.tsx";
import { askedBy, goesOn, lacksPick, onYes, waiting, yesWords } from "../model.ts";
import { openOf, picksWait, type Said, talkOf } from "../talk.ts";
import type { BarState } from "../use-pen.ts";
import { STOPPED } from "../who.ts";
import { Box } from "./Box.tsx";
import type { Action } from "./Menu.tsx";
import { Panel } from "./Panel.tsx";
import { RoomContext } from "./room.ts";
import type { Topics } from "./topic.ts";
import { useSuggest } from "./use-suggest.ts";

export interface Selected {
  /** What a comment that is begun now would be on, after "On": a title in its quotes. */
  name: string;
  src?: string | undefined;
  icon?: string | undefined;
  /** A picture that the step draws itself, and a name that changes as it plays. */
  picture?: ReactNode;
  live?: ReactNode;
  /** While he writes: makes the comment about more than this. */
  onWider?: (() => void) | undefined;
  /** And back to the second he stands on. */
  onSecond?: (() => void) | undefined;
  /** What a comment can be about, in one list; it stands in the place of `name` and the two above. */
  topics?: Topics | undefined;
}

export interface Main {
  label: string;
  onPress(): void;
  /** `go` is the step's yes, `write` finishes what he writes, `light` leads back. */
  tone: "go" | "plain" | "write" | "light";
  disabled?: boolean | undefined;
  title?: string | undefined;
  /** What it does, in a few words under it: in the panel, where two large ones stand together. */
  under?: string | undefined;
  className?: string;
}

/** The one key for all that waits: "Send 3 comments to the Director", and shorter on the closed box. */
export function sendWords(comments: number, changes: number, closed = false): string {
  const many = (n: number, one: string) => (n > 0 ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
  const all = [...many(comments, "comment"), ...many(changes, "change")];
  return `Send ${all.join(" and ")}${closed || all.length === 2 ? "" : " to the Director"}`;
}

export interface Suggestion {
  icon: "earlier" | "later" | "plus" | "bin" | "length" | "mix" | "pencil";
  label: string;
  onPress(): void;
}

/** What words in the field ask to be done, as the step reads them. */
export interface Doing {
  /** "Move The peck after 8". */
  says: string;
  icon: Suggestion["icon"];
  /** On the main button: "Move it". */
  verb: string;
  run(): void;
  /** It goes on in the field, so the keyboard stays there. */
  writes?: boolean | undefined;
}

export interface StepBarProps {
  /** None where there is nobody to write to, and while he looks back. */
  bar: BarState | undefined;
  detail: RoomFilmResponse;
  online: boolean;
  selected: Selected;
  /** The empty field: what a comment would be about. */
  asks: string;
  /** The same on the closed box. */
  closed?: string | undefined;
  actions: readonly Action[];
  read?: ((text: string) => Doing | undefined) | undefined;
  /** What a yes takes that the screen shows large and the button names, where he pressed none. */
  pick?: string | undefined;
  /** The words of the yes, where the step says them itself. */
  yes?: string | undefined;
  /** While he compares, this stands in the place of the yes. */
  others?: Main | undefined;
  /** Opens what he can compare, large. */
  door?: Door | undefined;
  /** Why there is no yes yet, in one quiet line. */
  later?: string | undefined;
  /** The way to where the answer is given, where it is not given here. */
  onward?: Main | undefined;
  /** He looks back: nothing to write or to answer, and the one way on. */
  back?: { to: StepId; go(): void } | undefined;
  /** Shows what an answer of the Director points at. */
  see?: ((at: CameAt) => void) | undefined;
  /** Plays from one second to another, and is then back where he was. */
  around?: ((from: number, to: number) => void) | undefined;
  onOpen(gateId: string): void;
}

/** His pick alone: what goes along with it is said after it. */
const bare = ({ writing: _, order: __, ...draft }: Draft): Draft => ({ ...draft, marks: [] });

/** What came of a round, once he has seen it, is not said again. */
const SEEN = "fv-seen:";

const wasSeen = (key: string) =>
  typeof localStorage !== "undefined" && localStorage.getItem(key) !== null;

/** Where the window has no width for both, a panel does not come by itself over the page. */
const roomy = () => typeof matchMedia === "undefined" || matchMedia("(min-width: 761px)").matches;

/**
 * The panel of a step he looks back at, as he left it. Until he says either way it is there where
 * the step has comments of his.
 */
let looking: boolean | undefined;

export function StepBar(props: StepBarProps) {
  const { bar, back, detail } = props;
  const room = useContext(RoomContext);
  const [readBack, setReadBack] = useState(looking);
  if (!room) return null;
  const step = room.step;
  const draft = bar?.draft;
  const here = bar && bar.at.step === step ? bar.draft : undefined;
  const rounds = threadOf({
    detail,
    step,
    draft: here,
    flying: bar?.flying,
    writing: draft?.writing?.key,
  });
  const open = bar ? bar.open : Boolean(back) && (readBack ?? (rounds.length > 0 && roomy()));
  const note = (next: boolean) => {
    move("side", () => {
      looking = next;
      setReadBack(next);
    });
  };
  return (
    <Both
      {...{ ...props, step, open, rounds, room }}
      said={talkOf({ detail, step, rounds })}
      // One that is there by itself takes the keyboard from nothing.
      quiet={Boolean(back) && readBack === undefined}
      readBack={note}
      numbers={numbersIn(rounds, roundNow(detail, step))}
    />
  );
}

function Both(
  props: StepBarProps & {
    step: StepId;
    open: boolean;
    rounds: ReturnType<typeof threadOf>;
    said: readonly Said[];
    numbers: ReadonlyMap<string, number>;
    room: NonNullable<React.ContextType<typeof RoomContext>>;
    quiet: boolean;
    readBack(open: boolean): void;
  },
) {
  const { bar, back, detail, online, read, onOpen, step, open, rounds, room, said } = props;
  const suggest = useSuggest(detail, room.client);
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const draft = bar?.draft;
  const text = draft?.writing?.text ?? "";
  const writing = draft?.writing !== undefined && says(draft.writing);
  const turn = bar?.at.turn;
  const off = !online || Boolean(bar?.sending);

  const doing = writing ? read?.(text) : undefined;
  /**
   * Which of the two is picked, for these words: others are read anew. It is no effect of each letter:
   * React ends a page after 50 letters that pile up and each leave it another update.
   */
  const [picked, setPicked] = useState({ text, pick: 0 });
  const pick = picked.text === text ? picked.pick : 0;
  /** He wants it as a comment after all. */
  const [asNote, setAsNote] = useState<string>();
  const understood = doing && asNote !== text ? doing : undefined;

  const close = (byHand?: boolean) => {
    if (bar) bar.close();
    else props.readBack(false);
    // By the keyboard he is back at what opened it. By hand he goes on with the film, and Space plays.
    if (!byHand)
      moved(() => requestAnimationFrame(() => opener.current?.focus({ preventScroll: true })));
  };
  const look = () => {
    if (bar) bar.look();
    else props.readBack(true);
  };
  const run = () => {
    if (!understood || !bar) return;
    bar.update(({ writing: _, ...d }) => d);
    understood.run();
    // To the part it was done to, where the arrows and undo are.
    if (understood.writes) return;
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('.strip-part[aria-selected="true"]')
        ?.focus({ preventScroll: true }),
    );
  };

  // A comment that is taken up takes the keyboard, after the words that are there.
  const key = draft?.writing?.key;
  const comparing = useRef(false);
  comparing.current = props.others !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each comment
  useLayoutEffect(() => {
    const at = field.current;
    // What he picks on the stage leaves the keyboard to the player; a letter comes here all the same.
    if (comparing.current) return;
    // A scene is pressed to go there first of all: Space plays from it.
    const { range, part, text = "" } = draft?.writing ?? {};
    if (range && !part && !text) return;
    if (!open || !key || !at || document.activeElement === at) return;
    at.focus({ preventScroll: true });
    at.setSelectionRange(at.value.length, at.value.length);
  }, [open, key]);

  // The page moves over for the panel: nothing is covered.
  useLayoutEffect(() => {
    if (!open) return;
    document.documentElement.dataset.side = "open";
    return () => {
      delete document.documentElement.dataset.side;
    };
  }, [open]);

  const latest = useRef({ bar, open, close });
  latest.current = { bar, open, close };
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.repeat) return;
      const { bar, open, close } = latest.current;
      const on = event.target as HTMLElement;
      // Something that is open over the page takes Escape first, and says so.
      if (event.key === "Escape") {
        if (!open || on.closest("[role=menu], .about, .open-thing")) return;
        event.preventDefault();
        return close();
      }
      // A letter anywhere begins a comment.
      if (event.altKey && event.key !== "Dead") return;
      if (!bar || !WRITES.test(event.key) || document.querySelector(".screens[inert]")) return;
      if (on.closest("textarea, input:not([type=range]), select, [role=menu]")) return;
      if (bar.open && bar.draft.writing) field.current?.focus({ preventScroll: true });
      // Before the letter is written, so that it is the first one in the field.
      else if (event.key === "Dead" || still()) onTheSpot(() => bar.start());
      else {
        // The field comes with the panel, and the letter waits for it.
        event.preventDefault();
        const { writing } = bar.draft;
        const had = writing && says(writing) ? writing.text : "";
        bar.start();
        return moved(() => {
          flushSync(() => latest.current.bar?.type(had + event.key));
          const at = field.current;
          at?.focus({ preventScroll: true });
          at?.setSelectionRange(at.value.length, at.value.length);
        });
      }
      field.current?.focus({ preventScroll: true });
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  // What came of his comments is said on the box until he has opened the panel.
  const came = cameLine(rounds);
  const cameKey = `${SEEN}${detail.film}.${step}.${rounds.at(-1)?.round ?? 0}.${came}`;
  const [seen, setSeen] = useState<string>();
  useEffect(() => {
    if (!open || !came) return;
    localStorage.setItem(cameKey, "1");
    setSeen(cameKey);
  }, [open, came, cameKey]);
  const news = came && seen !== cameKey && !wasSeen(cameKey) ? came : undefined;
  const way = sentLine(rounds);
  const sent =
    way && way.state !== "sending" && detail.who?.stopped
      ? { state: "stopped" as const, words: STOPPED }
      : way;

  const row = detail.gates.find(({ gate }) => gate.gate_id === bar?.at.gateId);
  const shown = row?.submission?.shown;
  const taken = draft && props.pick ? { ...draft, pick: draft.pick ?? props.pick } : draft;
  const lacks = shown && taken ? lacksPick(step, shown.sheet, taken) : undefined;
  /** All that goes with a press, the words still in the field with it. */
  const owed = draft ? waiting(draft) + draft.earlier.length : 0;
  const comments = draft
    ? (draft.marks?.filter((m) => m.was === undefined && m.key !== draft.writing?.key).length ??
        0) +
      draft.earlier.length +
      (writing ? 1 : 0)
    : 0;
  const note = comments === 1 ? "my comment" : "my comments";
  /** His messages that nobody has answered, or whose change has not come. */
  const waits = openOf(said);

  const keys: Main[] = [];
  /** What his yes answers. */
  let question: string | undefined;
  if (back) {
    keys.push({
      label: `Back to ${STEP_NAMES[back.to]}`,
      onPress: back.go,
      tone: "light",
      className: "key-back",
    });
  } else if (bar && understood && pick === 0) {
    keys.push({ label: understood.verb, onPress: run, tone: "write" });
  } else if (bar && turn === "elsewhere") {
    keys.push({
      label: `Go to ${STEP_NAMES[bar.at.step]}`,
      onPress: () => onOpen(bar.at.gateId),
      tone: "go",
    });
  } else {
    // While something of his is open or not sent, or ideas wait, the yes is there and calls for nothing.
    const calm = owed > 0 || waits > 0 || picksWait(said);
    /** With words in the field its two keys are about them; the answer comes back after them. */
    const typing = writing && open;
    const changes = owed - comments;
    if (bar && typing) {
      keys.push({
        label: "Add comment",
        onPress: () => {
          bar.add();
          field.current?.focus({ preventScroll: true });
        },
        tone: "write",
        title: "It waits here with your other comments. Nothing is sent yet.",
        className: "key-add",
      });
      // What he sees in a moment that he added himself is a part of the plan, and goes with it.
      if (draft?.writing?.fresh === undefined) {
        keys.push({
          label: "Send now",
          onPress: bar.tellNow,
          tone: "plain",
          disabled: off,
          title: "Sends this one alone. Your other comments go on waiting.",
          className: "key-now",
        });
      }
    } else if (bar && owed > 0) {
      keys.push({
        label: bar.sending ? "Sending" : sendWords(comments, changes, !open),
        onPress: bar.tell,
        tone: "go",
        disabled: off,
        title: "Your team reads it now. It approves nothing.",
        under: "They change this step and show it again",
        className: "key-send",
      });
    }
    if (props.others) keys.push({ ...props.others, disabled: off });
    else if (props.onward && !typing) {
      keys.push({ ...props.onward, tone: calm ? "plain" : props.onward.tone });
    } else if (bar && !typing && turn === "answer" && shown && taken) {
      const along =
        step === "cut" || owed === 0
          ? ""
          : `, with ${comments > 0 ? note : `${changes} ${changes === 1 ? "change" : "changes"}`}`;
      const yes = props.yes ?? yesWords(step, shown.sheet, bare(taken));
      const unsent = step === "cut" && owed > 0;
      question = askedBy(step, shown.sheet);
      keys.push({
        label: lacks ?? `${yes}${along}`,
        onPress: () => bar.answer("approve", props.pick),
        tone: calm ? "plain" : "go",
        // A newer round is here: a yes is to what he has seen.
        disabled: off || lacks !== undefined || unsent || bar.held !== undefined,
        title: bar.held
          ? "See what is new first"
          : unsent
            ? "Send or delete your comments first"
            : lacks
              ? undefined
              : onYes(step, shown.sheet),
        under: unsent
          ? "Send or delete your comments first"
          : lacks
            ? undefined
            : goesOn(step, shown.sheet, owed),
        className: "key-yes",
      });
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!bar || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      // First what was understood goes, and then the panel.
      if (understood) return setAsNote(text);
      return close();
    }
    if (understood && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      return setPicked({ text, pick: 1 - pick });
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (!writing) return;
    if (understood && pick === 0) return run();
    bar.add();
  };

  /** What became ready under his hands: it says so, and comes when he wants it. */
  const fresh = bar?.held && {
    words:
      bar.held.step !== step
        ? `${STEP_NAMES[bar.held.step]} is ready. No hurry.`
        : bar.held.round > 1
          ? "The new version is here."
          : `${STEP_NAMES[step]} is here.`,
    see: bar.see,
  };

  return (
    <>
      {open ? (
        <Panel
          {...{ ...props, keys, close, field, onKeyDown, room, writing, suggest }}
          arrived={fresh}
          open={waits}
          trouble={bar?.error}
          quiet={props.quiet}
          suggestions={
            understood && bar
              ? {
                  at: pick,
                  items: [
                    { icon: understood.icon, label: understood.says, onPress: run },
                    { icon: "pencil", label: "Add it as a comment", onPress: bar.add },
                  ],
                }
              : undefined
          }
        />
      ) : (
        <Box
          {...{ bar, detail, step, opener, news, sent, look, suggest, question }}
          keys={keys}
          later={props.later}
          arrived={fresh}
          trouble={bar?.error}
          back={Boolean(back)}
          unsent={comments}
          written={text.trim()}
          // Beside a button there is room for a few words.
          asks={
            props.closed ?? (keys.length > 0 ? "Ask, or comment" : "Ask, or say what to change")
          }
          held={rounds.reduce((sum, one) => sum + one.comments.length, 0)}
        />
      )}
      <p className="sr-only" role="status">
        {news ?? sent?.words ?? ""}
      </p>
    </>
  );
}
