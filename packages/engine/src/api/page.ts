/**
 * The gate page: where the owner reads what a stage submitted, approves it or asks for changes,
 * without the desktop app (D5, D108). It shows what the gate board shows, in the board's words: the
 * film's folder, the files (documents, pictures, sound and video), the options with what the critic
 * said beside each, and what holds an approval back. It runs no script, so what a browser cannot
 * say about a half-written picture or video is looked for here (`faultIn`). Only what is surely
 * broken holds an approval; what the page is not sure of, or cannot show whole, the owner opens
 * from the film folder and ticks.
 *
 * It is served on 127.0.0.1 only, separately from the API, and answers nothing without the engine's
 * per-session token (ADR 001), so another local page or process cannot decide a gate. It also
 * refuses any Host but its own loopback address (a rebound DNS name), and a decision posted from
 * another origin, since the token travels in a URL that hosts print. The decision goes through the
 * film's one process, so it wakes the clients waiting on the gate. The room's origin is refused
 * here: it is allowed on `/room/v0/*` only, whose media route serves the pictures and videos, so
 * no file outside the film is named or served. All text of a film is untrusted and is escaped.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { closeSync, readSync } from "node:fs";
import { extname } from "node:path";
import {
  excusedWords,
  FormatId,
  type Gate,
  GateDecideRequest,
  type GateOption,
  ROOM_ORIGIN,
  ROOM_TEXT_MAX,
  ROOM_TITLE_MAX,
  type RoomExcused,
  type RoomFile,
  type RoomSubmission,
  sketchVideo,
  sketchWords,
} from "@framevise/spec";
import { printable } from "../client/registry.ts";
import { readFilmJson } from "../film/index.ts";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import { excusedIn } from "../process/submitted.ts";
import type { Film, Films } from "./films.ts";
import { markdown, spelled } from "./room/markdown.ts";
import { filmRoot, openFilmFile } from "./room/media.ts";
import {
  asks,
  headed,
  IDEA,
  ideaChosen,
  isMedia,
  lifted,
  measuredFiles,
  measurementOf,
  readingOrder,
  SUBJECT,
  titleOf,
  WORDS,
} from "./room/research.ts";
import { readSubmission } from "./room/submission.ts";
import { refusalStatus } from "./status.ts";
import type { Handler } from "./transport/index.ts";

/** What the page asks of each step, in the words the user meets everywhere else. */
const TITLES: Readonly<Record<string, string>> = {
  research: "Approve the research",
  concept: "Choose the storyboard",
  script: "Approve the animatic",
  look: "Approve the look",
  styleframes: "Pick a look",
  beat: "Approve the motion test",
  film: "Approve the finished film",
};
const titled = (stage: string) => TITLES[stage] ?? `Review ${stage}`;

export interface PageOptions {
  journal: Journal;
  films: Films;
  token: string;
  /** The page's TCP port, known once it listens. */
  port: () => number;
  /** The largest body a decision may hold, in bytes. */
  maxBody: number;
}

/** The page for `gateId`, as `gate open` returns it. */
export function pageUrl(origin: string, gateId: string, token: string): string {
  return `${origin}/gate/${encodeURIComponent(gateId)}?token=${encodeURIComponent(token)}`;
}

const ROUTE = /^\/gate\/([^/]+)(\/decide)?$/;

/** The Host values the listener answers: its own loopback address, never a rebound name. */
export function loopbackHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

/**
 * The request's body, or undefined when it is over `max` bytes. It is read to its end either way,
 * holding no more than `max`, so the client is there to take the answer; the listener's own limit
 * bounds how much that is.
 */
export async function readBody(request: Request, max: number): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size <= max) chunks.push(chunk);
  }
  return size > max ? undefined : Buffer.concat(chunks).toString("utf8");
}

