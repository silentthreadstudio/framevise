/** A gate that is watched: one player over the deliverables, and beside it the board's decision. */
import type { FormatId, RoomGate, Verdict } from "@framevise/spec";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Connection,
  NO_ANSWER,
  type RoomClient,
  useConnection,
  useResource,
} from "../../shared/engine/index.ts";
import { useTimelines } from "../../shared/engine/use-timeline.ts";
import { Controls } from "../../shared/player/Controls.tsx";
import { useFold } from "../../shared/player/fold.ts";
import { KeyList, type KeyOf, playerKeys } from "../../shared/player/KeyList.tsx";
import { command } from "../../shared/player/keys.ts";
import {
  covered,
  type Numbered,
  numbered as numberNotes,
  placed,
} from "../../shared/player/notes.ts";
import { Screen, type Seen } from "../../shared/player/Screen.tsx";
import { stretch } from "../../shared/player/scenes.ts";
import { type Pin, Timeline } from "../../shared/player/Timeline.tsx";
import { createTransport } from "../../shared/player/transport.ts";
import { usePictures } from "../../shared/player/use-pictures.ts";
import { useStanding } from "../../shared/player/use-transport.ts";
import { DECISION_ID, Decision, VERDICT_ID } from "../../shared/review/Decision.tsx";
import { moveAside, putBack, stampOf, useDraft } from "../../shared/review/draft.ts";
import { FileNotice, type Source, size } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { count, filmOf, named, tickKey } from "../../shared/review/model.ts";
import { NextUp, type Waiter } from "../../shared/review/NextUp.tsx";
import { Notices } from "../../shared/review/Notices.tsx";
import { useLoadAgain, useRetried, useStaleFocus } from "../../shared/review/reload.ts";
import { Changed, send } from "../../shared/review/send.ts";
import { Waiting } from "../../shared/review/Waiting.tsx";
import { Button, Notice, Segmented, Well } from "../../shared/ui/index.ts";
import { formatName, stepName, stepTitle } from "../../shared/words.ts";
import { LoadFailed, Missing } from "./LoadFailed.tsx";
import { type Reading, readScreening } from "./load.ts";
import { MoreBelow, TopBox } from "./MoreLines.tsx";
import {
  formatsIn,
  holding,
  mismatch,
  programme,
  readiness,
  type Screened,
  toLookAt,
  unread,
  watched,
} from "./model.ts";
import { NOTES_ID, NotesList } from "./NotesList.tsx";
import { drawn, soundOf } from "./sound.ts";
import { Takes } from "./Takes.tsx";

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
        title={gone ? "Nothing to review here" : stepTitle(gate)}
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
  const declared = format ? shape?.formats[format] : undefined;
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
  // Only what changes the room's shape: the clock is written by the controls themselves.
  const settling = useStanding(transport, (p) => p.shown === undefined);
  const load = file && loads.get(file.path);
  // Nothing of the file can be drawn: a file cut short may still show what came of it.
  const unseen =
    load === "failed" ||
    load === "unshown" ||
    (load === "short" && !seen.get(file?.path ?? "")?.size);
  const element = file && !unseen ? elements.get(file.path) : undefined;
  const length = facts?.frames;
  useEffect(() => transport.attach(element, length, rate), [transport, element, length, rate]);
  useEffect(() => () => transport.attach(undefined), [transport]);

  const timelines = useTimelines(
    client,
    film,
    (format ? drawn(parts, part, format) : [])
      .filter((f) => /\.mp4$/i.test(f.path))
      .map(({ path }) => ({ path, revision })),
  );
  const mp4 = file && /\.mp4$/i.test(file.path) ? file.path : undefined;
  const pictures = usePictures(client, film, mp4, revision, timelines.get(mp4 ?? ""));
  const [folded, fold] = useFold(format ?? "", declared ? ratioOf(declared) < TALL : false);

  // The button that folds the list goes with it: focus on it moves to the one that brings it back.
  const follow = useRef(false);
  const foldNotes = () => {
    follow.current = document.activeElement?.closest(".notes-list, .notes-open") != null;
    fold("notes");
  };
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    const back = folded.notes ? ".notes-open" : ".notes-fold";
    document.querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
  }, [folded.notes]);

  const side = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  const round = `${stamp}.${reopened}`;
  const [retried, retry] = useRetried(round, loads);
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
  const again = useLoadAgain({
    online,
    trouble,
    loading: states.includes("loading"),
    revision,
    onPress: props.onRetry,
  });
  useStaleFocus(props.stale, heading);
  const loadAgain = () => {
    retry(unshown);
    again.press();
  };
  // The panel stays while the file it spoke of is on its way again.
  const broke = useRef<{ path: string; found: "failed" | "short" | "unshown" }>(undefined);
  if (file && unseen) {
    broke.current = { path: file.path, found: load as "failed" | "short" | "unshown" };
  } else if (!again.reloading) broke.current = undefined;
  const failed = broke.current?.path === file?.path ? broke.current : undefined;

  /** The takes played since these files were loaded. */
  const [played, setPlayed] = useState({ content, ids: new Set<string>() as ReadonlySet<string> });
  const heard = played.content === content ? played.ids : new Set<string>();
  const takes = offered.length > 0;
  const beat = gate === "beat" ? part?.id.split("/")[0] : undefined;
  const { offset, scenes } = stretch(shape?.scenes ?? [], beat);
  const notes = numberNotes(detail.notes);
  const [selected, setSelected] = useState<string>();
  // Where each note's time is on the video on screen, when it can be gone to by frame.
  const total = element && numbered && facts ? facts.frames / rate : 0;
  const shows = covered(total, rate, beat ? scenes[0]?.dur : undefined);
  const pins = notes.flatMap((entry): Pin[] => {
    const at = placed(entry.note, offset, shows);
    return at ? [{ ...entry, ...at }] : [];
  });
  /** The note whose line in the list takes the focus once the list is there. */
  const [listed, setListed] = useState<string>();
  useEffect(() => {
    if (!listed || folded.notes) return;
    setListed(undefined);
    const line = document.querySelector<HTMLElement>(`[data-note="${CSS.escape(listed)}"]`);
    line?.scrollIntoView({ block: "nearest" });
    line?.focus({ preventScroll: true });
  }, [listed, folded.notes]);
  const goTo = ({ note }: Numbered) => {
    const at = placed(note, offset, shows);
    if (!at) return;
    setSelected(note.id);
    transport.go(Math.round(at.from * rate));
  };
  /** Several notes at one place: gone to the first, and the list is opened at it. */
  const openAt = (first: Numbered) => {
    goTo(first);
    if (folded.notes) fold("notes");
    setListed(first.note.id);
  };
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
    if (told.do === "lanes" && !event.repeat) fold("lanes");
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
      const where = parts.length > 1 ? `${p.label} · ${formatName(f)}` : formatName(f);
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
        : { ...submission, files, truncated: false }
      : gate === "film" && !submission?.files.length
        ? {
            ...submission,
            files: [{ path: "film.json", kind: "document" as const, bytes: 0 }],
            truncated: false,
          }
        : submission;
  const picture = file ? seen.get(file.path)?.size : undefined;
  const title = stepTitle(gate);

  const ratio = declared ? ratioOf(declared) : 16 / 9;
  // Narrower than 4:5, the picture takes the height and everything else stands beside it.
  const tall = ratio < TALL;

  return (
    <div
      className="bench screening"
      data-shape={tall ? "tall" : "wide"}
      data-takes={takes ? "" : undefined}
    >
      <main
        className="bench-main"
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
        <TopBox>
          <Notices
            online={online}
            stale={props.stale}
            staleReads={props.staleReads}
            reopened={reopened > 0 && pending}
            lastAsked={lastAsked?.note}
            // Listed beside the picture.
            notes={[]}
            where={() => undefined}
            onReread={props.onReread}
            submission={noticed}
            planUnread={false}
          />
          {reading.film === "unreadable" && (
            <Notice tone="bad">
              {reading.silent
                ? "Nothing can be played until film.json is read."
                : "film.json could not be read, so nothing can be played."}
            </Notice>
          )}
          {problems.length > 0 && (
            <ul className="problems" aria-label="Files with a problem">
              {problems.map((problem) => (
                <li key={problem.where}>
                  <strong>{problem.where}</strong>
                  {"missing" in problem && <Notice tone="bad">There is no file for this.</Notice>}
                  {"wrong" in problem && <Notice tone="bad">{problem.wrong}</Notice>}
                  {"path" in problem && <FileNotice load={loads.get(problem.path)} />}
                </li>
              ))}
            </ul>
          )}
        </TopBox>
        {/* With nothing to play it holds the title and the way to the decision, and is no player. */}
        <section className="viewer" aria-label={part ? "Player" : undefined}>
          <header className="viewer-head">
            {folded.notes && (
              <Button
                className="notes-open"
                title="Show notes"
                aria-expanded="false"
                aria-controls={NOTES_ID}
                onClick={foldNotes}
              >
                Notes {notes.length > 0 && <span className="badge">{notes.length}</span>}
              </Button>
            )}
            {part && format && fps && (
              <div className="versions">
                {beats.length > 1 && (
                  <Segmented label="Beat">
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
                  </Segmented>
                )}
                <Segmented label="Format">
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
                        {formatName(f)}
                        {load !== "ready" && <span className="state"> {STATES[load]}</span>}
                      </button>
                    );
                  })}
                </Segmented>
                <p className="facts muted">
                  {parts.length > 1 && `${part.label} · `}
                  {picture && `${picture.w} × ${picture.h} · `}
                  {Math.round((facts?.rate ?? fps) * 100) / 100} fps
                  {facts?.variable && " · variable frame rate"}
                </p>
              </div>
            )}
            <div className="viewer-title">
              {detail.mode === "lab" && <p className="muted">Lab film</p>}
              {/* The bar says it already: kept for the focus and the outline of the page. */}
              <h1 ref={heading} tabIndex={-1} className="sr-only">
                {title}
              </h1>
              <Button variant="quiet" className="to-decision" onClick={() => jump(DECISION_ID)}>
                Go to the decision
              </Button>
            </div>
          </header>
          {part && format && fps && (
            <>
              {/* A click on the picture is the Play button again, for the mouse. */}
              <div
                className="stage"
                data-failed={failed ? "" : undefined}
                style={{ "--ratio": ratio } as CSSProperties}
              >
                <Well
                  className="screen-frame"
                  data-settling={settling ? "" : undefined}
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
                        label={`${title}, ${format ? formatName(format) : "the film"}`}
                        revision={revision}
                        active={video.path === file?.path}
                        muted={muted}
                        report={report}
                        onSeen={onSeen}
                        onElement={onElement}
                      />
                    ))}
                  {!file && (
                    <Missing
                      format={format && formatName(format)}
                      {...(online ? { again: { busy: again.reloading, onPress: loadAgain } } : {})}
                    />
                  )}
                  {file && loads.get(file.path) === undefined && !picture && (
                    <p className="screen-wait muted">Loading.</p>
                  )}
                </Well>
                {failed && (
                  <LoadFailed
                    found={failed.found}
                    what={stepName(gate).toLowerCase()}
                    approve={
                      !pending
                        ? undefined
                        : seenOutside
                          ? "You said you have looked at it another way."
                          : toLook.includes(failed.path)
                            ? "To approve it, look at it another way and say so beside Approve."
                            : "You cannot approve it yet, because you have not seen it."
                    }
                    {...(again.offered
                      ? { again: { busy: again.reloading, onPress: loadAgain } }
                      : {})}
                  />
                )}
              </div>
              <Controls
                transport={transport}
                fps={rate}
                numbered={numbered}
                checking={file !== undefined && loads.get(file.path) === undefined}
                offset={offset}
                muted={muted}
                onMute={setMuted}
                silent={facts?.sound === false}
                disabled={!element}
              />
            </>
          )}
        </section>
        {part && format && fps && (
          <Timeline
            transport={transport}
            rate={rate}
            offset={offset}
            enabled={Boolean(element) && numbered}
            checking={file !== undefined && loads.get(file.path) === undefined}
            scenes={scenes}
            pictures={
              failed || !file
                ? { why: "The small pictures come with the picture." }
                : !mp4
                  ? { why: "Small pictures are made for mp4 files only." }
                  : pictures
            }
            sound={
              // The engine's word for a video it could not read says that it still plays.
              failed
                ? { say: "The sound lanes come with the picture." }
                : soundOf(parts, part, format, timelines)
            }
            rows={takes ? parts.filter((p) => p.option).length + 2 : 3}
            folded={folded.lanes}
            onFold={() => fold("lanes")}
            pins={pins}
            selected={selected}
            onPick={goTo}
            onPickMany={openAt}
          />
        )}
        {(takes || aside.length > 0 || !folded.notes) && (
          <div className="bench-left">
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
            {!folded.notes && (
              <NotesList
                notes={notes}
                selected={selected}
                reaches={({ note }) => placed(note, offset, shows) !== undefined}
                {...(total > 0
                  ? {
                      away: beat
                        ? `Not in this video: it shows only ${scenes[0]?.name}.`
                        : "Not in this video: it ends before this.",
                    }
                  : {})}
                onPick={goTo}
                onFold={foldNotes}
              />
            )}
          </div>
        )}
      </main>
      <aside
        ref={side}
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
          excused={submission?.excused}
          draft={draft}
          onDraft={update}
          readiness={ready}
          toLook={toLook.map(named)}
          seenOutside={seenOutside}
          onSeenOutside={(on) => setSeenOn(on ? ticked : undefined)}
          sending={sending}
          holds={holds}
          {...(again.offered ? { loadAgain: { busy: again.reloading, onPress: loadAgain } } : {})}
          // Never beside a failure, or beside anything else that holds the approval back.
          reloaded={
            again.reloaded && online && !trouble && holds.length === 0 && !props.stale && !error
          }
          {...(error && error.epoch === epoch ? { error: error.text } : {})}
          onDecide={decide}
          canPutBack={(word) => !word.moment}
          onPutBack={(word) => update((d) => putBack(d, word.key))}
          onShowOpen={() => {}}
          where={() => undefined}
        >
          {!pending && <NextUp waiting={props.waiting} onOpen={props.onOpen} />}
          {part && (
            <KeyList
              keys={[
                ...playerKeys(numbered),
                [["M"], "mute"],
                [["L"], "fold or open the lanes"],
                ...choice(formats.length > 1, "F", "next format"),
                ...choice(parts.filter((p) => p.option).length > 1, "T", "next take"),
                ...choice(beats.length > 1, "B", "next beat"),
              ]}
            />
          )}
        </Decision>
        <MoreBelow column={side} />
      </aside>
    </div>
  );
}

/** Under this width to height, a format is laid out upright. 4:5 is not under it. */
const TALL = 0.79;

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

/** A key that does something only where there is more than one to choose from. */
const choice = (there: boolean, key: string, does: string): KeyOf[] =>
  there ? [[[key], does]] : [];
