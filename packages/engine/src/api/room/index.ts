/**
 * engine/api/room: the room API (`/room/v0/*`) on the gate page's 127.0.0.1 listener. It answers
 * the desktop room, whose origin is `ROOM_ORIGIN`, and requests with no Origin that no other site
 * made; every one but the preflight needs the engine's session token. Nothing here logs or echoes
 * a URL, which holds the token.
 */
import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import {
  type ApiError,
  Film as FilmSpec,
  type Gate,
  type GateDecideResponse,
  type Job,
  type Note,
  ROOM_ORIGIN,
  ROOM_TITLE_MAX,
  type RoomApprovals,
  RoomDecideRequest,
  type RoomExport,
  RoomExportRequest,
  type RoomFile,
  type RoomFilmResponse,
  type RoomFilmSummary,
  type RoomFilmsResponse,
  RoomMessageRequest,
  type RoomMessageResponse,
  RoomNoteRequest,
  type RoomSubmission,
  type RoomUnopenedFilm,
  type RoomWho,
  type RoomWork,
  type Shown,
  Slug,
  ToolDeclineRequest,
  ToolPress,
  UNOPENED_MAX,
} from "@framevise/spec";
import { printable, registeredDirs, said } from "../../client/registry.ts";
import { readFilmJson } from "../../film/index.ts";
import { GROWING_KIND } from "../../jobs/growing.ts";
import type { Journal } from "../../journal/index.ts";
import { parseRecord, RefusalError } from "../../process/index.ts";
import { excusedIn } from "../../process/submitted.ts";
import type { Finished } from "../../steps/finished.ts";
import type { Suggests } from "../../steps/suggest.ts";
import type { Tools } from "../../tools/index.ts";
import type { Film, Films } from "../films.ts";
import { loopbackHosts, readBody, tokenCheck } from "../page.ts";
import { refusalStatus } from "../status.ts";
import type { Handler } from "../transport/index.ts";
import type { Events } from "./events.ts";
import { serveMedia } from "./media.ts";
import { KINDS, readSubmissions } from "./submission.ts";
import { createTimeline } from "./timeline.ts";

export { createEvents, type Events, publishing } from "./events.ts";

export const ROOM_PREFIX = "/room/v0/";

export interface RoomOptions {
  journal: Journal;
  films: Films;
  events: Events;
  /** The engine home, whose registry lists the films. */
  home: string;
  token: string;
  /** The listener's TCP port, known once it listens. */
  port: () => number;
  /** The largest body a request may hold, in bytes. */
  maxBody: number;
  log: (message: string) => void;
  /** What the team does in a new film; `away`: nobody works on it, for sure. */
  work?: (film: Film, away: boolean) => RoomWork | undefined;
  /** Who works on a new film. */
  who?: (film: Film) => RoomWho | undefined;
  /** The files of a new film that has its last yes. */
  finished?: Finished;
  /** The programs films need; only the app's own window starts or stops an install. */
  tools?: Tools;
  /** What the Director suggests of them. */
  suggests?: Suggests;
}

