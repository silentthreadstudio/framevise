/** A gate that is watched: one player over the deliverables, and beside it the board's decision. */
import type { FormatId, RoomGate, Verdict } from "@framevise/spec";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type Connection,
  NO_ANSWER,
  type RoomClient,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { DECISION_ID, Decision, VERDICT_ID, WHY_ID } from "../../shared/review/Decision.tsx";
import { moveAside, putBack, stampOf, useDraft } from "../../shared/review/draft.ts";
import { FileNotice, type Source, size } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { count, filmOf, named, stillRetried, tickKey } from "../../shared/review/model.ts";
import { NextUp, type Waiter } from "../../shared/review/NextUp.tsx";
import { Notices } from "../../shared/review/Notices.tsx";
import { Changed, send } from "../../shared/review/send.ts";
import { Controls } from "./Controls.tsx";
import { command } from "./keys.ts";
import { type Reading, readScreening } from "./load.ts";
import {
  formatsIn,
  holding,
  mismatch,
  programme,
  readiness,
  type Screened,
  type Seen,
  toLookAt,
  unread,
  watched,
} from "./model.ts";
import { Screen } from "./Screen.tsx";
import { Takes } from "./Takes.tsx";
import { createTransport } from "./transport.ts";

export interface ScreeningProps {
  gateId: string;
  gate: Screened;
  connection: Connection;
  onOpen(gateId: string | null): void;
}

