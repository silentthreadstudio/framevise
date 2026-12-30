/**
 * What may be done to the part that is selected, opening upwards from the bar. Several actions stand
 * under "Actions"; one alone is a button with its own name; none is no button.
 */
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";

type IconName = Parameters<typeof Icon>[0]["name"];

export type Action =
  | {
      id: string;
      icon?: IconName | undefined;
      label: string;
      onPress(): void;
      disabled?: boolean | undefined;
      /** Of one alone that is on or off. */
      pressed?: boolean | undefined;
      /** It stays beside the words he writes, which it says more about. */
      whileWriting?: boolean | undefined;
      className?: string;
    }
  | {
      id: "length";
      /** As it is now: "3.5 s". */
      value: string;
      onShorter(): void;
      onLonger(): void;
      shortest: boolean;
      longest: boolean;
    }
  | { id: `rule${string}`; rule: true };

/** One of its own, by its name; where the room is short its sign says it, and the name is read out. */
export function Own({ action: only }: { action: Extract<Action, { label: string }> }) {
  return (
    <button
      type="button"
      className={`bare bar-act ${only.className ?? ""}`}
      disabled={only.disabled}
      aria-pressed={only.pressed}
      aria-label={only.label}
      title={only.label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={only.onPress}
    >
      {only.icon && <Icon name={only.icon} />}
      <span>{only.label}</span>
    </button>
  );
}

/** A list that opens from a button: the arrows go through it, Escape leads back to the button. */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [
    ...(box.current?.querySelectorAll<HTMLButtonElement>("[role=menu] button:not(:disabled)") ??
      []),
  ];
  const shut = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read when it opens
  useEffect(() => {
    if (!open) return;
    const all = items();
    const chosen = all.find((one) => one.getAttribute("aria-checked") === "true");
    (chosen ?? all[0])?.focus({ preventScroll: true });
    const press = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", press);
    return () => removeEventListener("pointerdown", press);
  }, [open]);
  const steer = (event: KeyboardEvent) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      return shut();
    }
    if (event.key === "Tab") return setOpen(false);
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (by === undefined || !open) return;
    event.preventDefault();
    event.stopPropagation();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(at + by + all.length) % all.length]?.focus();
  };
  return { open, setOpen, box, button, shut, steer };
}

export function Actions({ actions }: { actions: readonly Action[] }) {
  const { open, setOpen, box, button, shut, steer } = useMenu();
  const many = actions.length > 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: setOpen is the state's own
  useEffect(() => {
    if (!many) setOpen(false);
  }, [many]);

  const [only] = actions;
  if (!only) return null;
  if (!many && "label" in only) return <Own action={only} />;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows of the menu in it
    <div className="bar-menu" ref={box} onKeyDown={steer}>
      {open && (
        <div className="float menu" role="menu" aria-label="Actions">
          {actions.map((one) =>
            "rule" in one ? (
              <hr key={one.id} />
            ) : "value" in one ? (
              // biome-ignore lint/a11y/useSemanticElements: a row of a menu, and no fields
              <div key={one.id} className="menu-row" role="group" aria-label="Length">
                <Icon name="length" />
                Length
                <span>
                  <button
                    type="button"
                    role="menuitem"
                    className="bare menu-step"
                    aria-label={`Shorter than ${one.value}`}
                    disabled={one.shortest}
                    onClick={one.onShorter}
                  >
                    <Icon name="minus" />
                  </button>
                  <output aria-live="polite">{one.value}</output>
                  <button
                    type="button"
                    role="menuitem"
                    className="bare menu-step"
                    aria-label={`Longer than ${one.value}`}
                    disabled={one.longest}
                    onClick={one.onLonger}
                  >
                    <Icon name="plus" />
                  </button>
                </span>
              </div>
            ) : (
              <button
                key={one.id}
                type="button"
                role="menuitem"
                className={`bare menu-item ${one.className ?? ""}`}
                disabled={one.disabled}
                onClick={() => {
                  // He sees what it did: the menu is out of the way.
                  shut();
                  one.onPress();
                }}
              >
                {one.icon && <Icon name={one.icon} />}
                {one.label}
              </button>
            ),
          )}
        </div>
      )}
      <button
        ref={button}
        type="button"
        className="bare bar-act"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Actions
        <Icon name={open ? "down" : "up"} />
      </button>
    </div>
  );
}
