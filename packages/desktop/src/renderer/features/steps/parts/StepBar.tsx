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
import { cameLine, numbersIn, roundNow, sentLine, threadOf, WRITES } from "../comments.ts";
import { lacksPick, onYes, waiting, yesWords } from "../model.ts";
import type { BarState } from "../use-pen.ts";
import { Box } from "./Box.tsx";
import type { Action } from "./Menu.tsx";
import { Panel } from "./Panel.tsx";
import { RoomContext } from "./room.ts";

export interface Selected {
  /** What a comment that is begun now would be on, after "On". */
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
}

export interface Main {
  label: string;
  onPress(): void;
  /** `go` is the step's yes, `write` finishes what he writes, `light` leads back. */
  tone: "go" | "plain" | "write" | "light";
  disabled?: boolean | undefined;
  title?: string | undefined;
  className?: string;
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
  actions: readonly Action[];
  read?: ((text: string) => Doing | undefined) | undefined;
  /** What a yes takes that the screen shows large and the button names, where he pressed none. */
  pick?: string | undefined;
  /** The words of the yes, where the step says them itself. */
  yes?: string | undefined;
  /** The way to where the answer is given, where it is not given here. */
  onward?: Main | undefined;
  /** He looks back: nothing to write or to answer, and the one way on. */
  back?: { to: StepId; go(): void } | undefined;
  /** Shows what an answer of the Director points at. */
  see?: ((at: CameAt) => void) | undefined;
  onOpen(gateId: string): void;
}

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
    looking = next;
    setReadBack(next);
  };
  return (
    <Both
      {...{ ...props, step, open, rounds, room }}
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
    numbers: ReadonlyMap<string, number>;
    room: NonNullable<React.ContextType<typeof RoomContext>>;
    quiet: boolean;
    readBack(open: boolean): void;
  },
) {
  const { bar, back, detail, online, read, onOpen, step, open, rounds, room } = props;
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const draft = bar?.draft;
  const text = draft?.writing?.text ?? "";
  const writing = text.trim() !== "";
  const turn = bar?.at.turn;
  const off = !online || Boolean(bar?.sending);

  const doing = writing ? read?.(text) : undefined;
  /** Which of the two is picked, or that he wants it as a comment after all. */
  const [pick, setPick] = useState(0);
  const [asNote, setAsNote] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words are read anew
  useEffect(() => setPick(0), [text]);
  const understood = doing && asNote !== text ? doing : undefined;

  const close = () => {
    if (bar) bar.close();
    else props.readBack(false);
    // The keyboard goes back to what opened it.
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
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
  useLayoutEffect(() => {
    const at = field.current;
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
      else flushSync(() => bar.start());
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
  const sent = sentLine(rounds);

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
  const note = comments === 1 ? "my note" : "my notes";

  const keys: Main[] = [];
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
  } else if (bar && owed > 0 && turn === "team") {
    keys.push({
      label: bar.sending ? "Sending" : "Send to the team",
      onPress: bar.tell,
      tone: "go",
      disabled: off,
      className: "key-send",
    });
  } else if (bar && owed > 0) {
    if (props.onward) keys.push(props.onward);
    else if (turn === "answer" && shown) {
      const changes = owed - comments;
      const along = comments > 0 ? note : `${changes} ${changes === 1 ? "change" : "changes"}`;
      keys.push({
        label: bar.sending ? "Sending" : (lacks ?? `${props.yes ?? "Yes"}, with ${along}`),
        onPress: () => bar.answer("approve", props.pick),
        tone: "go",
        disabled: off || lacks !== undefined,
        title: lacks ? undefined : onYes(step, shown.sheet),
        className: "key-yes",
      });
    }
    keys.push({
      label: "Another round",
      onPress: () => bar.answer("changes"),
      tone: "plain",
      disabled: off,
      title: "Send this and see it again before you say yes",
      className: "key-again",
    });
  } else if (props.onward) {
    keys.push(props.onward);
  } else if (bar && turn === "answer" && shown && taken) {
    keys.push({
      label: bar.sending ? "Sending" : (lacks ?? props.yes ?? yesWords(step, shown.sheet, taken)),
      onPress: () => bar.answer("approve", props.pick),
      tone: "go",
      disabled: off || lacks !== undefined,
      title: lacks ? undefined : onYes(step, shown.sheet),
      className: "key-yes",
    });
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
      return setPick((was) => 1 - was);
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (!writing) return;
    if (understood && pick === 0) return run();
    bar.add();
  };

  const trouble = bar?.error
    ? bar.error
    : bar?.held
      ? `${STEP_NAMES[bar.held]} is ready. No hurry, finish your comment.`
      : undefined;

  return (
    <>
      {open ? (
        <Panel
          {...{ ...props, rounds, keys, close, field, onKeyDown, trouble, room, writing }}
          quiet={props.quiet}
          alert={Boolean(bar?.error)}
          suggestions={
            understood && bar
              ? {
                  at: pick,
                  items: [
                    { icon: understood.icon, label: understood.says, onPress: run },
                    { icon: "pencil", label: "Send it as a comment", onPress: bar.add },
                  ],
                }
              : undefined
          }
        />
      ) : (
        <Box
          {...{ bar, detail, step, keys, opener, news, sent, trouble, look }}
          alert={Boolean(bar?.error)}
          back={Boolean(back)}
          unsent={comments}
          written={text.trim()}
          held={rounds.reduce((sum, one) => sum + one.comments.length, 0)}
        />
      )}
      <p className="sr-only" role="status">
        {news ?? sent?.words ?? ""}
      </p>
    </>
  );
}
