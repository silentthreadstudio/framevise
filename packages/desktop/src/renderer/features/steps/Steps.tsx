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
import { pinKey, stampOf, useDraft, writeMark, writePin } from "../../shared/review/draft.ts";
import { type Source, SubmittedFile, useText } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { firstTable, Markdown } from "../../shared/review/Markdown.tsx";
import { filmOf } from "../../shared/review/model.ts";
import type { Waiter } from "../../shared/review/NextUp.tsx";
import { LoadAgain } from "../../shared/review/Notices.tsx";
import { Changed, send } from "../../shared/review/send.ts";
import { Waiting } from "../../shared/review/Waiting.tsx";
import { Button, Notice, Paper } from "../../shared/ui/index.ts";
import { formatName, stepName, words } from "../../shared/words.ts";
import { Choices } from "./Choices.tsx";
import { Found } from "./Found.tsx";
import { type Files, fileOf } from "./files.ts";
import { answered, isWatched, nextStep, question, spotOf, stepOf, written } from "./model.ts";
import type { Pens } from "./Pencil.tsx";
import { PlanPage } from "./PlanPage.tsx";
import { REPLY_ID, Reply, Said } from "./Reply.tsx";
import { Say } from "./Say.tsx";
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
  const { gateId, step, detail, title, onOpen } = props;
  const row = detail.gates.find((one) => one.gate.gate_id === gateId);
  // Read at the top, whatever film or step was on screen before.
  useEffect(() => {
    scrollTo(0, 0);
  }, []);
  if (!row || (row.gate.status === "pending" && !row.submission?.shown)) {
    return (
      <Waiting film={title} title={`${STEP_NAMES[step]} is not here yet`} named onOpen={onOpen}>
        <p>It is being made, and opens here by itself once there is something to see.</p>
        <LookBack gateId={gateId} detail={detail} onOpen={onOpen} />
      </Waiting>
    );
  }
  return <Step {...props} row={row} />;
}

