/**
 * The films the engine serves, resolved from the registry (`films.json`, see client/registry.ts).
 * A request's `film` is an unconfined string by design (T3 verify N6): it must be an absolute path
 * whose real path is a registered folder, or it is `not_found` before process or the journal see
 * it. Each film gets exactly one process (and so one gates instance), because gate waits are woken
 * in memory by that instance's writes.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import {
  type FilmLock,
  inSteps,
  type Miss,
  ProcessDefinition,
  Slug,
  type Stage,
  type Submission,
} from "@framevise/spec";
import { isSymlink, printable, said } from "../client/registry.ts";
import { briefFor } from "../film/briefs/index.ts";
import {
  approvedLocks,
  differences,
  GREY_GATE,
  greyStep,
  hashedFiles,
  lockOf,
  pageLines,
} from "../film/lock.ts";
import { madeRecord } from "../film/made.ts";
import { type Digests, Moved } from "../film/picture.ts";
import {
  keepPolish,
  polishedScenes,
  polishes,
  polishMisses,
  roundFault,
  roundInputs,
} from "../film/polish.ts";
import { PassingRefusal, readFilmJson, whyNotFound, withoutPath } from "../film/read.ts";
import { currentDefinition } from "../film/stages.ts";
import { openGates, splitGateId } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { approvalInputs } from "../process/hashes.ts";
import { openProcess, type Process, parseRecord, RefusalError } from "../process/index.ts";
import { approvalsOf, type Inputs, picksItsLook, recordedInputs } from "../process/inputs.ts";
import { checkOutputs } from "../process/outputs.ts";
import { openStepsFilm, type Said, type StepsFilm } from "../steps/film.ts";
import type { PictureOf } from "../steps/preview.ts";
import type { Suggests } from "../steps/suggest.ts";
import { cueMisses } from "./cues.ts";
import { needsEvidence, withEvidence } from "./process.ts";
import { keepRecord } from "./room/submission.ts";
import { cures, judgesMade, neededVideos, showsVideo, withMadeMisses } from "./submitted.ts";
import { withStillMisses } from "./work.ts";

export interface Film {
  /** The film's slug, from its `film.json` `id`. */
  slug: string;
  /** The film folder's real path. */
  dir: string;
  definition: ProcessDefinition;
  process: FilmProcess;
  /** The door of a new film, which goes through the six steps; an earlier film has none. */
  steps?: StepsFilm;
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

/** A new film's stills are the engine's own renders; an imported film brought its own. */
const judgesStills = (stage: Stage) => stage.expects.includes("styleframes/");
/** The steps whose submit waits for files to be hashed. */
const hashed = (stage: Stage) => judgesStills(stage) || judgesMade(stage) || needsEvidence(stage);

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
  /** Reads the picture that a page shows of itself. */
  pictureOf?: PictureOf | undefined;
  /** What the user wrote in the conversations that lead a new film; nothing without a host. */
  heard?: (film: string) => Said[];
  /** What is missing on this computer, and what the Director suggested. */
  suggests?: Suggests | undefined;
}