export function createRoom(options: RoomOptions): Handler {
  const { journal, films, events, home, token, port, maxBody, log, work, finished, tools } =
    options;
  const { suggests } = options;
  const allowed = tokenCheck(token);
  const timeline = createTimeline({ home, journal, log });

  /** A film by its slug; the registry resolves films by gate id, whose gate part plays no part. */
  const bySlug = (slug: string) => {
    if (!Slug.safeParse(slug).success) throw notFound("no such film");
    return films.byGate(`${slug}.film`);
  };

  /** What the log was last told of each folder the list could not open. */
  const told = new Map<string, string>();

  const list = (): RoomFilmsResponse => {
    const found: RoomFilmSummary[] = [];
    const unopened: RoomUnopenedFilm[] = [];
    for (const dir of registeredDirs(home)) {
      try {
        const film = films.byDir(dir);
        // The film that grows is joined beside the team's work, and is none of it.
        const jobs = journal.jobs(film.slug).filter(({ kind }) => kind !== GROWING_KIND);
        const job = (status: Job["status"]) => jobs.find((j) => j.status === status);
        const gates = journal.gates(film.slug);
        // A gate whose step is being made again has nothing for the owner yet.
        const gate =
          gates.find((g) => g.status === "pending" && !film.process.awaitsSubmission(g.gate_id)) ??
          null;
        const stage = currentStage(film);
        const who = options.who?.(film);
        found.push({
          film: film.slug,
          title: titleOf(film),
          mode: film.process.mode,
          stage,
          gate,
          job: job("running") ?? job("queued") ?? null,
          approvals: roomApprovals(film, gates, stage, gate),
          ...newFilm(film),
          ...(who ? { who } : {}),
          ...(isAway(film, who) ? { away: true } : {}),
        });
        told.delete(dir);
      } catch (e) {
        // One film that cannot load (a folder gone) does not hide the others.
        const line = said(
          `the room left out the film at ${dir}: ${e instanceof Error ? e.message : e}`,
        );
        if (told.get(dir) !== line) log(line);
        told.set(dir, line);
        unopened.push({ name: printable(basename(dir)), why: said(whyUnopened(dir, e)) });
      }
    }
    if (unopened.length === 0) return { films: found };
    unopened.sort((a, b) => order(a.name, b.name) || order(a.why, b.why));
    return { films: found, unopened: unopened.slice(0, UNOPENED_MAX) };
  };

  const detail = async (slug: string): Promise<RoomFilmResponse> => {
    const film = bySlug(slug);
    // A picture that was missing may be there by now, whoever made it.
    await film.steps?.fill();
    // It writes down what is new on the table, so it goes before the journal is read.
    const table = await film.steps?.table();
    const draft = await film.steps?.draft();
    const said = film.steps?.talk();
    // The journal is read whole before the walk, which gives way to other requests.
    const submissions = journal.submissions(film.slug);
    const gates = journal.gates(film.slug).map((gate) => {
      const submitted = submissions.findLast((s) => s.stage.id === gate.stage)?.stage;
      const options = gate.status === "decided" ? gate.decision.options : submitted?.options;
      // What was made before the change is not shown for approval.
      const latest = film.process.awaitsSubmission(gate.gate_id) ? undefined : submitted;
      return { gate, latest, options };
    });
    const answer = {
      ...newFilm(film),
      film: film.slug,
      mode: film.process.mode,
      stage: currentStage(film),
      decisions: journal
        .decisions(film.slug)
        .map(({ gate_id, decision }) => ({ gate_id, decision })),
      notes: journal.notes(film.slug),
      jobs: journal.jobs(film.slug),
    };
    if (film.steps) {
      const who = options.who?.(film);
      const atHand = work?.(film, isAway(film, who));
      // One that was finished before framevise made them gets its files now.
      finished?.make(film);
      const done = finished?.of(film);
      const { clock } = film.steps.now();
      // An engine that has just started does not know yet whether it is there.
      if (suggests?.of(film.slug)) await tools?.list();
      const suggested = suggests?.of(film.slug);
      return {
        ...answer,
        ...(who ? { who } : {}),
        ...(clock ? { clock } : {}),
        ...(atHand ? { work: atHand } : {}),
        ...(done ? { finished: done } : {}),
        ...(table ? { table } : {}),
        ...(draft ? { draft } : {}),
        ...said,
        ...(suggested ? { suggests: suggested } : {}),
        gates: gates.map(({ gate, latest, options }) => {
          const before = submissions.flatMap(({ stage: { id, shown } }) =>
            id === gate.stage && shown ? [shown] : [],
          );
          // A round that was filled in is there more than once, the last time whole.
          const earlier = before
            .filter(({ round }, i) => i < before.length - 1 && before[i + 1]?.round !== round)
            .map((shown) => shownFiles(film, gate.stage, shown));
          return {
            gate,
            ...(options ? { options } : {}),
            ...(latest?.shown ? { submission: shownFiles(film, gate.stage, latest.shown) } : {}),
            ...(earlier.length > 0 ? { earlier } : {}),
          };
        }),
      };
    }
    // The gate that waits is walked first, so no other gate's folders spend its time.
    const byUrgency = gates.toSorted(
      (a, b) => Number(b.gate.status === "pending") - Number(a.gate.status === "pending"),
    );
    const read = await readSubmissions(
      film.dir,
      byUrgency.flatMap(({ latest }) => latest ?? []),
    );
    return {
      ...answer,
      gates: gates.map(({ gate, latest, options }) => {
        const found = latest && read.get(latest.id);
        // Kept apart from the folder's read, which requests share: this one is of the journal too.
        const excused = found && excusedIn(journal, film, latest, found.moments);
        const submission = excused ? { ...found, excused } : found;
        return { gate, ...(options ? { options } : {}), ...(submission ? { submission } : {}) };
      }),
    };
  };

  const decide = async (gateId: string, body: unknown): Promise<GateDecideResponse> => {
    const { verdict, note, pick, round, changes, moments, mix } = parseRecord(
      RoomDecideRequest,
      body,
      "decision",
    );
    const { steps, process } = films.byGate(gateId);
    const words = note?.trim() || undefined;
    if (steps) {
      return steps.decide(gateId, { verdict, note: words, pick, round, changes, moments, mix });
    }
    return process.decide(gateId, verdict, words, pick);
  };

  const addMessage = async (body: unknown): Promise<RoomMessageResponse> => {
    const { film: slug, ...message } = parseRecord(RoomMessageRequest, body, "message");
    const { steps } = bySlug(slug);
    if (steps) return { notes: await steps.message(message) };
    throw new RefusalError({
      error: "bad_request",
      message: `${slug} was begun with an earlier framevise, and takes notes one by one`,
    });
  };

  const addNote = async (body: unknown): Promise<Note> => {
    const { film: slug, text, ...where } = parseRecord(RoomNoteRequest, body, "note");
    const film = bySlug(slug);
    if (film.steps) return film.steps.note({ text, ...where });
    if (where.part || where.also) {
      throw new RefusalError({
        error: "validation",
        message: `${slug} was begun with an earlier framevise: a note there is on one place of the picture`,
      });
    }
    checkWhere(film, where);
    const taken = new Set(journal.notes(film.slug).map((n) => n.id));
    let id: string;
    do id = `n-${randomBytes(4).toString("hex")}`;
    while (taken.has(id));
    const kind = where.range
      ? "range"
      : where.time !== undefined || where.region
        ? "frame"
        : "text";
    return film.process.putNote({ id, kind, where, text, state: "open" });
  };

  /** What a finished film can carry when it is exported, once what is asked there was done. */
  const exported = async (slug: string, body?: unknown): Promise<RoomExport> => {
    const film = bySlug(slug);
    const request = body === undefined ? {} : parseRecord(RoomExportRequest, body, "request");
    const page = film.steps && (await finished?.page(film, request));
    if (page) return page;
    throw notFound(`${slug} has no finished file to export`);
  };

  /** The answer to one request that passed the guards, or undefined when there is no such route. */
  const route = async (request: Request, path: string): Promise<Response | undefined> => {
    const [head = "", ...rest] = path.slice(ROOM_PREFIX.length).split("/");
    if (request.method === "GET") {
      if (tools && head === "tools" && rest.length === 0) {
        const again = new URL(request.url).searchParams.has("again");
        return json(200, await tools.list(again));
      }
      if (head === "films" && rest.length === 0) return json(200, list());
      if (head === "films" && rest.length === 1) return json(200, await detail(decoded(rest[0])));
      if (head === "films" && rest.length === 2 && rest[1] === "export") {
        return json(200, await exported(decoded(rest[0])));
      }
      if (head === "events" && rest.length === 0) {
        return new Response(events.stream(), {
          headers: { "content-type": "text/event-stream" },
        });
      }
      if (head === "media" && rest.length > 1) {
        const [slug, ...file] = rest;
        const found = serveMedia(bySlug(decoded(slug)).dir, file.join("/"), request);
        if (!found) throw notFound("no such file in the film");
        return found;
      }
      if (head === "timeline" && rest.length > 1) {
        const [slug, ...file] = rest;
        const sheet = new URL(request.url).searchParams.get("sheet");
        return timeline.serve(bySlug(decoded(slug)), file.join("/"), sheet, request);
      }
    }
    if (request.method === "POST") {
      const [id, press] = rest;
      if (
        tools &&
        head === "tools" &&
        rest.length === 2 &&
        (press === "install" || press === "stop")
      ) {
        // As a yes: the app's own window, and here not even a request with no Origin.
        if (request.headers.get("origin") !== ROOM_ORIGIN) return refused();
        const body = await readBody(request, maxBody);
        if (body === undefined) return tooLarge(maxBody);
        parseRecord(ToolPress, parseJson(body), "request");
        return json(200, await tools[press](decoded(id)));
      }
      if (
        suggests &&
        head === "films" &&
        rest.length === 3 &&
        rest[1] === "suggests" &&
        rest[2] === "decline"
      ) {
        if (request.headers.get("origin") !== ROOM_ORIGIN) return refused();
        const body = await readBody(request, maxBody);
        if (body === undefined) return tooLarge(maxBody);
        const { tool } = parseRecord(ToolDeclineRequest, parseJson(body), "request");
        return json(200, suggests.decline(bySlug(decoded(id)).slug, tool));
      }
      if (head === "gates" && rest.length === 2 && rest[1] === "decide") {
        const body = await readBody(request, maxBody);
        if (body === undefined) return tooLarge(maxBody);
        return json(200, await decide(decoded(rest[0]), parseJson(body)));
      }
      if (head === "films" && rest.length === 2 && rest[1] === "export") {
        const body = await readBody(request, maxBody);
        if (body === undefined) return tooLarge(maxBody);
        return json(200, await exported(decoded(rest[0]), parseJson(body)));
      }
      if (head === "notes" && rest.length === 0) {
        const body = await readBody(request, maxBody);
        if (body === undefined) return tooLarge(maxBody);
        return json(200, await addNote(parseJson(body)));
      }
      if (head === "messages" && rest.length === 0) {
        const body = await readBody(request, maxBody);
        if (body === undefined) return tooLarge(maxBody);
        return json(200, await addMessage(parseJson(body)));
      }
    }
    return undefined;
  };

  const answer = async (request: Request): Promise<Response> => {
    if (!loopbackHosts(port()).includes(request.headers.get("host") ?? "")) return refused();
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== ROOM_ORIGIN) return refused();
    if (origin === null) {
      const site = request.headers.get("sec-fetch-site");
      if (site !== null && site !== "none" && site !== "same-origin") return refused();
    } else if (
      request.method === "OPTIONS" &&
      request.headers.has("access-control-request-method")
    ) {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-methods": "GET, POST",
          "access-control-allow-headers": "content-type, range",
          "access-control-max-age": "600",
        },
      });
    }
    const url = new URL(request.url);
    if (!allowed(url.searchParams.get("token"))) return refused();
    try {
      const response = await route(request, url.pathname);
      if (response) return response;
      throw notFound("no such route");
    } catch (e) {
      if (e instanceof RefusalError) return json(refusalStatus(e.body), e.body);
      // The method only: the URL holds the token.
      log(`a room ${request.method} failed: ${e instanceof Error ? (e.stack ?? e.message) : e}`);
      return json(500, { error: "internal", message: "the engine failed this request" });
    }
  };

  return async (request) => {
    const response = await answer(request);
    const { headers } = response;
    headers.set("referrer-policy", "no-referrer");
    headers.set("cache-control", "no-store");
    headers.set("x-content-type-options", "nosniff");
    headers.set("vary", "Origin");
    const hostOk = loopbackHosts(port()).includes(request.headers.get("host") ?? "");
    if (hostOk && request.headers.get("origin") === ROOM_ORIGIN) {
      headers.set("access-control-allow-origin", ROOM_ORIGIN);
      headers.set("access-control-expose-headers", "accept-ranges, content-length, content-range");
    }
    return response;
  };
}