/** Whether a given token is the session's, compared in constant time. */
export function tokenCheck(token: string): (given: string | null) => boolean {
  return (given) => {
    if (given === null) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
}

export function createPage({ journal, films, token, port, maxBody }: PageOptions): Handler {
  const allowed = tokenCheck(token);
  const hosts = () => loopbackHosts(port());
  /**
   * A decision posted from a page of another origin; absent headers (curl, old browsers) pass.
   * The page's same-origin referrer policy lets a browser send the page's real Origin on its own
   * form. A browser that still sends `Origin: null` (one that strips referrers) passes only when
   * its Sec-Fetch-Site vouches for the same origin.
   */
  const crossOrigin = (request: Request) => {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (origin === "null") return site !== "same-origin";
    if (origin !== null && !hosts().some((h) => origin === `http://${h}`)) return true;
    return site === "cross-site";
  };
  const refused = () =>
    html(403, "Not allowed", message("This page needs the link the engine gave out.", NEW_LINK));

  return async (request) => {
    if (!hosts().includes(request.headers.get("host") ?? "")) return refused();
    // The room has its own routes (room/); this page is never its to read.
    if (request.headers.get("origin") === ROOM_ORIGIN) return refused();
    const url = new URL(request.url);
    if (!allowed(url.searchParams.get("token"))) return refused();
    const match = ROUTE.exec(url.pathname);
    const id = match?.[1] === undefined ? undefined : safeDecode(match[1]);
    const decide = match?.[2] !== undefined;
    if (id === undefined || request.method !== (decide ? "POST" : "GET")) {
      return html(404, "Not found", message("No such page."));
    }
    if (decide && crossOrigin(request)) return refused();
    /** What the owner sent, kept on the page when it is refused. */
    let said: Said = {};
    /** A decision that arrived after another was recorded, and was not. */
    let late = false;
    let film: Film | undefined;
    const show = async (status: number, problem?: RefusalError) => {
      const view = film && (await look(journal, film, id));
      if (!view) {
        if (problem) return html(status, `Gate ${id}`, message(problem.message, problem.body.hint));
        throw new RefusalError({ error: "not_found", message: `no gate ${id}` });
      }
      const body = gateBody(view, { search: url.search, token, said, problem, late });
      return html(status, titled(view.gate.stage), body);
    };
    try {
      film = films.byGate(id);
      if (film.steps) {
        film = undefined;
        throw new RefusalError({ error: "not_found", message: "This film is judged in the app." });
      }
      if (!decide) return await show(200);
      const body = await readBody(request, maxBody);
      if (body === undefined) {
        return html(413, "Too large", message("The note is too long for one decision."));
      }
      const form = new URLSearchParams(body);
      const note = form.get("note")?.trim();
      const pick = form.get("pick");
      said = { ...(note ? { note } : {}), ...(pick ? { pick } : {}) };
      const choice = parseRecord(
        GateDecideRequest,
        {
          gate_id: id,
          verdict: form.get("verdict"),
          ...(note ? { note } : {}),
          ...(pick === null ? {} : { pick }),
        },
        "decision",
      );
      const view = await look(journal, film, id);
      /** The answer once the gate is decided, by this request or another; else undefined. */
      const decided = (slug: string) => {
        const now = journal.gates(slug).find((g) => g.gate_id === id);
        if (now?.status !== "decided") return undefined;
        // The same decision again is a reload of its own page: it is shown, and nothing is amiss.
        const { decision } = now;
        late =
          decision.verdict !== choice.verdict ||
          decision.note !== (note || undefined) ||
          decision.pick !== choice.pick;
        said = late && note ? { earlier: note } : {};
        return show(late ? 409 : 200);
      };
      // Asked after the read, which gave way: another decision may have been recorded meanwhile.
      const already = decided(film.slug);
      if (already) return await already;
      if (view?.gate.status === "pending") {
        // Reading the files gave way: the round they were read in must still be the round.
        if (form.get("seen") !== view.stamp || factsOf(journal, film, id) !== view.facts) {
          // A pick and words belong to what was on screen when they were made.
          said = note ? { earlier: note } : {};
          const behind = form.get("seen")?.split(".")[0] === view.stamp.split(".")[0];
          const message = behind && factsOf(journal, film, id) === view.facts ? BEHIND : CHANGED;
          throw new RefusalError({ error: "out_of_order", message });
        }
        const why =
          choice.verdict === "changes"
            ? note
              ? undefined
              : NEEDS_NOTE
            : (view.holds[0] ??
              (view.options.length > 0 && !choice.pick ? NEEDS_PICK : undefined) ??
              (view.toLook.length > 0 && !form.has("looked") ? TICK_DUE : undefined));
        if (why) throw new RefusalError({ error: "validation", message: why });
      }
      try {
        await film.process.decide(id, choice.verdict, note || undefined, choice.pick);
      } catch (e) {
        // A decision hashes files, so another one may have been recorded while this one waited.
        const meanwhile = e instanceof RefusalError ? decided(film.slug) : undefined;
        if (meanwhile) return await meanwhile;
        throw e;
      }
      said = {};
      return await show(200);
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      try {
        return await show(refusalStatus(e.body), e);
      } catch (again) {
        // The film cannot be read for the page either: the refusal alone is said.
        if (!(again instanceof RefusalError)) throw again;
        return html(refusalStatus(e.body), `Gate ${id}`, message(e.message, e.body.hint));
      }
    }
  };
}

// The words the desktop's gate board says for the same things.
const CHANGED = "What was submitted changed since it was shown. Look again, then decide.";
const BEING_MADE =
  "This step is being made again, so there is nothing to approve yet. Its agent submits it when " +
  "that is done.";
const BEHIND =
  "Something behind the pictures changed since they were shown. Load the page again, look, " +
  "then decide.";
const NEEDS_PICK = "Pick an option to approve.";
const NEEDS_NOTE = "To ask for changes, write what to change.";
const TICK_DUE = "Look at what cannot be checked or shown here, then tick the box above.";
const NO_CRITIC = "No critic's word on this option.";
const BY_AUTHOR = "Judged by its author, not a separate critic.";
const UNREADABLE = "The critic's word on these options cannot be read from concept.json.";
// And what only this page has to say, having no script.
const LOOK_AND_PLAY =
  "This page cannot see everything a player would. Look at each picture, play each video and " +
  "listen to each sound before approving.";
const OPEN_THEN_TICK = "Open it from the film folder, then tick the box by your decision.";
const NEW_LINK = "If the engine was restarted, ask your agent for a new link.";
const KEPT_WHEN_SENT = `Your note is kept only once it is sent. ${NEW_LINK}`;
const LATE = "This gate was already decided. What was sent just now was not recorded.";

interface Said {
  note?: string;
  pick?: string;
  /** Words written about an earlier version: shown, and never sent by themselves. */
  earlier?: string;
}

/** The most of one document put on the page: the board's limit, in bytes. */
const TEXT_MAX = 2_000_000;
/** The most of all of them together. One that does not fit is linked and ticked, never held. */
const TEXTS_MAX = 8_000_000;
/** Written documents stand open until this much is on the page. */
const OPEN_MAX = 500_000;

const TEXT = /\.(md|txt|json|jsonl|csv|ya?ml|toml|css|html?|m?[jt]sx?|srt|vtt|glsl)$/i;
type Shown = "text" | "image" | "video" | "audio" | "none";

function shownAs({ path, kind }: RoomFile): Shown {
  if (kind === "image" || kind === "video" || kind === "audio") return kind;
  return kind === "document" || TEXT.test(path) ? "text" : "none";
}

/** The research step shows what the listing found to be plain text, and nothing else as text. */
const shownIn = (stage: string, file: RoomFile): Shown =>
  stage === "research" && file.kind === "other" ? "none" : shownAs(file);

const ORDER: Record<Shown, number> = { text: 1, image: 2, video: 3, audio: 4, none: 6 };
/** Written documents lead; data files follow the pictures. */
const rank = (file: RoomFile) =>
  /\.(md|txt)$/i.test(file.path) ? 0 : /\.json$/i.test(file.path) ? 5 : ORDER[shownAs(file)];

/** What the page shows of one gate, read now. */
interface View {
  film: Film;
  gate: Gate;
  /** An idea has been chosen, so approving the research does not start the ideas. */
  chosen: boolean;
  options: readonly GateOption[];
  submission: RoomSubmission;
  /** Where small text is not checked, when anywhere. */
  excused: RoomExcused | undefined;
  /** Every submitted path. */
  listed: Set<string>;
  /** The files to read: with a styleframe plan there are none, and its stills are what is read. */
  files: RoomFile[];
  /** Files in the folder that the plan does not call for. */
  aside: RoomFile[];
  formats: FormatId[];
  texts: Map<string, { text: string; cut: boolean }>;
  /** Pictures, sound and video that are not all there, by path, each with what to do. */
  faults: Map<string, string>;
  /** Files the page is not sure of or cannot show whole, which the owner opens and ticks. */
  toLook: string[];
  /** Why this may be sent back but not approved. */
  holds: string[];
  notes: string[];
  lastAsked: string | undefined;
  /** The journal's round when the files were read. */
  facts: string;
  /** Names what the page offers for decision, so a decision on an older page is refused. */
  stamp: string;
}

/** The gate's round: its state, how often it was decided and the latest submission. */
function factsOf(journal: Journal, film: Film, id: string): string {
  const gate = journal.gates(film.slug).find((g) => g.gate_id === id);
  const submitted = journal.submissions(film.slug).findLast((s) => s.stage.id === gate?.stage);
  const decided = journal.decisions(film.slug).filter((d) => d.gate_id === id);
  return JSON.stringify([gate?.status, decided.length, submitted?.seq]);
}

/** The gate as it stands, or undefined when the film has no such gate. */
async function look(journal: Journal, film: Film, id: string): Promise<View | undefined> {
  const gate = journal.gates(film.slug).find((g) => g.gate_id === id);
  if (!gate) return undefined;
  const facts = factsOf(journal, film, id);
  const latest = journal.submissions(film.slug).findLast((s) => s.stage.id === gate.stage)?.stage;
  const options = (gate.status === "decided" ? gate.decision.options : latest?.options) ?? [];
  const decisions = journal.decisions(film.slug).filter((d) => d.gate_id === id);
  const notes = journal
    .notes(film.slug)
    .filter((n) => n.state !== "closed")
    .map((n) => `${n.where.format ? `${n.where.format}: ` : ""}${n.text}`);
  const before = decisions.filter((d) => d.decision.verdict === "changes").at(-1)?.decision;
  const submission: RoomSubmission = latest
    ? await readSubmission(film.dir, latest)
    : { files: [], truncated: false };
  const excused = latest && excusedIn(journal, film, latest, submission.moments);

  const { moments } = submission;
  const stills = new Set(moments?.flatMap((m) => m.stills.map((s) => s.path)));
  let files = moments ? [] : [...submission.files].sort((a, b) => rank(a) - rank(b));
  if (gate.stage === "research" && !moments) {
    const { idea, subject, documents, measurements, others } = readingOrder(submission.files);
    const first = [idea, subject].filter((file) => file !== undefined);
    files = [...first, ...documents, ...measurements.flatMap((m) => m.files), ...others];
  }
  const planned = new Set(
    moments?.flatMap((m) => FormatId.options.map((format) => stillPath(m.id, format))),
  );
  const aside = moments
    ? submission.files.filter(
        (f) => !stills.has(f.path) && !planned.has(f.path) && f.path !== "styleframes/plan.json",
      )
    : [];

  const texts = new Map<string, { text: string; cut: boolean }>();
  const root = filmRoot(film.dir);
  let room = TEXTS_MAX;
  const toLook: string[] = [];
  const holds: string[] = [];
  const faults = new Map<string, string>();
  const budget = { bytes: BYTES_MAX, steps: STEPS_MAX };
  const check = (path: string) => {
    const fault = root ? faultIn(root, path, budget) : "unchecked";
    if (fault === "unchecked") toLook.push(path);
    else if (fault) faults.set(path, saidOf(path, fault));
  };
  for (const file of files) {
    const shown = shownIn(gate.stage, file);
    if (shown === "none") toLook.push(file.path);
    else if (shown !== "text") check(file.path);
    else {
      const wanted = Math.min(file.bytes, TEXT_MAX);
      const read = root && wanted <= room ? readText(root, file.path, TEXT_MAX) : undefined;
      if (read) {
        texts.set(file.path, read);
        room -= wanted;
      }
      if (!read || read.cut) toLook.push(file.path);
    }
  }

  const styleframes = gate.stage === "styleframes";
  const declared = moments ? formatsIn(film.dir) : undefined;
  const made = new Set(moments?.flatMap((m) => m.stills.map((s) => s.format)));
  const formats = FormatId.options.filter((f) => made.has(f) || declared?.has(f));
  // A still too broken to have a size is in the folder but not among the moment's stills.
  const listed = new Set(submission.files.map((f) => f.path));
  let missing = 0;
  for (const moment of moments ?? []) {
    for (const format of formats) {
      const path = stillPath(moment.id, format);
      if (listed.has(path)) check(path);
      // A whole picture under another kind's name has no size to the engine, and is here.
      if (!listed.has(path)) missing += 1;
    }
  }
  // First, so a POST is refused with it: these files were made before a change.
  if (film.process.awaitsSubmission(id)) holds.unshift(BEING_MADE);
  if (submission.files.length === 0) holds.push("There are no submitted files to approve.");
  if (submission.truncated) {
    holds.push("The list of submitted files is cut short, so some are not shown here.");
  }
  if (styleframes && !moments) {
    holds.push("The styleframe plan could not be read.");
  } else if (styleframes) {
    if (!declared) holds.push("film.json could not be read, so the formats cannot be checked.");
    else if (missing > 0) {
      const still = missing === 1 ? "still was" : "stills were";
      holds.push(`${missing} planned ${still} not submitted.`);
    }
  }
  holds.push(...[...faults.values()].slice(0, HOLDS_NAMED));
  if (faults.size > HOLDS_NAMED) {
    holds.push(`${faults.size - HOLDS_NAMED} more files are not all there.`);
  }

  const seen = createHash("sha256")
    .update(
      JSON.stringify([
        facts,
        options,
        moments,
        submission.truncated,
        submission.files.filter((f) => !aside.includes(f)).map((f) => [f.path, f.bytes]),
        submission.critics,
        submission.criticsUnreadable,
        excused,
      ]),
    )
    .digest("base64url");
  // What counts and is not shown goes after a dot, so a change to it alone is told apart.
  const stamp = submission.material ? `${seen}.${submission.material}` : seen;

  return {
    film,
    gate,
    excused,
    chosen: ideaChosen(journal.decisions(film.slug), film.slug),
    options,
    submission,
    listed,
    files,
    aside,
    formats,
    texts,
    faults,
    toLook,
    holds,
    notes,
    lastAsked: gate.status === "pending" ? before?.note : undefined,
    facts,
    stamp,
  };
}

const stillPath = (moment: string, format: FormatId) => `styleframes/${moment}/${format}.png`;

/** `short` is not all there; `unchecked` is not surely broken, and not surely whole. */
type Fault = "empty" | "wrong" | "short" | "unchecked";

/** The most one page view reads looking through files, in bytes and in reads. */
const BYTES_MAX = 64_000_000;
const STEPS_MAX = 1_000_000;
/** The most chunks of one PNG walked: 80 MB of the smallest a browser writes. */
const CHUNKS_MAX = 20_000;
/** The most bytes of a file looked at in one piece. */
const PIECE = 64 * 1024;
/** The most broken files named beside the verdicts; the rest are marked where they are. */
const HOLDS_NAMED = 10;

function saidOf(path: string, fault: Exclude<Fault, "unchecked">): string {
  const again = "Ask your agent to make it again, then reload this page.";
  if (fault === "empty") return `${path} is empty. ${again}`;
  if (fault === "wrong") return `${path} is not a picture, sound or video. ${again}`;
  return `${path} is not all there, or is still being written. ${again}`;
}

/**
 * Up to `length` bytes from `at`; fewer where the file ends, none once the budget is spent. `alone`
 * takes nothing further from the file, for a walk that jumps from one header to the next.
 */
type Read = (at: number, length: number, alone?: boolean) => Buffer;
type Check = (read: Read, size: number) => Fault | undefined;

/**
 * What a picture, a sound or a video shows to be wrong with it, judged by its content and not its
 * name. Only a regular file is opened (`openFilmFile`), so no read waits on a pipe or a device,
 * and one page view reads no more than its budget. It finds a file that is empty, text or zeros in
 * place of media, or cut short; not one that is whole and does not decode. What it does not know is
 * the owner's to open and tick.
 */
function faultIn(
  root: string,
  path: string,
  budget: { bytes: number; steps: number },
): Fault | undefined {
  const file = openFilmFile(root, path);
  if (!file) return "unchecked";
  let spent = false;
  let held = Buffer.alloc(0);
  let from = 0;
  const read: Read = (at, length, alone) => {
    const wanted = Math.max(0, Math.min(length, file.size - at));
    budget.steps -= 1;
    if (budget.steps < 0) spent = true;
    if (spent || wanted === 0) return Buffer.alloc(0);
    if (at < from || at + wanted > from + held.length) {
      // A walk that goes on from the last piece reads ahead; a jump reads little.
      const near = at >= from && at <= from + held.length + 4096;
      const ahead = near ? PIECE : 4096;
      const piece = alone ? wanted : Math.min(Math.max(wanted, ahead), file.size - at);
      if (piece > budget.bytes) {
        spent = true;
        return Buffer.alloc(0);
      }
      budget.bytes -= piece;
      const bytes = Buffer.alloc(piece);
      held = bytes.subarray(0, readSync(file.fd, bytes, 0, piece, at));
      from = at;
    }
    return held.subarray(at - from, at - from + wanted);
  };
  try {
    if (file.size === 0) return "empty";
    const fault = judge(extname(path).toLowerCase(), read, file.size);
    // A walk that ran out of budget says nothing about the file.
    return spent ? "unchecked" : fault;
  } catch {
    return "unchecked";
  } finally {
    closeSync(file.fd);
  }
}

/** Whether the picture or video at `path` of the film in `dir` is surely all there. */
export function isWhole(dir: string, path: string): boolean {
  const root = filmRoot(dir);
  const budget = { bytes: BYTES_MAX, steps: STEPS_MAX };
  return root !== undefined && faultIn(root, path, budget) === undefined;
}

/** The names under which a browser shows content of one family: an SVG only as an SVG. */
const FAMILIES: Record<string, string> = {
  ".png": "picture",
  ".jpg": "picture",
  ".jpeg": "picture",
  ".webp": "picture",
  ".gif": "picture",
  ".svg": "svg",
  ".wav": "media",
  ".mp3": "media",
  ".mp4": "media",
  ".m4a": "media",
  ".mov": "media",
  ".webm": "media",
};

const BOXES = new Set([
  ...["ftyp", "moov", "mdat", "moof", "mfra", "free", "skip", "wide"],
  ...["udta", "meta", "styp", "sidx", "uuid", "pnot"],
]);

const latin = (bytes: Buffer, from: number, to: number) => bytes.toString("latin1", from, to);

/** Whether these bytes open an MP3: its tag, or a frame. */
const isMp3 = (b: Buffer) =>
  latin(b, 0, 3) === "ID3" || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0);

