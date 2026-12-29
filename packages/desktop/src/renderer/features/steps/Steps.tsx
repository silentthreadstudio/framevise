/**
 * One step of a new film: the question, what was made for it, and the owner's answer. What is on
 * screen is the engine's copy of what was shown, so it stays while the makers go on.
 */
import { type Note, type RoomGate, STEP_NAMES } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import type { Draft, Update } from "../../shared/review/draft.ts";
import { type Source, SubmittedFile, useText } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { firstTable, Markdown } from "../../shared/review/Markdown.tsx";
import { filmOf } from "../../shared/review/model.ts";
import { Waiting } from "../../shared/review/Waiting.tsx";
import { Paper } from "../../shared/ui/index.ts";
import { formatName, words } from "../../shared/words.ts";
import { Before, Onward, type StepViewProps, Told, ToTheTeam, useHeading } from "./Around.tsx";
import { Choices } from "./Choices.tsx";
import { Explore } from "./explore/Explore.tsx";
import { thingsOf } from "./explore/things.ts";
import { useMarks } from "./explore/use-marks.ts";
import { type Files, fileOf } from "./files.ts";
import { Intent, Making } from "./intent/Intent.tsx";
import { BackBar, LookedBack, LookedBackSlot, useLookedBack } from "./LookedBack.tsx";
import { Look } from "./look/Look.tsx";
import {
  answered,
  askedFor,
  asksNow,
  backTo,
  isPaned,
  isWatched,
  misses,
  question,
  spotOf,
  stepOf,
} from "./model.ts";
import { NoteBar } from "./NoteBar.tsx";
import { PlanPage } from "./PlanPage.tsx";
import { Plan } from "./plan/Plan.tsx";
import { Said } from "./Said.tsx";
import { Say } from "./Say.tsx";
import { useOnward } from "./use-onward.ts";
import { type Pen, usePen } from "./use-pen.ts";
import { BeingMade, Coming, stays } from "./watch/Waits.tsx";
import { Watch } from "./watch/Watch.tsx";
import { NotesList, NotesSlot, YourNotes } from "./YourNotes.tsx";

/** How often what the team saves is looked for. */
const LOOK_MS = 3_000;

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
  // A file that is saved tells nobody: while the team makes something, it is looked for.
  const { reload } = detail;
  const waits =
    detail.data?.stage === step &&
    (step === "intent" ||
      ((step === "explore" || step === "plan") && !asksNow(detail.data, gateId)) ||
      misses(detail.data, gateId));
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(reload, LOOK_MS);
    return () => clearInterval(timer);
  }, [waits, reload]);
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

