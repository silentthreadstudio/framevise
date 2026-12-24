/** One gate: what was submitted, large and first, and beside it the decision. */
import type {
  Box,
  RoomFile,
  RoomFilmResponse,
  RoomGate,
  RoomSubmission,
  Verdict,
} from "@framevise/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  type RoomClient,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { DECISION_ID, Decision, VERDICT_ID } from "../../shared/review/Decision.tsx";
import { type Earlier, moveAside, putBack, stampOf, useDraft } from "../../shared/review/draft.ts";
import { fileId, type Source, SubmittedFile, size, useText } from "../../shared/review/Files.tsx";
import { type FilmShape, readFilmShape } from "../../shared/review/film-json.ts";
import { CONCEPT_FILE, ideaPictures } from "../../shared/review/ideas.ts";
import { useLoads } from "../../shared/review/loads.ts";
import { breakable } from "../../shared/review/Markdown.tsx";
import {
  count,
  filesToRead,
  filmOf,
  formatSize,
  formatsOf,
  holding,
  loadingCount,
  named,
  readiness,
  regionWords,
  setAside,
  shownAs,
  tickKey,
  toLookAt,
} from "../../shared/review/model.ts";
import { NextUp, type Waiter } from "../../shared/review/NextUp.tsx";
import { Notices } from "../../shared/review/Notices.tsx";
import { useLoadAgain, useRetried, useStaleFocus } from "../../shared/review/reload.ts";
import { Changed, send } from "../../shared/review/send.ts";
import { Waiting } from "../../shared/review/Waiting.tsx";
import { Button, Notice } from "../../shared/ui/index.ts";
import { fileTitle, formatName, ideaTitle, stepTitle } from "../../shared/words.ts";
import { Ideas } from "./Ideas.tsx";
import { focusNote } from "./NoteForm.tsx";
import { OnThisPage } from "./OnThisPage.tsx";
import { counted, Research, researchEntries } from "./Research.tsx";
import { ideaChosen, readingOrder, WORDS } from "./research-rules.ts";
import { boardSubmission, PlayAll, recordPath } from "./Sketches.tsx";
import { filmTime, type Scale, Styleframes } from "./Styleframes.tsx";