export function ScreeningRoom(props: ScreeningProps) {
  const { gateId, gate, connection } = props;
  const film = filmOf(gateId);
  const state = useConnection(connection);
  const client = state.status === "looking" ? undefined : state.client;
  // Kept while the engine is down, so what is on screen is not loaded again from nowhere.
  const epoch = useRef(0);
  if (state.status === "online") epoch.current = state.epoch;
  /** How often the owner asked for a gate that had not answered: each is read afresh. */
  const [tries, setTries] = useState(0);
  /** film.json is on screen as read, and stays while the engine says nothing about it. */
  const shaped = useRef(false);
  const reading = useResource(
    connection,
    `${gateId}#${tries}`,
    (engine) => readScreening(engine, film, gateId, gate, undefined, shaped.current),
    (event) => event.film === film,
  );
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

  shaped.current = reading.data !== undefined && reading.data.film !== "unreadable";

  const row = reading.data?.detail.gates.find((g) => g.gate.gate_id === gateId);
  if (!reading.data || !row || !client) {
    const offline = state.status === "offline";
    const trying = tries > 0 && !reading.error;
    const read = reading.data !== undefined;
    // A silent engine says nothing about the link.
    const silent = !offline && !read && (trying || reading.error === NO_ANSWER);
    const gone = (read && !row) || (reading.error !== undefined && !silent && !offline);
    return (
      <Waiting
        film={film}
        title={gone ? "Nothing to review here" : `Review ${gate}`}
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
            The {gate} review of the film {film} could not be opened. Check the link, or pick a film
            from the list.
          </p>
        ) : offline ? (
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
    <Room
      {...props}
      reading={reading.data}
      row={row}
      client={client}
      online={state.status === "online"}
      version={`${epoch.current}.${again.reopened}.${again.retried}`}
      reopened={again.reopened}
      {...(waiting ? { waiting } : {})}
      onRetry={() => {
        reading.reload();
        setAgain((a) => ({ ...a, retried: a.retried + 1 }));
      }}
      onReread={reading.reload}
      {...(reading.error ? { stale: reading.error, staleReads: reading.failures } : {})}
    />
  );
}

function Waiting(props: {
  film: string;
  title: string;
  children: React.ReactNode;
  /** The film is said above the card's text: not for a link that leads nowhere. */
  named: boolean;
  onOpen(gateId: string | null): void;
  /** Asks the engine for the gate again. */
  again?: { busy: boolean; onPress(): void };
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <main className="films">
      <h1 ref={heading} tabIndex={-1}>
        {props.title}
      </h1>
      <div className="empty-card">
        {props.named && <p className="muted">{props.film}</p>}
        <div role="status">{props.children}</div>
        {props.again && (
          <button
            type="button"
            className="primary"
            aria-disabled={props.again.busy || undefined}
            onClick={props.again.busy ? undefined : props.again.onPress}
          >
            Try again
          </button>
        )}
        <button type="button" onClick={() => props.onOpen(null)}>
          Back to all films
        </button>
      </div>
    </main>
  );
}

export interface RoomProps extends ScreeningProps {
  reading: Reading;
  row: RoomGate;
  client: RoomClient;
  online: boolean;
  version: string;
  reopened: number;
  stale?: string;
  /** How often in a row that read has failed. */
  staleReads?: number | undefined;
  onReread(): void;
  onRetry(): void;
  waiting?: readonly Waiter[];
}

const ratioOf = ({ w, h }: { w: number; h: number }) => w / h;

export function Room(props: RoomProps) {
  const { gateId, gate, reading, row, client, online, reopened } = props;
  const { detail } = reading;
  const film = detail.film;
  const shape = reading.film === "unreadable" ? undefined : reading.film;
  const fps = shape?.fps;
  const formats = shape ? formatsIn(shape) : [];
  const submission = row.submission;
  const stamp = stampOf(detail, gateId);
  // The videos load again when a file changes, never only because the gate was decided.
  const content = stampOf(
    { ...detail, decisions: [], gates: [{ ...row, gate: { ...row.gate, status: "pending" } }] },
    gateId,
  );
  const revision = `${props.version}.${content}`;
  const [epoch] = props.version.split(".");
  const offered = row.options ?? [];

  const [draft, update] = useDraft(gateId, stamp);
  const [loads, hold] = useLoads(revision);
  // Only the revision on screen is reported on: a late answer about another would wipe this one's.
  const current = useRef(revision);
  current.current = revision;
  const report = useCallback<typeof hold>(
    (path, load, of) => {
      if (of === current.current) hold(path, load, of);
    },
    [hold],
  );
  const [seenOf, setSeenOf] = useState({ revision, map: new Map<string, Seen>() });
  const seen = seenOf.revision === revision ? seenOf.map : new Map<string, Seen>();
  const onSeen = useCallback((path: string, of: string, part: Seen) => {
    if (of !== current.current) return;
    setSeenOf((last) => {
      const map = new Map(last.revision === of ? last.map : []);
      return { revision: of, map: map.set(path, { ...map.get(path), ...part }) };
    });
  }, []);

  const shown = programme(gate, film, submission, formats, offered);
  const files = watched(shown);
  const { parts, sounds, aside } = shown;
  const pending = row.gate.status === "pending";
  const pick = offered.some((o) => o.id === draft.pick) ? draft.pick : undefined;
  const picked = pending
    ? pick
    : row.gate.status === "decided"
      ? row.gate.decision.pick
      : undefined;

  const [chosen, setChosen] = useState<{ part?: string; format?: FormatId }>({});
  // Until another is asked for, the take on screen is the one picked.
  const part =
    parts.find((p) => p.id === chosen.part) ??
    parts.find((p) => picked !== undefined && p.option === picked) ??
    parts[0];
  const format =
    formats.find((f) => f === chosen.format) ?? formats.find((f) => part?.files[f]) ?? formats[0];
  const file = format ? part?.files[format] : undefined;
  const facts = file ? seen.get(file.path)?.facts : undefined;

  const [elements, setElements] = useState<ReadonlyMap<string, HTMLVideoElement>>(new Map());
  const onElement = useCallback((path: string, element: HTMLVideoElement | null) => {
    setElements((last) => {
      const next = new Map(last);
      if (element) next.set(path, element);
      else next.delete(path);
      return next;
    });
  }, []);
  const [muted, setMuted] = useState(false);
  const transport = useMemo(() => createTransport(fps ?? 1), [fps]);
  // A file at another rate is counted in its own, so the number is still the picture's.
  const rate = facts && fps && Math.abs(facts.rate - fps) > 0.01 ? facts.rate : (fps ?? 1);
  // Frame numbers are said only of a file known to start at zero, to be whole and to have frames of
  // one length: with uneven ones, time does not say which frame is on screen.
  const numbered = facts?.exact === true && !facts.variable;
  const position = useSyncExternalStore(transport.subscribe, transport.current, transport.current);
  const element = file && loads.get(file.path) !== "failed" ? elements.get(file.path) : undefined;
  const length = facts?.frames;
  useEffect(() => transport.attach(element, length, rate), [transport, element, length, rate]);
  useEffect(() => () => transport.attach(undefined), [transport]);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  /** The files that had not shown when Load again was pressed, for this round of this gate. */
  const round = `${stamp}.${reopened}`;
  const [tried, setTried] = useState({ round, paths: new Set<string>() as ReadonlySet<string> });
  const retried = tried.round === round ? tried.paths : new Set<string>();
  useEffect(() => {
    const paths = stillRetried(retried, loads);
    if (paths.size < retried.size) setTried({ round, paths });
  });
  const toLook = toLookAt(files, loads, retried, seen);
  const ticked = tickKey(`${stamp} ${revision}`, toLook);
  const [seenOn, setSeenOn] = useState<string>();
  useEffect(() => setSeenOn((on) => (on === ticked ? on : undefined)), [ticked]);
  const seenOutside = seenOn === ticked;

  const opened = useRef(reopened);
  useEffect(() => {
    if (opened.current === reopened) return;
    // Submitted again: a new round, even when its files look the same.
    opened.current = reopened;
    update((d) => moveAside(d, d.on));
  }, [reopened, update]);

  const wasPending = useRef(pending);
  useEffect(() => {
    if (wasPending.current === pending) return;
    wasPending.current = pending;
    // Decided: back to the take that was picked.
    setChosen(({ part: _, ...c }) => c);
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!pending) document.getElementById(VERDICT_ID)?.focus();
    else if (lost) heading.current?.focus({ preventScroll: true });
  }, [pending]);

  const material = {
    online,
    film: reading.film,
    silent: reading.silent ?? false,
    stale: props.stale === NO_ANSWER,
    truncated: submission?.truncated ?? false,
    programme: shown,
    loads,
    seen,
    seenOutside,
    retried,
    unpicked: offered.length > 0 && !pick,
  };
  const ready = readiness(material);
  const holds = holding({ ...material, pending }).map((hold) => ({
    say: hold.say,
    files: hold.files.map(named),
  }));

  const states = files.map((f) => loads.get(f.path) ?? "loading");
  const unshown = files.map((f) => f.path).filter((p) => loads.get(p) === "unshown");
  /** Something that loading again may put right. */
  const trouble =
    reading.film === "unreadable" ||
    states.some((l) => l === "failed" || l === "unread" || l === "short" || l === "unshown");
  /** Load again was pressed, and what it asked for has not settled. */
  const [asked, setAsked] = useState(false);
  const reloading = asked && states.includes("loading");
  const [reloaded, setReloaded] = useState<string>();
  useEffect(() => {
    if (!asked || reloading) return;
    setAsked(false);
    if (!trouble) setReloaded(revision);
  }, [asked, reloading, trouble, revision]);
  // With no engine there is nothing to load from: the page does it by itself once one is back.
  const mayLoad = online && (trouble || reloading);
  const couldLoad = useRef(mayLoad);
  // The button may leave with the focus in it: the line it stood in takes it.
  useEffect(() => {
    const left = couldLoad.current && !mayLoad;
    couldLoad.current = mayLoad;
    if (!left || (document.activeElement && document.activeElement !== document.body)) return;
    document.getElementById(WHY_ID)?.focus({ preventScroll: true });
  }, [mayLoad]);
  const wasStale = useRef(props.stale);
  useEffect(() => {
    const left = wasStale.current && !props.stale;
    wasStale.current = props.stale;
    if (!left || (document.activeElement && document.activeElement !== document.body)) return;
    heading.current?.focus({ preventScroll: true });
  }, [props.stale]);
  const loadAgain = () => {
    setTried({ round, paths: new Set([...retried, ...unshown]) });
    setAsked(true);
    setReloaded(undefined);
    props.onRetry();
  };

  /** The takes played since these files were loaded. */
  const [played, setPlayed] = useState({ content, ids: new Set<string>() as ReadonlySet<string> });
  const heard = played.content === content ? played.ids : new Set<string>();
  const takes = offered.length > 0;
  const beats = parts.filter((p) => !p.option);
  const after = <T,>(list: readonly T[], now: T | undefined) =>
    list[(list.indexOf(now as T) + 1) % list.length];
  const watch = (id: string) => setChosen((c) => ({ ...c, part: id }));
  const run = useRef<(event: KeyboardEvent) => void>(() => {});
  run.current = (event) => {
    const at = document.activeElement;
    const told = command({
      key: event.key,
      shift: event.shiftKey,
      chord: event.ctrlKey || event.metaKey || event.altKey,
      tag: at?.tagName.toLowerCase() ?? "body",
      ...(at instanceof HTMLInputElement ? { type: at.type } : {}),
    });
    if (!told || event.defaultPrevented) return;
    event.preventDefault();
    if (!numbered && ["step", "first", "last"].includes(told.do)) return;
    if (told.do === "step") transport.step(told.by * (told.second ? Math.round(rate) : 1));
    if (told.do === "toggle" && !event.repeat) transport.toggle();
    if (told.do === "first") transport.go(0);
    if (told.do === "last") transport.go(transport.current().frames - 1);
    if (told.do === "mute") setMuted((m) => !m);
    if (told.do === "format" && formats.length > 1) {
      const next = after(formats, format);
      if (next) setChosen((c) => ({ ...c, format: next }));
    }
    const list = told.do === "take" ? parts.filter((p) => p.option) : beats;
    if ((told.do === "take" || told.do === "beat") && list.length > 1) {
      const next = after(list, part);
      if (next) watch(next.id);
    }
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => run.current(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; epoch: string | undefined }>();
  const busy = useRef(false);
  const decide = async (verdict: Verdict) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError(undefined);
    const said = draft.note;
    try {
      // The decision is checked against the room's own reading, renders and film.json included.
      const reread = async () =>
        (await readScreening(client, film, gateId, gate, undefined, shape !== undefined)).detail;
      await send({
        client: { ...client, film: reread },
        film,
        gateId,
        verdict,
        draft,
        sent: (key) =>
          update((d) => ({
            ...d,
            notes: d.notes.filter((n) => n.key !== key),
            earlier: d.earlier.filter((e) => e.key !== key),
          })),
      });
      update(({ pick: _, ...d }) => ({
        ...d,
        note: d.note === said ? "" : d.note,
        earlier: d.earlier.filter((e) => e.moment || e.text !== said),
      }));
    } catch (e) {
      if (e instanceof Changed) props.onRetry();
      setError({ text: e instanceof Error ? e.message : String(e), epoch });
    } finally {
      busy.current = false;
      setSending(false);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.getElementById(DECISION_ID)?.focus({ preventScroll: true });
        }
      });
    }
  };

  const source: Source = { client, film, revision, report, loads };
  const before = detail.decisions.filter(
    (d) => d.gate_id === gateId && d.decision.verdict === "changes",
  );
  const lastAsked = pending ? before.at(-1)?.decision : undefined;
  const jump = (id: string) => {
    const target = document.getElementById(id);
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  };

  const problems = parts.flatMap((p) =>
    formats.flatMap((f): Problem[] => {
      const video = p.files[f];
      const where = parts.length > 1 ? `${p.label} · ${f}` : f;
      const load = video && loads.get(video.path);
      const wrong = video && shape && mismatch(f, shape, seen.get(video.path));
      if (!video) return [{ where, missing: true }];
      const flawed = wrong || (shape && unread(f, load, seen.get(video.path)));
      if (flawed) return [{ where, wrong: flawed }];
      return load && load !== "ready" && load !== "loading" ? [{ where, path: video.path }] : [];
    }),
  );
  // The notices speak of what is watched; a list cut short counts what the engine listed. With
  // film.json unread nothing is watched, so they are given what the engine lists. It lists nothing
  // for the film stage, where film.json stands in so that no absence is claimed.
  const noticed =
    reading.film !== "unreadable"
      ? submission?.truncated
        ? submission
        : { files, truncated: false }
      : gate === "film" && !submission?.files.length
        ? { files: [{ path: "film.json", kind: "document" as const, bytes: 0 }], truncated: false }
        : submission;
  const declared = format ? shape?.formats[format] : undefined;
  const picture = file ? seen.get(file.path)?.size : undefined;
  const title = gate === "animatic" ? "rough cut" : gate;

  return (
    <div className="board screening">
      <main
        className="work"
        // A click leaves the focus where it was, so Space stays the player's after one.
        onMouseDown={(event) => {
          if ((event.target as Element).closest("button")) event.preventDefault();
        }}
        // One thing is heard at a time.
        onPlayCapture={(event) => {
          // A take's own sound sits in its card; a take's video is the part on screen.
          const card = (event.target as Element).closest<HTMLElement>(".take")?.dataset.take;
          const id = card ?? part?.option;
          if (id && !heard.has(id)) setPlayed({ content, ids: new Set([...heard, id]) });
          for (const other of event.currentTarget.querySelectorAll("audio, video")) {
            if (other !== event.target) (other as HTMLMediaElement).pause();
          }
        }}
      >
        <header className="board-head">
          <p className="muted">
            {film}
            {detail.mode === "lab" && " · lab"}
          </p>
          <h1 ref={heading} tabIndex={-1}>
            Review {title}
          </h1>
          <button type="button" className="quiet to-decision" onClick={() => jump(DECISION_ID)}>
            Go to the decision
          </button>
        </header>
        <Notices
          online={online}
          stale={props.stale}
          staleReads={props.staleReads}
          reopened={reopened > 0 && pending}
          lastAsked={lastAsked?.note}
          notes={detail.notes.filter((n) => n.state !== "closed")}
          where={() => undefined}
          onReread={props.onReread}
          submission={noticed}
          planUnread={false}
        />
        {reading.film === "unreadable" && (
          <p className="notice bad">
            {reading.silent
              ? "Nothing can be played until film.json is read."
              : "film.json could not be read, so nothing can be played."}
          </p>
        )}
        {takes && (
          <Takes
            options={offered}
            parts={parts}
            sounds={sounds}
            source={source}
            playing={part?.id}
            heard={heard}
            onWatch={watch}
            pick={picked}
            {...(pending
              ? {
                  // Picking a take puts it on screen: nothing is picked that was not shown.
                  onPick: (id: string) => {
                    update((d) => ({ ...d, pick: id }));
                    const take = parts.find((p) => p.option === id);
                    if (take) watch(take.id);
                  },
                }
              : {})}
          />
        )}
        {problems.length > 0 && (
          <ul className="problems" aria-label="Files with a problem">
            {problems.map((problem) => (
              <li key={problem.where}>
                <strong>{problem.where}</strong>
                {"missing" in problem && <p className="notice bad">There is no file for this.</p>}
                {"wrong" in problem && <p className="notice bad">{problem.wrong}</p>}
                {"path" in problem && <FileNotice load={loads.get(problem.path)} />}
              </li>
            ))}
          </ul>
        )}
        {part && format && fps && (
          <section className="player" aria-label="Player">
            <div className="versions">
              {beats.length > 1 && (
                <fieldset className="segmented">
                  <legend className="sr-only">Beat</legend>
                  {beats.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      aria-pressed={b.id === part.id}
                      onClick={() => watch(b.id)}
                    >
                      {b.label}
                    </button>
                  ))}
                </fieldset>
              )}
              <fieldset className="segmented">
                <legend className="sr-only">Format</legend>
                {formats.map((f) => {
                  const video = part.files[f];
                  const load = video ? (loads.get(video.path) ?? "loading") : "missing";
                  return (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={f === format}
                      data-load={load}
                      onClick={() => setChosen((c) => ({ ...c, format: f }))}
                    >
                      {f}
                      {load !== "ready" && <span className="state"> {STATES[load]}</span>}
                    </button>
                  );
                })}
              </fieldset>
              <p className="facts muted">
                {parts.length > 1 && `${part.label} · `}
                {picture && `${picture.w} × ${picture.h} · `}
                {Math.round((facts?.rate ?? fps) * 100) / 100} fps
                {facts?.variable && " · variable frame rate"}
              </p>
            </div>
            {/* A click on the picture is the Play button again, for the mouse. */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Play, Space and K do this by keyboard */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: Play, Space and K do this by keyboard */}
            <div
              className="screen-frame"
              data-takes={takes ? "" : undefined}
              data-settling={position.shown === undefined ? "" : undefined}
              style={{ "--ratio": declared ? ratioOf(declared) : 16 / 9 } as CSSProperties}
              onClick={() => transport.toggle()}
            >
              {files
                .filter((f) => f.kind === "video" && parts.some((p) => has(p.files, f.path)))
                .map((video) => (
                  <Screen
                    key={client.mediaUrl(film, video.path, revision)}
                    client={client}
                    film={film}
                    file={video}
                    label={`${film} ${named(video.path)}`}
                    revision={revision}
                    active={video.path === file?.path}
                    muted={muted}
                    report={report}
                    onSeen={onSeen}
                    onElement={onElement}
                  />
                ))}
              {!file && <p className="missing">No {format} file to show.</p>}
              {file && loads.get(file.path) === undefined && !picture && (
                <p className="screen-wait muted">Loading.</p>
              )}
            </div>
            <Controls
              transport={transport}
              position={position}
              fps={rate}
              numbered={numbered}
              checking={file !== undefined && loads.get(file.path) === undefined}
              muted={muted}
              onMute={setMuted}
              silent={facts?.sound === false}
              disabled={!element}
              choices={{
                formats: formats.length > 1,
                takes: parts.filter((p) => p.option).length > 1,
                beats: beats.length > 1,
              }}
            />
          </section>
        )}
        {aside.length > 0 && (
          <section className="set-aside" aria-labelledby="aside-title">
            <h2 id="aside-title">Other pictures and sound, not played here</h2>
            <p>You are deciding on what the player shows. None of these stands in for it.</p>
            <ul className="aside-list">
              {aside.map((f) => (
                <li key={f.path}>
                  {named(f.path)} <span className="muted">{size(f.bytes)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <aside
        className="side"
        id={DECISION_ID}
        tabIndex={-1}
        aria-label="Decision"
        // The button names the take it approves. `Decision` takes no label, so the style adds it.
        style={pending && pick ? ({ "--take": JSON.stringify(` ${pick}`) } as CSSProperties) : {}}
      >
        <h2>{pending ? "Your decision" : "Decision"}</h2>
        <Decision
          // While it can be picked, the takes above are where it is picked.
          gate={pending ? { gate: row.gate } : row}
          draft={draft}
          onDraft={update}
          readiness={ready}
          toLook={toLook.map(named)}
          seenOutside={seenOutside}
          onSeenOutside={(on) => setSeenOn(on ? ticked : undefined)}
          sending={sending}
          holds={holds}
          {...(mayLoad ? { loadAgain: { busy: reloading, onPress: loadAgain } } : {})}
          // Never beside a failure, or beside anything else that holds the approval back.
          reloaded={
            reloaded === revision &&
            online &&
            !trouble &&
            holds.length === 0 &&
            !props.stale &&
            !error
          }
          {...(error && error.epoch === epoch ? { error: error.text } : {})}
          onDecide={decide}
          canPutBack={(word) => !word.moment}
          onPutBack={(word) => update((d) => putBack(d, word.key))}
          onShowOpen={() => {}}
          where={() => undefined}
        >
          {!pending && <NextUp waiting={props.waiting} onOpen={props.onOpen} />}
        </Decision>
      </aside>
    </div>
  );
}

type Problem = { where: string } & ({ missing: true } | { wrong: string } | { path: string });

const has = (files: Partial<Record<FormatId, { path: string }>>, path: string) =>
  Object.values(files).some((f) => f.path === path);

const STATES: Record<string, string> = {
  loading: "loading",
  missing: "no file",
  failed: "did not load",
  short: "not all there",
  unread: "not checked",
  unchecked: "cannot be checked here",
  unshown: "did not show",
  cut: "cut short",
};
