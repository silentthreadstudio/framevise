/** One gate: what was submitted, large and first, and beside it the decision. */
import type { Box, RoomFilmResponse, RoomGate, RoomSubmission, Verdict } from "@framevise/spec";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type Connection,
  type RoomClient,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { DECISION_ID, Decision, VERDICT_ID } from "./Decision.tsx";
import { type Earlier, moveAside, putBack, stampOf, useDraft } from "./draft.ts";
import { fileId, type Source, SubmittedFile, size } from "./Files.tsx";
import { type FilmShape, readFilmShape } from "./film-json.ts";
import { useLoads } from "./loads.ts";
import {
  count,
  filesToRead,
  filmOf,
  formatSize,
  formatsOf,
  loadingCount,
  named,
  readiness,
  regionWords,
  setAside,
  tickKey,
  toLookAt,
} from "./model.ts";
import { NextUp, type Waiter } from "./NextUp.tsx";
import { focusNote } from "./NoteForm.tsx";
import { Notices, RELOADED_ID } from "./Notices.tsx";
import { OnThisPage } from "./OnThisPage.tsx";
import { filmTime, momentId, type Scale, Styleframes } from "./Styleframes.tsx";
import { Changed, send } from "./send.ts";

const ASIDE_ID = "set-aside";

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
  const detail = useResource(
    connection,
    gateId,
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
  const waiting = films.data?.flatMap(({ film, gate }) =>
    gate && gate.gate_id !== gateId ? [{ film, stage: gate.stage, gateId: gate.gate_id }] : [],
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
    return (
      <Waiting
        gateId={gateId}
        onOpen={props.onOpen}
        {...(detail.error ? { title: "Nothing to review here" } : {})}
      >
        {detail.error ? (
          <p>
            The {gateId.slice(film.length + 1)} review of the film {film} could not be opened. Check
            the link, or pick a film from the list.
          </p>
        ) : state.status === "offline" ? (
          <p className="notice">
            The engine is not running. Any framevise command starts it, and this page connects by
            itself.
          </p>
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
      reopened={again.reopened}
      onOpen={props.onOpen}
      {...(waiting ? { waiting } : {})}
      onRetry={() => {
        detail.reload();
        setAgain((a) => ({ ...a, retried: a.retried + 1 }));
      }}
      {...(detail.error ? { stale: detail.error } : {})}
    />
  );
}

/** A gate that is not on screen yet, or cannot be. Laid out like the films list. */
function Waiting(props: {
  gateId: string;
  title?: string;
  children: ReactNode;
  onOpen?: ((gateId: string | null) => void) | undefined;
}) {
  const film = filmOf(props.gateId);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <main className="films">
      <h1 ref={heading} tabIndex={-1}>
        {props.title ?? `Review ${props.gateId.slice(film.length + 1)}`}
      </h1>
      <div className="empty-card">
        {!props.title && <p className="muted">{film}</p>}
        <div role="status">{props.children}</div>
        <button type="button" onClick={() => props.onOpen?.(null)}>
          Back to all films
        </button>
      </div>
    </main>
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
      <Waiting gateId={gateId} title="Nothing to review here" onOpen={props.onOpen}>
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
  const submission: RoomSubmission | undefined = row.submission;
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
  /** The files that had not shown when Load again was pressed, for this round of this gate. */
  const round = `${stamp}.${reopened}`;
  const [tried, setTried] = useState({ round, paths: new Set<string>() as ReadonlySet<string> });
  const retried = tried.round === round ? tried.paths : new Set<string>();
  // One that showed after all starts over, should it fail later.
  useEffect(() => {
    if (![...retried].some((path) => loads.get(path) === "ready")) return;
    const paths = new Set([...retried].filter((path) => loads.get(path) !== "ready"));
    setTried({ round, paths });
  });
  const toLook = toLookAt(submission, loads, retried);
  const ticked = tickKey(revision, toLook);
  useEffect(() => setSeenOn((on) => (on === ticked ? on : undefined)), [ticked]);
  const seenOutside = seenOn === ticked;
  const [sending, setSending] = useState(false);
  /** Kept with the connection it happened on, and gone once the engine is back. */
  const [error, setError] = useState<{ text: string; epoch: string | undefined }>();
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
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
  const others = submission ? filesToRead(submission) : [];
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
  const wrong = [...loads.values()].filter((l) => l === "failed" || l === "short");
  const unshown = [...loads].flatMap(([path, load]) => (load === "unshown" ? [path] : []));
  const trouble =
    wrong.length > 0
      ? "Some files are not all there or did not load."
      : unshown.length > 0
        ? `${count(unshown.length, "file")} did not show.`
        : undefined;
  /** Where Load again was pressed, until what it asked for has settled. */
  const [asked, setAsked] = useState<"notice" | "decision">();
  const reloading = asked !== undefined && loadingCount(submission, loads) > 0;
  const [reloaded, setReloaded] = useState<{ revision: string; from: "notice" | "decision" }>();
  useEffect(() => {
    if (!asked || reloading) return;
    setAsked(undefined);
    if (!trouble) setReloaded({ revision, from: asked });
  }, [asked, reloading, trouble, revision]);
  // The button leaves once nothing is wrong: the focus it held stays beside where it was.
  useEffect(() => {
    if (!reloaded || (document.activeElement && document.activeElement !== document.body)) return;
    const next = reloaded.from === "notice" ? RELOADED_ID : DECISION_ID;
    document.getElementById(next)?.focus({ preventScroll: true });
  }, [reloaded]);
  const loadAgain = (from: "notice" | "decision") => {
    // With no engine nothing is tried, so nothing is counted as tried.
    if (online) setTried({ round, paths: new Set([...retried, ...unshown]) });
    setAsked(from);
    setReloaded(undefined);
    props.onRetry?.();
  };
  const source: Source = { client, film, revision, report, loads, retried };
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
  const entries = [
    ...moments.map((m) => ({ id: momentId(m.id), label: m.id })),
    ...others.map((f) => ({ id: fileId(f.path), label: named(f.path) })),
    ...(aside.length > 0 ? [{ id: ASIDE_ID, label: "Not part of the approval" }] : []),
  ];

  return (
    <div className="board">
      <main className="work">
        <header className="board-head">
          <p className="muted">
            {film}
            {detail.mode === "lab" && " · lab"}
          </p>
          <h1 ref={heading} tabIndex={-1}>
            Review {row.gate.stage}
          </h1>
          <button type="button" className="quiet to-decision" onClick={() => jump(DECISION_ID)}>
            Go to the decision
          </button>
        </header>
        <Notices
          online={online}
          stale={props.stale}
          reopened={reopened > 0 && pending}
          lastAsked={lastAsked?.note}
          notes={openNotes}
          where={(note) => wordsFor(note.where.format, note.where.region)}
          trouble={trouble}
          reloading={reloading}
          reloaded={!trouble && reloaded?.revision === revision}
          onLoadAgain={() => loadAgain("notice")}
          submission={submission}
          styleframes={styleframes}
        />
        {moments.length > 0 && (
          <Styleframes
            moments={moments}
            formats={formats}
            shape={known}
            files={source}
            scale={scale}
            onScale={setScale}
            ratio={ratio}
            drafts={draft.notes}
            notes={detail.notes}
            open={draft.open}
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
        {others.map((file) => (
          <SubmittedFile key={file.path} file={file} source={source} />
        ))}
        {aside.length > 0 && (
          <section className="set-aside" id={ASIDE_ID} tabIndex={-1} aria-labelledby="aside-title">
            <h2 id="aside-title">Other files, not part of the approval</h2>
            <p>
              You are deciding on the planned moments and formats above, and nothing else. These
              files are in the folder too. None of them stands in for a still.
            </p>
            <ul className="aside-list">
              {aside.map((file) => (
                <li key={file.path}>
                  {named(file.path)} <span className="muted">{size(file.bytes)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <aside className="side" id={DECISION_ID} tabIndex={-1} aria-label="Decision">
        <h2>{pending ? "Your decision" : "Decision"}</h2>
        <Decision
          gate={row}
          draft={draft}
          onDraft={update}
          readiness={ready}
          toLook={toLook.map(named)}
          seenOutside={seenOutside}
          onSeenOutside={(seen) => setSeenOn(seen ? ticked : undefined)}
          sending={sending}
          {...(trouble || reloading
            ? { loadAgain: { busy: reloading, onPress: () => loadAgain("decision") } }
            : {})}
          {...(error && error.epoch === epoch ? { error: error.text } : {})}
          onDecide={decide}
          canPutBack={(word) => !word.moment || stillOf(word) !== undefined}
          onPutBack={(word) => {
            const moment = stillOf(word);
            update((d) => putBack(d, word.key, moment && filmTime(known, moment)));
          }}
          onShowOpen={focusNote}
          where={(note) => wordsFor(note.format, note.region)}
        >
          {!pending && props.onOpen && <NextUp waiting={props.waiting} onOpen={props.onOpen} />}
          <OnThisPage entries={entries} onJump={jump} />
        </Decision>
      </aside>
    </div>
  );
}