function useRatio(): number {
  const [ratio, setRatio] = useState(() => globalThis.devicePixelRatio || 1);
  useEffect(() => {
    // The window moved to a screen of another density.
    const media = matchMedia(`(resolution: ${ratio}dppx)`);
    const update = () => setRatio(devicePixelRatio || 1);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [ratio]);
  return ratio;
}

export function GateBoard(props: {
  gateId: string;
  connection: Connection;
  onOpen(gateId: string | null): void;
}) {
  const { gateId, connection } = props;
  const film = filmOf(gateId);
  const state = useConnection(connection);
  const client = state.status === "looking" ? undefined : state.client;
  // Kept while the engine is down, so what is on screen is not loaded again from nowhere.
  const epoch = useRef(0);
  if (state.status === "online") epoch.current = state.epoch;
  /** How often the owner asked for a gate that had not answered: each is read afresh. */
  const [tries, setTries] = useState(0);
  const detail = useResource(
    connection,
    `${gateId}#${tries}`,
    (engine) => engine.film(film),
    (event) => event.film === film,
  );
  const shape = useResource<FilmShape>(
    connection,
    gateId,
    async (engine) => readFilmShape((await engine.text(film, "film.json")).text),
    (event) => event.film === film && event.type === "gate",
  );
  // Where the owner can go on to once this one is decided.
  const films = useResource(
    connection,
    "films",
    (engine) => engine.films(),
    () => true,
  );
  const waiting = films.data?.flatMap(({ film, title, gate }) =>
    gate && gate.gate_id !== gateId
      ? [{ film, title, stage: gate.stage, gateId: gate.gate_id }]
      : [],
  );
  /** Counts the times this gate opened again while on screen, and the times the owner retried. */
  const [again, setAgain] = useState({ reopened: 0, retried: 0 });
  useEffect(
    () =>
      connection.onEvent((event) => {
        if (event.type !== "gate" || event.gate.gate_id !== gateId) return;
        if (event.gate.status !== "pending") return;
        setAgain((a) => ({ ...a, reopened: a.reopened + 1 }));
      }),
    [connection, gateId],
  );

  if (!detail.data || !client) {
    const offline = state.status === "offline";
    const trying = tries > 0 && !detail.error;
    // A silent engine says nothing about the link.
    const silent = !offline && (trying || detail.error === NO_ANSWER);
    const gone = Boolean(detail.error) && !silent && !offline;
    return (
      <Waiting
        film={film}
        title={gone ? "Nothing to review here" : stepTitle(gateId.slice(film.length + 1))}
        named={!gone}
        onOpen={props.onOpen}
        {...(silent ? { again: { busy: trying, onPress: () => setTries((n) => n + 1) } } : {})}
      >
        {silent ? (
          <p>
            {trying ? "Trying again." : "The engine did not answer."}
            {!trying && tries > 0 && ` Tried again ${count(tries, "time")}.`}
          </p>
        ) : gone ? (
          <p>
            The {gateId.slice(film.length + 1)} review of the film {film} could not be opened. Check
            the link, or pick a film from the list.
          </p>
        ) : offline ? (
          <Notice tone="bad">
            The engine is not running. Any framevise command starts it, and this page connects by
            itself.
          </Notice>
        ) : (
          <p className="muted">Loading.</p>
        )}
      </Waiting>
    );
  }
  return (
    <BoardView
      gateId={gateId}
      detail={detail.data}
      client={client}
      online={state.status === "online"}
      shape={shape.data ?? (shape.error ? "unreadable" : "loading")}
      version={`${epoch.current}.${again.reopened}.${again.retried}`}
      silent={shape.error === NO_ANSWER}
      onReread={detail.reload}
      reopened={again.reopened}
      onOpen={props.onOpen}
      {...(waiting ? { waiting } : {})}
      onRetry={() => {
        detail.reload();
        shape.reload();
        setAgain((a) => ({ ...a, retried: a.retried + 1 }));
      }}
      {...(detail.error ? { stale: detail.error, staleReads: detail.failures } : {})}
    />
  );
}

export interface BoardViewProps {
  gateId: string;
  detail: RoomFilmResponse;
  client: RoomClient;
  online: boolean;
  shape: FilmShape | "loading" | "unreadable";
  version: string;
  /** How often this gate opened again while on screen. */
  reopened?: number;
  stale?: string;
  /** How often in a row that read has failed. */
  staleReads?: number | undefined;
  /** The engine did not answer when film.json was read. */
  silent?: boolean;
  onReread?: () => void;
  onRetry?: () => void;
  /** The other gates waiting on the owner, once the films are listed. */
  waiting?: readonly Waiter[];
  onOpen?: (gateId: string | null) => void;
}

export function BoardView(props: BoardViewProps) {
  const { gateId, detail } = props;
  const row = detail.gates.find((g) => g.gate.gate_id === gateId);
  if (!row) {
    return (
      <Waiting
        film={filmOf(gateId)}
        title="Nothing to review here"
        named={false}
        onOpen={props.onOpen}
      >
        <p>
          There is no {gateId.slice(detail.film.length + 1)} review for the film {detail.film}.
        </p>
      </Waiting>
    );
  }
  return <Board {...props} row={row} />;
}

function Board(props: BoardViewProps & { row: RoomGate }) {
  const { gateId, detail, client, online, shape, row, reopened = 0 } = props;
  const film = detail.film;
  const offered: RoomSubmission | undefined =
    row.submission &&
    boardSubmission(
      row.submission,
      (row.options ?? []).map(({ id }) => id),
    );
  const research = row.gate.stage === "research" && !offered?.moments;
  const submission = research && offered ? { ...offered, files: counted(offered.files) } : offered;
  const stamp = stampOf(detail, gateId);
  const revision = `${props.version}.${stamp}`;
  const [epoch] = props.version.split(".");

  const [draft, update] = useDraft(gateId, stamp);
  const [loads, report] = useLoads(revision);
  const [scale, setScale] = useState<Scale>("fit");
  const ratio = useRatio();
  /** What the owner ticked on: the tick holds for that and nothing else. */
  const [seenOn, setSeenOn] = useState<string>();
  const opened = useRef(reopened);
  useEffect(() => {
    if (opened.current === reopened) return;
    // Submitted again: a new round, even when its files look the same.
    opened.current = reopened;
    update((d) => moveAside(d, d.on));
  }, [reopened, update]);
  const round = `${stamp}.${reopened}`;
  const [retried, retry] = useRetried(round, loads);
  const toLook = toLookAt(submission, loads, retried);
  const ticked = tickKey(revision, toLook);
  useEffect(() => setSeenOn((on) => (on === ticked ? on : undefined)), [ticked]);
  const seenOutside = seenOn === ticked;
  const [sending, setSending] = useState(false);
  /** Kept with the connection it happened on, and gone once the engine is back. */
  const [error, setError] = useState<{ text: string; epoch: string | undefined }>();
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The picture on screen, and the pictures that have been, in this round. */
  const [chosen, setChosen] = useState<string>();
  const [looked, setLooked] = useState<{ round: string; ids: ReadonlySet<string> }>({
    round: "",
    ids: new Set(),
  });
  const side = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<ReadonlyMap<string, string>>(new Map());
  const onHeading = useCallback(
    (path: string, heading: string) => setHeadings((h) => new Map(h).set(path, heading)),
    [],
  );
  const [atDecision, setAtDecision] = useState(false);
  useEffect(() => {
    const element = side.current;
    if (!element) return;
    // The bar that leads to the decision goes once the decision is there to see.
    const watch = new IntersectionObserver(
      ([entry]) => setAtDecision(Boolean(entry?.isIntersecting)),
      { rootMargin: "0px 0px -96px 0px" },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  // A link can change the gate under a scrolled page.
  useEffect(() => {
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  const decidable = row.gate.status === "pending";
  const wasDecidable = useRef(decidable);
  // The form leaves with the focus in it: the verdict takes it, and is read out once.
  useEffect(() => {
    if (wasDecidable.current === decidable) return;
    wasDecidable.current = decidable;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!decidable) document.getElementById(VERDICT_ID)?.focus();
    else if (lost) heading.current?.focus({ preventScroll: true });
  }, [decidable]);

  const styleframes = row.gate.stage === "styleframes";
  const known = typeof shape === "string" ? undefined : shape;
  const toRead = submission ? filesToRead(submission) : [];
  const options = row.options ?? [];
  // The ideas are read as cards, and the pictures made for them lead their cards.
  const cards =
    row.gate.stage === "concept" &&
    (options.length > 0 || toRead.some((file) => file.path === CONCEPT_FILE));
  const carded = new Set(
    cards
      ? [
          CONCEPT_FILE,
          ...options.flatMap(({ id }) => [
            recordPath(id),
            ...ideaPictures(toRead, id).map((file) => file.path),
          ]),
        ]
      : [],
  );
  const others = inReadingOrder(toRead.filter((file) => !carded.has(file.path)));
  const sketches = cards
    ? options.filter(({ id }) => ideaPictures(toRead, id).some((file) => file.kind === "video"))
        .length
    : 0;
  const aside = submission ? setAside(submission) : [];
  const moments = submission?.moments ?? [];
  const formats = submission ? formatsOf(submission, known) : [];
  const pending = row.gate.status === "pending";
  const ready = readiness({
    online,
    submission,
    styleframes,
    loads,
    shape,
    seenOutside,
    retried,
  });
  const onScreen =
    moments.find((m) => m.id === chosen) ??
    moments.find((m) => m.id === draft.open?.moment) ??
    moments[0];
  const settled = onScreen?.stills.every((s) => (loads.get(s.path) ?? "loading") !== "loading");
  const seenPictures = new Set(looked.round === round ? looked.ids : []);
  if (onScreen && settled) seenPictures.add(onScreen.id);
  const due = onScreen && settled && !(looked.round === round && looked.ids.has(onScreen.id));
  useEffect(() => {
    if (due && onScreen) setLooked({ round, ids: new Set([...seenPictures, onScreen.id]) });
  });
  const unseen = moments.flatMap((m, i) => (seenPictures.has(m.id) ? [] : [`Picture ${i + 1}`]));
  // Every picture is looked at before it can be approved, as when they all stood on the page.
  const waits =
    pending && unseen.length > 0 && !ready.all && !ready.approve
      ? {
          approve: `Look at each picture first. Still to see: ${
            // A long list of numbers says less than how many there are.
            unseen.length > 3
              ? `${unseen.length} of ${count(moments.length, "picture")}`
              : unseen.join(", ")
          }.`,
        }
      : ready;
  const unshown = [...loads].flatMap(([path, load]) => (load === "unshown" ? [path] : []));
  /** Something that loading again may put right. */
  const trouble =
    unshown.length > 0 ||
    [...loads.values()].some((l) => l === "failed" || l === "unread" || l === "short") ||
    (styleframes && shape === "unreadable");
  const holds = holding({
    online,
    submission,
    styleframes,
    loads,
    shape,
    seenOutside,
    retried,
    pending,
  }).map((hold) => ({
    say:
      props.silent && hold.say.startsWith("film.json")
        ? "The engine did not answer when film.json was read."
        : hold.say,
    files: hold.files.map(named),
  }));
  const again = useLoadAgain({
    online,
    trouble,
    loading: loadingCount(submission, loads) > 0,
    revision,
    onPress: () => props.onRetry?.(),
  });
  useStaleFocus(props.stale, heading);
  const loadAgain = () => {
    retry(unshown);
    again.press();
  };
  const source: Source = { client, film, revision, report, loads };
  const submitted = research ? (offered?.files ?? []) : [];
  const found = readingOrder(submitted).subject;
  const subject = useText(found?.kind === "other" ? undefined : found, source);
  const before = detail.decisions.filter(
    (d) => d.gate_id === gateId && d.decision.verdict === "changes",
  );
  const lastAsked = pending ? before.at(-1)?.decision : undefined;
  const openNotes = detail.notes.filter((n) => n.state !== "closed");
  const stillOf = (word: Earlier) =>
    moments.find((m) => m.id === word.moment && m.stills.some((s) => s.format === word.format));

  const decide = async (verdict: Verdict) => {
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
        // Sent once: a retry after a failure must not pin it twice.
        sent: (key) =>
          update((d) => ({
            ...d,
            notes: d.notes.filter((n) => n.key !== key),
            earlier: d.earlier.filter((e) => e.key !== key),
          })),
      });
      // The answer may arrive after the gate already reads as decided and moved the words aside.
      update(({ pick: _, ...d }) => ({
        ...d,
        note: d.note === said ? "" : d.note,
        earlier: d.earlier.filter((e) => e.moment || e.text !== said),
      }));
    } catch (e) {
      if (e instanceof Changed) props.onRetry?.();
      setError({ text: e instanceof Error ? e.message : String(e), epoch });
    } finally {
      busy.current = false;
      setSending(false);
      // The pressed button was disabled while sending, so focus fell off the page.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.getElementById(DECISION_ID)?.focus({ preventScroll: true });
        }
      });
    }
  };

  /** A region in words, in the pixels of its format. */
  const wordsFor = (format: string | undefined, region: Box | undefined) => {
    const size = format ? formatSize(submission, known, format) : undefined;
    return region && size && regionWords(region, size);
  };

  const jump = (id: string) => {
    const target = document.getElementById(id);
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  };
  // The pictures have their strip; this lists only what stands further down the page.
  const entries = research
    ? researchEntries(submitted, subject.text ?? "", headings)
    : others.map((f) => ({
        id: fileId(f.path),
        label: headings.get(f.path) ?? fileTitle(named(f.path)),
      }));
  const what =
    moments.length > 0
      ? `${count(moments.length, "picture")} in ${count(formats.length, "format")}.`
      : others.length > 0
        ? `${[
            ["document", others.filter((f) => shownAs(f) === "text").length],
            ["other file", others.filter((f) => shownAs(f) !== "text").length],
          ]
            .flatMap(([one, n]) => (n ? [count(n as number, one as string)] : []))
            .join(" and ")} to look at.`
        : undefined;
  const stillName = (moment: string, format: string) => {
    const at = moments.findIndex((m) => m.id === moment);
    return `${at < 0 ? "an earlier picture" : `Picture ${at + 1}`}, ${formatName(format)}`;
  };
  const pickOf = pending
    ? draft.pick
    : row.gate.status === "decided"
      ? row.gate.decision.pick
      : undefined;
  const pickedAt = options.findIndex((option) => option.id === pickOf);
  const picked =
    pickOf && pickedAt >= 0
      ? `Idea ${pickedAt + 1}, ${ideaTitle(pickOf, pickedAt + 1)}`
      : undefined;
  // "Idea 2, Idea 2" says nothing twice.
  const pickedName = picked?.replace(/^(Idea \d+), \1$/, "$1");

  return (
    <div
      className="board"
      data-board={cards ? "ideas" : "work"}
      data-research={research ? "" : undefined}
      data-film={film}
    >
      <main className="work">
        <header className="board-head">
          {detail.mode === "lab" && <p className="muted">Lab film</p>}
          <h1 ref={heading} tabIndex={-1} className={cards ? "sr-only" : undefined}>
            {stepTitle(row.gate.stage)}
          </h1>
        </header>
        <Notices
          online={online}
          stale={props.stale}
          staleReads={props.staleReads}
          reopened={reopened > 0 && pending}
          lastAsked={lastAsked?.note}
          notes={openNotes}
          where={(note) => wordsFor(note.where.format, note.where.region)}
          onReread={props.onReread}
          submission={submission}
        />
        {cards && (
          <Ideas
            options={options}
            submission={submission}
            source={source}
            picked={pickOf}
            {...(pending ? { onPick: (pick: string) => update((d) => ({ ...d, pick })) } : {})}
          />
        )}
        {moments.length > 0 && (
          <Styleframes
            moments={moments}
            formats={formats}
            shape={known}
            areas={submission?.excused?.areas}
            files={source}
            scale={scale}
            onScale={setScale}
            ratio={ratio}
            drafts={draft.notes}
            notes={detail.notes}
            open={draft.open}
            selected={onScreen?.id}
            onSelect={setChosen}
            seen={seenPictures}
            onOpen={(open) => update(({ open: _, ...d }) => (open ? { ...d, open } : d))}
            {...(pending
              ? {
                  onNote: (note) =>
                    update((d) => ({
                      ...d,
                      notes: [...d.notes, { ...note, key: `${Date.now()}-${Math.random()}` }],
                    })),
                }
              : {})}
          />
        )}
        {research && (
          <Research
            files={submitted}
            source={source}
            subject={subject}
            wanted={toLook}
            pending={pending}
            onHeading={onHeading}
          />
        )}
        {(research ? [] : others).map((file) =>
          // The cards say what the long form says, so it waits closed. It loads all the same.
          cards && file.path === "concepts.md" ? (
            <details className="as-written" key={file.path}>
              <summary>The ideas in full</summary>
              <SubmittedFile file={file} source={source} onHeading={onHeading} />
            </details>
          ) : (
            <SubmittedFile key={file.path} file={file} source={source} onHeading={onHeading} />
          ),
        )}
        <div className="dock" data-away={atDecision ? "" : undefined}>
          {cards && <p>{pickedName ?? "No idea picked yet"}</p>}
          <Button onClick={() => jump(DECISION_ID)}>Go to the decision</Button>
        </div>
      </main>
      <aside className="side" ref={side} id={DECISION_ID} tabIndex={-1} aria-label="Decision">
        <h2>{pending ? "Your decision" : "Decision"}</h2>
        {!cards && !research && what && <p className="muted side-what">{what}</p>}
        {research && pending && (
          <p className="side-what">
            {ideaChosen(detail.decisions, film) ? WORDS.startsChosen : WORDS.starts}
          </p>
        )}
        {sketches > 1 && <PlayAll count={sketches} />}
        <Decision
          gate={row}
          excused={submission?.excused}
          draft={draft}
          onDraft={update}
          readiness={waits}
          // A long path wraps after a slash, not inside a name.
          toLook={toLook.map((path) =>
            research ? named(path).replaceAll("/", "/\u200b") : named(path),
          )}
          seenOutside={seenOutside}
          onSeenOutside={(seen) => setSeenOn(seen ? ticked : undefined)}
          sending={sending}
          holds={holds}
          {...(again.offered ? { loadAgain: { busy: again.reloading, onPress: loadAgain } } : {})}
          // Never beside a failure, or beside anything else that holds the approval back.
          reloaded={
            again.reloaded && online && !trouble && holds.length === 0 && !props.stale && !error
          }
          {...(error && error.epoch === epoch ? { error: error.text } : {})}
          onDecide={decide}
          canPutBack={(word) => !word.moment || stillOf(word) !== undefined}
          onPutBack={(word) => {
            const moment = stillOf(word);
            update((d) => putBack(d, word.key, moment && filmTime(known, moment)));
          }}
          onShowOpen={() => {
            setChosen(draft.open?.moment);
            requestAnimationFrame(focusNote);
          }}
          where={(note) => wordsFor(note.format, note.region)}
          label={stillName}
          {...(cards && options.length > 0
            ? {
                choice: {
                  picked: pickedName,
                  hint:
                    options.length === 1
                      ? "Press 1, or pick the card."
                      : `Press 1 to ${Math.min(options.length, 9)}, or pick a card.`,
                },
              }
            : {})}
        >
          {!pending && props.onOpen && <NextUp waiting={props.waiting} onOpen={props.onOpen} />}
          {!cards && <OnThisPage entries={entries} onJump={jump} />}
          <FileNames files={row.submission?.files ?? []} aside={aside} wraps={research} />
        </Decision>
      </aside>
    </div>
  );
}

