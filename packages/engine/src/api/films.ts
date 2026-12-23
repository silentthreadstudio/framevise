/**
 * The films the engine serves, resolved from the registry (`films.json`, see client/registry.ts).
 * A request's `film` is an unconfined string by design (T3 verify N6): it must be an absolute path
 * whose real path is a registered folder, or it is `not_found` before process or the journal see
 * it. Each film gets exactly one process (and so one gates instance), because gate waits are woken
 * in memory by that instance's writes.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { type Miss, ProcessDefinition, Slug, type Stage } from "@framevise/spec";
import { isSymlink, said } from "../client/registry.ts";
import { briefFor } from "../film/briefs/index.ts";
import { madeRecord } from "../film/made.ts";
import type { Digests } from "../film/picture.ts";
import { PassingRefusal, readFilmJson, whyNotFound, withoutPath } from "../film/read.ts";
import { currentDefinition } from "../film/stages.ts";
import { splitGateId } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { approvalInputs } from "../process/hashes.ts";
import { openProcess, type Process, parseRecord, RefusalError } from "../process/index.ts";
import { type Inputs, recordedInputs } from "../process/inputs.ts";
import { checkOutputs } from "../process/outputs.ts";
import { cueMisses } from "./cues.ts";
import { keepRecord } from "./room/submission.ts";
import { judgesMade, showsVideo, withMadeMisses } from "./submitted.ts";
import { withStillMisses } from "./work.ts";

export interface Film {
  /** The film's slug, from its `film.json` `id`. */
  slug: string;
  /** The film folder's real path. */
  dir: string;
  definition: ProcessDefinition;
  process: FilmProcess;
}

/**
 * A film's process. Its `submit` and `decide` answer at once, but where a new film's stills or
 * videos, or an approval's inputs, are hashed first: then with a promise.
 */
export type FilmProcess = Omit<Process, "submit" | "decide"> & {
  submit(
    ...args: Parameters<Process["submit"]>
  ): ReturnType<Process["submit"]> | Promise<ReturnType<Process["submit"]>>;
  decide(
    ...args: Parameters<Process["decide"]>
  ): ReturnType<Process["decide"]> | Promise<ReturnType<Process["decide"]>>;
};

/** A new film's stills are the engine's own renders; an imported film's are the lab's. */
const judgesStills = (stage: Stage) => stage.expects.includes("styleframes/");
/** The steps whose submit waits for files to be hashed. */
const hashed = (stage: Stage) => judgesStills(stage) || judgesMade(stage);

const SENT_BACK =
  "the owner sent the gate back while this step's files were checked; look at the notes, then submit again";

export interface Films {
  /** The registered film at `path`; anything else is refused as `not_found`. */
  byDir(path: string): Film;
  /** The film a gate id names (`<film-slug>.<gate-slug>`), or `not_found`. */
  byGate(gateId: string): Film;
}

export interface FilmsOptions {
  journal: Journal;
  /** The registry file. */
  registry: string;
  onProjectionError: (error: unknown) => void;
  /** Hears of a registered film that could not load while looking for a gate's film. */
  log: (message: string) => void;
  /** Told after each hash a submit reads; a test moves the film there. */
  onStillRead?: () => void;
}

