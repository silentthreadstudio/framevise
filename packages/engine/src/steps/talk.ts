/**
 * The talk between the user and the team of a new film: his messages, what the Director answers, and
 * the ideas that come with an answer, which stay as versions of a place. All of it is read from the
 * journal: a message is a note with the id of the Send it came with, an answer a row of its own.
 * Nothing here is a decision, and nothing here is read where a yes is looked for.
 */
import { randomBytes } from "node:crypto";
import {
  type CameAt,
  type Idea,
  type Note,
  type NoteAt,
  type RoomPair,
  type RoomPlace,
  type RoomSpot,
  type RoomTalk,
  type Shown,
  STEP_IDS,
  type StepId,
  type Submission,
  TALK_MAX,
  type TakenParts,
  type TeamAnswer,
  type TeamAnswerRequest,
} from "@framevise/spec";
import type { Gates } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/refusal.ts";
import { isComment } from "./came.ts";
import { oneLine, readIdeas } from "./sheet.ts";
import { copyIdeas } from "./shown.ts";

const DIRECTOR = "fv-director";

/** An idea with where it was sent, and the file it is a copy of. */
export interface Version {
  idea: Idea;
  step: StepId;
  round?: number | undefined;
  /** The team's own file. */
  of: string;
}

export interface Talk {
  /** His messages that wait for an answer or for what comes of them, oldest first. */
  open(): Note[];
  /** Those of them that the Director has said nothing to yet. */
  silent(): Note[];
  /** Keeps what the Director says; the same thing said twice is there once. */
  answer(request: Omit<TeamAnswerRequest, "film">): Promise<TeamAnswer>;
  version(id: string): Version | undefined;
  /** Of the takes that `step` showed: the id of the one he took last by then. */
  taken(step: string, shown: Shown): TakenParts | undefined;
  /** For the app: the talk in its order, the places with versions, and before and after. */
  read(): { talk: RoomTalk[]; places: RoomPlace[]; pairs: RoomPair[] };
}