/** The subject before its audience, then what was found about them. */
const READING = ["research/subject.md", "research/audience.md", "research/inspiration.md"];

function inReadingOrder(files: readonly RoomFile[]): RoomFile[] {
  const rank = (file: RoomFile) => {
    const at = READING.indexOf(file.path);
    return at < 0 ? READING.length : at;
  };
  return [...files].sort((a, b) => rank(a) - rank(b));
}

/** The one place file names are listed, for when one has to be found in the folder. */
function FileNames(props: {
  files: readonly RoomFile[];
  aside: readonly RoomFile[];
  /** A long path wraps after a slash, not inside a name. */
  wraps: boolean;
}) {
  const { files, aside, wraps } = props;
  if (files.length === 0) return null;
  const apart = new Set(aside.map((file) => file.path));
  const row = (file: RoomFile) => (
    <li key={file.path}>
      <span className={wraps ? "file-name path" : "file-name"}>
        {wraps ? breakable(named(file.path)) : named(file.path)}
      </span>{" "}
      <span className="muted">{size(file.bytes)}</span>
    </li>
  );
  return (
    <details className="file-names">
      <summary>Files ({files.length})</summary>
      <ul>{files.filter((file) => !apart.has(file.path)).map(row)}</ul>
      {aside.length > 0 && (
        <>
          <p className="muted">
            These are in the folder too, and are not part of the approval. None of them stands in
            for a still.
          </p>
          <ul>{aside.map(row)}</ul>
        </>
      )}
    </details>
  );
}
