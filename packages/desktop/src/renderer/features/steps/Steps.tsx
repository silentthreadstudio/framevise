/**
 * One step of a new film: the question, what was made for it, and the owner's answer. What is on
 * screen is the engine's copy of what was shown, so it stays while the makers go on.
 */
import { type RoomGate, STEP_NAMES } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { type Draft, says, type Update } from "../../shared/review/draft.ts";
import { type Source, SubmittedFile, useText } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { firstTable, Markdown } from "../../shared/review/Markdown.tsx";
import { filmOf } from "../../shared/review/model.ts";
import { Waiting } from "../../shared/review/Waiting.tsx";
import { Paper } from "../../shared/ui/index.ts";
import { askAgain } from "../../shared/ui/loads.ts";
import { formatName, words } from "../../shared/words.ts";
import { Onward, type StepViewProps, Told, useHeading } from "./Around.tsx";
import { Choices } from "./Choices.tsx";
import { firstChange } from "./comments.ts";
import { Explore } from "./explore/Explore.tsx";
import { thingsOf } from "./explore/things.ts";
import { useMarks } from "./explore/use-marks.ts";
import { type Files, fileOf } from "./files.ts";
import { Intent, Making } from "./intent/Intent.tsx";
import { LookedBack, LookedBackSlot, useLookedBack } from "./LookedBack.tsx";
import { Look } from "./look/Look.tsx";
import {
  answered,
  asksNow,
  backTo,
  isPaned,
  isWatched,
  misses,
  question,
  stepOf,
} from "./model.ts";
import { PlanPage } from "./PlanPage.tsx";
import { RoomContext } from "./parts/room.ts";
import { StepBar } from "./parts/StepBar.tsx";
import { Plan } from "./plan/Plan.tsx";
import { Said } from "./Said.tsx";
import { Say } from "./Say.tsx";
import { useReady } from "./team/ready.ts";
import { useOnward } from "./use-onward.ts";
import { type Pen, usePen } from "./use-pen.ts";
import { Growing } from "./watch/Growing.tsx";
import { growingOf } from "./watch/grow.ts";
import { BeingMade, Coming, stays } from "./watch/Waits.tsx";
import { Watch } from "./watch/Watch.tsx";
import { nobodyWorks } from "./who.ts";