export function openFilms(options: FilmsOptions): Films {
  const { journal, registry, onProjectionError, log, onStillRead } = options;
  const byDir = new Map<string, Film>();
  const bySlug = new Map<string, Film>();
  /** What `film.json` gave each folder that has not loaded, while it is the same file. */
  const slugs = new Map<string, { stamp: string; slug: string | RefusalError }>();
  /** What the log was last told of each folder that did not load. */
  const told = new Map<string, string>();

  const notFound = (message: string) => new RefusalError({ error: "not_found", message });

  /** `readSlug`, not reading again a file that has not changed since it was read. */
  const slugAt = (dir: string): string => {
    // Taken before the read: a file written during it is read again next time.
    const stamp = stampOf(join(dir, "film.json"));
    let kept = slugs.get(dir);
    if (!kept || kept.stamp !== stamp) {
      let slug: string | RefusalError;
      try {
        // Cut: no id over 127 characters loads, and a huge one is not held.
        slug = readSlug(dir).slice(0, 128);
      } catch (e) {
        if (!(e instanceof RefusalError) || e instanceof PassingRefusal) throw e;
        slug = e;
      }
      kept = { stamp: stamp ?? "", slug };
      if (stamp) slugs.set(dir, kept);
    }
    if (typeof kept.slug !== "string") throw kept.slug;
    return kept.slug;
  };

  /** Loads a registered folder once: reads its slug and opens its one process. */
  const load = (dir: string, stored: unknown): Film => {
    const known = byDir.get(dir);
    if (known) return known;
    const slug = slugAt(dir);
    const other = bySlug.get(slug);
    if (other) {
      throw new RefusalError({
        error: "validation",
        message:
          `film id ${slug} is registered twice, by the folders ${basename(other.dir)} and ` +
          `${basename(dir)}; give one of them another id in film.json`,
      });
    }
    const openedGates = journal.gates(slug).map((g) => g.gate_id.slice(slug.length + 1));
    const submitted = journal.submissions(slug).map((s) => s.stage);
    const definition = currentDefinition(stored, openedGates, submitted);
    const parsed = parseRecord(ProcessDefinition, definition, "process definition");
    // A longer id makes a gate id over its 128 characters.
    const most = 127 - Math.max(0, ...parsed.stages.map((s) => s.gate?.length ?? 0));
    if (slug.length > most) {
      throw new RefusalError({
        error: "validation",
        message: `film.json's id is too long; give it one of ${most} characters at most`,
      });
    }
    /** What the hashed files' check found, for the submit it is made in; read nowhere else. */
    const unchecked = [{ message: "the step's files were not checked; submit again" }];
    let found: Miss[] = unchecked;
    /** Each approval's inputs as hashed for the call being made; read nowhere else. */
    let taken: ReadonlyMap<string, Inputs> | undefined;
    /** Kept while the engine runs, so a large source is hashed once until it is touched. */
    const digests: Digests = new Map();
    const process = openProcess({
      journal,
      film: slug,
      dir,
      definition,
      onProjectionError,
      checkOutputs: (stage) => {
        const misses = [...checkOutputs(dir, stage), ...cueMisses(dir, stage)];
        return misses.length > 0 || !hashed(stage) ? misses : found;
      },
      briefFor,
      inputsNow: (stage) => taken?.get(stage),
    });
    /** The inputs of the approvals of `stages`, hashed now. */
    const inputsOf = async (stages: readonly Stage[]) => {
      const now = new Map<string, Inputs>();
      for (const { id } of stages) {
        now.set(id, await approvalInputs(journal, film, parsed.stages, id, digests));
      }
      return now;
    };
    /** `call`, with those inputs in the process's hands and nothing between it and the journal. */
    const withInputs = <T>(now: typeof taken, call: () => T): T => {
      taken = now;
      try {
        return call();
      } finally {
        taken = undefined;
      }
    };
    /**
     * How often the owner sent `stage` back: a call belongs to the round it began in, and one the
     * owner has since sent back is over.
     */
    const sentBack = (stage: Stage) =>
      journal
        .decisions(slug)
        .filter((d) => d.gate_id === `${slug}.${stage.gate}` && d.decision.verdict === "changes")
        .length;
    /** The stages whose approval recorded hashes, which a change could open again. */
    const recorded = () =>
      journal.gates(slug).flatMap((gate) => {
        const approved = gate.status === "decided" && gate.decision.verdict === "approve";
        const stage = parsed.stages.find((s) => s.id === gate.stage);
        return approved && stage && recordedInputs(journal, slug, gate.gate_id) ? [stage] : [];
      });
    const submit: FilmProcess["submit"] = (step, options) => {
      const stage = parsed.stages.find((s) => s.id === step);
      // A gated step records what it was submitted with; earlier approvals are compared too.
      const approved = process.mode === "lab" ? [] : recorded();
      const hashing = [...new Set([...(stage?.gate ? [stage] : []), ...approved])];
      const began = stage ? sentBack(stage) : 0;
      if (hashing.length === 0) return submitWith(undefined, began, step, options);
      return inputsOf(hashing).then((now) => submitWith(now, began, step, options));
    };
    const submitWith = (
      now: typeof taken,
      began: number,
      ...[step, options]: Parameters<Process["submit"]>
    ): ReturnType<FilmProcess["submit"]> => {
      const submitNow = () => withInputs(now, () => process.submit(step, options));
      const stage = parsed.stages.find((s) => s.id === step);
      if (process.mode === "lab" || !stage || !hashed(stage)) return submitNow();
      const judge = (misses: Miss[]) => {
        found = sentBack(stage) === began ? misses : [{ message: SENT_BACK }];
        return submitNow();
      };
      // What an output lacks is said at once, and nothing is hashed for it.
      const lacking = judgesMade(stage) ? checkOutputs(dir, stage) : [];
      if (lacking.length > 0) return judge(lacking);
      return judgesStills(stage)
        ? withStillMisses(journal, film, judge, onStillRead)
        : withMadeMisses(journal, film, stage, judge, onStillRead);
    };
    /**
     * An approval records the hashes of its inputs. One of a gate that shows videos is also judged
     * as their submit was, and recorded with nothing between the last look and the journal. Asking
     * for changes needs neither.
     */
    const decide: FilmProcess["decide"] = (id, verdict, note, pick) => {
      const record = (now?: typeof taken) =>
        withInputs(now, () => process.decide(id, verdict, note, pick));
      const gate = journal.gates(slug).find((g) => g.gate_id === id);
      const stage = parsed.stages.find((s) => s.id === gate?.stage);
      if (verdict !== "approve" || gate?.status !== "pending" || !stage) return record();
      // The round the owner answers: how often it was sent back, and what was submitted.
      const round = () =>
        JSON.stringify([
          journal.decisions(slug).filter((d) => d.gate_id === id).length,
          journal.submissions(slug).findLast((s) => s.stage.id === stage.id)?.seq,
        ]);
      const began = round();
      const moved = (what: string) => {
        if (round() === began) return;
        const message = `${id} changed while ${what}: look again, then decide`;
        throw new RefusalError({ error: "out_of_order", message });
      };
      return inputsOf([stage, ...recorded()]).then((now) => {
        // Decided meanwhile: the journal refuses the second decision in its own words.
        if (journal.gates(slug).find((g) => g.gate_id === id)?.status !== "pending") {
          return record();
        }
        moved("its files were read");
        // Said before the videos are judged: this asks for the step again, so it may render.
        withInputs(now, () => process.askAgainIfChanged(id));
        if (process.mode === "lab" || !showsVideo(stage)) return record(now);
        return withMadeMisses(
          journal,
          film,
          stage,
          (misses) => {
            moved("its videos were checked");
            if (misses.length > 0) {
              const message =
                `${id} cannot be approved: ${misses.map((m) => m.message).join("; ")}. ` +
                "No render, mix or assemble runs while the gate waits: put the file back, or ask " +
                "for changes, and the agent then runs that and submits again";
              throw new RefusalError({ error: "validation", message });
            }
            return record(now);
          },
          onStillRead,
        );
      });
    };
    // The gate's page lists by the same record the submit judges by; a lab film's is not judged.
    keepRecord(dir, () => (process.mode === "lab" ? undefined : madeRecord(journal, slug)));
    const film: Film = { slug, dir, definition: parsed, process: { ...process, submit, decide } };
    byDir.set(dir, film);
    bySlug.set(slug, film);
    slugs.delete(dir);
    return film;
  };

  return {
    byDir: (path) => {
      if (!isAbsolute(path)) throw notFound(`film ${JSON.stringify(path)} is not an absolute path`);
      const real = realpathOf(path);
      if (!real) throw notFound(`no film folder at ${JSON.stringify(path)}`);
      const known = byDir.get(real);
      if (known) return known;
      const entry = readRegistry(registry).find((e) => realpathOf(e.dir) === real);
      if (!entry) throw notFound(`film ${JSON.stringify(path)} is not registered`);
      return load(real, entry.definition);
    },
    byGate: (gateId) => {
      const slug = splitGateId(gateId)?.film;
      if (!slug) throw notFound(`gate id ${JSON.stringify(gateId)} names no film`);
      const known = bySlug.get(slug);
      if (known) return known;
      for (const entry of readRegistry(registry)) {
        const real = realpathOf(entry.dir);
        if (!real || byDir.has(real)) continue;
        try {
          load(real, entry.definition);
        } catch (e) {
          const line = said(`film ${real} did not load: ${e instanceof Error ? e.message : e}`);
          if (told.get(real) !== line) log(line);
          told.set(real, line);
        }
      }
      const film = bySlug.get(slug);
      if (!film) throw notFound(`no registered film has the id ${slug}`);
      return film;
    },
  };
}

