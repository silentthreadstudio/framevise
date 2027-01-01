/**
 * Who works on a new film, the one answer for its page and for the list. Where a host tells of its
 * turns and its helpers, that says it. Elsewhere the signs are the framevise commands that arrive,
 * the files that change in the film's folder and a `framevise wait` that runs; what these cannot say
 * is `unknown`.
 */
import { type Dirent, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type RoomWho, STOPPED_MAX } from "@framevise/spec";
import type { Film, Films } from "../api/films.ts";
import { GROWING_KIND } from "../jobs/growing.ts";
import type { Journal } from "../journal/index.ts";
import { standsStill } from "./clock.ts";
import type { HostMemory } from "./host.ts";
import { helpersIn, stateOf } from "./work.ts";

/**
 * How long nothing has to happen before nobody listens. After a turn, an answer or an engine's start
 * the host still starts a process of its own before the engine hears of it: two seconds on a busy
 * machine, and up to ten while a film is rendered. Said wrongly it makes the user disturb the team;
 * said late it costs nothing.
 */
const GRACE_MS = 20_000;
/** How long a sign says that somebody works, where no host tells it. A model may think for longer. */
const SIGN_MS = 3 * 60_000;
/** How long `framevise wait` may take to ask again before nobody is thought to wait. */
const ASKS_AGAIN_MS = 5_000;
/** How often a film is looked at again, for what changes and tells nobody. */
const LOOK_MS = 30_000;
/** A film with no sign for so long is looked at only when somebody asks. */
const LEFT_MS = 60 * 60_000;
/** For so long the files of a film are not looked at again. */
const FILES_MS = 2_000;
/** A look that comes so much too late means that the computer slept meanwhile. */
const SLEPT_MS = 60_000;
/** What framevise writes itself with an answer of the user is no sign of the team. */
const OWN_MS = 1_000;
/** The most names read of a film: a folder of frames is not worth more time than that. */
const NAMES_MAX = 5_000;
/** Folders that framevise fills by itself. */
const OURS = new Set(["shown", "decisions", "notes", "finished", "finds/only-to-look-at"]);

const DIRECTOR = "fv-director";

export interface Who {
  /** Undefined of a finished film, and of one that goes the earlier steps. */
  of(film: Film): RoomWho | undefined;
  /** Something happened with `film`: `changed` hears of it if the answer is another one now. */
  look(film: string): void;
  /** A framevise command for `film` arrived, or work of the team began. */
  came(film: string): void;
  /** `framevise wait` holds for the answer to `film`; what it returns ends that, once. */
  waits(film: string): () => void;
  /** The user answered in the app. */
  answered(film: string): void;
  /** The answer reached the Director. */
  heard(film: string): void;
  close(): void;
}

export interface WhoOptions {
  journal: Journal;
  memory: HostMemory;
  films: Pick<Films, "byGate">;
  changed: (film: string) => void;
  /** The time of the open step comes to its end while helpers work, and nobody told the Director. */
  timeEnds?: (film: string) => void;
  graceMs?: number | undefined;
  signMs?: number | undefined;
  sleptMs?: number | undefined;
}

interface Sign {
  at: number;
  /** When the signs began that follow each other up to this one. */
  began: number;
  /** The file that was the sign; none of a command. */
  file?: string | undefined;
}

/** What is said, and after how long time alone may make it another. */
type Said = { who: RoomWho; left?: number | undefined };