/** How often what the team saves is looked for. */
const LOOK_MS = 3_000;
/** How often a step that tells of itself is read all the same: what it told may have been missed. */
const MISSED_MS = 5_000;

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
  // A file was saved: what did not load is there now, perhaps.
  const saved = detail.data?.work?.files.reduce((last, { at }) => (at > last ? at : last), "");
  // biome-ignore lint/correctness/useExhaustiveDependencies: as soon as one was saved
  useEffect(askAgain, [saved]);
  const open = detail.data?.stage === step;
  const waits =
    detail.data &&
    (step === "intent" ||
      ((step === "explore" || step === "plan") && !asksNow(detail.data, gateId)) ||
      growingOf(detail.data) !== undefined ||
      misses(detail.data, gateId));
  const every = !open ? undefined : waits ? LOOK_MS : MISSED_MS;
  useEffect(() => {
    if (every === undefined) return;
    const timer = setInterval(reload, every);
    return () => clearInterval(timer);
  }, [every, reload]);
  // While the window was behind others, or the Mac slept, nobody may have heard what was told.
  useEffect(() => {
    addEventListener("focus", reload);
    return () => removeEventListener("focus", reload);
  }, [reload]);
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
    const card = (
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
    // What is here in a moment is not announced first: it would flash before the page.
    return gone || silent ? card : <div className="step-soon">{card}</div>;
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
  /** Words of his are in the field: nothing moves then. */
  const writes = useRef(false);
  const given = useReady(props.detail, gateId, writes);
  const held = usePen({ ...{ gateId, client, onRetry }, detail: given });
  const { detail, draft, update } = held;
  const leads = backTo(props.detail, step);
  // The step he has just said yes to is left by itself, and is not looked back at before that.
  const [came] = useState(leads);
  const back = came && leads;
  const bar = back ? undefined : held.bar;
  const pen: Pen = back
    ? { ...held.pen, write: undefined, marks: [], numbers: new Map(), open: undefined }
    : held.pen;
  // Only words that are still in the field hold him: the talk is there on every page.
  const writing = bar?.open === true && draft.writing !== undefined && says(draft.writing);
  writes.current = writing;
  useOnward({ gateId, step, detail: props.detail, writing, onOpen });
  const row = detail.gates.find((one) => one.gate.gate_id === gateId);
  const here = row && (row.gate.status !== "pending" || row.submission?.shown) ? row : undefined;
  const { sheet, round } = here?.submission?.shown ?? {};
  /** The round he came to; one that comes before his eyes begins where it is another. */
  const [first] = useState(round);
  const from = round === first ? undefined : firstChange(sheet);
  /** Words on one side, pictures on the other: Intent, and the wait for it. */
  /** Look, the big moment and the film: something to watch and judge. */
  const watched = step === "looks" || step === "moment" || step === "cut";
  const open = detail.stage === step;
  /** The film is not yet shown, or was sent back. */
  const making = step === "cut" && open && (!sheet || row?.gate.status === "decided");
  /** Meanwhile it plays as far as it is. */
  const growing = making ? growingOf(detail) : undefined;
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
  /** The words of an intent and its sketches; a page that was brought along is read as a page. */
  const intent = step === "intent" && (here ? sheet !== undefined && isPaned(sheet) : open);
  /** The page, the strip and the one bar: what a step shows once it has its new form. */
  const form = plan || making || coming || intent || table || (watched && here && sheet);
  const all = useMemo(() => (table ? thingsOf(detail) : []), [table, detail]);
  const own = bar && open && bar.at.step === "explore" ? bar.mark : undefined;
  const { things, mark } = useMarks(all, own);
  const [opened, setOpened] = useState<string>();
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
      ) : growing ? (
        <Growing key={detail.film} {...paged} {...{ growing, draft, update }} />
      ) : making ? (
        <BeingMade {...paged} />
      ) : table ? (
        <Explore
          key={detail.film}
          {...props}
          {...{ detail, row: here, draft, update, pen, things, onMark: mark, bar: held.bar }}
          back={goOn}
          opened={thing?.id}
          onOpened={setOpened}
        />
      ) : intent && full ? (
        <Intent key={here.submission?.shown?.round} {...full} />
      ) : intent ? (
        <Making {...paged} />
      ) : full && step === "looks" ? (
        <Look key={here.submission?.shown?.round} {...full} />
      ) : full ? (
        <Watch key={here.submission?.shown?.round} {...full} from={from} />
      ) : (
        <Coming {...paged} />
      )}
    </div>
  ) : (
    <div ref={whole} className="step" data-step={step} data-film={detail.film}>
      {here ? (
        <Step {...props} detail={detail} row={here} draft={draft} update={update} pen={pen} />
      ) : (
        <Waiting film={title} title={`${STEP_NAMES[step]} is not here yet`} named onOpen={onOpen}>
          <p>
            {open && detail.work?.away
              ? nobodyWorks(detail.who)
              : "It is being made, and opens here by itself once there is something to see."}
          </p>
        </Waiting>
      )}
      <div className="step-foot" ref={foot}>
        <StepBar
          bar={bar}
          {...{ detail, online }}
          selected={{ name: "all of it" }}
          asks="Ask, or say what to change"
          actions={[]}
          back={goOn}
          onOpen={onOpen}
        />
      </div>
    </div>
  );
  return (
    <RoomContext value={{ step, client, version }}>
      <Unsaid pen={pen} />
      <LookedBackSlot value={back && <LookedBack step={step} detail={detail} />}>
        {page}
      </LookedBackSlot>
    </RoomContext>
  );
}

/**
 * Before the page says what his words are about, the page before it is forgotten. It is a part of its
 * own because React may run the whole step and leave its parts as they are: then the page would not
 * say it again, and his words would be about all of it.
 */
function Unsaid({ pen }: { pen: Pen }) {
  pen.chosen.current = undefined;
  return null;
}

function Step(
  props: StepViewProps & {
    row: RoomGate;
    draft: Draft;
    update: Update;
    pen: Pen;
  },
) {
  const { step, detail, client, online, version, row, onRetry } = props;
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

  const round = shown?.round;
  // A new version of the step: its question is where reading starts again.
  const heading = useHeading(round);
  const back = useLookedBack();

  const mine = detail.notes.filter(({ where, to }) => where.at?.step === step && to !== "team");
  /** Those of the round on screen; a note that names no round is of the last one. */
  const now = mine.filter(({ where }) => (where.at?.round ?? round) === round);
  const { answers = [] } = sheet;
  const pick = pending ? draft.pick : decision?.pick;
  const picked = answers.find(({ id }) => id === pick)?.title;
  const onPick = pending ? (id: string) => update((d) => ({ ...d, pick: id })) : undefined;
  // He just starts to write: on his pick, when he has one.
  pen.chosen.current = () =>
    pick && picked ? { at: { step, answer: pick }, on: picked } : undefined;
  /** With no picture and no page, his words are what was made: they are read on paper. */
  const paper = !shown || (answers.length === 0 && !page && !sheet.file);
  const failed = [...loads.values()].some((load) => load !== "ready" && load !== "unchecked");

  return (
    <main className="step-page" data-sheet={paper ? "" : undefined}>
      <button
        type="button"
        className="step-skip"
        onClick={() => document.querySelector<HTMLElement>(".box button, .side textarea")?.focus()}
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
          <Said decision={decision} picked={picked}>
            <Onward {...props} sheet={sheet} verdict={decision.verdict} />
          </Said>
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
    </main>
  );
}
