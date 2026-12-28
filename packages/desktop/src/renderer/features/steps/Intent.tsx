/**
 * Intent: on the left the film in a few words, what it is made with and at most one question; on the
 * right what it could look like. Until the Director has something to show, the same two sides wait.
 */
import {
  type Decision,
  type FormatId,
  type Note,
  type RoomGate,
  rowKind,
  SHAPE_NAMES,
  type Sheet,
  type SheetRow,
  shapeOf,
} from "@framevise/spec";
import { type ReactNode, useState } from "react";
import type { Draft, Update } from "../../shared/review/draft.ts";
import type { Source } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { named } from "../../shared/review/model.ts";
import { fileTitle } from "../../shared/words.ts";
import { Onward, type StepViewProps, Told, ToTheTeam, useHeading } from "./Around.tsx";
import { Ask } from "./Ask.tsx";
import { type Files, fileOf } from "./files.ts";
import { useLookedBack } from "./LookedBack.tsx";
import { areWays, askedFor, pickOf, question, spotOf } from "./model.ts";
import { changeKey, Rows } from "./Rows.tsx";
import { Said } from "./Said.tsx";
import { Say } from "./Say.tsx";
import { Stage } from "./Stage.tsx";
import type { Pen } from "./use-pen.ts";
import { Ways } from "./Ways.tsx";
import { YourNotes } from "./YourNotes.tsx";

export const ratioOf = (format: FormatId = "16x9") => {
  const [w = 16, h = 9] = format.split("x").map(Number);
  return w / h;
};

