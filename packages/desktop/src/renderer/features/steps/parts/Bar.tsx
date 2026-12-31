/**
 * The one bar, as it looks: what is selected, the field, the actions, and the main button, which is
 * always at the right end. A step fills it with facts (StepBar.tsx); it draws no bar of its own.
 */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { type Action, Actions } from "./Menu.tsx";

export interface Selected {
  name: string;
  src?: string | undefined;
  icon?: Parameters<typeof Icon>[0]["name"] | undefined;
  /** A picture that the step draws itself, and a name that changes as it plays. */
  picture?: ReactNode;
  live?: ReactNode;
  /** While he writes: makes the note about more than this. */
  onWider?: (() => void) | undefined;
}

export interface Main {
  label: string;
  onPress(): void;
  /** `go` is the step's yes, `write` finishes what he writes, `light` leads back. */
  tone: "go" | "write" | "light";
  disabled?: boolean | undefined;
  title?: string | undefined;
  className?: string;
}

/** The other answer to what waits, at the foot of its list. */
export interface Later {
  label: string;
  onPress(): void;
  disabled?: boolean | undefined;
}

export interface Suggestion {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  onPress(): void;
}

export function Bar(props: {
  selected: Selected;
  field: {
    ref: RefObject<HTMLTextAreaElement | null>;
    value: string;
    placeholder: string;
    label: string;
    /** Read with the field: what Return does. */
    hint?: string;
    max?: number;
    disabled?: boolean;
    onText(text: string): void;
    onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void;
  };
  /** What became of what he sent, in the empty field's place. */
  said?: ReactNode;
  /** What was understood of the words, over the field; the first is what Return does. */
  suggestions?: { items: readonly Suggestion[]; at: number } | undefined;
  /** What waits to be sent, in a list behind one button. */
  waiting?: { count: number; list: ReactNode; later?: Later | undefined } | undefined;
  actions: readonly Action[];
  main?: Main | undefined;
  /** Trouble, or news, over the bar. */
  strip?: ReactNode;
  writing: boolean;
}) {
  const { selected, field, said, suggestions, waiting, actions, main, strip, writing } = props;
  return (
    <section id="note-bar" className="one-bar" aria-label="Your comments and your answer">
      {strip}
      <div className="bar-line" data-writing={writing ? "" : undefined}>
        <Named of={selected}>
          {selected.picture ? (
            selected.picture
          ) : selected.src ? (
            <Picture src={selected.src} alt="" />
          ) : (
            selected.icon && (
              <span className="bar-sign">
                <Icon name={selected.icon} />
              </span>
            )
          )}
          <b dir="auto">{selected.live ?? selected.name}</b>
        </Named>
        <div className="bar-field">
          {suggestions && (
            <div className="float understood" role="listbox" aria-label="What to do with it">
              {suggestions.items.map((one, i) => (
                <button
                  key={one.label}
                  type="button"
                  role="option"
                  id={`understood-${i}`}
                  className="bare menu-item"
                  aria-selected={i === suggestions.at}
                  tabIndex={-1}
                  // The field keeps the keyboard.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={one.onPress}
                >
                  <Icon name={one.icon} />
                  {one.label}
                </button>
              ))}
            </div>
          )}
          <textarea
            ref={field.ref}
            className="bar-text bar-write"
            rows={1}
            value={field.value}
            placeholder={said ? "" : field.placeholder}
            aria-label={field.label}
            aria-describedby={field.hint ? "bar-hint" : undefined}
            aria-activedescendant={suggestions ? `understood-${suggestions.at}` : undefined}
            maxLength={field.max}
            disabled={field.disabled}
            onChange={(event) => field.onText(event.target.value)}
            onKeyDown={field.onKeyDown}
          />
          <div className="one-said" role="status">
            {!field.value && said}
          </div>
          <p className="sr-only" role="status">
            {suggestions ? `Return: ${suggestions.items[suggestions.at]?.label}` : ""}
          </p>
          {field.hint && (
            <span id="bar-hint" className="sr-only">
              {field.hint}
            </span>
          )}
        </div>
        {waiting && <Waiting {...waiting} />}
        <Actions actions={actions} />
        {main && (
          <button
            type="button"
            className={`bare bar-main ${main.className ?? ""}`}
            data-tone={main.tone}
            disabled={main.disabled}
            title={main.title}
            onClick={main.onPress}
          >
            {main.label}
          </button>
        )}
      </div>
    </section>
  );
}

/** What is selected: where it can be widened, a press on it does so. */
function Named({ of, children }: { of: Selected; children: ReactNode }) {
  return of.onWider ? (
    <button
      type="button"
      className="bare bar-sel"
      title="Write on more than this"
      onMouseDown={(event) => event.preventDefault()}
      onClick={of.onWider}
    >
      {children}
    </button>
  ) : (
    <div className="bar-sel" title={of.name}>
      {children}
    </div>
  );
}

/** His notes and changes that wait, each to be changed or taken back. */
function Waiting({
  count,
  list,
  later,
}: {
  count: number;
  list: ReactNode;
  later?: Later | undefined;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // The list opens above its button: the keyboard goes into it, not past it.
    box.current?.querySelector<HTMLElement>(".waits button:not(:disabled)")?.focus();
    const press = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", press);
    return () => removeEventListener("pointerdown", press);
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from anything in it
    <div
      className="bar-menu"
      ref={box}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        box.current?.querySelector<HTMLElement>(".bar-waiting")?.focus();
      }}
    >
      {open && (
        // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a button in it was pressed
        <div
          className="float waits"
          onClick={(event) => {
            // To change one, he goes to the field.
            if ((event.target as Element).closest('[aria-label^="Change"]')) setOpen(false);
          }}
        >
          {list}
          {later && (
            <button
              type="button"
              className="bare menu-item bar-yes waits-later"
              disabled={later.disabled}
              onClick={later.onPress}
            >
              <Icon name="done" />
              {later.label}
            </button>
          )}
        </div>
      )}
      <button
        type="button"
        className="bare bar-act bar-waiting"
        aria-expanded={open}
        aria-label={`${count} ${count === 1 ? "waits" : "wait"} to be sent. See ${count === 1 ? "it" : "them"}`}
        onClick={() => setOpen(!open)}
      >
        <b>{count}</b>
        waiting
      </button>
    </div>
  );
}