export function StepView(props: StepViewProps) {
  const { gateId, step, title, client, online, version, onOpen, onRetry } = props;
  const held = usePen({ ...{ gateId, client, onRetry }, detail: props.detail });
  const { detail, draft, update } = held;
  const leads = backTo(props.detail, step);
  // The step he has just said yes to is left by itself, and is not looked back at before that.
  const [came] = useState(leads);
  const back = came && leads;
  const bar = back ? undefined : held.bar;
  const pen: Pen = back
    ? { ...held.pen, write: undefined, marks: [], numbers: new Map(), open: undefined }
    : held.pen;
  useOnward({ gateId, step, detail: props.detail, writing: bar?.open === true, onOpen });
  const row = detail.gates.find((one) => one.gate.gate_id === gateId);
  const here = row && (row.gate.status !== "pending" || row.submission?.shown) ? row : undefined;
  const sheet = here?.submission?.shown?.sheet;
  /** Words on one side, pictures on the other: Intent, and the wait for it. */
  /** Look, the big moment and the film: something to watch and judge. */
  const watched = step === "looks" || step === "moment" || step === "cut";
  const open = detail.stage === step;
  /** The film is not yet shown, or was sent back. */
  const making = step === "cut" && open && (!sheet || row?.gate.status === "decided");
  /** The next thing before there is one to see: what he chose last stays. */
  const coming =
    open &&
    !here &&
    (step === "looks" ||
      step === "moment" ||
      (step === "plan" && !detail.draft && stays(detail, step) !== undefined));
  const table = step === "explore" && (here ? open || Boolean(sheet?.answers) : open);
  /**
   * The film in moments, also while it is waited for; a plan of an earlier framevise is a page, and
   * is read as one. It has the form of the page, the strip and the bar.
   */
  const plan =
    step === "plan" &&
    (coming || sheet?.moments !== undefined || (open && (!here || detail.draft !== undefined)));
  const two = table;
  /** The words of an intent and its sketches; a page that was brought along is read as a page. */
  const intent = step === "intent" && (here ? sheet !== undefined && isPaned(sheet) : open);
  /** The page, the strip and the one bar: what a step shows once it has its new form. */
  const form = plan || making || coming || intent || (watched && here && sheet);
  const all = useMemo(() => (table ? thingsOf(detail) : []), [table, detail]);
  const own = bar && open && bar.at.step === "explore" ? bar.mark : undefined;
  const { things, mark } = useMarks(all, own);
  const [opened, setOpened] = useState<string>();
  const [aside, setAside] = useState<number>();
  const thing = table ? things.find(({ id, gone }) => id === opened && !gone) : undefined;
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
  pen.chosen.current = undefined;
  const goOn = back && { to: back, go: () => onOpen(`${detail.film}.${back}`) };
  const paged = { ...props, detail, pen, bar: held.bar };
  const full = here && { ...paged, row: here, draft, update, back: goOn };
  const page = form ? (
    <div className="step" data-step={step} data-film={detail.film} data-form="page">
      {plan ? (
        <Plan
          key={detail.film}
          {...props}
          {...{ detail, row: here, draft, update, pen, bar: held.bar }}
          back={goOn}
        />
      ) : making ? (
        <BeingMade {...paged} />
      ) : intent && full ? (
        <Intent key={here.submission?.shown?.round} {...full} />
      ) : intent ? (
        <Making {...paged} />
      ) : full && step === "looks" ? (
        <Look key={here.submission?.shown?.round} {...full} />
      ) : full ? (
        <Watch key={here.submission?.shown?.round} {...full} />
      ) : (
        <Coming {...paged} />
      )}
    </div>
  ) : (
    <div
      ref={whole}
      className="step"
      data-step={step}
      data-film={detail.film}
      data-two={two ? "" : undefined}
    >
      {table ? (
        <Explore
          key={detail.film}
          {...props}
          {...{ detail, row: here, draft, update, pen, things, onMark: mark }}
          opened={thing?.id}
          onOpened={setOpened}
          aside={aside}
          onAside={setAside}
        />
      ) : here ? (
        <Step {...props} detail={detail} row={here} draft={draft} update={update} pen={pen} />
      ) : (
        <Waiting film={title} title={`${STEP_NAMES[step]} is not here yet`} named onOpen={onOpen}>
          <p>
            {open && detail.work?.away
              ? "Nobody works on it now. Go on in the chat."
              : "It is being made, and opens here by itself once there is something to see."}
          </p>
          <ToTheTeam notes={detail.notes} step={step} />
          <YourNotes />
        </Waiting>
      )}
      <div className="step-foot" ref={foot}>
        {back && <BackBar to={back} onBack={() => onOpen(`${detail.film}.${back}`)} />}
        {bar && (
          <NoteBar
            bar={bar}
            detail={detail}
            client={client}
            revision={version}
            online={online}
            onOpen={onOpen}
            aside={table && aside !== undefined && aside === here?.submission?.shown?.round}
            thing={
              thing?.found && mark ? { thing, onMark: (one) => mark(thing.id, one) } : undefined
            }
          />
        )}
      </div>
    </div>
  );
  return (
    <LookedBackSlot value={back && <LookedBack step={step} detail={detail} />}>
      <NotesSlot value={bar && <NotesList {...{ bar, detail, client }} revision={version} />}>
        {page}
      </NotesSlot>
    </LookedBackSlot>
  );
}

function Step(
  props: StepViewProps & {
    row: RoomGate;
    draft: Draft;
    update: Update;
    pen: Pen;
  },
) {
  const { gateId, step, detail, client, online, version, row, onRetry } = props;
  const { draft, update, pen } = props;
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

  const round = shown?.round;
  // A new version of the step: its question is where reading starts again.
  const heading = useHeading(round);
  const back = useLookedBack();

  const mine = detail.notes.filter(({ where, to }) => where.at?.step === step && to !== "team");
  /** Those of the round on screen; a note that names no round is of the last one. */
  const now = mine.filter(({ where }) => (where.at?.round ?? round) === round);
  const place = (where: Pick<Note["where"], "at" | "time">) => spotOf(where, sheet, rows);
  const { answers = [] } = sheet;
  const pick = pending ? draft.pick : decision?.pick;
  const picked = answers.find(({ id }) => id === pick)?.title;
  const onPick = pending ? (id: string) => update((d) => ({ ...d, pick: id })) : undefined;
  // He just starts to write: on his pick, when he has one.
  pen.chosen.current = () =>
    pick && picked ? { at: { step, answer: pick }, on: picked } : undefined;
  const asked = pending ? askedFor(detail, gateId) : undefined;
  const before = mine.filter(({ where }) => (where.at?.round ?? round) === (round ?? 1) - 1);
  /** With no picture and no page, his words are what was made: they are read on paper. */
  const paper = !shown || (answers.length === 0 && !page && !sheet.file);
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
        {back ?? (
          <h1 ref={heading} tabIndex={-1} dir="auto">
            {shown ? question(step, sheet) : decision ? answered(decision) : STEP_NAMES[step]}
          </h1>
        )}
        {decision && !back && (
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
      {answers.length > 0 && (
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
      {/* What he brought along was not shown: its page is here to be read. */}
      {!shown &&
        files.files.map((file) => <SubmittedFile key={file.path} file={file} source={source} />)}
      <YourNotes />
    </main>
  );
}