function judge(extension: string, read: Read, size: number): Fault | undefined {
  const family = FAMILIES[extension];
  if (!family) return "unchecked";
  const head = read(0, 16);
  const start = latin(head, 0, 4);
  const form = latin(head, 8, 12);
  const of = (kind: string, check: Check) => {
    const fault = check(read, size);
    // Whole, but not under a name the page can show it by.
    return fault ?? (kind === family ? undefined : "unchecked");
  };
  if (start === "\x89PNG") return of("picture", png);
  if (start.startsWith("\xff\xd8\xff")) return of("picture", jpeg);
  if (start === "GIF8") return of("picture", gif);
  if (start === "RIFF" && form === "WEBP") return of("picture", riff);
  if (start === "RIFF" && form === "WAVE") return of("media", riff);
  if (start === "\x1a\x45\xdf\xa3") return of("media", webm);
  if (BOXES.has(latin(head, 4, 8))) {
    return /^(avi|hei|mif|msf)/.test(form) ? "unchecked" : of("media", boxes);
  }
  const encoding =
    head[0] === 0xff && head[1] === 0xfe ? "le" : start.startsWith("\xfe\xff") ? "be" : "";
  if (!encoding && isMp3(head)) return of("media", mp3);
  if (head[0] === 0) {
    // Padding before an MP3's first frame.
    const piece = read(0, PIECE);
    const first = piece.findIndex((byte) => byte !== 0);
    if (first < 0) return size > PIECE ? "unchecked" : "wrong";
    return isMp3(piece.subarray(first)) && family === "media" ? undefined : "unchecked";
  }
  return svg(read, size, encoding, family);
}

/** Chunk by chunk to `IEND`, by their headers alone. */
function png(read: Read, size: number): Fault | undefined {
  if (latin(read(0, 8), 0, 8) !== "\x89PNG\r\n\x1a\n") return "short";
  for (let at = 8, chunks = 0; at + 12 <= size; chunks += 1) {
    if (chunks === CHUNKS_MAX) return "unchecked";
    // The headers alone, so a page of large stills stays within its budget.
    const head = read(at, 8, true);
    const type = latin(head, 4, 8);
    if (head.length < 8 || !/^[A-Za-z]{4}$/.test(type)) return "short";
    if (type === "IEND") return undefined;
    at += 12 + head.readUInt32BE(0);
  }
  return "short";
}

/** Segment by segment, through the scans, to the end marker. What follows it is no part of it. */
function jpeg(read: Read, size: number): Fault | undefined {
  for (let at = 2; at < size; ) {
    const head = read(at, 4);
    if (head.length < 2) return "short";
    if (head[0] !== 0xff) return "unchecked";
    const marker = head[1] ?? 0;
    if (marker === 0xd9) return undefined;
    if (marker === 0xff) at += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else {
      if (head.length < 4) return "short";
      at += 2 + head.readUInt16BE(2);
      if (marker !== 0xda) continue;
      // Most end with the marker; a picture with something after it is read through to it.
      const last = read(size - 2, 2);
      if (at <= size - 2 && last[0] === 0xff && last[1] === 0xd9) return undefined;
      at = nextMarker(read, at);
    }
  }
  return "short";
}

/** Where a scan's data ends: at the next marker that is not part of it, or past the file. */
function nextMarker(read: Read, start: number): number {
  for (let at = start; ; ) {
    const piece = read(at, PIECE);
    if (piece.length < 2) return Number.POSITIVE_INFINITY;
    let i = piece.indexOf(0xff);
    while (i >= 0 && i + 1 < piece.length) {
      const next = piece[i + 1] ?? 0;
      if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) return at + i;
      i = piece.indexOf(0xff, i + 2);
    }
    at += i >= 0 ? i : piece.length;
  }
}

/** Block by block to the trailer. What follows it is no part of it. */
function gif(read: Read): Fault | undefined {
  const table = (flags = 0) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const screen = read(0, 13);
  if (screen.length < 13) return "short";
  for (let at = 13 + table(screen[10]); ; ) {
    const kind = read(at, 1)[0];
    if (kind === undefined) return "short";
    if (kind === 0x3b) return undefined;
    if (kind === 0x21) at += 2;
    else if (kind === 0x2c) {
      const image = read(at, 10);
      if (image.length < 10) return "short";
      at += 11 + table(image[9]);
    } else return "unchecked";
    for (;;) {
      const length = read(at, 1)[0];
      if (length === undefined) return "short";
      at += length + 1;
      if (length === 0) break;
    }
  }
}

/** WebP and WAV state their own length. A writer that could not go back states none. */
function riff(read: Read, size: number): Fault | undefined {
  const head = read(0, 12);
  if (head.length < 12) return "short";
  const length = head.readUInt32LE(4);
  // From 0x7ffff000 up it is what a writer into a pipe states (SoX), not a length.
  if (length >= 0x7ffff000 || length < 4) return "unchecked";
  return length + 8 > size ? "short" : undefined;
}