export function openWho(options: WhoOptions): Who {
  const { journal, memory, films, changed, graceMs = GRACE_MS, signMs = SIGN_MS } = options;
  const { sleptMs = SLEPT_MS, timeEnds } = options;
  const opened = Date.now();
  const told = new Map<string, string>();
  /** By film: the next look at it, and when it is due. */
  const timers = new Map<string, { timer: NodeJS.Timeout; due: number }>();
  /** By film: when its last command came. */
  const commands = new Map<string, number>();
  const signs = new Map<string, Sign>();
  const files = new Map<string, { read: number; path?: string; at: number }>();
  /** By film: the waits that hold now, and when the last one ended. */
  const waits = new Map<string, { now: number; ended: number }>();

  /** The last sign of anybody at work on `film`. */
  const signOf = ({ slug, dir }: Film, now: number): Sign => {
    let file = files.get(slug);
    if (!file || now - file.read >= Math.min(FILES_MS, graceMs)) {
      const answers = journal.decisions(slug).map(({ decision }) => Date.parse(decision.at));
      file = { read: now, ...newest(dir, answers) };
      files.set(slug, file);
    }
    const command = commands.get(slug) ?? 0;
    const at = Math.max(command, Math.min(file.at, now));
    const before = signs.get(slug);
    if (before && at <= before.at) return before;
    const sign = {
      at,
      began: before && at - before.at < signMs ? before.began : at,
      ...(file.at >= command && file.path ? { file: file.path } : {}),
    };
    signs.set(slug, sign);
    return sign;
  };

  /** When the last answer was given, while nobody has heard it. */
  const unheardSince = (slug: string, rows = journal.host(slug)): number | undefined => {
    const row = rows.findLast(({ row: { what } }) => what === "unheard" || what === "heard")?.row;
    return row?.what === "unheard" ? Date.parse(row.at) : undefined;
  };

  /** What every answer holds: whose chat leads the film, and why it does not go on. */
  const say = (film: Film): Said | undefined => {
    const said = stands(film);
    if (!said) return undefined;
    const led = journal.host(film.slug).findLast(({ row }) => row.what === "leads")?.row;
    // OpenCode's names of conversations begin so; Claude Code's are plain UUIDs.
    const who: RoomWho = { ...said.who };
    if (led) who.host = led.session.startsWith("ses_") ? "opencode" : "claude";
    const stopped = memory.team.turnOf(film.slug)?.stopped;
    if (stopped && who.state !== "working") who.stopped = shortly(stopped);
    return { ...said, who };
  };

  const stands = (film: Film): Said | undefined => {
    const { slug, steps } = film;
    const { step, state } = steps?.now() ?? {};
    if (!steps || !step) return undefined;
    const turn = memory.team.turnOf(slug);
    const now = Date.now();
    const is = (
      of: RoomWho["state"],
      since: number,
      left?: number,
      more: Partial<RoomWho> = {},
    ): Said => ({
      who: { state: of, since: new Date(Math.min(since, now)).toISOString(), ...more },
      left,
    });
    const jobs = journal
      .jobs(slug)
      // framevise joins the film that grows by itself.
      .some(
        ({ kind, status }) =>
          kind !== GROWING_KIND && (status === "running" || status === "queued"),
      );
    const seen = (id?: string) => (id === undefined ? undefined : memory.seen.get(id));
    const rows = journal.host(slug);
    const helpers = helpersIn(rows);
    const busy = helpers
      .filter((h) => stateOf(h, seen(h.id), now).state === "working")
      .sort((a, b) => Date.parse(b.since) - Date.parse(a.since))[0];
    const answers = journal.decisions(slug).map(({ decision }) => Date.parse(decision.at));
    const answered = answers.at(-1) ?? 0;
    const waited = waits.get(slug);
    /** When the last thing ended that the host told of. */
    const over = Math.max(
      turn?.since ?? 0,
      answered,
      ...helpers.map(({ until }) => (until ? Date.parse(until) : 0)),
    );
    // A command after that, from nobody the host told of: the film goes on somewhere else.
    const elsewhere = turn?.turn !== "on" && !busy && (commands.get(slug) ?? 0) > over + graceMs;
    const host = elsewhere ? undefined : turn;

    const working = (since: number, left: number, more: Partial<RoomWho> = {}) =>
      is("working", Math.max(since, answered), left, more);
    const helper = busy && {
      agent: busy.agent,
      ...(busy.task ? { task: busy.task } : {}),
    };

    if (state === "waiting") {
      // He wrote about it, and somebody is on that: also with words said, until nobody goes on.
      const open = steps.asked();
      const asked = open ?? steps.worksSince();
      if (asked !== undefined && host?.turn !== "gone") {
        if (helper) return working(Date.parse(busy.since), LOOK_MS, helper);
        const back = open === undefined && (waited?.now ?? 0) > 0;
        if (host?.turn === "on" && !back) {
          return working(Math.max(host.since, asked), LOOK_MS, { agent: DIRECTOR });
        }
        const { at, began, file } = signOf(film, now);
        if (jobs || (!host && !back && at > asked && now - at < signMs)) {
          return working(Math.max(asked, began), LOOK_MS, file ? { file } : {});
        }
      }
      const shown = steps.shownAt() ?? answered;
      if (waited && (waited.now > 0 || now - waited.ended < ASKS_AGAIN_MS)) {
        return is("yours", shown, waited.now > 0 ? undefined : ASKS_AGAIN_MS);
      }
      const last = Math.max(shown, waited?.ended ?? 0, host?.since ?? 0);
      if (host?.turn === "on") return is("yours", shown, LOOK_MS);
      if (host?.turn !== "gone" && now - last < graceMs) {
        return is("yours", shown, graceMs - (now - last));
      }
      const sign = signOf(film, now);
      const near = host ? busy && host.turn !== "gone" : now - sign.at < signMs;
      // Somebody is there, and nothing says that he will ask for the answer.
      if (jobs || near) return is("unknown", sign.at, LOOK_MS);
      return now - opened < graceMs
        ? is("unknown", sign.at, graceMs - (now - opened))
        : is("unheard", last, LOOK_MS);
    }

    const unheard = unheardSince(slug, rows);
    if (host) {
      if (helper && host.turn !== "gone") return working(Date.parse(busy.since), LOOK_MS, helper);
      if (host.turn === "on") return working(host.since, LOOK_MS, { agent: DIRECTOR });
      if (jobs) return working(signOf(film, now).began, LOOK_MS);
      if (host.turn === "gone") return is("unheard", host.since);
      // Its host stopped it: nothing comes by itself.
      const left = host.stopped ? 0 : graceMs - (now - over);
      if (left <= 0) return is("unheard", over);
      // Answered while its turn was over already, and nothing took the answer to it.
      return unheard !== undefined && unheard >= host.since
        ? is("unknown", over, left)
        : working(over, left, { agent: DIRECTOR });
    }

    const sign = signOf(film, now);
    const fresh = jobs || now - sign.at < signMs;
    if (fresh && (jobs || sign.at > (unheard ?? 0))) {
      const { file } = sign;
      return working(sign.began, Math.min(LOOK_MS, signMs), helper ?? (file ? { file } : {}));
    }
    if (unheard !== undefined) {
      const quiet = now - Math.max(sign.at, unheard, opened);
      return quiet < graceMs
        ? is("unknown", sign.at, graceMs - quiet)
        : is("unheard", unheard, LOOK_MS);
    }
    return is("unknown", sign.at, LOOK_MS);
  };

  /** Writes down that nobody works on the open step since `since`, or, without it, that somebody does. */
  const keepTime = (slug: string, since?: string) => {
    if (standsStill(journal.host(slug)) === (since !== undefined)) return;
    const row = since
      ? { what: "still" as const, at: since }
      : { what: "goes" as const, at: new Date().toISOString() };
    journal.appendHost(slug, { session: "", ...row });
  };

  /**
   * Writes down that the step he wrote about is worked on while it waits for him, or no more. What
   * began before this engine ended with the last sign of it: the computer may have been off since.
   */
  const keepRound = ({ slug, dir, steps }: Film, who: RoomWho) => {
    const now = Date.now();
    const from = steps?.worksSince();
    const works = who.state === "working";
    const before = from !== undefined && from < opened;
    const row = (what: "works" | "rests", at: number) =>
      journal.appendHost(slug, { session: "", what, at: new Date(at).toISOString() });
    if (from !== undefined && (!works || before)) {
      const end = before
        ? Math.min(newest(dir, []).at, opened)
        : who.state === "yours"
          ? now
          : Date.parse(who.since);
      row("rests", Math.max(from, end));
    }
    if (!works || (from !== undefined && !before)) return;
    const rested = journal.host(slug).findLast(({ row: { what } }) => what === "rests")?.row;
    const at = Math.max(
      ...[Date.parse(who.since), steps?.asked() ?? 0, steps?.shownAt() ?? 0],
      rested?.what === "rests" ? Date.parse(rested.at) : 0,
      before ? opened : 0,
    );
    row("works", Math.min(at, now));
  };

  const later = (slug: string, ms: number) => {
    const before = timers.get(slug);
    clearTimeout(before?.timer);
    // After a sleep something else may ask first: how late the look is stays known.
    const late = before && Date.now() - before.due > sleptMs;
    const due = late ? before.due : Date.now() + ms;
    const timer = setTimeout(() => {
      timers.delete(slug);
      if (Date.now() - due > sleptMs && !standsStill(journal.host(slug))) {
        keepTime(slug, new Date(due).toISOString());
        keepTime(slug);
      }
      check(slug);
    }, ms);
    timer.unref();
    timers.set(slug, { timer, due });
  };

  const check = (slug: string) => {
    let said: Said | undefined;
    let film: Film;
    try {
      film = films.byGate(`${slug}.intent`);
      said = say(film);
    } catch {
      // Its folder is gone, and the list of films says so.
      return;
    }
    if (!said) return;
    const { who, left } = said;
    const waits = film.steps?.now().state === "waiting";
    // Of a film whose last sign is older than this engine nobody knows: the computer may have been off.
    const before = who.state === "unknown" && Date.parse(who.since) < opened;
    if (!waits && (who.state === "unheard" || before)) keepTime(slug, who.since);
    else if (waits || who.state === "working") keepTime(slug);
    if (waits) keepRound(film, who);
    // One who rests alone may have asked the user something: that is no time to wake him.
    if (who.state === "working" && who.agent !== DIRECTOR && film.steps?.timeEnds()) {
      timeEnds?.(slug);
    }
    const last = signs.get(slug)?.at ?? Date.now();
    const forgotten = who.state !== "working" && Date.now() - last > LEFT_MS;
    if (left !== undefined && !forgotten) later(slug, Math.max(left, 10));
    const { state, agent, task } = who;
    const key = [state, agent, task].join("\n");
    if (told.get(slug) === key) return;
    told.set(slug, key);
    changed(slug);
  };

  // Later, because it is asked from where the journal is being written.
  const look = (slug: string) => later(slug, 0);
  const came = (slug: string) => {
    commands.set(slug, Date.now());
    look(slug);
  };
  return {
    of: (film) => {
      const said = say(film);
      if (said) look(film.slug);
      return said?.who;
    },
    look,
    came,
    waits: (slug) => {
      const one = waits.get(slug) ?? { now: 0, ended: 0 };
      waits.set(slug, one);
      one.now++;
      look(slug);
      let holds = true;
      return () => {
        if (!holds) return;
        holds = false;
        one.now--;
        one.ended = Date.now();
        look(slug);
      };
    },
    answered: (slug) => {
      const one = waits.get(slug);
      if (one && (one.now > 0 || Date.now() - one.ended < ASKS_AGAIN_MS)) return;
      if (unheardSince(slug) !== undefined) return;
      journal.appendHost(slug, { session: "", what: "unheard", at: new Date().toISOString() });
    },
    heard: (slug) => {
      if (unheardSince(slug) === undefined) return;
      journal.appendHost(slug, { session: "", what: "heard", at: new Date().toISOString() });
    },
    close: () => {
      for (const { timer } of timers.values()) clearTimeout(timer);
      // The time until now is known, and the next engine goes on from here.
      for (const slug of told.keys()) {
        try {
          if (films.byGate(`${slug}.intent`).steps?.worksSince() === undefined) continue;
          journal.appendHost(slug, { session: "", what: "rests", at: new Date().toISOString() });
        } catch {
          // Its folder is gone, and the list of films says so.
        }
      }
    },
  };
}

/** The file of the film in `dir` that the team changed last. */
function newest(dir: string, answers: readonly number[]): { path?: string; at: number } {
  let last: { path?: string; at: number } = { at: 0 };
  const folders = [""];
  let names = 0;
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(dir, folder), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++names > NAMES_MAX) return last;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!OURS.has(path)) folders.push(path);
        continue;
      }
      const at = entry.isFile()
        ? (lstatSync(join(dir, path), { throwIfNoEntry: false })?.mtimeMs ?? 0)
        : 0;
      const own = answers.some((one) => at > one - OWN_MS && at < one + OWN_MS);
      if (at > last.at && !own) last = { path, at };
    }
  }
  return last;
}

/** What a host says, in one line and not too long. */
function shortly(words: string): string {
  const line = words.replace(/\s+/g, " ").trim();
  return line.length > STOPPED_MAX ? `${line.slice(0, STOPPED_MAX - 1)}…` : line;
}