/** Whether the team has the step and nobody works on it, for sure: a step on screen waits for the user. */
const isAway = ({ steps }: Film, who: RoomWho | undefined): boolean =>
  who?.state === "unheard" && steps?.now().state !== "waiting";

/** What says that a film goes through the six steps, and which film it is a new version of. */
function newFilm(film: Film): Pick<RoomFilmSummary, "steps" | "after"> {
  if (!film.steps) return {};
  let after: string | undefined;
  try {
    after = Slug.safeParse(
      (readFilmJson(film.dir, "film.json") as { after?: unknown } | null)?.after,
    ).data;
  } catch {
    // The list still shows the film; its title falls back in the same way.
  }
  return { steps: true, ...(after === undefined ? {} : { after }) };
}

/** What a step showed, with the copies it names that are still there. */
function shownFiles(film: Film, step: string, shown: Shown): RoomSubmission {
  const files = shown.media.flatMap(({ path }): RoomFile[] => {
    const stat = statSync(join(film.dir, path), { throwIfNoEntry: false });
    const kind = KINDS[extname(path).toLowerCase()] ?? "other";
    return stat?.isFile() ? [{ path, kind, bytes: stat.size }] : [];
  });
  const scenes = film.steps?.scenes(step, shown);
  const taken = film.steps?.taken(step, shown);
  return {
    ...{ files, truncated: false, shown },
    ...(scenes ? { scenes } : {}),
    ...(taken ? { taken } : {}),
  };
}

