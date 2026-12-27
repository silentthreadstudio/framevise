/**
 * Whether nobody works on a new film, the one answer for its page and for the line under its name.
 * It sends the user to the chat, so it is said only when it is sure: no job runs, the Director's
 * turn is over, no helper is at work, and for a while nothing happened.
 */
import type { Film, Films } from "../api/films.ts";
import type { Journal } from "../journal/index.ts";
import type { HostMemory } from "./host.ts";
import { helpersIn, stateOf } from "./work.ts";

/**
 * How long nothing has to happen. After a turn, an answer or an engine's start the host still starts
 * a process of its own before the engine hears of it: two seconds on a busy machine, and up to ten
 * while a film is rendered. Said wrongly it makes the user disturb the team; said late it costs nothing.
 */
const GRACE_MS = 20_000;
/** How often a film at work is looked at again, for what ends and tells nobody. */
const LOOK_MS = 30_000;

export interface Away {
  of(film: Film): boolean;
  /** Something happened with `film`: `changed` hears of it if the answer is another one now. */
  look(film: string): void;
  close(): void;
}

export interface AwayOptions {
  journal: Journal;
  memory: HostMemory;
  films: Pick<Films, "byGate">;
  changed: (film: string) => void;
  graceMs?: number | undefined;
}

export function openAway(options: AwayOptions): Away {
  const { journal, memory, films, changed, graceMs = GRACE_MS } = options;
  const told = new Map<string, boolean>();
  const timers = new Map<string, NodeJS.Timeout>();

  /** Since when nobody works on `slug`; undefined while somebody does. */
  const quietSince = (slug: string): number | undefined => {
    if (journal.jobs(slug).some(({ status }) => status === "running" || status === "queued")) {
      return undefined;
    }
    const over = memory.team.overSince(slug);
    if (over === undefined) return undefined;
    // Its host has ended, and every helper with it.
    if (over === "gone") return 0;
    const helpers = helpersIn(journal.host(slug));
    const seen = (id?: string) => (id === undefined ? undefined : memory.seen.get(id));
    if (helpers.some((h) => stateOf(h, seen(h.id)).state === "working")) return undefined;
    const answered = journal
      .gates(slug)
      .map((gate) => (gate.status === "decided" ? gate.decision.at : undefined));
    const last = [...answered, ...helpers.map(({ until }) => until)];
    return Math.max(over, ...last.map((at) => (at ? Date.parse(at) : 0)));
  };

  const later = (slug: string, ms: number) => {
    clearTimeout(timers.get(slug));
    const timer = setTimeout(() => {
      timers.delete(slug);
      check(slug);
    }, ms);
    timer.unref();
    timers.set(slug, timer);
  };

  const check = (slug: string) => {
    try {
      if (!films.byGate(`${slug}.intent`).steps?.now().step) return;
    } catch {
      // Its folder is gone, and the list of films says so.
      return;
    }
    const since = quietSince(slug);
    const left = since === undefined ? LOOK_MS : since + graceMs - Date.now();
    const away = left <= 0;
    if (!away) later(slug, left);
    if (told.get(slug) === away) return;
    told.set(slug, away);
    changed(slug);
  };

  // Later, because it is asked from where the journal is being written.
  const look = (slug: string) => later(slug, 0);
  return {
    of: ({ slug }) => {
      const since = quietSince(slug);
      look(slug);
      return since !== undefined && Date.now() - since >= graceMs;
    },
    look,
    close: () => {
      for (const timer of timers.values()) clearTimeout(timer);
    },
  };
}