/**
 * An SVG, or content the page has no walk for. Text that is no drawing (a web page, an error, a
 * pointer) is wrong; the rest is a format the page does not know. An SVG ends in its closing tag,
 * with nothing but space and comments after it. Every search here goes through
 * the text once, whatever it holds: a film's file must not be able to hold the engine.
 */
function svg(read: Read, size: number, encoding: string, family: string): Fault | undefined {
  const decode = (bytes: Buffer) => {
    if (!encoding) return bytes.toString("utf8");
    const even = Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2)));
    return (encoding === "be" ? even.swap16() : even).toString("utf16le");
  };
  const head = decode(read(0, PIECE)).replace("\ufeff", "");
  if (/^\s*<(!doctype html|html)[\s>]/i.test(head)) return "wrong";
  if (!/^\s*</.test(head) || !/<([\w-]+:)?svg[\s/>]/.test(head)) {
    // A preamble longer than one piece may still open an SVG further on.
    if (family === "svg" && size > PIECE && /^\s*<[!?]/.test(head)) return "unchecked";
    // Text has no control characters but those that space it.
    return /(?![\t\n\f\r])\p{Cc}/u.test(head) ? "unchecked" : "wrong";
  }
  const from = Math.max(0, size - PIECE);
  const tail = decode(read(from + (encoding ? from % 2 : 0), PIECE)).trimEnd();
  let end = tail.length;
  while (end > 0 && " \t\r\n\0".includes(tail.charAt(end - 1))) end -= 1;
  // NULs after the closing tag are no XML, and no sign of a cut either.
  const padded = tail.includes("\0", end);
  while (tail.endsWith("-->", end)) {
    const open = tail.lastIndexOf("<!--", end - 3);
    if (open < 0) return "unchecked";
    end = open;
    while (end > 0 && " \t\r\n".includes(tail.charAt(end - 1))) end -= 1;
  }
  const last = tail.slice(Math.max(0, tail.lastIndexOf("<", end - 1)), end);
  if (/^<(\/([\w-]+:)?svg\s*|([\w-]+:)?svg\s[^<>]*\/)>$/.test(last)) {
    return family === "svg" && !padded ? undefined : "unchecked";
  }
  return last.endsWith("?>") || (end === 0 && !padded) ? "unchecked" : "short";
}

function mp3(read: Read, size: number): Fault | undefined {
  const head = read(0, 10);
  if (latin(head, 0, 3) !== "ID3") return undefined;
  const tag = [6, 7, 8, 9].reduce((n, i) => n * 128 + (head[i] ?? 0), 0);
  return 10 + tag >= size ? "short" : undefined;
}

/** MP4, M4A and MOV: no box runs past the end, and the index and the data are both there. */
function boxes(read: Read, size: number): Fault | undefined {
  const found = new Set<string>();
  const both = () => found.has("moov") && found.has("mdat");
  for (let at = 0; at + 8 <= size; ) {
    const head = read(at, 16);
    if (head.length < 8) return "short";
    let length = head.readUInt32BE(0);
    if (length === 1 && head.length >= 16) length = Number(head.readBigUInt64BE(8));
    const type = latin(head, 4, 8);
    // A length of 0 runs to the end of the file.
    if (length === 0) length = size - at;
    // Bytes after the last box are no part of the film.
    if ((length < 8 || at + length > size) && both() && !BOXES.has(type)) break;
    if (length < 8 || at + length > size) return "short";
    found.add(type);
    at += length;
  }
  return both() ? undefined : "short";
}

/** WebM: the segment's stated length fits. A stream that states none cannot be checked. */
function webm(read: Read, size: number): Fault | undefined {
  /** An EBML number at `at`: its value, its bytes, and whether it says the length is unknown. */
  const number = (at: number, keepMarker: boolean) => {
    const bytes = read(at, 8);
    const length = Math.clz32(bytes[0] ?? 0) - 23;
    if (length < 1 || length > 8 || length > bytes.length) return undefined;
    let value = (bytes[0] ?? 0) & (keepMarker ? 0xff : 0xff >> length);
    let unknown = value === 0xff >> length;
    for (let i = 1; i < length; i += 1) {
      value = value * 256 + (bytes[i] ?? 0);
      unknown &&= bytes[i] === 0xff;
    }
    return { value, length, unknown };
  };
  for (let at = 0; at < size; ) {
    const id = number(at, true);
    const length = id && number(at + id.length, false);
    if (!id || !length) return "short";
    if (length.unknown) return "unchecked";
    const end = at + id.length + length.length + length.value;
    if (end > size) return "short";
    if (id.value === 0x18538067) return undefined;
    at = end;
  }
  return "short";
}

/**
 * The formats `film.json` declares, or undefined when it cannot be read or declares none. Only
 * they are read, as the board reads them, so a film of an older or newer shape still opens.
 */
function formatsIn(dir: string): Set<string> | undefined {
  try {
    const film = readFilmJson(dir, "film.json") as { formats?: unknown } | null;
    const declared = Object.keys(Object(film?.formats));
    return declared.length > 0 ? new Set(declared) : undefined;
  } catch {
    return undefined;
  }
}

/** The first `max` bytes of a file of the film, under the media route's confinement. */
function readText(root: string, path: string, max: number) {
  const file = openFilmFile(root, path);
  if (!file) return undefined;
  try {
    const bytes = Buffer.alloc(Math.min(file.size, max));
    let read = 0;
    while (read < bytes.length) {
      const got = readSync(file.fd, bytes, read, bytes.length - read, read);
      if (got === 0) break;
      read += got;
    }
    return { text: bytes.toString("utf8", 0, read), cut: file.size > max };
  } finally {
    closeSync(file.fd);
  }
}

interface Ask {
  search: string;
  token: string;
  said: Said;
  problem: RefusalError | undefined;
  late: boolean;
}

