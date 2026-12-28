/**
 * The words beside what is watched: the question, what the Director is not sure of, and the versions
 * by their names. What a step shows in its place is its own.
 */
import type { Note, RoomGate, Sheet, SheetAnswer } from "@framevise/spec";
import { type ReactNode, useRef } from "react";
import type { Draft, Update } from "../../shared/review/draft.ts";
import type { Source } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { pickId, useNumberKeys } from "../../shared/review/number-keys.ts";
import { Onward, type StepViewProps, Told, useHeading } from "./Around.tsx";
import type { Files } from "./files.ts";
import { Asked, SkipToAnswer } from "./Intent.tsx";
import { useLookedBack } from "./LookedBack.tsx";
import { askedFor, pickOf, spotOf } from "./model.ts";
import { Said } from "./Said.tsx";
import { Say } from "./Say.tsx";
import type { Pen } from "./use-pen.ts";
import { YourNotes } from "./YourNotes.tsx";

export type JudgeProps = StepViewProps & {
  row: RoomGate;
  draft: Draft;
  update: Update;
  pen: Pen;
};

/** What the step on screen showed, how it stands, and where its files are loaded from. */
export function useShown({
  gateId,
  step,
  detail,
  client,
  version,
  row,
  draft,
  update,
}: JudgeProps) {
  const { gate, submission } = row;
  const shown = submission?.shown;
  const sheet: Sheet = shown?.sheet ?? { say: "" };
  const round = shown?.round ?? 1;
  const decision = gate.status === "decided" ? gate.decision : undefined;
  const revision = `${version}.${round}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film: detail.film, revision, report, loads };
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const { answers = [] } = sheet;
  const pick = decision ? decision.pick : pickOf(step, sheet, draft);
  return {
    ...{ sheet, round, decision, source, files, answers, pick },
    picked: answers.find(({ id }) => id === pick)?.title,
    onPick: decision ? undefined : (id: string) => update((d) => ({ ...d, pick: id })),
    /** His notes on this step, of every round. */
    notes: detail.notes.filter(({ where, to }) => where.at?.step === step && to !== "team"),
    asked: decision ? undefined : askedFor(detail, gateId),
    failed: [...loads.values()].some((load) => load !== "ready" && load !== "unchecked"),
  };
}

export function Side(props: {
  page: JudgeProps;
  of: ReturnType<typeof useShown>;
  heading: string;
  /** Takes the place of the question and what stands under it. */
  instead?: ReactNode;
  /** Says what he asked for last time, where the step does not. */
  asks?: boolean;
  /** Says how he answered, over it all, where the step does not. */
  said?: boolean;
  children?: ReactNode;
}) {
  const { page, of, heading, instead, children } = props;
  const { sheet, round, decision, picked, notes, asked } = of;
  const { online } = page;
  const title = useHeading(round);
  const back = useLookedBack();
  const inRound = (at: number): Note[] =>
    notes.filter(({ where }) => (where.at?.round ?? round) === at);
  return (
    <div className="pane judge">
      <SkipToAnswer />
      <Told stale={page.stale} failed={of.failed} onRetry={page.onRetry} online={online} />
      {decision && !back && props.said !== false && (
        <Said
          decision={decision}
          picked={picked}
          notes={inRound(round)}
          place={({ where }) => spotOf(where, sheet, [])}
        >
          <Onward {...page} sheet={sheet} verdict={decision.verdict} />
        </Said>
      )}
      {instead ?? back ?? (
        <>
          {asked && props.asks !== false && (
            <Asked asked={asked} notes={inRound(round - 1)} sheet={sheet} />
          )}
          <h1 ref={title} tabIndex={-1} dir="auto">
            {heading}
          </h1>
          <Say key={round} text={sheet.say} />
          {children}
        </>
      )}
      <YourNotes />
    </div>
  );
}

export const Doubt = ({ text }: { text: string | undefined }) =>
  text ? (
    <p className="doubt" dir="auto">
      <strong>The Director is not sure</strong>
      {text}
    </p>
  ) : null;

/** What he doubts about this one answer, under its words. */
export const Unsure = ({ of }: { of: string | undefined }) =>
  of ? (
    <span className="answer-weak" dir="auto">
      <b>Not sure:</b> {of}
    </span>
  ) : null;

export function Versions(props: {
  answers: readonly SheetAnswer[];
  picked: string | undefined;
  onPick: ((id: string) => void) | undefined;
}) {
  const { answers, picked, onPick } = props;
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  return (
    <ul ref={list} className="versions">
      {answers.map(({ id, title, line, suggested, weak }, i) => (
        <li key={id}>
          <button
            type="button"
            className="version"
            id={pickId(id)}
            aria-pressed={picked === id}
            aria-keyshortcuts={String(i + 1)}
            disabled={!onPick}
            // The keyboard stays the player's, so that Space plays what he picked.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick?.(id)}
          >
            {answers.length > 1 && (
              <span className="version-number" aria-hidden="true">
                {i + 1}
              </span>
            )}
            <span>
              <strong dir="auto">{title}</strong>
              <span className="version-line" dir="auto">
                {line}
              </span>
              <Unsure of={weak} />
            </span>
            {suggested && <em>Suggested</em>}
          </button>
        </li>
      ))}
    </ul>
  );
}
