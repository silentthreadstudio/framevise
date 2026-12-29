/**
 * The bar of a step, filled: the step says what is selected, what may be done to it and what words
 * in the field may mean, and this writes, holds and sends his notes, and gives the step's yes.
 */
import { ROOM_TEXT_MAX, type RoomFilmResponse, STEP_NAMES, type StepId } from "@framevise/spec";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Icon } from "../../../shared/ui/index.ts";
import { lacksPick, onYes, sendWords, waiting, yesWords } from "../model.ts";
import { useSaid, WRITES } from "../NoteBar.tsx";
import type { BarState } from "../use-pen.ts";
import { YourNotes } from "../YourNotes.tsx";
import { Bar, type Main, type Selected, type Suggestion } from "./Bar.tsx";
import type { Action } from "./Menu.tsx";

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

export function StepBar(props: {
  /** None where there is nobody to write to, and while he looks back. */
  bar: BarState | undefined;
  detail: RoomFilmResponse;
  online: boolean;
  selected: Selected;
  /** The empty field: what a note would be about. */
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
  onOpen(gateId: string): void;
}) {
  const { bar, back } = props;
  if (!bar) {
    return (
      <Bar
        selected={props.selected}
        field={{
          ref: { current: null },
          value: "",
          placeholder: back ? "Nothing changes here" : "",
          label: "Your note",
          disabled: true,
          onText: () => {},
          onKeyDown: () => {},
        }}
        actions={[]}
        writing={false}
        main={back && { label: `Back to ${STEP_NAMES[back.to]}`, onPress: back.go, tone: "light" }}
      />
    );
  }
  return <Writes {...props} bar={bar} />;
}