function gateBody(view: View, ask: Ask): string {
  const { film, gate, submission } = view;
  const pending = gate.status === "pending";
  const media = (path: string) => {
    const at = path.split("/").map((part) => encodeURIComponent(part.toWellFormed()));
    return escapeHtml(
      `/room/v0/media/${encodeURIComponent(film.slug)}/${at.join("/")}` +
        `?token=${encodeURIComponent(ask.token)}`,
    );
  };
  const problem =
    ask.problem && gate.status !== "decided"
      ? `<div class="notice bad" role="alert">${ICON_ERROR}<p><strong>Not decided.</strong> ${text(ask.problem.message)}</p>${
          ask.problem.body.hint ? `<p>${text(ask.problem.body.hint)}</p>` : ""
        }</div>`
      : "";
  const notices = [
    submission.moved
      ? `<div class="notice yours"><p><strong>Moved since the animatic:</strong></p><ul>${submission.moved.map((line) => `<li>${text(line)}</li>`).join("")}</ul><p class="meta">This compares the film's files and timing with the animatic you approved, not the picture.</p></div>`
      : "",
    view.lastAsked
      ? `<p class="notice yours"><strong>Last time you asked:</strong> <span class="pre">${text(view.lastAsked)}</span></p>`
      : "",
    view.notes.length > 0
      ? `<details class="notice"><summary>${count(view.notes.length, "open note")} on this film</summary><ul>${view.notes.map((n) => `<li>${text(n)}</li>`).join("")}</ul></details>`
      : "",
    submission.truncated
      ? bad(`The engine lists only the first ${submission.files.length} submitted files.`)
      : "",
    submission.files.length === 0 && gate.status !== "skipped"
      ? bad("No submitted files are on disk for this stage. There is nothing to approve.")
      : "",
    submission.planError ? bad(submission.planError) : "",
  ].join("");

  const entries = [
    ...(submission.moments ?? []).map((m) => ({ id: `moment-${m.id}`, label: m.id, size: "" })),
    ...view.files.map((f) => ({ id: fileId(f.path), label: f.path, size: size(f.bytes) })),
  ];
  const research = gate.stage === "research" && !submission.moments;
  const contents =
    entries.length > 0 && !research
      ? `<details class="contents"${entries.length <= 8 ? " open" : ""}><summary>On this page (${entries.length})</summary><ul>${entries
          .map(
            (e) =>
              `<li><a href="#${escapeHtml(e.id)}"><span>${text(e.label)}</span> <span class="meta">${e.size}</span></a></li>`,
          )
          .join("")}</ul></details>`
      : "";

  const moments = (submission.moments ?? [])
    .map((moment) => {
      const stills = view.formats
        .map((format) => {
          const still = moment.stills.find((s) => s.format === format);
          const path = stillPath(moment.id, format);
          const fault = view.faults.get(path);
          if (fault) {
            return `<div class="broken">${bad(fault)}<a class="open" href="${media(path)}" target="_blank" rel="noopener">Open the file<span class="sr-only"> ${text(path)}</span></a></div>`;
          }
          if (!still && view.listed.has(path)) {
            const src = media(path);
            return `<figure class="wide"><figcaption>${format}</figcaption><a href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" alt="Still ${escapeHtml(moment.id)}, ${format}, full size"></a></figure>`;
          }
          if (!still) {
            return `<p class="missing">${ICON_ERROR}No ${format} still was submitted for this moment.</p>`;
          }
          const src = media(still.path);
          const areas = outlines(view.excused, moment.id, still);
          return `<figure class="${still.width < still.height ? "tall" : "wide"}"><figcaption>${format} <span class="meta">${still.width} × ${still.height}</span></figcaption><a${areas ? ' class="framed"' : ""} href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" width="${still.width}" height="${still.height}" alt="Still ${escapeHtml(moment.id)}, ${format}, full size">${areas}</a>${areas ? `<p class="meta">${OUTLINED}</p>` : ""}</figure>`;
        })
        .join("");
      return `<section class="moment" id="moment-${escapeHtml(moment.id)}" tabindex="-1"><h2>${text(moment.id)}</h2><p class="meta">${text(moment.beat)} at ${moment.t} s</p><p class="why">${text(moment.why)}</p><div class="stills">${stills}</div></section>`;
    })
    .join("");

  let opened = 0;
  const read = research ? researchBody(view, media) : undefined;
  const files = read
    ? read.body
    : view.files
        .map((file) => {
          const src = media(file.path);
          const name = text(file.path);
          const open = `<a class="open" href="${src}" target="_blank" rel="noopener">Open the file<span class="sr-only"> ${name}</span></a>`;
          const shown = shownAs(file);
          let body = `<p class="meta">Cannot be shown here. ${open}</p>`;
          const fault = view.faults.get(file.path);
          if (fault) {
            body = `${bad(fault)}${open}`;
          } else if (shown === "image") {
            body = `<a class="well" href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" alt="Submitted file ${name}"></a>`;
          } else if (shown === "video") {
            body = `<div class="well"><video controls playsinline preload="metadata" src="${src}" aria-label="${name}"></video></div>${open}`;
          } else if (shown === "audio") {
            body = `<audio controls preload="metadata" src="${src}" aria-label="${name}"></audio>${open}`;
          } else if (shown === "text") {
            const read = view.texts.get(file.path);
            if (!read) body = `<p class="meta">Not shown here. ${OPEN_THEN_TICK} ${open}</p>`;
            else if (read.text === "" && !read.cut) body = '<p class="meta">The file is empty.</p>';
            else {
              const prose = /\.(md|txt)$/i.test(file.path);
              opened += read.text.length;
              const cut = read.cut
                ? `${bad(`Only the start of this file is shown. ${OPEN_THEN_TICK}`)}${open}`
                : "";
              body = `${cut}<details${prose && opened <= OPEN_MAX ? " open" : ""}><summary>${prose ? "Text" : "Source"}<span class="sr-only"> of ${name}</span></summary><pre class="${prose ? "prose" : "source"}" tabindex="0">${document_(read.text)}</pre></details>`;
            }
          }
          return `<section class="file" id="${fileId(file.path)}" tabindex="-1"><h2><span>${name}</span> <span class="meta">${size(file.bytes)}</span></h2>${body}</section>`;
        })
        .join("");

  const aside =
    view.aside.length > 0
      ? `<section class="aside-files"><h2>Other files, not part of the approval</h2><p>You are deciding on the planned moments and formats above, and nothing else. These files are in the folder too. None of them stands in for a still.</p><ul>${view.aside
          .map((f) => `<li>${text(f.path)} <span class="meta">${size(f.bytes)}</span></li>`)
          .join("")}</ul></section>`
      : "";

  return `<a class="skip" href="#decision">Go to the decision</a>
<header>
<p class="meta">framevise · ${text(named(film))}${film.process.mode === "lab" ? " · lab" : ""}</p>
<h1>${text(titled(gate.stage))}</h1>
<p class="meta">${read ? standing(gate) : `Stage <b>${text(gate.stage)}</b>: ${gate.status}`}</p>
<p class="folder${read ? " meta" : ""}"><span class="meta">Film folder</span> <code${read ? ' class="path"' : ""}>${read ? pathed(film.dir) : text(film.dir)}</code></p>
</header>
<div class="board">
<main${read ? ' class="research"' : ""}>${problem}${notices}${contents}${moments}${files}${aside}</main>
<aside id="decision" tabindex="-1" aria-labelledby="decision-title">
<h2 id="decision-title">${pending ? "Your decision" : "Decision"}</h2>
${read && pending ? `<p id="starts">${view.chosen ? WORDS.startsChosen : WORDS.starts}</p>` : ""}
${decision(view, ask)}
${read?.contents ?? ""}
</aside>
</div>`;
}

const standing = (gate: Gate) => {
  if (gate.status === "pending") return "Waiting for your decision.";
  if (gate.status === "skipped") return "This step was skipped.";
  return gate.decision.verdict === "approve" ? "You approved this." : "You asked for changes.";
};

/** A path wraps after a slash, never inside a name. */
const pathed = (value: string) => text(value).replaceAll("/", "/<wbr>");

/**
 * The research, in the order it is read: the owner's idea, what was found and asked, the documents,
 * then the measurements, folded. Every file's words are escaped, and Markdown makes its own
 * elements only.
 */
function researchBody(view: View, media: (path: string) => string) {
  const plan = readingOrder(view.files);
  // A decided gate has no note to write in and no box to tick.
  const pending = view.gate.status === "pending";
  const entries: [id: string, label: string][] = [];
  const open = (path: string) =>
    `<a class="open" href="${media(path)}" target="_blank" rel="noopener">Open the file<span class="sr-only"> ${text(path)}</span></a>`;

  /** A file's words as `render` draws them, its media, or why neither is here. */
  const shown = (
    file: RoomFile,
    render: (content: string) => string,
    held = view.texts.get(file.path),
  ) => {
    const fault = view.faults.get(file.path);
    if (fault) return `${bad(fault)}${open(file.path)}`;
    const kind = shownIn("research", file);
    const src = media(file.path);
    const name = text(file.path);
    if (kind === "image") {
      return `<a class="well" href="${src}" target="_blank" rel="noopener"><img loading="lazy" src="${src}" alt="Submitted file ${name}"></a>`;
    }
    if (kind === "video") {
      return `<div class="well"><video controls playsinline preload="metadata" src="${src}" aria-label="${name}"></video></div>${open(file.path)}`;
    }
    if (kind === "audio") {
      return `<audio controls preload="metadata" src="${src}" aria-label="${name}"></audio>${open(file.path)}`;
    }
    const read = kind === "text" ? held : undefined;
    if (!read) {
      const why = pending ? WORDS.unshown : WORDS.unshownDecided;
      return `<div class="notice"><p>${why}</p></div>${open(file.path)}`;
    }
    if (read.text === "" && !read.cut) return '<p class="meta">The file is empty.</p>';
    const cut = read.cut
      ? `${bad(`Only the start of this file is shown.${pending ? ` ${OPEN_THEN_TICK}` : ""}`)}${open(file.path)}`
      : "";
    return `${cut}${render(read.text)}`;
  };

  const small = (file: RoomFile) =>
    `<p class="meta path">${pathed(file.path)} · ${size(file.bytes)}</p>`;
  const section = (kind: string, id: string, label: string, heading: string, body: string) => {
    entries.push([id, label]);
    return `<section class="${kind}" id="${id}" tabindex="-1"><h2 dir="auto">${heading}</h2>${body}</section>`;
  };
  const raw = (content: string) => `<pre class="raw" tabindex="0">\n${text(content)}</pre>`;

  const document = (file: RoomFile, held = view.texts.get(file.path)) => {
    const title = titleOf(file.path);
    let heading = title;
    const render = (content: string) => {
      const own = headed(content, title);
      heading = own.heading;
      return markdown(own.body);
    };
    const body = shown(file, render, held);
    return section("doc", fileId(file.path), heading, text(heading), `${body}${small(file)}`);
  };

  let out = "";
  const { idea, subject } = plan;
  if (idea) {
    const body = shown(
      idea,
      (content) => `<div class="said" dir="auto">${text(content.trimEnd())}</div>`,
    );
    out += section("idea", fileId(IDEA), WORDS.idea, WORDS.idea, body);
  }
  if (subject) {
    const read = view.texts.get(SUBJECT);
    const { sections, rest } = lifted(read?.text ?? "");
    for (const { key, title, body } of sections) {
      const asked = pending && key === "questions" && asks(body);
      const hint = asked ? `<p class="meta">${WORDS.answer}</p>` : "";
      out += section(`found ${key}`, `found-${key}`, title, title, `${markdown(body)}${hint}`);
    }
    out += document(subject, read && { ...read, text: rest });
  }
  out += plan.documents.map((file) => document(file)).join("");

  /** Folded, and open when something in it needs the owner. */
  const folded = (files: readonly RoomFile[], summary: string, body: string) => {
    const wanted = files.some((f) => view.toLook.includes(f.path) || view.faults.has(f.path));
    return `<details class="measure"${wanted ? " open" : ""}><summary>${summary}</summary>${body}</details>`;
  };
  if (plan.measurements.length > 0) {
    const groups = plan.measurements.map(({ id, files }) => {
      const record = view.texts.get(`research/measurements/${id}/measurement.json`);
      const measured = measurementOf(record?.text ?? "");
      const inside = measuredFiles(files, measured)
        .map(({ file, label }) => {
          const name = pathed(file.path);
          const head = label ? `${label} <span class="meta path">${name}</span>` : name;
          return `<section class="part" id="${fileId(file.path)}" tabindex="-1"><h3>${head}</h3>${shown(file, raw)}</section>`;
        })
        .join("");
      const date = measured.date ? `, ${text(measured.date)}` : "";
      const summary = `Measurement: ${text(id)} <span class="meta">${count(files.length, "file")}${date}</span>`;
      return folded(files, summary, inside);
    });
    out += section(
      "doc",
      "measurements",
      WORDS.measurements,
      WORDS.measurements,
      `<p class="meta">${WORDS.raw}</p>${groups.join("")}`,
    );
  }
  const data = plan.others.filter((file) => !isMedia(file));
  out += plan.others
    .filter(isMedia)
    .map((file) => {
      const title = titleOf(file.path);
      const body = `${shown(file, raw)}${small(file)}`;
      return section("doc", fileId(file.path), title, text(title), body);
    })
    .join("");
  if (data.length > 0) {
    const others = data.map((file) => {
      const body = `<section class="part" id="${fileId(file.path)}" tabindex="-1">${shown(file, raw)}${small(file)}</section>`;
      return folded([file], `<span class="path">${pathed(file.path)}</span>`, body);
    });
    out += section("doc", "others", WORDS.others, WORDS.others, others.join(""));
  }

  const contents =
    entries.length > 1
      ? `<nav class="contents" aria-label="${WORDS.contents}"><details open><summary>${WORDS.contents}</summary><ul>${entries
          .map(([id, label]) => `<li><a href="#${id}">${text(label)}</a></li>`)
          .join("")}</ul></details></nav>`
      : "";
  return { body: out, contents };
}

