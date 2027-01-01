/**
 * Carries the user's notes to the team into the Director's conversation, and knows whether anybody
 * is there to read them. While the Director is in its turn, a note comes with the answer to its next
 * hook; at rest, a listener that its host started ends with the note and wakes it. A note counts as
 * read once the host's side tells that it arrived (`handed`), and until then it is nobody's. Where
 * no host tells anything, the Director's own commands bring the notes. That the time of a step comes
 * to its end goes the same way, and what became of a suggested tool.
 */
import type { HostListenResponse, RoomWork } from "@framevise/spec";
import { MAX_WAIT_MS } from "../gates/index.ts";
import type { StepsFilm } from "./film.ts";

/** How long notes that were answered to a hook wait to be told as arrived, before they go again. */
const ARRIVES_MS = 10_000;
/** How long a listener may take to ask again before nobody is thought to listen. */
const ASKS_AGAIN_MS = 5_000;

/** Notes in words for the Director, with their ids. */
export interface Letters {
  say: string;
  notes: string[];
  /** It only says what became of a suggested tool. */
  tool?: true;
}

type Led = { slug: string; steps: StepsFilm };

interface Leader {
  session: string;
  pid?: number | undefined;
  turn: "on" | "over";
  /** Since when it is so. */
  since: number;
  /** Its host ended the turn, and why. */
  stopped?: string | undefined;
  /** When its host was first missed. */
  gone?: number;
  listener?: { asked: number; end?: (answer: HostListenResponse) => void };
}

export interface Team {
  /** The conversation goes on with its turn. */
  works(film: Led, session: string, pid?: number): void;
  /** Its turn is over; `closed`: so is the conversation; `stopped`: why its host ended the turn. */
  rests(film: Led, session: string, closed: boolean, pid?: number, stopped?: string): void;
  /**
   * The unread notes, for the conversation that asks now; undefined with none, or while others are on
   * their way. Without `time` they say nothing of it: that is what it asks for already.
   */
  hand(film: Led, time?: boolean): Letters | undefined;
  handed(film: Led, notes: readonly string[]): void;
  /** Holds until there is a note, at most `maxMs`. */
  listen(film: Led, session: string, pid?: number, maxMs?: number): Promise<HostListenResponse>;
  /** Whether a host brings the notes of this film to its Director. */
  brought(slug: string): boolean;
  /** The unread notes for a command of the Director, read from then on; undefined where a host brings them. */
  tell(film: Led, time?: boolean): string | undefined;
  /** `tell`, with the time of the step, once there is something; undefined after `maxMs`. */
  tellNext(film: Led, maxMs?: number): Promise<string | undefined>;
  /**
   * For a `framevise wait` that runs: calls `told` once with the unread notes in words, at once where
   * there are some. They are read from then on where no host brings them; where one does, it brings
   * them too, and no other wait tells them again. The answer ends it.
   */
  awaits(film: Led, told: (letters: Letters) => void): () => void;
  /** A note to the team was written; `time`: the time of the step comes to its end while others work. */
  wrote(film: Led, time?: boolean): void;
  director(slug: string): RoomWork["director"];
  /**
   * How the Director's turn stands, and since when: `gone` once its host has ended, `over` too when the
   * conversation was closed. Undefined where no host told anything since the engine started.
   */
  turnOf(
    slug: string,
  ): { turn: "on" | "over" | "gone"; since: number; stopped?: string | undefined } | undefined;
  close(): void;
}

