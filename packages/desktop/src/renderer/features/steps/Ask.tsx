/** The Director's one question. What he suggests is taken from the start, and a press takes another. */
import type { Sheet, SheetAnswer, StepId } from "@framevise/spec";
import { useEffect, useRef } from "react";
import type { Draft, Update } from "../../shared/review/draft.ts";
import { pickId, useNumberKeys } from "../../shared/review/number-keys.ts";
import { Icon } from "../../shared/ui/index.ts";
import { pickOf, question, saysElse } from "./model.ts";
import { Notes } from "./Pencil.tsx";
import type { Pen } from "./use-pen.ts";

export function Ask(props: {
  step: StepId;
  sheet: Sheet;
  answers: readonly SheetAnswer[];
  draft: Draft;
  /** Absent once the step is answered. */
  update?: Update | undefined;
  /** What he answered. */
  picked: string | undefined;
  pen: Pen;
  /** Digits are of an open row. */
  still: boolean;
}) {
  const { step, sheet, answers, draft, update, pen, still } = props;
  const list = useRef<HTMLUListElement>(null);
  const picked = update ? pickOf(step, sheet, draft) : props.picked;
  const take = update && ((id: string) => update((d) => ({ ...d, pick: id })));
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    still ? undefined : take,
  );
  const own = saysElse(draft) || pen.open?.at.ask;
  const said = pen.marks.filter(({ at }) => at.ask).length;
  useEffect(() => {
    // What he added is seen over the bar.
    if (said > 0) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [said]);
  return (
    <section className="ask" aria-labelledby="ask">
      <h2 id="ask" dir="auto">
        {question(step, sheet)}
      </h2>
      <ul ref={list}>
        {answers.map(({ id, title, line, suggested }, i) => (
          <li key={id}>
            <button
              type="button"
              id={pickId(id)}
              className="ask-one"
              aria-pressed={picked === id && !own}
              aria-keyshortcuts={String(i + 1)}
              data-mine={draft.pick === id && !suggested ? "" : undefined}
              disabled={!take && picked !== id}
              onClick={() => take?.(id)}
            >
              <span dir="auto">
                {title}
                {line && <small>{line}</small>}
              </span>
              {suggested && <em>Suggested</em>}
              {picked === id && !own && <Icon name="done" />}
            </button>
          </li>
        ))}
        {update && pen.write && (
          <li>
            <button
              type="button"
              className="ask-one"
              data-else=""
              data-mine={own ? "" : undefined}
              onClick={() => {
                update(({ pick: _, ...d }) => d);
                pen.write?.({ at: { step, ask: true }, on: "the question" });
              }}
            >
              <Icon name="pencil" />
              Something else
            </button>
            <Notes at={{ step, ask: true }} pen={pen} sent={[]} />
          </li>
        )}
      </ul>
    </section>
  );
}
