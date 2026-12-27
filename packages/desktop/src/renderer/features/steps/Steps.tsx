/**
 * One step of a new film: the question, what was made for it, and the owner's answer. What is on
 * screen is the engine's copy of what was shown, so it stays while the makers go on.
 */
import {
  type Note,
  type RoomFilmResponse,
  type RoomGate,
  type Sheet,
  STEP_IDS,
  STEP_NAMES,
  type StepId,
  type Verdict,
} from "@framevise/spec";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  type RoomClient,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import type { Draft, Update } from "../../shared/review/draft.ts";
import { type Source, SubmittedFile, useText } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { firstTable, Markdown } from "../../shared/review/Markdown.tsx";
import { filmOf } from "../../shared/review/model.ts";
import type { Waiter } from "../../shared/review/NextUp.tsx";
import { LoadAgain } from "../../shared/review/Notices.tsx";
import { Waiting } from "../../shared/review/Waiting.tsx";
import { Button, Notice, Paper } from "../../shared/ui/index.ts";
import { formatName, stepName, words } from "../../shared/words.ts";
import { Choices } from "./Choices.tsx";
import { Found } from "./Found.tsx";
import { type Files, fileOf } from "./files.ts";
import { answered, isWatched, nextStep, question, spotOf, stepOf } from "./model.ts";
import { NoteBar } from "./NoteBar.tsx";
import { PlanPage } from "./PlanPage.tsx";
import { Said } from "./Said.tsx";
import { Say } from "./Say.tsx";
import { type Pen, usePen } from "./use-pen.ts";
import { type Before as BeforeRound, Watch } from "./Watch.tsx";

type Open = (gateId: string | null) => void;

export function Steps(props: { gateId: string; connection: Connection; onOpen: Open }) {
  const { gateId, connection, onOpen } = props;
  const film = filmOf(gateId);
  const step = stepOf(gateId) ?? "intent";
  const state = useConnection(connection);
  const client = state.status === "looking" ? undefined : state.client;
  // Kept while framevise is down, so what is on screen is not loaded again from nowhere.
  const epoch = useRef(0);
  if (state.status === "online") epoch.current = state.epoch;
  /** How often the owner asked for a step that had not answered: each time it is read afresh. */
  const [tries, setTries] = useState(0);
  const [retried, setRetried] = useState(0);
  const detail = useResource(
    connection,
    `${film}#${tries}`,
    (engine) => engine.film(film),
    (event) => event.film === film,
  );
  const films = useResource(
    connection,
    "films",
    (engine) => engine.films(),
    () => true,
  );
  const title = films.data?.find((one) => one.film === film)?.title ?? words(film);

  if (!detail.data || !client) {
    const trying = tries > 0 && !detail.error;
    const silent = trying || detail.error === NO_ANSWER;
    const gone = Boolean(detail.error) && !silent;
    return (
      <Waiting
        film={title}
        title={gone ? "Nothing to see here" : STEP_NAMES[step]}
        named={!gone}
        onOpen={onOpen}
        {...(silent ? { again: { busy: trying, onPress: () => setTries((n) => n + 1) } } : {})}
      >
        <p className="muted">
          {gone
            ? "This film could not be opened. Pick one from all films."
            : silent
              ? trying
                ? "Trying again."
                : "framevise did not answer."
              : "Loading."}
        </p>
      </Waiting>
    );
  }
  return (
    <StepView
      gateId={gateId}
      step={step}
      title={title}
      detail={detail.data}
      client={client}
      online={state.status === "online"}
      version={`${epoch.current}.${retried}`}
      waiting={films.data?.flatMap(({ film, title, gate }) =>
        gate && gate.gate_id !== gateId
          ? [{ film, title, stage: gate.stage, gateId: gate.gate_id }]
          : [],
      )}
      onOpen={onOpen}
      onRetry={() => {
        detail.reload();
        setRetried((n) => n + 1);
      }}
      {...(detail.error ? { stale: detail.error } : {})}
    />
  );
}