function Step(props: StepViewProps & { row: RoomGate }) {
  const { gateId, step, title, detail, client, online, version, row, onOpen, onRetry } = props;
  const { film } = detail;
  const { gate, submission } = row;
  const shown = submission?.shown;
  const sheet = shown?.sheet ?? { say: "" };
  const pending = gate.status === "pending";
  const decision = gate.status === "decided" ? gate.decision : undefined;
  const stamp = stampOf(detail, gateId);
  const revision = `${version}.${shown?.round ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film, revision, report, loads };
  const files: Files = { files: submission?.files ?? [], media: shown?.media ?? [] };
  const page = sheet.page === undefined ? undefined : fileOf(files, sheet.page);
  const read = useText(page, source);
  const table = read.text === undefined ? undefined : firstTable(read.text);
  const rows = table?.rows ?? [];

  const [draft, update] = useDraft(gateId, stamp);
  /** The film has its last yes. A change still opens it again, until something new is shown. */
  const finished = step === "cut" && detail.stage === null && decision?.verdict === "approve";
  const writing = pending || finished;
  const [asking, setAsking] = useState(false);
  const reopening = finished && (asking || draft.note !== "" || written(draft) > 0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [fresh, setFresh] = useState(false);
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  // A new version of the step: its question is where reading starts again.
  const round = shown?.round;
  const seen = useRef(round);
  useEffect(() => {
    if (seen.current === round) return;
    seen.current = round;
    setFresh(false);
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [round]);

  const answer = async (verdict: Verdict) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError(undefined);
    const said = draft.note;
    try {
      await send({
        client,
        film,
        gateId,
        verdict,
        draft,
        round,
        // Sent once: a second try after a failure must not pin it twice.
        sent: (key) =>
          update((d) => ({
            ...d,
            pins: (d.pins ?? []).filter((pin) => pinKey(pin.at) !== key),
            marks: (d.marks ?? []).filter((mark) => mark.key !== key),
          })),
      });
      setFresh(true);
      setAsking(false);
      // The step may already read as answered, which moved the words aside.
      update(({ pick: _, ...d }) => ({
        ...d,
        note: d.note === said ? "" : d.note,
        earlier: d.earlier.filter((e) => e.at || e.text !== said),
      }));
    } catch (e) {
      if (e instanceof Changed) {
        onRetry?.();
        setError("This changed while you looked at it. Look again; your words are kept below.");
      } else {
        // A step shown again in this very moment: the engine says so, and the page reads it.
        onRetry?.();
        const why = e instanceof Error ? e.message : String(e);
        setError(
          `Not sent. ${why.charAt(0).toUpperCase()}${why.slice(1)}${/[.!?]$/.test(why) ? "" : "."}`,
        );
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const mine = detail.notes.filter(({ where }) => where.at?.step === step);
  /** Those of the round on screen; a note that names no round is of the last one. */
  const now = mine.filter(({ where }) => (where.at?.round ?? round) === round);
  const place = (where: Pick<Note["where"], "at" | "time">) => spotOf(where, sheet, rows);
  const pens: Pens = {
    text: (at) => draft.pins?.find((pin) => pinKey(pin.at) === pinKey(at))?.text ?? "",
    ...(pending ? { write: (at, text) => update((d) => writePin(d, at, text)) } : {}),
    sent: pending ? [] : now,
  };
  const { answers = [], found = [] } = sheet;
  const pick = pending ? draft.pick : decision?.pick;
  const picked = answers.find(({ id }) => id === pick)?.title;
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
  /** Where the player stands, over his answer. */
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const whole = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  // What is watched is as large as the foot of the window leaves it.
  useEffect(() => {
    const at = foot.current;
    if (!at) return;
    // In the next picture: a size set while sizes are being told would be told again.
    const size = new ResizeObserver(() =>
      requestAnimationFrame(() =>
        whole.current?.style.setProperty("--foot", `${at.offsetHeight}px`),
      ),
    );
    size.observe(at);
    return () => size.disconnect();
  }, []);
  const failed = [...loads.values()].some((load) => load !== "ready" && load !== "unchecked");

  return (
    <div
      ref={whole}
      className="step"
      data-step={step}
      data-film={film}
      data-sheet={paper ? "" : undefined}
    >
      <main className="step-page">
        <a
          className="step-skip"
          href={`#${REPLY_ID}`}
          onClick={(event) => {
            event.preventDefault();
            document.querySelector<HTMLElement>(".reply textarea, .reply [tabindex]")?.focus();
          }}
        >
          Go to your answer
        </a>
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
            onPick={pending ? (id) => update((d) => ({ ...d, pick: id })) : undefined}
            marks={writing ? (draft.marks ?? []) : []}
            onMark={writing ? (mark) => update((d) => writeMark(d, mark)) : undefined}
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
            onPick={pending ? (id) => update((d) => ({ ...d, pick: id })) : undefined}
            pens={pens}
          />
        )}
        {page && <PlanPage step={step} path={page.path} read={read} table={table} pens={pens} />}
        {found.length > 0 && <Found found={found} files={files} source={source} sample={title} />}
        {/* What he brought along was not shown: its page is here to be read. */}
        {!shown &&
          files.files.map((file) => <SubmittedFile key={file.path} file={file} source={source} />)}
        <LookBack gateId={gateId} detail={detail} onOpen={onOpen} />
      </main>
      <div className="step-foot" ref={foot}>
        {watched && <div ref={setSlot} />}
        {(pending || reopening) && (
          <Reply
            step={step}
            sheet={sheet}
            draft={draft}
            onDraft={update}
            choices={answers.length}
            picked={picked}
            place={place}
            online={online}
            sending={sending}
            error={error}
            onSend={answer}
            {...(finished ? { finished: { asked: asking, onLeave: () => setAsking(false) } } : {})}
          />
        )}
        {decision && !reopening && (
          <Said
            decision={decision}
            picked={picked}
            notes={now}
            place={(note) => place(note.where)}
            fresh={fresh}
          >
            {finished && <Button onClick={() => setAsking(true)}>Change this</Button>}
            <Onward {...props} sheet={sheet} verdict={decision.verdict} />
          </Said>
        )}
      </div>
    </div>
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

/** What comes after an answer: the same film first, else whatever else waits. */
function Onward(props: StepViewProps & { verdict: Verdict; sheet: Sheet }) {
  const { detail, step, sheet, waiting = [], verdict, onOpen } = props;
  const same = waiting.find(({ film }) => film === detail.film);
  if (same) {
    return (
      <Button large onClick={() => onOpen(same.gateId)}>
        Open {stepName(same.stage)}
      </Button>
    );
  }
  const after = nextStep(step, sheet);
  const [other] = waiting;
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