/** What the critic said against an option, and that its author judged it. */
function judged(view: View, id: string): string {
  const { critics } = view.submission;
  if (!critics) return "";
  const critic = critics.find((c) => c.id === id);
  if (!critic) return `<span class="critic">${NO_CRITIC}</span>`;
  const flags = critic.failed.map(
    ({ question, why }) =>
      `<span class="critic flag">${ICON_FLAG}<span><strong>Flagged, ${question}:</strong> ${text(why)}</span></span>`,
  );
  if (critic.by === "author") flags.push(`<span class="meta">${BY_AUTHOR}</span>`);
  return flags.join("");
}

const OUTLINED = "Outlined: small text in there was not checked.";

/** The areas up in a still, drawn over it. */
function outlines(
  excused: RoomExcused | undefined,
  moment: string,
  { format, width, height }: { format: FormatId; width: number; height: number },
): string {
  const part = (value: number, of: number) => `${Math.min(100, (value / of) * 100).toFixed(2)}%`;
  return (excused?.areas ?? [])
    .filter((a) => a.format === format && a.moments?.includes(moment))
    .map(({ box }) => {
      const style = `left:${part(box.x, width)};top:${part(box.y, height)};width:${part(Math.min(box.w, width - box.x), width)};height:${part(Math.min(box.h, height - box.y), height)}`;
      return `<span class="area" aria-hidden="true" style="${style}"></span>`;
    })
    .join("");
}

/** Where small text is not checked: a line per scene that opens, and the warning when wide. */
function excusedParts({ excused }: View): { calm: string; warning: string } {
  if (!excused) return { calm: "", warning: "" };
  const { warning, scenes, also } = excusedWords(excused);
  const list = (lines: readonly string[]) =>
    `<ul>${lines.map((said) => `<li>${text(said)}</li>`).join("")}</ul>`;
  const calm =
    scenes
      .map(
        ({ line, areas }) =>
          `<details class="notice excused"><summary>${text(line)}</summary>${list(areas)}</details>`,
      )
      .join("") + also.map((said) => `<p class="notice">${text(said)}</p>`).join("");
  return {
    calm,
    warning: warning
      ? `<div class="notice bad" id="excused">${ICON_ERROR}<p><strong>${text(warning.lead)}</strong></p>${list(warning.lines)}</div>`
      : "",
  };
}

/** What is wrong with an idea's sketch, as the app says it. */
function sketched(view: View, { id, sketch }: GateOption): string {
  const shown = view.submission.files.some((file) => file.path === sketchVideo(id));
  const words = sketchWords(sketch, shown);
  return words ? `<span class="critic flag">${ICON_FLAG}<span>${text(words)}</span></span>` : "";
}

/** A judgement with no option here to stand beside is said all the same. */
function notOffered(view: View): string {
  const unseen = view.submission.critics?.filter(
    (c) => (c.failed.length > 0 || c.by === "author") && !view.options.some((o) => o.id === c.id),
  );
  if (!unseen?.length) return "";
  return `<div class="notice"><p>In concept.json, not offered here:</p><ul class="offered">${unseen
    .map(({ id }) => `<li><strong>${text(id)}</strong>${judged(view, id)}</li>`)
    .join("")}</ul></div>`;
}