export interface StepViewProps {
  gateId: string;
  step: StepId;
  /** The film's own name. */
  title: string;
  detail: RoomFilmResponse;
  client: RoomClient;
  online: boolean;
  /** Changes when the files must be loaded again. */
  version: string;
  /** What else waits for the owner, once the films are listed. */
  waiting?: readonly Waiter[] | undefined;
  onOpen: Open;
  onRetry?: () => void;
  stale?: string;
}

export function StepView(props: StepViewProps) {
  const { gateId, step, title, client, online, version, onOpen, onRetry } = props;
  const { detail, draft, update, pen, bar } = usePen({
    ...{ gateId, client, onRetry },
    detail: props.detail,
  });
  const row = detail.gates.find((one) => one.gate.gate_id === gateId);
  const here = row && (row.gate.status !== "pending" || row.submission?.shown) ? row : undefined;
  // Read at the top, whatever film or step was on screen before.
  useEffect(() => {
    scrollTo(0, 0);
  }, []);
  const whole = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const { row: onRow, answer: onAnswer, step: onStep } = pen.open?.at ?? {};
  /** What he writes on is never under the bar. What is watched makes room by its size. */
  const keep = useRef(() => {});
  keep.current = () => {
    if (onStep !== step || isWatched(step)) return;
    document
      .querySelector(onRow ? `#row-${onRow}` : `[data-answer="${onAnswer}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each thing he takes up
  useEffect(() => keep.current(), [onRow, onAnswer, onStep, step]);
  useEffect(() => {
    const at = foot.current;
    if (!at) return;
    // In the next picture: a size set while sizes are being told would be told again.
    const size = new ResizeObserver(() =>
      requestAnimationFrame(() => {
        whole.current?.style.setProperty("--foot", `${at.offsetHeight}px`);
        keep.current();
      }),
    );
    size.observe(at);
    return () => size.disconnect();
  }, []);
  /** Where the player stands, over the bar. */
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  pen.chosen.current = undefined;
  return (
    <div ref={whole} className="step" data-step={step} data-film={detail.film}>
      {here ? (
        <Step
          {...props}
          detail={detail}
          row={here}
          draft={draft}
          update={update}
          pen={pen}
          slot={slot}
        />
      ) : (
        <Waiting film={title} title={`${STEP_NAMES[step]} is not here yet`} named onOpen={onOpen}>
          <p>It is being made, and opens here by itself once there is something to see.</p>
          <ToTheTeam notes={detail.notes} step={step} />
          <LookBack gateId={gateId} detail={detail} onOpen={onOpen} />
        </Waiting>
      )}
      <div className="step-foot" ref={foot}>
        <div ref={setSlot} />
        {bar && (
          <NoteBar
            bar={bar}
            detail={detail}
            client={client}
            revision={version}
            online={online}
            onOpen={onOpen}
          />
        )}
      </div>
    </div>
  );
}

/** What he wrote while the team works, and which of it they have. */
function ToTheTeam({ notes, step }: { notes: readonly Note[]; step: StepId }) {
  const mine = notes.filter(({ to, where }) => to === "team" && where.at?.step === step);
  if (mine.length === 0) return null;
  return (
    <ul className="to-team" aria-label="Your notes to the team">
      {mine.map(({ id, text, read }) => (
        <li key={id}>
          <p dir="auto">{text}</p>
          <span data-heard={read ? "" : undefined}>{read ? "The team has it" : "Sent"}</span>
        </li>
      ))}
    </ul>
  );
}

function Step(
  props: StepViewProps & {
    row: RoomGate;
    draft: Draft;
    update: Update;
    pen: Pen;
    slot: HTMLElement | null;
  },
) {
  const { gateId, step, title, detail, client, online, version, row, onOpen, onRetry } = props;
  const { draft, update, pen, slot } = props;
  const { film } = detail;
  const { gate, submission } = row;
  const shown = submission?.shown;
  const sheet = shown?.sheet ?? { say: "" };
  const pending = gate.status === "pending";
  const decision = gate.status === "decided" ? gate.decision : undefined;
  const revision = `${version}.${shown?.round ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film, revision, report, loads };
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const page = sheet.page === undefined ? undefined : fileOf(files, sheet.page);
  const read = useText(page, source);
  const table = read.text === undefined ? undefined : firstTable(read.text);
  const rows = table?.rows ?? [];

  /** The film has its last yes. A change still opens it again, until something new is shown. */
  const finished = step === "cut" && detail.stage === null && decision?.verdict === "approve";
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  // A new version of the step: its question is where reading starts again.
  const round = shown?.round;
  const seen = useRef(round);
  useEffect(() => {
    if (seen.current === round) return;
    seen.current = round;
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [round]);

  const mine = detail.notes.filter(({ where, to }) => where.at?.step === step && to !== "team");
  /** Those of the round on screen; a note that names no round is of the last one. */
  const now = mine.filter(({ where }) => (where.at?.round ?? round) === round);
  const place = (where: Pick<Note["where"], "at" | "time">) => spotOf(where, sheet, rows);
  const { answers = [], found = [] } = sheet;
  const pick = pending ? draft.pick : decision?.pick;
  const picked = answers.find(({ id }) => id === pick)?.title;
  const onPick = pending ? (id: string) => update((d) => ({ ...d, pick: id })) : undefined;
  // He just starts to write: on his pick, when he has one.
  pen.chosen.current = () =>
    pick && picked ? { at: { step, answer: pick }, on: picked } : undefined;
  const asked = pending
    ? detail.decisions
        .filter((one) => one.gate_id === gateId && one.decision.verdict === "changes")
        .at(-1)?.decision
    : undefined;
  const before = mine.filter(({ where }) => (where.at?.round ?? round) === (round ?? 1) - 1);
  /** With no picture and no page, his words are what was made: they are read on paper. */
  const paper = !shown || (answers.length === 0 && !page && !sheet.file);
  const watched = shown && isWatched(step);
  const earlier = (step === "cut" ? (row.earlier ?? []) : []).flatMap(
    ({ files: list, shown: was }): BeforeRound[] =>
      was?.sheet.file
        ? [{ round: was.round, path: was.sheet.file, files: { files: list, media: was.media } }]
        : [],
  );
  const failed = [...loads.values()].some((load) => load !== "ready" && load !== "unchecked");

  return (
    <main className="step-page" data-sheet={paper ? "" : undefined}>
      <button
        type="button"
        className="step-skip"
        onClick={() => document.querySelector<HTMLElement>(".note-bar button")?.focus()}
      >
        Go to your answer
      </button>
      <Told stale={props.stale} failed={failed} onRetry={onRetry} online={online} />
      <header className="step-head">
        {round !== undefined && round > 1 && <p className="step-round">Round {round}</p>}
        <h1 ref={heading} tabIndex={-1} dir="auto">
          {finished
            ? "The film is finished"
            : shown
              ? question(step, sheet)
              : decision
                ? answered(decision)
                : STEP_NAMES[step]}
        </h1>
        {decision && (
          <Said decision={decision} picked={picked} notes={now} place={(note) => place(note.where)}>
            <Onward {...props} sheet={sheet} verdict={decision.verdict} />
          </Said>
        )}
        {asked && (
          <Before note={asked.note}>
            {before.map((one) => (
              <li key={one.id} dir="auto">
                <span className="muted">{place(one.where) ?? "Note"}</span> {one.text}
                {one.reply && <span className="reply-line"> The Director: {one.reply}</span>}
              </li>
            ))}
          </Before>
        )}
        {shown && !paper && <Say key={round} text={sheet.say} />}
        {sheet.weak && (
          <p className="weak" dir="auto">
            <strong>The Director is not sure:</strong> {sheet.weak}
          </p>
        )}
        {sheet.alsoMoment && <p>Your pick settles two things: the look, and the big moment.</p>}
      </header>
      {shown && paper && (
        <Paper>
          {(sheet.title || sheet.format) && (
            <header className="paper-head">
              {sheet.title && <h2 dir="auto">{sheet.title}</h2>}
              {sheet.format && (
                <p>
                  <span className="shape" data-format={sheet.format} aria-hidden="true" />
                  {formatName(sheet.format)}
                </p>
              )}
            </header>
          )}
          <Markdown text={sheet.say} rich />
        </Paper>
      )}
      {watched && (
        <Watch
          // Another round is another set of clips, seen from its start.
          key={round}
          step={step}
          round={shown.round}
          answers={answers}
          film={sheet.file}
          files={files}
          source={source}
          earlier={earlier}
          picked={pick}
          onPick={onPick}
          pen={pen}
          notes={mine}
          foot={slot}
        />
      )}
      {answers.length > 0 && !watched && (
        <Choices
          step={step}
          answers={answers}
          files={files}
          source={source}
          picked={pick}
          onPick={onPick}
          pen={pen}
          sent={pending ? [] : now}
        />
      )}
      {page && (
        <PlanPage {...{ step, read, table, pen }} path={page.path} sent={pending ? [] : now} />
      )}
      {found.length > 0 && <Found found={found} files={files} source={source} sample={title} />}
      {/* What he brought along was not shown: its page is here to be read. */}
      {!shown &&
        files.files.map((file) => <SubmittedFile key={file.path} file={file} source={source} />)}
      <LookBack gateId={gateId} detail={detail} onOpen={onOpen} />
    </main>
  );
}

/** What goes wrong around the page. It is there before it has words, so that they are read out. */
function Told(props: {
  online: boolean;
  stale: string | undefined;
  failed: boolean;
  onRetry: (() => void) | undefined;
}) {
  const { online, stale, failed, onRetry } = props;
  return (
    <div className="notices" role="status">
      {!online && (
        <Notice tone="bad">framevise stopped. This page goes on by itself once it is back.</Notice>
      )}
      {online && (stale || failed) && onRetry && (
        <Notice as="div" tone="bad">
          <p>{stale ? "The page could not be read again." : "Something here did not load."}</p>
          <LoadAgain busy={false} onPress={onRetry} />
        </Notice>
      )}
    </div>
  );
}

/** What he asked for last time, to hold the new version against. */
function Before({ note, children }: { note: string | undefined; children: ReactNode[] }) {
  if (!note && children.length === 0) return null;
  return (
    <Notice as="div" className="yours before">
      <p>
        <strong>You asked:</strong> {note}
      </p>
      {children.length > 0 && <ul>{children}</ul>}
    </Notice>
  );
}

/** What comes after an answer. */
function Onward(props: StepViewProps & { verdict: Verdict; sheet: Sheet }) {
  const { detail, step, sheet, waiting = [], verdict, onOpen } = props;
  const after = nextStep(step, sheet);
  // The bar leads to the next step of this film; another film is said here.
  const here = waiting.some(({ film }) => film === detail.film);
  const other = here ? undefined : waiting[0];
  return (
    <>
      {verdict === "changes" && detail.stage === step && (
        <p>The Director is changing it. The new version opens here.</p>
      )}
      {verdict === "approve" && after && [step, after].includes(detail.stage as StepId) && (
        <p>The Director goes on with {STEP_NAMES[after]}.</p>
      )}
      {other && (
        <Button onClick={() => onOpen(other.gateId)}>
          Next: {stepName(other.stage)}, {other.title}
        </Button>
      )}
    </>
  );
}

/** The other steps that were shown, to read again. */
function LookBack(props: { gateId: string; detail: RoomFilmResponse; onOpen: Open }) {
  const { gateId, detail, onOpen } = props;
  const others = STEP_IDS.filter((id) =>
    detail.gates.some(({ gate }) => gate.stage === id && gate.gate_id !== gateId),
  );
  if (others.length === 0) return null;
  return (
    <nav className="look-back" aria-label="The other steps">
      <span className="muted">Other steps</span>
      {others.map((id) => (
        <Button key={id} variant="quiet" onClick={() => onOpen(`${detail.film}.${id}`)}>
          {STEP_NAMES[id]}
        </Button>
      ))}
    </nav>
  );
}