export function Intent(
  props: StepViewProps & { row: RoomGate; draft: Draft; update: Update; pen: Pen },
) {
  const { gateId, step, detail, client, online, version, row, draft, pen } = props;
  const { gate, submission } = row;
  const shown = submission?.shown;
  const sheet: Sheet = shown?.sheet ?? { say: "" };
  const round = shown?.round;
  const decision = gate.status === "decided" ? gate.decision : undefined;
  const update = decision ? undefined : props.update;
  // One that is made again comes under the name it had.
  const again = shown?.media.reduce((sum, one) => sum + (one.again ?? 0), 0);
  const revision = `${version}.${round ?? 0}.${again ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film: detail.film, revision, report, loads };
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const there = (path: string) => files.media.some((one) => one.path === path);
  const failed = [...loads.values()].some((load) => load !== "ready" && load !== "unchecked");
  const heading = useHeading(round);
  const back = useLookedBack();
  const [open, setOpen] = useState<number>();

  const { answers = [], rows = [], pictures = [] } = sheet;
  const ways = areWays(sheet);
  const pick = update ? pickOf(step, sheet, draft) : decision?.pick;
  const picked = answers.find(({ id }) => id === pick);
  const large = picked ?? (ways ? (answers.find((one) => one.suggested) ?? answers[0]) : undefined);
  // He just starts to write: on the way he picked, when there are ways.
  pen.chosen.current = () =>
    ways && picked ? { at: { step, answer: picked.id }, on: picked.title } : undefined;

  const mine = detail.notes.filter(({ where, to }) => where.at?.step === step && to !== "team");
  const of = (at: number | undefined) =>
    mine.filter(({ where }) => (where.at?.round ?? round) === at);
  const asked = update && askedFor(detail, gateId);
  const last = asked ? row.earlier?.at(-1)?.shown?.sheet.rows : undefined;
  const before = (one: SheetRow) => {
    const own = decision?.changes?.find(({ name }) => name === one.name);
    if (own) return own;
    const was = last?.find(({ name }) => name === one.name)?.value;
    return was && was !== one.value ? { from: was, to: one.value } : undefined;
  };
  const shape = rows.findIndex((one) => rowKind(one) === "shape");
  const cut = cutTo(sheet, shape, draft, decision);
  const ratio = ratioOf(sheet.format);

  return (
    <main className="step-page two">
      <div className="pane">
        <SkipToAnswer />
        <Told stale={props.stale} failed={failed} onRetry={props.onRetry} online={online} />
        {decision && !back && (
          <Said
            decision={decision}
            picked={picked?.title}
            notes={of(round)}
            place={({ where }) => spotOf(where, sheet, [])}
          >
            <Onward {...props} sheet={sheet} verdict={decision.verdict} />
          </Said>
        )}
        {asked && <Asked asked={asked} notes={of((round ?? 1) - 1)} sheet={sheet} />}
        {ways && !asked && !decision && <Idea text={detail.work?.idea} />}
        {back ?? (
          <h1 ref={heading} tabIndex={-1} dir="auto">
            {ways ? question(step, sheet) : (sheet.title ?? question(step, { say: "" }))}
          </h1>
        )}
        {ways && large?.line && (
          <p className="way-line" role="status" dir="auto">
            {large.line}
          </p>
        )}
        {back && <h2 className="pane-name">You said yes to this</h2>}
        <Say key={round} text={sheet.say} />
        {sheet.weak && (
          <p className="weak" dir="auto">
            <strong>The Director is not sure:</strong> {sheet.weak}
          </p>
        )}
        {rows.length > 0 && (
          <Rows
            {...{ step, sheet, rows, before, pen, update, open }}
            heard={(path) =>
              there(path) ? client.mediaUrl(detail.film, path, revision) : undefined
            }
            onOpen={setOpen}
          />
        )}
        {answers.length > 0 && !ways && (
          <Ask
            {...{ step, sheet, answers, draft, update, pen }}
            picked={decision?.pick}
            still={open !== undefined}
          />
        )}
        <YourNotes />
      </div>
      {ways ? (
        <Ways
          {...{ answers, files, source, ratio }}
          large={large?.id}
          picked={pick}
          onPick={update && ((id) => update((d) => ({ ...d, pick: id })))}
        />
      ) : (
        <Stage
          items={
            pictures.length > 0
              ? pictures.map(({ title, file }) => {
                  const { w, h } = files.media.find(({ path }) => path === file) ?? {};
                  return { title, w, h, ...(there(file) ? { file: fileOf(files, file) } : {}) };
                })
              : [{ title: "" }]
          }
          source={source}
          ratio={ratio}
          empty={pictures.length > 0 ? "The sketch comes here" : "No picture yet"}
          cut={
            cut && pictures.some(({ file }) => there(file))
              ? {
                  ratio: ratioOf(cut),
                  why: (
                    <>
                      <strong>Only cut for now.</strong> The Director draws it{" "}
                      {SHAPE_NAMES[cut].toLowerCase()} next.
                    </>
                  ),
                }
              : undefined
          }
        />
      )}
    </main>
  );
}

/** The shape he took instead of the one that the pictures were drawn for. */
function cutTo(sheet: Sheet, at: number, draft: Draft, decision: Decision | undefined) {
  const row = sheet.rows?.[at];
  if (!row) return undefined;
  const to = decision
    ? decision.changes?.find(({ name }) => name === row.name)?.to
    : draft.marks?.find(({ key }) => key === changeKey(at + 1))?.text;
  return to === undefined ? undefined : shapeOf(sheet, row, to);
}

export const SkipToAnswer = () => (
  <button
    type="button"
    className="step-skip"
    onClick={() => document.querySelector<HTMLElement>(".note-bar button")?.focus()}
  >
    Go to your answer
  </button>
);

export const Quote = ({ head, children }: { head: string; children: ReactNode }) => (
  <div className="quote">
    <strong>{head}</strong>
    {children}
  </div>
);

const Idea = ({ text }: { text: string | undefined }) =>
  text ? (
    <Quote head="Your idea">
      <p dir="auto">{text}</p>
    </Quote>
  ) : null;

/** What he wrote on the round before. The rows he changed say so themselves. */
export function Asked(props: { asked: Decision; notes: readonly Note[]; sheet: Sheet }) {
  const { asked, notes, sheet } = props;
  if (!asked.note && notes.length === 0) return null;
  return (
    <Quote head={notes.length + (asked.note ? 1 : 0) === 1 ? "Your note" : "Your notes"}>
      {asked.note && <p dir="auto">{asked.note}</p>}
      {notes.map(({ id, where, text, reply }) => {
        const place = spotOf(where, sheet, []);
        return (
          <p key={id} dir="auto">
            {place && <span className="muted">{place}: </span>}
            {text}
            {reply && <span className="reply-line"> The Director: {reply}</span>}
          </p>
        );
      })}
    </Quote>
  );
}

/** Longer than this, his idea is read and no longer a headline. */
const HEADLINE = 90;

/** While the Director works: his idea, what happens now, and each sketch as soon as it is saved. */
export function Making(props: StepViewProps) {
  const { step, detail, client, online, version } = props;
  const { work, notes, film } = detail;
  const heading = useHeading(undefined);
  const idea = work?.idea;
  const sketches = (work?.files ?? []).filter(({ kind }) => kind === "image" || kind === "video");
  // The newest are listed first; here each keeps the place it came to.
  const items = sketches
    .slice(0, 8)
    .reverse()
    .map((file) => ({
      ...{ file, version: `${version}.${file.at}` },
      title: fileTitle(named(file.path)),
    }));
  const places = [...items, ...Array.from({ length: 3 }, () => ({ title: "" }))];
  const words = idea ?? "Your film begins";
  return (
    <main className="step-page two">
      <div className="pane">
        <SkipToAnswer />
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        <div className={idea ? "quote" : undefined}>
          {idea && <strong>Your idea</strong>}
          <h1
            ref={heading}
            tabIndex={-1}
            dir="auto"
            data-long={words.length > HEADLINE ? "" : undefined}
          >
            {words}
          </h1>
        </div>
        <p className="at-work" role="status" data-away={work?.away ? "" : undefined}>
          {work?.away
            ? "Nobody works on it now. Go on in the chat."
            : `The Director is ${items.length > 0 ? "drawing" : "reading"} it. One to three minutes.`}
        </p>
        <ToTheTeam notes={notes} step={step} />
        <YourNotes />
      </div>
      <Stage
        items={places.slice(0, Math.max(3, items.length))}
        source={{ client, film, revision: version, report: () => {}, loads: new Map() }}
        ratio={ratioOf()}
        empty="The sketch comes here"
      />
    </main>
  );
}