function Writes(props: Parameters<typeof StepBar>[0] & { bar: BarState }) {
  const { bar, detail, online, selected, asks, actions, read, onOpen } = props;
  const { at, draft, update, open, sending, error, held } = bar;
  const { turn, step } = at;
  const field = useRef<HTMLTextAreaElement>(null);
  const text = draft.writing?.text ?? "";
  const writing = text.trim() !== "";
  const off = !online || sending;

  const doing = writing ? read?.(text) : undefined;
  /** Which of the two is picked, or that he wants it as a note after all. */
  const [pick, setPick] = useState(0);
  const [asNote, setAsNote] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words are read anew
  useEffect(() => setPick(0), [text]);
  const understood = doing && asNote !== text ? doing : undefined;

  const leave = () => field.current?.blur();
  // The keyboard stays in the field after a note, as it always has.
  const add = () => bar.add();
  const run = () => {
    if (!understood) return;
    update(({ writing: _, ...d }) => d);
    bar.close();
    understood.run();
    // To the part it was done to, where the arrows and undo are.
    if (understood.writes) return;
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('.strip-part[aria-selected="true"]')
        ?.focus({ preventScroll: true }),
    );
  };

  // A note that is taken up again takes the keyboard, after the words that are there.
  const key = draft.writing?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another note takes the keyboard again
  useLayoutEffect(() => {
    const at = field.current;
    if (!open || !at || document.activeElement === at) return;
    at.focus({ preventScroll: true });
    at.setSelectionRange(at.value.length, at.value.length);
  }, [open, key]);

  const latest = useRef(bar);
  latest.current = bar;
  useEffect(() => {
    // A letter anywhere begins a note.
    const type = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.repeat) return;
      if (event.altKey && event.key !== "Dead") return;
      const on = event.target as HTMLElement;
      if (!WRITES.test(event.key) || field.current?.closest("[inert]")) return;
      if (on.closest("textarea, input:not([type=range]), select, [role=menu]")) return;
      flushSync(() => latest.current.start());
      field.current?.focus({ preventScroll: true });
    };
    // A press beside it all puts it away; he may play and look around with words in the field.
    const press = (event: PointerEvent) => {
      const on = event.target as Element;
      if (!latest.current.open || on.closest(".one-bar")) return;
      const uses = on.closest("button, a, input");
      if (!uses || !latest.current.draft.writing?.text.trim()) latest.current.close();
    };
    addEventListener("keydown", type);
    addEventListener("pointerdown", press);
    return () => {
      removeEventListener("keydown", type);
      removeEventListener("pointerdown", press);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      // First what was understood goes, and then the keyboard leaves the field.
      if (understood) return setAsNote(text);
      bar.close();
      return leave();
    }
    if (understood && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      return setPick((was) => 1 - was);
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (!writing) return;
    if (understood && pick === 0) return run();
    add();
  };

  const row = detail.gates.find(({ gate }) => gate.gate_id === at.gateId);
  const shown = row?.submission?.shown;
  const taken = props.pick ? { ...draft, pick: draft.pick ?? props.pick } : draft;
  const lacks = shown && lacksPick(step, shown.sheet, taken);
  const owed = waiting(draft) - (writing ? 1 : 0);
  const count = owed + draft.earlier.length;
  const yes = turn === "answer" && shown !== undefined;
  const changes = `Make ${owed === 1 ? "this 1 change" : `these ${owed} changes`}`;

  const said = useSaid(bar, detail);
  const main: Main | undefined =
    understood && pick === 0
      ? { label: understood.verb, onPress: run, tone: "write" }
      : writing
        ? { label: "Add note", onPress: add, tone: "write", className: "bar-send" }
        : said
          ? undefined
          : turn === "elsewhere"
            ? { label: "Go there", onPress: () => onOpen(at.gateId), tone: "go" }
            : owed > 0 && (yes || turn === "team" || turn === "change")
              ? {
                  label: sending ? "Sending" : turn === "team" ? sendWords(draft) : changes,
                  onPress: turn === "team" ? bar.tell : () => bar.answer("changes"),
                  tone: "go",
                  disabled: off,
                  className: "bar-change",
                }
              : props.onward
                ? props.onward
                : yes
                  ? {
                      label: sending
                        ? "Sending"
                        : (lacks ?? props.yes ?? yesWords(step, shown.sheet, taken)),
                      onPress: () => bar.answer("approve", props.pick),
                      tone: "go",
                      disabled: off || lacks !== undefined,
                      title: lacks ? undefined : onYes(step, shown.sheet),
                      className: "bar-yes",
                    }
                  : undefined;

  // The film ends with a yes and no notes: there it is not offered.
  const later =
    owed > 0 && yes && step !== "cut"
      ? {
          label: props.yes ? `${props.yes}, and change it later` : "Go on, change it later",
          disabled: off || lacks !== undefined,
          onPress: () => bar.answer("approve", props.pick),
        }
      : undefined;

  let strip: ReactNode;
  if (error) {
    strip = (
      <p className="bar-note" role="alert">
        {error}
      </p>
    );
  } else if (held) {
    strip = (
      <p className="bar-note" role="status">
        <strong>{STEP_NAMES[held]} is ready.</strong> No hurry, finish your note.
      </p>
    );
  }

  return (
    <Bar
      selected={selected}
      strip={strip}
      writing={writing}
      said={
        said && (
          <p data-heard={said.heard ? "" : undefined}>
            <Icon name="done" />
            {said.words}
          </p>
        )
      }
      field={{
        ref: field,
        value: text,
        placeholder: asks,
        label: asks,
        hint: "Return adds it to your notes. Shift and Return start a new line.",
        max: ROOM_TEXT_MAX,
        onText: (next) => {
          if (!open) bar.start();
          bar.type(next);
        },
        onKeyDown,
      }}
      suggestions={
        understood && {
          at: pick,
          items: [
            { icon: understood.icon, label: understood.says, onPress: run },
            { icon: "pencil", label: "Send it as a note", onPress: add },
          ],
        }
      }
      waiting={count > 0 ? { count, list: <YourNotes />, later } : undefined}
      actions={writing ? actions.filter((one) => "whileWriting" in one) : actions}
      main={main}
    />
  );
}