function decision(view: View, ask: Ask): string {
  const { gate, options, submission } = view;
  const unreadable = submission.criticsUnreadable
    ? `<p class="notice" id="unreadable">${UNREADABLE}</p>`
    : "";
  if (gate.status === "skipped") {
    return "<p>This gate was skipped in lab mode. There is nothing to decide.</p>";
  }
  const excused = excusedParts(view);
  if (gate.status === "decided") {
    const { verdict, note, pick, at } = gate.decision;
    const when = new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
    const list = options
      .map((option) => {
        const { id, line } = option;
        return `<li><span><strong>${text(id)}</strong> ${text(line)}${pick === id ? ' <span class="picked">Picked</span>' : ""}</span>${sketched(view, option)}${judged(view, id)}</li>`;
      })
      .join("");
    const unsent = ask.said.earlier
      ? `<div class="notice yours"><h3>Your note, not recorded</h3><p class="pre">${text(ask.said.earlier)}</p></div>`
      : "";
    return `${ask.late ? `<div class="notice" role="alert"><p>${LATE}</p></div>${unsent}` : ""}<p class="verdict ${verdict}" role="status">${verdict === "approve" ? "Approved" : "Changes asked"}</p>
<p class="meta">Decided: <b>${verdict}</b> · ${escapeHtml(when)}</p>
${note ? `<blockquote>${text(note)}</blockquote>` : ""}
${unreadable}${list ? `<ul class="offered">${list}</ul>` : ""}${notOffered(view)}${excused.warning}${excused.calm}
<p class="meta">The files shown are the ones on disk now.</p>`;
  }

  const action = `/gate/${encodeURIComponent(gate.gate_id)}/decide${ask.search}`;
  const choices = options
    .map((option) => {
      const { id, line } = option;
      return `<label class="option"><input type="radio" name="pick" value="${escapeHtml(id)}" autocomplete="off" required${ask.said.pick === id ? " checked" : ""}><span class="body"><span><strong>${text(id)}</strong> ${text(line)}</span>${sketched(view, option)}${judged(view, id)}</span></label>`;
    })
    .join("");
  const look = view.toLook.length;
  const tick = look
    ? `<label class="check"><input type="checkbox" name="looked" autocomplete="off" required><span class="body">I have opened ${look === 1 ? "it" : "them"} from the film folder and looked or listened:${view.toLook
        .map((path) =>
          gate.stage === "research"
            ? `<code class="path">${pathed(path)}</code>`
            : `<code>${text(path)}</code>`,
        )
        .join("")}</span></label>`
    : "";
  const holds = view.holds.length
    ? `<div class="notice bad" id="holds">${ICON_ERROR}${view.holds.map((h) => `<p>${text(h)}</p>`).join("")}</div>`
    : "";
  const earlier = ask.said.earlier
    ? `<div class="notice yours"><h3>Written about an earlier version, not sent</h3><p class="pre">${text(ask.said.earlier)}</p></div>`
    : "";
  const off = view.holds.length > 0;
  const media = submission.moments || view.files.some((f) => /image|video|audio/.test(shownAs(f)));
  // On Back the browser gives the typed note back, never a pick, a tick or the round.
  return `<form method="post" action="${escapeHtml(action)}">
<input type="hidden" name="seen" value="${view.stamp}" autocomplete="off">
${options.length ? `<fieldset${submission.criticsUnreadable ? ' aria-describedby="unreadable"' : ""}><legend>Pick one</legend>${unreadable}${choices}</fieldset>` : unreadable}
${notOffered(view)}${earlier}
<label class="field" for="note">Note</label>
<textarea id="note" name="note" rows="5" maxlength="${ROOM_TEXT_MAX}" placeholder=" ">${ask.said.note ? `\n${text(ask.said.note)}` : ""}</textarea>
${excused.calm}
${tick}${holds}
${excused.warning}
${media ? `<p>${LOOK_AND_PLAY}</p>` : ""}
<div class="verdicts">
<button type="submit" name="verdict" value="approve" class="primary" aria-describedby="${off ? "holds" : "needs"}${excused.warning ? " excused" : ""}${gate.stage === "research" ? " starts" : ""}"${off ? " disabled" : ""}>Approve</button>
<button type="submit" name="verdict" value="changes" formnovalidate aria-describedby="needs">Ask for changes</button>
</div>
<div class="meta" id="needs">${options.length && !off ? `<p class="need-pick">${NEEDS_PICK}</p>` : ""}<p class="need-note">${NEEDS_NOTE}</p><p>${KEPT_WHEN_SENT}</p></div>
</form>`;
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

function size(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const fileId = (path: string) =>
  `file-${createHash("sha256").update(path).digest("hex").slice(0, 16)}`;

/** The film's title with its slug beside it, or the slug when `film.json` has no other to read. */
function named(film: Film): string {
  try {
    const { title } = readFilmJson(film.dir, "film.json") as { title?: unknown };
    const said = typeof title === "string" ? printable(title.trim()).slice(0, ROOM_TITLE_MAX) : "";
    return said && said !== film.slug ? `${said} (${film.slug})` : film.slug;
  } catch {
    return film.slug;
  }
}

/** A name or a line of a film, safe to put in the page: what turns text round is spelled out. */
const text = (value: string) => escapeHtml(spelled(value));

/** A document's text: only what overrides the reading order is spelled out. */
const document_ = (value: string) =>
  // A first newline is dropped by the HTML parser, so one is given to it.
  `\n${escapeHtml(value.replace(/[\u202a-\u202e\u2066-\u2069]/g, spelled))}`;

const icon = (path: string) =>
  `<svg class="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${path}</svg>`;
const ICON_ERROR = icon('<circle cx="8" cy="8" r="6.5"/><path d="M8 4.5v4M8 11.2v.3"/>');
const ICON_FLAG = icon('<path d="M3.5 14.5v-13M3.5 2.5h9l-2 3 2 3h-9"/>');

const bad = (say: string) => `<div class="notice bad">${ICON_ERROR}<p>${text(say)}</p></div>`;

/** A page that holds only a sentence: a refusal of the request, not of a decision. */
const message = (say: string, hint?: string) =>
  `<main class="alone"><h1>framevise</h1><p>${text(say)}</p>${hint ? `<p>${text(hint)}</p>` : ""}</main>`;

/** The framevise mark, the page's icon. */
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><title>framevise</title><defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c2a27"/><stop offset="1" stop-color="#151413"/></linearGradient></defs><path d="M29 16L28.999 18.574L28.997 19.397L28.993 19.995L28.987 20.481L28.98 20.898L28.971 21.268L28.961 21.601L28.949 21.907L28.936 22.19L28.921 22.454L28.904 22.702L28.886 22.936L28.866 23.158L28.844 23.369L28.821 23.571L28.796 23.764L28.77 23.949L28.742 24.127L28.712 24.299L28.681 24.464L28.647 24.623L28.613 24.778L28.576 24.927L28.538 25.071L28.498 25.211L28.457 25.347L28.414 25.479L28.369 25.607L28.322 25.731L28.273 25.852L28.223 25.97L28.171 26.084L28.117 26.195L28.061 26.303L28.003 26.408L27.943 26.511L27.882 26.61L27.818 26.707L27.753 26.802L27.685 26.894L27.616 26.983L27.544 27.07L27.471 27.155L27.395 27.237L27.317 27.317L27.237 27.395L27.155 27.471L27.07 27.544L26.983 27.616L26.894 27.685L26.802 27.753L26.707 27.818L26.61 27.882L26.511 27.943L26.408 28.003L26.303 28.061L26.195 28.117L26.084 28.171L25.97 28.223L25.852 28.273L25.731 28.322L25.607 28.369L25.479 28.414L25.347 28.457L25.211 28.498L25.071 28.538L24.927 28.576L24.778 28.613L24.623 28.647L24.464 28.681L24.299 28.712L24.127 28.742L23.949 28.77L23.764 28.796L23.571 28.821L23.369 28.844L23.158 28.866L22.936 28.886L22.702 28.904L22.454 28.921L22.19 28.936L21.907 28.949L21.601 28.961L21.268 28.971L20.898 28.98L20.481 28.987L19.995 28.993L19.397 28.997L18.574 28.999L16 29L13.426 28.999L12.603 28.997L12.005 28.993L11.519 28.987L11.102 28.98L10.732 28.971L10.399 28.961L10.093 28.949L9.81 28.936L9.546 28.921L9.298 28.904L9.064 28.886L8.842 28.866L8.631 28.844L8.429 28.821L8.236 28.796L8.051 28.77L7.873 28.742L7.701 28.712L7.536 28.681L7.377 28.647L7.222 28.613L7.073 28.576L6.929 28.538L6.789 28.498L6.653 28.457L6.521 28.414L6.393 28.369L6.269 28.322L6.148 28.273L6.03 28.223L5.916 28.171L5.805 28.117L5.697 28.061L5.592 28.003L5.489 27.943L5.39 27.882L5.293 27.818L5.198 27.753L5.106 27.685L5.017 27.616L4.93 27.544L4.845 27.471L4.763 27.395L4.683 27.317L4.605 27.237L4.529 27.155L4.456 27.07L4.384 26.983L4.315 26.894L4.247 26.802L4.182 26.707L4.118 26.61L4.057 26.511L3.997 26.408L3.939 26.303L3.883 26.195L3.829 26.084L3.777 25.97L3.727 25.852L3.678 25.731L3.631 25.607L3.586 25.479L3.543 25.347L3.502 25.211L3.462 25.071L3.424 24.927L3.387 24.778L3.353 24.623L3.319 24.464L3.288 24.299L3.258 24.127L3.23 23.949L3.204 23.764L3.179 23.571L3.156 23.369L3.134 23.158L3.114 22.936L3.096 22.702L3.079 22.454L3.064 22.19L3.051 21.907L3.039 21.601L3.029 21.268L3.02 20.898L3.013 20.481L3.007 19.995L3.003 19.397L3.001 18.574L3 16L3.001 13.426L3.003 12.603L3.007 12.005L3.013 11.519L3.02 11.102L3.029 10.732L3.039 10.399L3.051 10.093L3.064 9.81L3.079 9.546L3.096 9.298L3.114 9.064L3.134 8.842L3.156 8.631L3.179 8.429L3.204 8.236L3.23 8.051L3.258 7.873L3.288 7.701L3.319 7.536L3.353 7.377L3.387 7.222L3.424 7.073L3.462 6.929L3.502 6.789L3.543 6.653L3.586 6.521L3.631 6.393L3.678 6.269L3.727 6.148L3.777 6.03L3.829 5.916L3.883 5.805L3.939 5.697L3.997 5.592L4.057 5.489L4.118 5.39L4.182 5.293L4.247 5.198L4.315 5.106L4.384 5.017L4.456 4.93L4.529 4.845L4.605 4.763L4.683 4.683L4.763 4.605L4.845 4.529L4.93 4.456L5.017 4.384L5.106 4.315L5.198 4.247L5.293 4.182L5.39 4.118L5.489 4.057L5.592 3.997L5.697 3.939L5.805 3.883L5.916 3.829L6.03 3.777L6.148 3.727L6.269 3.678L6.393 3.631L6.521 3.586L6.653 3.543L6.789 3.502L6.929 3.462L7.073 3.424L7.222 3.387L7.377 3.353L7.536 3.319L7.701 3.288L7.873 3.258L8.051 3.23L8.236 3.204L8.429 3.179L8.631 3.156L8.842 3.134L9.064 3.114L9.298 3.096L9.546 3.079L9.81 3.064L10.093 3.051L10.399 3.039L10.732 3.029L11.102 3.02L11.519 3.013L12.005 3.007L12.603 3.003L13.426 3.001L16 3L18.574 3.001L19.397 3.003L19.995 3.007L20.481 3.013L20.898 3.02L21.268 3.029L21.601 3.039L21.907 3.051L22.19 3.064L22.454 3.079L22.702 3.096L22.936 3.114L23.158 3.134L23.369 3.156L23.571 3.179L23.764 3.204L23.949 3.23L24.127 3.258L24.299 3.288L24.464 3.319L24.623 3.353L24.778 3.387L24.927 3.424L25.071 3.462L25.211 3.502L25.347 3.543L25.479 3.586L25.607 3.631L25.731 3.678L25.852 3.727L25.97 3.777L26.084 3.829L26.195 3.883L26.303 3.939L26.408 3.997L26.511 4.057L26.61 4.118L26.707 4.182L26.802 4.247L26.894 4.315L26.983 4.384L27.07 4.456L27.155 4.529L27.237 4.605L27.317 4.683L27.395 4.763L27.471 4.845L27.544 4.93L27.616 5.017L27.685 5.106L27.753 5.198L27.818 5.293L27.882 5.39L27.943 5.489L28.003 5.592L28.061 5.697L28.117 5.805L28.171 5.916L28.223 6.03L28.273 6.148L28.322 6.269L28.369 6.393L28.414 6.521L28.457 6.653L28.498 6.789L28.538 6.929L28.576 7.073L28.613 7.222L28.647 7.377L28.681 7.536L28.712 7.701L28.742 7.873L28.77 8.051L28.796 8.236L28.821 8.429L28.844 8.631L28.866 8.842L28.886 9.064L28.904 9.298L28.921 9.546L28.936 9.81L28.949 10.093L28.961 10.399L28.971 10.732L28.98 11.102L28.987 11.519L28.993 12.005L28.997 12.603L28.999 13.426Z" fill="url(#b)"/><g shape-rendering="crispEdges"><g fill="#efe7d5"><rect x="9" y="10" width="11" height="2"/><rect x="9" y="12" width="2" height="7"/><rect x="11" y="17" width="3" height="2"/><rect x="18" y="12" width="2" height="2"/></g><g fill="#ec6a48"><rect x="15" y="16" width="4" height="1"/><rect x="15" y="20" width="4" height="1"/><rect x="15" y="17" width="1" height="3"/><rect x="19" y="15" width="4" height="1"/><rect x="19" y="19" width="4" height="1"/><rect x="22" y="16" width="1" height="3"/><rect x="17" y="18" width="4" height="1"/></g></g></svg>`;

// The desktop app's palette, value for value: vermilion is the decision, yellow the owner, blue
// the agent and the critic; errors have no hue.
const STYLE = `
:root{color-scheme:dark;--deck:#0c0b0b;--panel:#201f1c;--raise:#2a2825;--key:#36332f;--well:#121212;--line:#33302c;--edge:#8b857b;--text:#ece8e1;--text-2:#b4aea4;--text-3:#9f998f;--stamp:#ec6a48;--on-stamp:#1b0b05;--owner:#f0c33c;--agent:#8db4e2;--focus:#fff}
*{box-sizing:border-box}
html{scroll-padding:16px}
body{margin:0 auto;max-width:1280px;padding:16px;background:var(--deck);color:var(--text);font:400 16px/1.5 Geist,-apple-system,system-ui,sans-serif;overflow-wrap:anywhere}
h1,h2,h3,p,figure,blockquote,ul{margin:0}
h1{font-size:24px;font-weight:600;line-height:1.3;letter-spacing:-.01em}
h2{font-size:17px;font-weight:600;line-height:1.35}
h3{color:var(--text-2);font-size:14px;font-weight:600}
strong,b{font-weight:600}
a{color:var(--text);text-underline-offset:3px}
code,pre{font-family:"Geist Mono",ui-monospace,Menlo,monospace;font-size:14px}
header{display:grid;gap:4px;padding-bottom:16px;border-bottom:1px solid var(--line)}
.meta{color:var(--text-2);font-size:14px}
.folder code{display:block}
.skip{display:inline-flex;align-items:center;min-height:44px}
.board{display:grid;grid-template-columns:minmax(0,1fr);gap:24px;margin-top:16px}
main,aside,form,.file,.moment{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:12px}
main{gap:24px}
aside{padding:16px;border-radius:10px;background:var(--panel)}
.alone{max-width:40rem;margin:48px auto}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
[tabindex="-1"]:focus-visible{outline-offset:-2px}
summary{min-height:44px;line-height:44px;cursor:pointer;color:var(--text-2);font-size:14px;font-weight:600}
.contents ul{padding:0;list-style:none}
.contents a{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;border-top:1px solid var(--line)}
.contents .meta{white-space:nowrap}
.file>h2{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:8px 12px;border-radius:6px;background:var(--raise);font:600 14px/1.5 "Geist Mono",ui-monospace,Menlo,monospace}
.well{display:block;justify-self:start;max-width:100%;padding:8px;background:var(--well);border-radius:6px}
img,video{display:block;max-width:100%;height:auto;max-height:72vh;width:auto}
audio{width:100%;max-width:560px}
.open{display:inline-flex;align-items:center;min-height:44px}
pre{margin:0;padding:12px;border-radius:6px;background:var(--panel);white-space:pre-wrap;line-height:1.6;max-height:60vh;overflow:auto}
pre.prose{font:400 16px/1.65 Geist,-apple-system,system-ui,sans-serif;max-width:72ch}
.stills{display:flex;flex-wrap:wrap;align-items:flex-start;gap:16px}
.stills figure{min-width:0;max-width:100%;padding:8px;background:var(--well);border-radius:6px}
.stills .wide{flex:2 1 280px;max-width:640px}
.stills .tall{flex:1 1 140px;max-width:260px}
.stills img{width:100%;max-height:none}
figcaption{padding-bottom:8px;font-weight:600}
.why{font-size:17px}
.broken{display:grid;align-content:start;gap:4px;flex:1 1 220px}
.missing{display:flex;align-items:center;gap:8px;flex:1 1 220px;padding:24px 16px;border:1px dashed var(--edge);border-radius:6px}
.aside-files{display:grid;gap:8px;padding:16px;border:1px dashed var(--line);border-radius:10px;color:var(--text-2)}
.aside-files h2{color:var(--text)}
.aside-files ul{padding-left:20px}
.notice{display:grid;gap:4px;padding:8px 12px;border:1px solid var(--line);border-radius:6px}
.notice.bad{position:relative;border-left:4px solid var(--text);padding-left:38px}
.notice.bad>.icon{position:absolute;top:12px;left:12px}
.notice.yours{border-left:3px solid var(--owner)}
.notice ul{margin:0;padding-left:20px}
.excused summary{line-height:1.4;padding:11px 0}
.framed{display:block;position:relative}
.area{position:absolute;border:2px dashed var(--text);outline:2px solid var(--deck);pointer-events:none}
.icon{flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round}
.pre,blockquote{white-space:pre-wrap}
blockquote{padding-left:12px;border-left:3px solid var(--owner);font-weight:600}
fieldset{display:grid;gap:8px;margin:0;padding:0;border:0;min-width:0}
legend{padding:0;margin-bottom:8px;color:var(--text-2);font-size:14px;font-weight:600}
.option,.check{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding:12px;border:1px solid var(--line);border-radius:10px;cursor:pointer}
.option:hover{background:var(--raise)}
.option:has(:checked){border-color:var(--owner);box-shadow:inset 0 0 0 1px var(--owner);background:var(--key)}
input[type=radio],input[type=checkbox]{flex:none;width:20px;height:20px;margin:2px 0 0;accent-color:var(--text)}
input[type=radio]{accent-color:var(--owner)}
.body,.offered li{display:grid;gap:6px;min-width:0}
.critic{color:var(--agent);font-size:15px}
.flag{display:flex;gap:8px}
.flag .icon{margin-top:3px}
.offered{display:grid;gap:12px;padding:0;list-style:none}
.picked{color:var(--owner);font-weight:600}
.verdict{font-size:24px;font-weight:600}
.verdict.approve{color:var(--stamp)}
.check code{display:block;font-weight:600}
.field{color:var(--text-2);font-size:14px;font-weight:600;margin-bottom:-8px}
textarea{width:100%;padding:8px;border:1px solid var(--edge);border-radius:6px;background:var(--deck);color:var(--text);font:inherit;resize:vertical}
textarea:focus-visible{border-color:var(--owner);outline:2px solid var(--owner);outline-offset:1px}
.verdicts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
button{min-height:48px;padding:8px 12px;border:0;border-radius:6px;background:linear-gradient(#3b3833,#322f2b);box-shadow:inset 0 1px 0 rgba(255,250,240,.09),0 0 0 1px var(--deck),0 1px 3px 1px rgba(0,0,0,.35);color:var(--text);font:500 16px/1.3 inherit;font-family:inherit;cursor:pointer}
button:hover{background:linear-gradient(#47433d,#3d3a35)}
button.primary{background:linear-gradient(#f27553,#e2603c);box-shadow:inset 0 1px 0 rgba(255,255,255,.32),0 0 0 1px #6d2616,0 2px 10px rgba(236,106,72,.22);color:var(--on-stamp);font-weight:600}
button.primary:hover{background:linear-gradient(#ff8663,#ee6b47)}
button:active{transform:translateY(1px)}
button:disabled{background:none;box-shadow:inset 0 0 0 1px var(--line);color:var(--text-3);cursor:default;transform:none}
form:has(input[name=pick]:checked) .need-pick,form:has(textarea:not(:placeholder-shown)) .need-note{display:none}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (min-width:900px){
body{padding:24px}
.skip{position:absolute;left:-999px}
.skip:focus{position:static}
.board{grid-template-columns:minmax(0,1fr) 380px;align-items:start}
aside{position:sticky;top:16px;max-height:calc(100vh - 32px);overflow:auto}
}
.path{overflow-wrap:normal;word-break:normal}
code.path,p.path,span.path{display:block;max-width:100%;overflow-x:auto}
.research>section,.part,.measure{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:12px;min-width:0}
.research>section{max-width:76ch}
.research h3{color:var(--text);font-size:17px}
.research h4,.research h5,.research h6{margin:0;font-size:16px;font-weight:600}
.research>.doc{padding-top:20px;border-top:1px solid var(--line)}
.research>.doc>h2{font-size:20px}
.research .part>h3{font-size:15px}
.research p{white-space:normal}
.research :is(p,li>span:last-child,h3,h4,h5,h6,th,td,blockquote){unicode-bidi:plaintext}
.idea{padding:12px 16px;border-left:3px solid var(--owner);border-radius:6px;background:var(--panel)}
.said{font-size:18px;white-space:pre-wrap}
.found{padding:12px 16px;border:1px solid var(--line);border-radius:6px}
.found.disagree{border-left:4px solid var(--text)}
.found.questions{border-left:3px solid var(--owner)}
.list{display:grid;gap:8px;padding:0;list-style:none}
.list li{display:flex;gap:8px}
.list li[data-depth="1"]{padding-left:24px}
.list li[data-depth="2"],.list li[data-depth="3"]{padding-left:48px}
.list li>span:last-child{min-width:0}
.mark{flex:none;min-width:1.2em;color:var(--text-2)}
.table{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:break-word}
.measure{border-top:1px solid var(--line)}
.measure:not([open]){display:block}
.measure summary{overflow-wrap:break-word}
.measure>.part~.part{margin-top:16px}
pre.raw{white-space:pre;overflow-wrap:normal}
nav.contents ul{margin:0}
@media (forced-colors:active){button{border:1px solid}}
`;

function html(status: number, title: string, body: string): Response {
  const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>framevise · ${text(title)}</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(MARK)}">
<style>${STYLE}</style>
${body}
</html>
`;
  return new Response(page, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      // The token rides in the URL: a Referer may carry it to this origin only, never another.
      "referrer-policy": "same-origin",
      // Pictures and videos come from the media route on this origin; `data:` is the icon.
      "content-security-policy":
        "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; " +
        "form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
