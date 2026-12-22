/** One gate: what was submitted, large and first, and beside it the decision. */
import type { RoomFilmResponse, RoomGate, RoomSubmission, Verdict } from "@framevise/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Connection,
  type RoomClient,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { DECISION_ID, Decision } from "./Decision.tsx";
import { fileId, type Source, SubmittedFile, size } from "./Files.tsx";
import { type FilmShape, readFilmShape } from "./film-json.ts";
import {
  count,
  type Draft,
  EMPTY_DRAFT,
  filesToRead,
  filmOf,
  formatsOf,
  type Load,
  noteRequest,
  readiness,
  setAside,
  shownAs,
} from "./model.ts";
import { momentId, type Scale, Styleframes } from "./Styleframes.tsx";

const ASIDE_ID = "set-aside";

/** What was offered for decision: a change in it means the owner has not seen what they decide on. */
function offered(row: RoomGate | undefined): string {
  const submission = row?.submission;
  const aside = new Set(submission && setAside(submission).map((f) => f.path));
  return JSON.stringify([
    row?.gate.status,
    row?.options,
    submission?.moments,
    submission?.files.filter((f) => !aside.has(f.path)).map((f) => [f.path, f.bytes]),
  ]);
}

function short(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return String(hash >>> 0);
}

/** A draft survives a reload and a restart of the app, until its decision is sent. */
function useDraft(gateId: string): [Draft, (next: Draft) => void] {
  const key = `fv-draft:${gateId}`;
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      return { ...EMPTY_DRAFT, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
    } catch {
      return EMPTY_DRAFT;
    }
  });
  const set = useCallback(
    (next: Draft) => {
      setDraft(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
    },
    [key],
  );
  return [draft, set];
}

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

export function GateBoard({ gateId, connection }: { gateId: string; connection: Connection }) {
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
        {...(detail.error ? { error: detail.error } : {})}
        offline={state.status === "offline"}
      />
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
      reopened={again.reopened > 0}
      onRetry={() => {
        detail.reload();
        setAgain((a) => ({ ...a, retried: a.retried + 1 }));
      }}
      {...(detail.error ? { stale: detail.error } : {})}
    />
  );
}