function realpathOf(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/**
 * Which file `path` leads to and as it is now: where it is, its inode, size and times. The change
 * time moves with its permissions and hard links too. Undefined when there is nothing to stamp.
 */
function stampOf(path: string): string | undefined {
  try {
    const real = realpathSync.native(path);
    const s = statSync(real, { bigint: true });
    return [real, s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join("\0");
  } catch {
    return undefined;
  }
}

/**
 * The registry's entries; a missing file is an empty registry. A symlink that leads nowhere is
 * refused, as the import's reader refuses it (client/registry.ts), since the registry it named
 * may only have moved.
 */
function readRegistry(path: string): { dir: string; definition: unknown }[] {
  const bad = (why: string) =>
    new RefusalError({ error: "validation", message: `the film registry ${path} ${why}` });
  if (!existsSync(path)) {
    if (isSymlink(path)) throw bad("is a symlink that leads nowhere");
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw bad("is not JSON");
  }
  const films = (raw as { films?: unknown } | null)?.films;
  if (!Array.isArray(films)) throw bad("has no films list");
  return films.map((entry: unknown, i) => {
    const dir = (entry as { dir?: unknown } | null)?.dir;
    if (typeof dir !== "string" || !isAbsolute(dir)) throw bad(`entry ${i} has no absolute dir`);
    return { dir, definition: (entry as { definition?: unknown }).definition };
  });
}

/**
 * The film's slug: its `film.json` `id`, the one source of truth for it. The room shows a refusal
 * from here to the owner, so it names the file and never a path.
 */
function readSlug(dir: string): string {
  const refuse = (message: string, Kind = RefusalError) =>
    new Kind({ error: "validation", message });
  let raw: unknown;
  try {
    raw = readFilmJson(dir, "film.json");
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    // Nothing to reach may be a permission, or a file not yet there.
    if (e.body.error === "not_found") {
      throw refuse(whyNotFound(dir, "film.json"), PassingRefusal);
    }
    throw refuse(
      withoutPath(e.message)
        .replace(/is not JSON$/, "is not JSON; fix its syntax")
        .replace(/cannot be read \(\w+\)$/, "$&; allow the engine to read it"),
      e instanceof PassingRefusal ? PassingRefusal : RefusalError,
    );
  }
  const id = Slug.safeParse((raw as { id?: unknown } | null)?.id);
  if (id.success) return id.data;
  throw refuse('film.json has no id the engine takes; give it one, such as "my-film"');
}