export interface TalkOptions {
  journal: Journal;
  slug: string;
  dir: string;
  gates: Pick<Gates, "putNote">;
  /** Each round of a step as it was shown last. */
  rounds(step: StepId): { seq: number; stage: Submission }[];
  /** The step that is open now; undefined of a finished film. */
  step(): StepId | undefined;
  /** Whether the Director showed that round himself. */
  own(stage: Submission): boolean;
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

export function openTalk({ journal, slug, dir, gates, rounds, step, own }: TalkOptions): Talk {
  const rows = () =>
    journal.host(slug).flatMap(({ seq, row }) => (row.what === "answer" ? [{ seq, ...row }] : []));
  const shownIn = (id: StepId, round: number | undefined): Shown | undefined =>
    rounds(id).find(({ stage }) => stage.shown?.round === round)?.stage.shown;

  const open = () =>
    journal.notes(slug).filter((n) => n.message && isComment(n) && n.state === "open");
  const silent = () => {
    const answered = new Set(rows().map(({ answer }) => answer.note));
    return open().filter(({ id }) => !answered.has(id));
  };

  const version: Talk["version"] = (id) => {
    for (const { answer, files = {} } of rows()) {
      const idea = answer.ideas?.find((one) => one.id === id);
      if (idea) return { idea, step: answer.step, round: answer.round, of: files[id] ?? idea.file };
    }
    return undefined;
  };

  /** The note that `id` names, which the Director may answer. */
  const answerable = (id: string): Note => {
    const note = journal.notes(slug).find((n) => n.id === id);
    if (!note) {
      const ids = open().map((n) => n.id);
      throw refuse(
        `No comment of the user has the id "${id}". ${
          ids.length > 0
            ? `These wait for an answer: ${ids.join(", ")}.`
            : 'None waits for an answer. To say something of your own, leave the id out: framevise answer "<your words>"'
        }`,
      );
    }
    if (note.state === "closed") throw refuse(`The user took back the comment ${id}.`);
    if (note.where.at?.mark) throw refuse(`${id} is only a press, and needs no answer.`);
    return note;
  };

  /** Whether a change was promised for `note` that is not in yet: ideas or the next round end it. */
  const promised = (note: Note | undefined): boolean =>
    note?.state === "open" && rows().some(({ answer: a }) => a.note === note.id && a.now === true);

  const answer: Talk["answer"] = async ({ note: to, words: said, ideas: path, now: begins }) => {
    const words = said.trim();
    if (!/\S/.test(words)) throw refuse("The words are missing.");
    if (words.length > TALK_MAX) {
      throw refuse(
        `An answer has at most ${TALK_MAX} letters, and this has ${words.length}. Say only what the user needs.`,
      );
    }
    if (path !== undefined && begins) {
      throw refuse(
        "Either --ideas or --now: ideas wait until the user takes one, and with --now it is being changed already.",
      );
    }
    if (begins && to === undefined) {
      throw refuse(
        '--now needs the comment that is being changed: framevise answer <its id> "<your words>" --now',
      );
    }
    const note = to === undefined ? undefined : answerable(to);
    // Words after a promise are news of it: the team works on.
    const now = begins ?? (path === undefined && promised(note) ? true : undefined);
    const on = note?.where.at?.step ?? step();
    if (!on) throw refuse("The film has its yes, so there is nothing to ask in the app any more.");
    const round = rounds(on).at(-1)?.stage.shown?.round;
    const written = path === undefined ? undefined : readIdeas(dir, path);
    const titles = (list: readonly { title: string }[] = []) => list.map((i) => i.title).join("\n");
    const same = () =>
      rows().find(
        ({ answer: a }) =>
          a.note === note?.id &&
          a.words === words &&
          a.now === now &&
          a.round === round &&
          titles(a.ideas) === titles(written),
      )?.answer;
    const before = same();
    if (before) return before;

    const id = `a-${randomBytes(4).toString("hex")}`;
    const ideas = written && (await copyIdeas(dir, on, id, written));
    const at = new Date().toISOString();
    const kept: TeamAnswer = {
      ...{ id, step: on, at, by: DIRECTOR, words },
      ...(note ? { note: note.id } : {}),
      ...(round === undefined ? {} : { round }),
      ...(ideas ? { ideas } : {}),
      ...(now ? { now } : {}),
    };
    const files = Object.fromEntries((written ?? []).map((one) => [`${id}-${one.id}`, one.file]));
    // He may have taken it back while the ideas were copied.
    const latest = note && answerable(note.id);
    journal.appendHost(slug, {
      ...{ session: "", what: "answer", answer: kept },
      ...(written ? { files } : {}),
    });
    if (latest) {
      const read = latest.read ?? at;
      gates.putNote(
        now
          ? { ...latest, state: "open", read }
          : { ...latest, state: "ready", read, reply: oneLine(words) },
      );
    }
    return kept;
  };

  /** The seconds of the film that `note` is on; none where it is on no second. */
  const stretchOf = (note: Note | undefined): [number, number] | undefined => {
    if (!note) return undefined;
    const { time, range, at } = note.where;
    if (range) return range;
    if (time !== undefined) return [time, time];
    const moments = at?.moment && shownIn(at.step, at.round)?.sheet.moments;
    if (!moments || !at?.moment) return undefined;
    const from = moments.slice(0, at.moment - 1).reduce((sum, { seconds }) => sum + seconds, 0);
    return [from, from + (moments[at.moment - 1]?.seconds ?? 0)];
  };

  const places = (notes: ReadonlyMap<string, Note>): RoomPlace[] => {
    const all: RoomPlace[] = [];
    for (const { answer: said } of rows()) {
      const note = said.note === undefined ? undefined : notes.get(said.note);
      // More of them asked for on one of them are of the same place.
      const same =
        note?.where.at?.idea &&
        all.find(({ versions }) => versions.some(({ id }) => id === note.where.at?.idea));
      for (const idea of said.ideas ?? []) {
        const own: [number, number] | undefined =
          idea.from === undefined || idea.to === undefined ? stretchOf(note) : [idea.from, idea.to];
        const id = note?.where.at?.answer;
        const there =
          same || all.find((p) => p.step === said.step && p.answer === id && isSame(p, own));
        if (there) {
          there.versions.push(idea);
          continue;
        }
        all.push({
          step: said.step,
          ...(id ? { answer: id } : {}),
          ...(own ? { from: own[0], to: own[1] } : {}),
          versions: [idea],
        });
      }
    }
    for (const { state, where } of notes.values()) {
      const { idea, use } = where.at ?? {};
      if (!idea || !use || state === "closed") continue;
      const place = all.find(({ versions }) => versions.some(({ id }) => id === idea));
      if (place) place.taken = idea;
    }
    const nth = (id: StepId) => STEP_IDS.indexOf(id);
    return all.sort((a, b) => nth(a.step) - nth(b.step) || (a.from ?? -1) - (b.from ?? -1));
  };

  /** What `at` names in a round, and the second; none where its file was not shown. */
  const spot = (
    id: StepId,
    shown: Shown | undefined,
    at: CameAt | NoteAt | undefined,
    time: number | undefined,
  ): RoomSpot | undefined => {
    if (!shown) return undefined;
    const { answers = [], pictures = [], moments = [], file } = shown.sheet;
    const answer =
      answers.find((a) => a.id === at?.answer) ?? (answers.length === 1 ? answers[0] : undefined);
    const path =
      (at?.moment && moments[at.moment - 1]?.file) ||
      (at?.picture && pictures[at.picture - 1]?.file) ||
      answer?.file ||
      file;
    if (!path || !shown.media.some((m) => m.path === path)) return undefined;
    return { step: id, round: shown.round, path, ...(time === undefined ? {} : { time }) };
  };

  const taken: Talk["taken"] = (id, { round, sheet: { takes = [] } }) => {
    if (takes.length === 0) return undefined;
    const all: TakenParts = {};
    for (const { state, where } of journal.notes(slug)) {
      const { at } = where;
      if (!at?.take || at.use !== true || state === "closed") continue;
      if (at.step !== id || (at.round ?? 1) > round) continue;
      const his = shownIn(at.step, at.round)?.sheet.takes?.find((t) => t.id === at.take);
      if (!his) continue;
      // The same id may stand for another take in a later round.
      const here = takes.find((t) => t.id === his.id && t.title === his.title);
      if (here) all[here.part] = here.id;
      else delete all[his.part];
    }
    return Object.keys(all).length > 0 ? all : undefined;
  };

  const pairs = (notes: ReadonlyMap<string, Note>): RoomPair[] =>
    STEP_IDS.flatMap((id) =>
      rounds(id).flatMap(({ stage: { shown } }) =>
        (shown?.sheet.came ?? []).flatMap(({ note: of, done, at }): RoomPair[] => {
          const { where } = notes.get(of) ?? {};
          if (!done || !where?.at) return [];
          const { step: on, round } = where.at;
          const taken = where.at.idea === undefined ? undefined : version(where.at.idea);
          const second = where.time ?? where.range?.[0] ?? taken?.idea.from;
          const before = spot(on, shownIn(on, round), where.at, second);
          const there = on === id ? { ...where.at, ...at } : at;
          const after = spot(id, shown, there, at?.time ?? (on === id ? second : undefined));
          return before && after ? [{ note: of, before, after }] : [];
        }),
      ),
    );

  const talk = (): RoomTalk[] => {
    const all: { seq: number; entry: RoomTalk }[] = rows().map(({ seq, answer: said }) => ({
      ...{ seq, entry: { what: "answer", answer: said } },
    }));
    const seen = new Set<string>();
    const first = new Map<string, number>();
    for (const { seq, stage } of journal.submissions(slug)) {
      const key = `${stage.id} ${stage.shown?.round}`;
      if (!first.has(key)) first.set(key, seq);
    }
    for (const id of STEP_IDS) {
      for (const { seq, stage } of rounds(id)) {
        if (!stage.shown || !own(stage)) continue;
        const { round, at, sheet } = stage.shown;
        const { say, weak, ask } = sheet;
        all.push({
          // Where it was filled in since, it was still said when it was first shown.
          seq: first.get(`${id} ${round}`) ?? seq,
          entry: {
            ...{ what: "shown", step: id, round, say },
            ...(at ? { at } : {}),
            ...(weak ? { weak } : {}),
            ...(ask ? { ask } : {}),
          },
        });
      }
    }
    const his = new Set(
      journal
        .notes(slug)
        .filter(isComment)
        .map((n) => n.id),
    );
    for (const { seq, note } of journal.noteRows(slug)) {
      if (seen.has(note.id) || !his.has(note.id)) continue;
      seen.add(note.id);
      all.push({ seq, entry: { what: "note", note: note.id } });
    }
    return all.sort((a, b) => a.seq - b.seq).map(({ entry }) => entry);
  };

  const read: Talk["read"] = () => {
    const notes = new Map(journal.notes(slug).map((n) => [n.id, n]));
    return { talk: talk(), places: places(notes), pairs: pairs(notes) };
  };

  return { open, silent, answer, version, taken, read };
}

/** Whether `own` is the stretch of `place`: the middle of one of them lies in the other. */
function isSame({ from, to }: RoomPlace, own: [number, number] | undefined): boolean {
  if (from === undefined || to === undefined || !own) return from === undefined && !own;
  const holds = ([a, b]: readonly [number, number], c: number, d: number) =>
    (c + d) / 2 >= a && (c + d) / 2 <= b;
  return holds([from, to], ...own) || holds(own, from, to);
}