export function openFilms(options: FilmsOptions): Films {
  const { journal, registry, onProjectionError, log, onStillRead, heard, pictureOf, suggests } =
    options;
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
    if (inSteps(parsed.stages.map((s) => s.id))) {
      const opened = openStepsFilm({
        journal,
        slug,
        dir,
        definition: parsed,
        onProjectionError,
        heard: () => heard?.(slug) ?? [],
        pictureOf,
        suggests,
      });
      const film: Film = { slug, dir, definition: parsed, ...opened };
      byDir.set(dir, film);
      bySlug.set(slug, film);
      slugs.delete(dir);
      return film;
    }
    /** What the hashed files' check found, for the submit it is made in; read nowhere else. */
    const unchecked = [{ message: "the step's files were not checked; submit again" }];
    let found: Miss[] = unchecked;
    /** Each approval's inputs as hashed for the call being made; read nowhere else. */
    let taken: ReadonlyMap<string, Inputs> | undefined;
    /** The hashes of the lock's files, taken for the submit being made; read nowhere else. */
    let hashedNow: ReadonlyMap<string, string> = new Map();
    /** Kept while the engine runs, so a large source is hashed once until it is touched. */
    const digests: Digests = new Map();
    const grey = greyStep(parsed.stages);
    /** Whether the film is polished in rounds; one made in an earlier order is not. */
    const inRounds = parsed.mode !== "lab" && picksItsLook(parsed.stages);
    const polished = (step: string) => inRounds && polishes(step);
    const process = openProcess({
      journal,
      film: slug,
      dir,
      definition,
      onProjectionError,
      checkOutputs: (stage) => {
        const output = checkOutputs(dir, stage);
        const locked = lockCheck(stage);
        // What moved is said alone of the two: putting it back settles the times and videos too.
        if (locked.moved) return [...output, ...locked.moved];
        const misses = [...output, ...cueMisses(dir, stage)];
        if (misses.length === 0 && locked.unread) return [locked.unread];
        const rounds = polished(stage.id) ? polishMisses(journal, film, stage.id) : [];
        // Every gap at once: the evidence missing says more than that `critique/` is not there.
        if (needsEvidence(stage) && found.length > 0) {
          return [...misses.filter((m) => m.path !== "critique/"), ...found, ...rounds];
        }
        return [...(misses.length > 0 || !hashed(stage) ? misses : found), ...rounds];
      },
      briefFor,
      inputsNow: (stage) => taken?.get(stage),
    });
    /**
     * Holds the step being submitted to the film as the owner last approved it, and keeps on the
     * submission the fingerprint its approval will make the next one.
     */
    const lockCheck = (stage: Submission): { moved?: Miss[]; unread?: Miss } => {
      const isGrey = stage.id === grey?.id;
      const approved = isGrey ? undefined : approvedLocks(journal, slug);
      if (!grey || (!isGrey && !approved)) return {};
      let now: FilmLock;
      try {
        now = lockOf({ dir }, hashedNow);
      } catch (e) {
        return { unread: unreadable(e, stage.id) };
      }
      if (approved) {
        const polishing = stage.id === "beat" || stage.id === "film" ? stage.id : undefined;
        const open = polishing && polishedScenes(dir, polishing);
        const lines = differences(approved.latest, now, open);
        if (lines.length > 0 && !(stage.gate && approved.noted(stage.gate))) {
          const every = new Set(now.scenes.map((s) => s.id));
          // What a round would let through, were its scene named in one.
          const some = differences(approved.latest, now, every).length < lines.length;
          const named = some ? polishing : undefined;
          // A round that names the scene and cannot be used is what to mend, so it is told first.
          const faults = named ? roundFault(dir, named) : [];
          const waits = some && stage.id === "build";
          return { moved: [...faults, movedMiss(lines, grey.id, waits ? "build" : named)] };
        }
        const since = pageLines(approved.grey, now);
        if (since.length > 0) now = { ...now, since };
      }
      if (stage.gate) stage.lock = now;
      return {};
    };
    /**
     * The grey step named again while the film differs from what was approved: that approval is
     * opened, so that the step can be submitted and the owner sees a new grey film. Named with
     * nothing moved, it costs no approval. No wait is held on a decided gate, so writing it from
     * another gates instance wakes nothing that had to be woken.
     */
    const reopenGrey = (step: string) => {
      if (process.mode === "lab" || step !== grey?.id) return;
      const approved = approvedLocks(journal, slug);
      if (!approved) return;
      let lines: string[];
      try {
        lines = differences(approved.latest, lockOf({ dir }, hashedNow));
      } catch (e) {
        unreadable(e, step);
        return;
      }
      if (lines.length === 0) return;
      const gate_id = `${slug}.${GREY_GATE}`;
      const gates = openGates(journal, slug, dir, onProjectionError);
      const reason = `the film moved since the animatic: ${listedMoves(lines)}`;
      journal.transaction(() => {
        journal.appendApproval(slug, { gate_id, what: "reopened", reason, resend: true });
        gates.append({ gate_id, stage: step, status: "pending" });
      });
      gates.changed([gate_id]);
    };
    /** The inputs of the approvals of `stages`, hashed now, for a call that names `step`. */
    const inputsOf = async (stages: readonly Stage[], step: string) => {
      const now = new Map<string, Inputs>();
      for (const { id } of stages) {
        const inputs = await approvalInputs(journal, film, parsed.stages, id, digests);
        if (polished(id)) Object.assign(inputs, roundInputs(dir, id));
        if (polished(id) && id === "beat" && step !== id) keepMotionTest(inputs);
        now.set(id, inputs);
      }
      return now;
    };
    /**
     * Polishing the hardest scene in the finished film does not undo the motion test: of a scene
     * that a round of the film names, its own videos count as they were approved there. The film's
     * gate shows them as they are now.
     */
    const keepMotionTest = (inputs: Inputs) => {
      const recorded = recordedInputs(journal, slug, `${slug}.beat`);
      const scenes = polishedScenes(dir, "film");
      if (!recorded || scenes.size === 0) return;
      for (const [name, hash] of Object.entries(recorded)) {
        const scene = /\/renders\/(\S+)-\d+x\d+\.mp4$/.exec(name);
        if (scenes.has(scene?.[1] ?? "")) inputs[name] = hash;
      }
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
    /** Whether a submit of `step` takes the film's fingerprint. */
    const locks = (step: string) =>
      process.mode !== "lab" &&
      grey !== undefined &&
      (step === grey.id || approvedLocks(journal, slug) !== undefined);
    /** The lock's files hashed before the submit, so that a large one does not hold the engine. */
    const hashLock = async () => {
      try {
        return await hashedFiles({ dir }, digests);
      } catch (e) {
        // The submit reads the film again and says what is wrong with it.
        unreadable(e, "");
        return new Map<string, string>();
      }
    };
    const submit: FilmProcess["submit"] = (step, options) => {
      const stage = parsed.stages.find((s) => s.id === step);
      // A gated step records what it was submitted with; earlier approvals are compared too.
      const approved = process.mode === "lab" ? [] : recorded();
      const hashing = [...new Set([...(stage?.gate ? [stage] : []), ...approved])];
      const began = stage ? sentBack(stage) : 0;
      const locked = stage !== undefined && locks(step);
      const none = new Map<string, string>();
      if (hashing.length === 0 && !locked) {
        return submitWith(undefined, none, began, step, options);
      }
      return inputsOf(hashing, step).then(async (now) => {
        const files = locked ? await hashLock() : none;
        return submitWith(now, files, began, step, options);
      });
    };
    const submitWith = (
      now: typeof taken,
      files: typeof hashedNow,
      began: number,
      ...[step, options]: Parameters<Process["submit"]>
    ): ReturnType<FilmProcess["submit"]> => {
      const submitNow = () => {
        hashedNow = files;
        try {
          reopenGrey(step);
          const answer = withInputs(now, () => process.submit(step, options));
          if (answer.ok && inRounds) keepPolish(journal, film, step);
          return answer;
        } finally {
          hashedNow = new Map();
        }
      };
      const stage = parsed.stages.find((s) => s.id === step);
      if (process.mode === "lab" || !stage || !hashed(stage)) return submitNow();
      const judge = (misses: Miss[]) => {
        found = sentBack(stage) === began ? misses : [{ message: SENT_BACK }];
        return submitNow();
      };
      // What an output lacks is said at once, and nothing is hashed for it.
      const lacking = judgesMade(stage) ? checkOutputs(dir, stage) : [];
      if (lacking.length > 0) return judge(lacking);
      if (needsEvidence(stage)) {
        return withEvidence(journal, film, stage, digests, ({ misses, remarks }) => {
          const answer = judge(misses);
          if (!answer.ok || remarks.length === 0) return answer;
          return { ...answer, notes: [...(answer.notes ?? []), ...remarks] };
        });
      }
      return judgesStills(stage)
        ? withStillMisses(journal, film, judge, onStillRead)
        : withMadeMisses(journal, film, stage, judge, onStillRead);
    };
    /** `stage` as it was submitted, with the options it offers, which its outputs are held to. */
    const sent = (stage: Stage): Submission =>
      journal.submissions(slug).findLast((s) => s.stage.id === stage.id)?.stage ?? stage;
    /** The files the submit behind a gate was made from that are no longer there at all. */
    const gone = (gateId: string, now: Inputs | undefined) => {
      const submitted = approvalsOf(journal, slug, gateId).submitted?.inputs ?? {};
      return Object.keys(submitted).filter(
        (name) => now?.[name] === undefined && !NO_PATH.test(name) && !existsSync(join(dir, name)),
      );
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
      const unread = (e: unknown): never => {
        if (!(e instanceof Moved)) throw e;
        const message = `${id} cannot be approved yet: the film kept changing while it was read; press approve again once nothing writes to it`;
        throw new RefusalError({ error: "validation", message });
      };
      return inputsOf([stage, ...recorded()], stage.id).then((now) => {
        // Decided meanwhile: the journal refuses the second decision in its own words.
        if (journal.gates(slug).find((g) => g.gate_id === id)?.status !== "pending") {
          return record();
        }
        moved("its files were read");
        // A submit of a film that lacks a file is refused, so the step is not asked again for it.
        const missing = process.awaitsSubmission(id) ? [] : gone(id, now.get(stage.id));
        // Without an optional file, a sketch say, a submit is taken: then the step is asked again.
        let needed: string[] = [];
        if (missing.length > 0 && checkOutputs(dir, sent(stage)).length > 0) needed = missing;
        else if (missing.length > 0 && showsVideo(stage)) {
          needed = neededVideos(dir, stage, missing);
        }
        if (needed.length > 0) {
          const [is, them] = needed.length > 1 ? ["are", "them"] : ["is", "it"];
          const message = `${id} cannot be approved: ${needed.map(printable).join(" and ")} ${is} missing: put ${them} back and press approve again, or ask for changes`;
          throw new RefusalError({ error: "validation", message });
        }
        // This asks for the step again, so it may render, and says what changed.
        const askAgain = () => withInputs(now, () => process.askAgainIfChanged(id));
        if (process.mode === "lab" || !showsVideo(stage)) {
          askAgain();
          return record(now);
        }
        // A step asked again may be submitted, so its sentences may say so.
        const asked = process.awaitsSubmission(id);
        return withMadeMisses(
          journal,
          film,
          stage,
          (misses) => {
            moved("its videos were checked");
            // What only has to be undone, a file saved beside a scene or a lock, is named and the
            // step is not asked again: that may be all that is needed.
            const onlyUndo = misses.length > 0 && misses.every((m) => cures.get(m) === "undo");
            if (!onlyUndo) askAgain();
            if (misses.length === 0) return record(now);
            // One that only waits for the writing to end says that itself, and nothing more.
            const moving = misses.some((m) => cures.get(m) === "wait");
            // Only what a person can do while the gate waits, for what was found.
            const inFolder = misses.every((m) =>
              ["undo", "in the folder"].includes(cures.get(m) ?? ""),
            );
            const back = misses.some((m) => cures.get(m) === "put back");
            let after = inFolder
              ? "Then press approve again, or ask for changes, and the agent does the rest"
              : "No render, mix or assemble runs while the gate waits: " +
                `${back ? "put the file back, or " : ""}ask for changes, and the agent then runs ` +
                "that and submits again";
            if (asked) after = `The step is asked again: then run framevise submit ${stage.id}`;
            const why = misses.map((m) => m.message).join("; ");
            const told = moving || (asked && why.includes("framevise submit"));
            const message = `${id} cannot be approved: ${why}${told ? "" : `. ${after}`}`;
            throw new RefusalError({ error: "validation", message });
          },
          onStillRead,
          !asked,
        );
      }, unread);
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
      if (!entry) {
        const where = JSON.stringify(path);
        throw notFound(
          `film ${where} is not registered: framevise does not add a folder that was copied or ` +
            "moved here. Put it back where it was made, or make a new film with framevise new " +
            "and copy your scenes and research into that folder",
        );
      }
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

/** The names among an approval's inputs that are not paths of the film (`process/hashes.ts`). */
const NO_PATH = /^(?:the |what was told |film\.json |beat \S+ as drawn in )/;

/** The most differences one sentence names. */
const MOVES_NAMED = 10;

function listedMoves(lines: readonly string[]): string {
  const more = lines.length - MOVES_NAMED;
  const named = lines.slice(0, MOVES_NAMED).join("; ");
  return more > 0 ? `${named}; and ${more} more` : named;
}

/**
 * The refusal of a submit whose film no longer moves as the one the owner approved. `polishing` is
 * the step whose rounds would let some of it through, or the build, which has none: the film's will.
 */
const movedMiss = (
  lines: readonly string[],
  greyStep: string,
  polishing: "beat" | "build" | "film" | undefined,
): Miss => ({
  message:
    `moved since the animatic: ${listedMoves(lines)}. Put it back, or run framevise submit ` +
    `${greyStep} for a new animatic, which the owner approves again. ` +
    (polishing === "build"
      ? "Movement alone can wait for the film step, where a polish round may name the scene. "
      : "") +
    (polishing && polishing !== "build"
      ? "Movement alone may change in a scene that a polish round names: if a viewer found it " +
        `weak, name it in "weakest" of a round in critique/rounds/${polishing}/. `
      : "") +
    "Files and times are compared, not the picture",
});

/** Why the film could not be compared, as a miss; anything but its files' fault is thrown. */
function unreadable(e: unknown, step: string): Miss {
  if (!(e instanceof RefusalError) && typeof (e as { code?: unknown }).code !== "string") throw e;
  // Nothing of the film is wrong, so there is nothing to fix.
  if (e instanceof Moved) {
    const wait = "the film kept changing while it was read; once nothing writes to it";
    return { message: `${wait}, run framevise submit ${step}` };
  }
  const own = e instanceof RefusalError ? e.body.misses : undefined;
  const why = own?.map((m) => m.message).join("; ") ?? (e as Error).message;
  return { message: `${why}; fix it, then run framevise submit ${step}` };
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