/** `film.json`'s title, or the slug: the file may be half written, or not say one. */
function titleOf(film: Film): string {
  try {
    const { title } = readFilmJson(film.dir, "film.json") as { title?: unknown };
    const said = typeof title === "string" ? printable(title.trim()).slice(0, ROOM_TITLE_MAX) : "";
    return said || film.slug;
  } catch {
    return film.slug;
  }
}

/** The film's approvals, one for each of its steps that has a gate. */
function roomApprovals(
  film: Film,
  gates: readonly Gate[],
  stage: string | null,
  pending: Gate | null,
): RoomApprovals {
  const { stages } = film.definition;
  const approved = new Set(
    gates.flatMap((g) =>
      g.status === "decided" && g.decision.verdict === "approve" ? [g.gate_id] : [],
    ),
  );
  const steps = stages.flatMap((s) =>
    s.gate ? [{ id: s.gate, approved: approved.has(`${film.slug}.${s.gate}`) }] : [],
  );
  // The current step's own gate, or the first one after it: not every step has one.
  const from = stage === null ? stages.length : stages.findIndex((s) => s.id === stage);
  const next = stages
    .slice(from)
    .find((s) => s.gate && !approved.has(`${film.slug}.${s.gate}`))?.gate;
  return {
    done: steps.filter((s) => s.approved).length,
    of: steps.length,
    now: pending ? pending.gate_id.slice(film.slug.length + 1) : (next ?? null),
    steps,
  };
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * One sentence for the owner on why the film at `dir` did not open. Only a refusal's words are
 * passed on, with the folder's path cut to its name; anything else stays in the engine's log.
 */
function whyUnopened(dir: string, e: unknown): string {
  let there = false;
  try {
    there = statSync(dir).isDirectory();
  } catch (failed) {
    if (["EACCES", "EPERM"].includes(String((failed as { code?: unknown }).code))) {
      return "the engine may not open the folder; allow it to";
    }
  }
  if (!there) return "the folder is gone or is no folder; put it back where it was";
  if (!(e instanceof RefusalError)) return "it could not be opened; the engine's log says why";
  return e.message.replaceAll(dir, basename(dir));
}

/**
 * Refuses a note pinned outside the film: a time or range past its end, a format it lacks, or a
 * region outside its format.
 */
function checkWhere(
  film: Film,
  { time, range, format, region }: Partial<Omit<RoomNoteRequest, "film" | "text">>,
): void {
  if (time === undefined && !range && !format) return;
  // film.json alone holds what a note is pinned against, so a beat not yet written refuses none.
  const spec = parseRecord(FilmSpec, readFilmJson(film.dir, "film.json"), "film.json");
  const refuse = (message: string) => new RefusalError({ error: "validation", message });
  if (format && !spec.formats[format]) {
    const has = Object.keys(spec.formats).join(", ");
    throw refuse(`the film has no format ${format}; it has ${has}`);
  }
  const size = format && spec.formats[format];
  if (region && size && (region.x + region.w > size.w || region.y + region.h > size.h)) {
    throw refuse(`the region does not lie inside ${format}, which is ${size.w} by ${size.h}`);
  }
  const end = duration(spec);
  // Beat lengths are summed, so allow for their rounding.
  const slack = 1e-6;
  if (time !== undefined && time >= end - slack) {
    throw refuse(`${time} s is outside the film, which is ${end} s long`);
  }
  if (range && range[1] > end + slack) {
    throw refuse(`the range ends at ${range[1]} s, past the film's end at ${end} s`);
  }
}

/** The film's length in seconds. */
function duration(spec: FilmSpec): number {
  return "composition" in spec
    ? Math.max(...spec.composition.windows.map((w) => w.to))
    : spec.beats.reduce((sum, beat) => sum + beat.dur, 0);
}

/**
 * The stage the film is on, or null once every stage is done. `next` answers it, or refuses naming
 * what the current stage waits on (as `status` on the API reads it, server.ts).
 */
function currentStage(film: Film): string | null {
  try {
    return film.process.next()?.stage ?? null;
  } catch (e) {
    const held = e instanceof RefusalError ? e.body.expected?.gate : undefined;
    if (held === undefined) throw e;
    return film.definition.stages.find((s) => (s.gate ?? s.id) === held)?.id ?? null;
  }
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new RefusalError({ error: "bad_request", message: "the body is not JSON" });
  }
}

function decoded(segment = ""): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw notFound("no such route");
  }
}

const notFound = (message: string) => new RefusalError({ error: "not_found", message });

const tooLarge = (max: number) =>
  json(413, {
    error: "bad_request",
    message: `the request is larger than ${max} bytes`,
  } satisfies ApiError);

const refused = () =>
  json(403, { error: "bad_request", message: "not allowed" } satisfies ApiError);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