function alive(pid: number | undefined): boolean {
  if (pid === undefined) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function openTeam(arrivesMs = ARRIVES_MS): Team {
  /** By film: when the conversation that led it was closed. */
  const closed = new Map<string, number>();
  /** By film: the conversation that led it last. */
  const leaders = new Map<string, Leader>();
  /** By film: the notes on their way, and when they go again. */
  const underway = new Map<string, NodeJS.Timeout>();
  /** What waits for a film's next note where no host brings it. */
  const waiting = new Set<{ slug: string; end(): void }>();
  /** The notes that a `framevise wait` has told. */
  const waitTold = new Set<string>();

  /** The film's leader is `session` from now on, and what listened for it before has ended. */
  const take = (slug: string, session: string, turn: Leader["turn"], pid?: number): Leader => {
    const before = leaders.get(slug);
    before?.listener?.end?.({ status: "over" });
    const still = before?.session === session && before.turn === turn;
    const leader: Leader = { session, turn, pid, since: still ? before.since : Date.now() };
    // One that listens from now on was stopped all the same.
    if (still && turn === "over") leader.stopped = before.stopped;
    leaders.set(slug, leader);
    return leader;
  };

  const hand: Team["hand"] = (film, time = true) => {
    if (underway.has(film.slug)) return undefined;
    const letters = film.steps.letters(time);
    if (!letters) return undefined;
    const again = setTimeout(() => {
      underway.delete(film.slug);
      wrote(film);
    }, arrivesMs);
    again.unref();
    underway.set(film.slug, again);
    return letters;
  };

  const brought: Team["brought"] = (slug) => {
    const leader = leaders.get(slug);
    return leader !== undefined && alive(leader.pid);
  };

  const tell: Team["tell"] = (film, time) => {
    const letters = brought(film.slug) ? undefined : film.steps.letters(time);
    if (letters) film.steps.read(letters.notes);
    return letters?.say;
  };

  const wrote: Team["wrote"] = (film, time = false) => {
    for (const one of [...waiting]) if (one.slug === film.slug) one.end();
    const leader = leaders.get(film.slug);
    const end = leader?.listener?.end;
    const letters = end && hand(film, time);
    if (!letters) return;
    end({ status: "notes", say: letters.say, notes: letters.notes });
    // It wakes with them.
    Object.assign(leader, { turn: "on", since: Date.now(), stopped: undefined });
  };

  const waitsFor = (slug: string) => [...waiting].some((one) => one.slug === slug);

  const awaits: Team["awaits"] = (film, told) => {
    const look = () => {
      const letters = film.steps.letters();
      if (!letters) return;
      const brings = brought(film.slug);
      if (brings && letters.notes.every((id) => waitTold.has(id))) return;
      stop();
      for (const id of letters.notes) waitTold.add(id);
      // Where a host brings them they stay unread: it tells when they arrived.
      if (!brings) film.steps.read(letters.notes);
      told(letters);
    };
    const one = { slug: film.slug, end: look };
    const stop = () => void waiting.delete(one);
    waiting.add(one);
    look();
    return stop;
  };

  return {
    hand,
    awaits,
    wrote,
    brought,
    tell,
    tellNext: async (film, maxMs = MAX_WAIT_MS) => {
      const now = tell(film, true);
      if (now !== undefined) return now;
      await new Promise<void>((resolve) => {
        const end = () => {
          clearTimeout(timer);
          waiting.delete(one);
          resolve();
        };
        const timer = setTimeout(end, Math.min(maxMs, MAX_WAIT_MS));
        const one = { slug: film.slug, end };
        waiting.add(one);
      });
      return tell(film, true);
    },
    works: ({ slug }, session, pid) => {
      take(slug, session, "on", pid);
    },
    rests: ({ slug }, session, ends, pid, stopped) => {
      const leader = leaders.get(slug);
      // Another conversation goes on with the film.
      if (leader && leader.session !== session) return;
      if (ends) {
        leader?.listener?.end?.({ status: "over" });
        leaders.delete(slug);
        closed.set(slug, leader?.turn === "over" ? leader.since : Date.now());
      } else if (leader) Object.assign(leader, { turn: "over", since: Date.now(), stopped });
      else take(slug, session, "over", pid).stopped = stopped;
    },
    handed: (film, notes) => {
      clearTimeout(underway.get(film.slug));
      underway.delete(film.slug);
      film.steps.read(notes);
      // What was written since then.
      wrote(film);
    },
    listen: (film, session, pid, maxMs = MAX_WAIT_MS) => {
      const leader = take(film.slug, session, "over", pid);
      return new Promise((resolve) => {
        const listener: NonNullable<Leader["listener"]> = { asked: Date.now() };
        const pending = setTimeout(
          () => listener.end?.({ status: "pending" }),
          Math.min(maxMs, MAX_WAIT_MS),
        );
        listener.end = (answer) => {
          clearTimeout(pending);
          delete listener.end;
          if (answer.status === "pending") listener.asked = Date.now();
          else delete leader.listener;
          resolve(answer);
        };
        leader.listener = listener;
        wrote(film);
      });
    },
    director: (slug) => {
      const leader = leaders.get(slug);
      if (!leader || !alive(leader.pid)) {
        return waitsFor(slug) ? "resting" : "away";
      }
      if (leader.turn === "on") return "working";
      const { listener } = leader;
      const listens =
        listener && (listener.end !== undefined || Date.now() - listener.asked < ASKS_AGAIN_MS);
      return listens || waitsFor(slug) ? "resting" : "away";
    },
    turnOf: (slug) => {
      const leader = leaders.get(slug);
      if (!leader) {
        const since = closed.get(slug);
        return since === undefined ? undefined : { turn: "over", since };
      }
      if (alive(leader.pid)) {
        return { turn: leader.turn, since: leader.since, stopped: leader.stopped };
      }
      leader.gone ??= Date.now();
      return { turn: "gone", since: leader.gone };
    },
    close: () => {
      for (const timer of underway.values()) clearTimeout(timer);
      for (const { end } of [...waiting]) end();
      for (const { listener } of leaders.values()) listener?.end?.({ status: "over" });
    },
  };
}