function Waiting({ gateId, error, offline }: { gateId: string; error?: string; offline: boolean }) {
  return (
    <main className="board-waiting">
      <h1>Gate {gateId}</h1>
      {error ? (
        <p className="notice bad">Could not open this gate: {error}</p>
      ) : offline ? (
        <p className="notice">
          The engine is not running. Any framevise command starts it, and this page connects by
          itself.
        </p>
      ) : (
        <p className="muted">Loading.</p>
      )}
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
  reopened?: boolean;
  stale?: string;
  onRetry?: () => void;
}

export function BoardView(props: BoardViewProps) {
  const { gateId, detail, client, online, shape } = props;
  const film = detail.film;
  const row = detail.gates.find((g) => g.gate.gate_id === gateId);
  const submission: RoomSubmission | undefined = row?.submission;
  const revision = `${props.version}.${short(offered(row))}`;

  const [draft, setDraft] = useDraft(gateId);
  const [loaded, setLoaded] = useState<{ revision: string; loads: Map<string, Load> }>(() => ({
    revision,
    loads: new Map(),
  }));
  const loads = loaded.revision === revision ? loaded.loads : new Map<string, Load>();
  const report = useCallback((path: string, load: Load, of: string) => {
    setLoaded((last) => {
      const next = new Map(last.revision === of ? last.loads : []);
      next.set(path, load);
      return { revision: of, loads: next };
    });
  }, []);
  const [scale, setScale] = useState<Scale>("true");
  const ratio = useRatio();
  const [seenOutside, setSeenOutside] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // A link can change the gate under a scrolled page.
  useEffect(() => {
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  if (!row) {
    return (
      <main className="board-waiting">
        <h1>Gate {gateId}</h1>
        <p className="notice bad">The engine knows no gate by this id on the film {film}.</p>
      </main>
    );
  }

  const styleframes = row.gate.stage === "styleframes";
  const known = typeof shape === "string" ? undefined : shape;
  const others = submission ? filesToRead(submission) : [];
  const aside = submission ? setAside(submission) : [];
  const moments = submission?.moments ?? [];
  const formats = submission ? formatsOf(submission, known) : [];
  const pending = row.gate.status === "pending";
  const ready = readiness({ online, submission, styleframes, loads, shape, seenOutside });
  const failed = [...loads.values()].includes("failed");
  // A pick of an option no longer offered is no pick.
  const pick = row.options?.some((o) => o.id === draft.pick) ? draft.pick : undefined;
  const source: Source = { client, film, revision, report };
  const before = detail.decisions.filter(
    (d) => d.gate_id === gateId && d.decision.verdict === "changes",
  );
  const lastAsked = pending ? before.at(-1)?.decision : undefined;
  const openNotes = detail.notes.filter((n) => n.state !== "closed");

  const decide = async (verdict: Verdict) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError(undefined);
    let kept = draft;
    try {
      const now = (await client.film(film)).gates.find((g) => g.gate.gate_id === gateId);
      if (offered(now) !== offered(row)) {
        props.onRetry?.();
        throw new Error("What was submitted changed since it was shown. Look again, then decide.");
      }
      for (const note of draft.notes) {
        await client.note(noteRequest(film, note));
        // Sent once: a retry after a failure must not pin it twice.
        kept = { ...kept, notes: kept.notes.filter((n) => n.key !== note.key) };
        setDraft(kept);
      }
      const note = draft.note.trim();
      await client.decide(gateId, {
        verdict,
        ...(note ? { note } : {}),
        ...(pick ? { pick } : {}),
      });
      setDraft(EMPTY_DRAFT);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const jump = (id: string) => {
    const target = document.getElementById(id);
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  };
  const entries = [
    ...moments.map((m) => ({ id: momentId(m.id), label: m.id })),
    ...others.map((f) => ({ id: fileId(f.path), label: f.path })),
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
        {!online && (
          <p className="notice bad">The engine stopped. This page connects again by itself.</p>
        )}
        {props.stale && <p className="notice bad">Could not read the gate again: {props.stale}</p>}
        {props.reopened && pending && (
          <p className="notice">This gate was opened again. What you see has been loaded again.</p>
        )}
        {lastAsked?.note && (
          <p className="notice">
            <strong>Last time you asked:</strong> {lastAsked.note}
          </p>
        )}
        {openNotes.length > 0 && (
          <details className="notice">
            <summary>{count(openNotes.length, "open note")} on this film</summary>
            <ul>
              {openNotes.map((note) => (
                <li key={note.id}>
                  {note.where.format && <span className="muted">{note.where.format} · </span>}
                  {note.text} <span className="muted">({note.state})</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {failed && (
          <p className="notice bad">
            Some files failed to load.{" "}
            <button type="button" className="quiet" onClick={props.onRetry}>
              Load again
            </button>
          </p>
        )}
        {submission?.truncated && (
          <p className="notice bad">
            The engine lists only the first {submission.files.length} submitted files.
          </p>
        )}
        {(!submission || submission.files.length === 0) && (
          <p className="notice bad">
            No submitted files are on disk for this stage. There is nothing to approve.
          </p>
        )}
        {styleframes && submission && !submission.moments && (
          <p className="notice bad">The styleframe plan could not be read.</p>
        )}
        {moments.length > 0 && (
          <Styleframes
            moments={moments}
            formats={formats}
            shape={known}
            source={source}
            scale={scale}
            onScale={setScale}
            ratio={ratio}
            drafts={draft.notes}
            notes={detail.notes}
            {...(pending
              ? {
                  onNote: (note) =>
                    setDraft({
                      ...draft,
                      notes: [...draft.notes, { ...note, key: `${Date.now()}-${Math.random()}` }],
                    }),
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
                  {file.path} <span className="muted">{size(file.bytes)}</span>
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
          draft={{ ...draft, ...(pick ? { pick } : {}) }}
          onDraft={setDraft}
          readiness={ready}
          unshown={others.filter((f) => shownAs(f) === "none").length}
          seenOutside={seenOutside}
          onSeenOutside={setSeenOutside}
          sending={sending}
          {...(error ? { error } : {})}
          onDecide={decide}
        />
        {entries.length > 1 && (
          <nav aria-label="On this page">
            <h3>On this page</h3>
            <ul>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="jump" onClick={() => jump(entry.id)}>
                    {entry.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </aside>
    </div>
  );
}
