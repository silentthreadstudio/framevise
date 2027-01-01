/**
 * The six steps of a new film and the one sheet that each of them shows the user. The Director
 * writes `show/<step>.json`, `framevise show` checks it and copies what it names, and the app reads
 * that copy.
 */
import { z } from "zod";
import { FilePath, FormatId, Slug, TextLine, VISIBLE } from "../film/common.ts";
import { FilmSize } from "./size.ts";

export const StepId = z.enum(["intent", "explore", "plan", "looks", "moment", "cut"]);
export type StepId = z.infer<typeof StepId>;

/** The steps in order: the first runs first. */
export const STEP_IDS = StepId.options;

/** What the user reads in place of an id, in the app and from the Director. */
export const STEP_NAMES: Record<StepId, string> = {
  intent: "Intent",
  explore: "Explore",
  plan: "Film Plan",
  looks: "Look",
  moment: "Big moment",
  cut: "Film",
};

/** Whether a film with these stages, in this order, goes through the six steps. */
export const inSteps = (stages: readonly string[]): boolean => stages.join() === STEP_IDS.join();

/** Words over several lines with something on them to read. */
const Words = z.string().max(8_000).regex(VISIBLE, "must have a visible character");

/** A colour as a page writes it: #1f35f2. */
const Colour = z.string().regex(/^#[0-9a-f]{6}$/i, "must be a colour such as #1f35f2");

/** The longest doubt under an answer. */
export const WEAK_MAX = 60;

/** One of the answers the user picks from. */
export const SheetAnswer = z.strictObject({
  id: Slug,
  title: TextLine,
  /** One sentence. Only an answer to Intent's question goes without. */
  line: TextLine.optional(),
  /** Its picture or clip. */
  file: FilePath.optional(),
  /**
   * The one the Director would take. On Intent's question it is chosen until he takes another;
   * elsewhere it only says so.
   */
  suggested: z.literal(true).optional(),
  /** Look: its colours, the most used first, and a picture of its letters. */
  colours: z.array(Colour).min(2).max(8).optional(),
  letters: FilePath.optional(),
  /** Of a direction, a look or a big moment: what the Director doubts about this one. */
  weak: TextLine.max(WEAK_MAX, `is one short line, at most ${WEAK_MAX} letters`).optional(),
  /** Of a direction: the finds it came from, by their ids. */
  from: z.array(Slug).min(1).max(4).optional(),
  /** Of a direction: what the film is called when this one is taken, where it brings a name. */
  name: TextLine.max(60).optional(),
});
export type SheetAnswer = z.infer<typeof SheetAnswer>;

/** One thing found outside: a song, a font, a picture, a fact. */
export const SheetFound = z.strictObject({
  title: TextLine,
  line: TextLine,
  file: FilePath.optional(),
  /** The page it was found on. */
  source: z
    .string()
    .regex(/^https?:\/\/[^\s"<>\\]+$/, "must be the whole address of a page, https://…")
    .optional(),
  licence: TextLine.optional(),
});
export type SheetFound = z.infer<typeof SheetFound>;

/** A picture or a clip to look at beside the words: a sketch of the film, or something that inspires it. */
export const SheetPicture = z.strictObject({ title: TextLine.max(40), file: FilePath });
export type SheetPicture = z.infer<typeof SheetPicture>;

/** What a row is, or could be; `file` is what it sounds like. */
export const SheetValue = z.strictObject({
  value: TextLine.max(60),
  /** Of a song: what kind of song it is, in a few words. */
  line: TextLine.max(60).optional(),
  file: FilePath.optional(),
  /** Of the row that says how big the film is: the size this value stands for, in any language. */
  size: FilmSize.optional(),
});
export type SheetValue = z.infer<typeof SheetValue>;

/** The rows that the app draws a sign for. It offers other lengths and shapes by itself. */
export const RowKind = z.enum(["length", "shape", "voice", "sound", "language"]);
export type RowKind = z.infer<typeof RowKind>;

/** One thing the film is made with, which he can change with a press. */
export const SheetRow = SheetValue.extend({
  /** What it is about, where its name does not say so in English. */
  kind: RowKind.optional(),
  name: TextLine.max(40),
  /** What it could be instead. */
  others: z.array(SheetValue).min(1).max(3).optional(),
});
export type SheetRow = z.infer<typeof SheetRow>;

/** One thing the user asked for after the last round of the film, and what came of it. */
export const SheetAsked = z
  .strictObject({
    /** The second of the film it is about. */
    time: z.number().nonnegative().optional(),
    /** What he asked for, in a few words. */
    what: TextLine.max(120),
    done: z.boolean(),
    /** Why it was not done. */
    why: TextLine.max(200).optional(),
  })
  .refine(({ done, why }) => done || why !== undefined, {
    path: ["why"],
    message: "is missing: say why it was not done",
  });
export type SheetAsked = z.infer<typeof SheetAsked>;

/** Where the Director made of a comment what it came to: the place to look at. */
export const CameAt = z.strictObject({
  /** The id of an answer of this sheet. */
  answer: Slug.optional(),
  /** A moment of the film plan, a picture beside the words and a row, each from 1. */
  moment: z.int().positive().optional(),
  picture: z.int().positive().optional(),
  row: z.int().positive().optional(),
  /** A second of the film or clip. */
  time: z.number().nonnegative().optional(),
});
export type CameAt = z.infer<typeof CameAt>;

/** What became of one comment of the user. */
export const SheetCame = z
  .strictObject({
    /** The note's id. */
    note: Slug,
    done: z.boolean(),
    what: TextLine.max(200),
    /** Why it was not done. */
    why: TextLine.max(200).optional(),
    at: CameAt.optional(),
  })
  .refine(({ done, why }) => done || why !== undefined, {
    path: ["why"],
    message: "is missing: say why it was not done",
  });
export type SheetCame = z.infer<typeof SheetCame>;

/** One part of a film's sound. */
export const SoundPart = z.enum(["voice", "music", "effects"]);
export type SoundPart = z.infer<typeof SoundPart>;

/** The parts of the sound apart, each a file as long as the film. */
export const SheetSounds = z.strictObject({
  voice: FilePath.optional(),
  music: FilePath.optional(),
  effects: FilePath.optional(),
});
export type SheetSounds = z.infer<typeof SheetSounds>;

export const MOMENTS_MAX = 20;

const Second = z.number().nonnegative();
const inOrder = ({ from, to }: { from?: number | undefined; to?: number | undefined }) =>
  from === undefined || to === undefined || to > from;
const ENDS_LATER = { path: ["to"], message: "has to be later than from" };

/** What a scene is called on the time line, where a longer one has no room. */
const LineName = TextLine.max(30).refine((name) => name.trim().split(/\s+/).length <= 2, {
  message: "has at most two words",
});

/** One scene of the film on its time line, by a name of one or two words. */
export const SheetScene = z
  .strictObject({
    title: LineName,
    from: Second,
    to: Second,
    /** The moment of the plan that it is, by its place there from 1: of a clip that tries several. */
    moment: z.number().int().positive().max(MOMENTS_MAX).optional(),
  })
  .refine(inOrder, ENDS_LATER);
export type SheetScene = z.infer<typeof SheetScene>;

/** A scene as the app is told of it: of the plan it has the whole title, and the name for the line. */
export const NamedScene = z
  .strictObject({ ...SheetScene.shape, title: TextLine, name: LineName.optional() })
  .refine(inOrder, ENDS_LATER);
export type NamedScene = z.infer<typeof NamedScene>;

export const SCENES_MAX = 60;

/** One of two or three voices or songs to choose from. */
export const SheetTake = z.strictObject({
  id: Slug,
  title: TextLine.max(40),
  file: FilePath,
  /** What it would be in the film. */
  part: SoundPart,
  line: TextLine.max(120).optional(),
  /** Its sentences with their seconds, so that the same one can be played of each take. */
  lines: z
    .array(
      z
        .strictObject({ text: TextLine.max(300), from: Second, to: Second })
        .refine(inOrder, ENDS_LATER),
    )
    .min(1)
    .max(60)
    .optional(),
});
export type SheetTake = z.infer<typeof SheetTake>;

/** The most things the Director lists as changed without being asked. */
export const OWN_MAX = 10;

export const MomentSeconds = z.number().positive().max(600);

/** The longest texts of a moment, in letters. */
export const MOMENT_WORDS = { title: 40, see: 300, hear: 300, becomes: 300, new: 120 } as const;

/** What of the picture can be new in a moment, compared with the one before. */
export const NewIn = z.enum(["place", "material", "camera", "size", "light"]);
export type NewIn = z.infer<typeof NewIn>;

/** One moment of the film: what one sees and hears in its seconds, with a quick grey sketch of it. */
export const SheetMoment = z.strictObject({
  title: TextLine.max(MOMENT_WORDS.title),
  /** The same in one or two words, for the time line of the film. */
  name: LineName.optional(),
  seconds: MomentSeconds,
  file: FilePath,
  see: TextLine.max(MOMENT_WORDS.see),
  hear: TextLine.max(MOMENT_WORDS.hear).optional(),
  /** How it turns into the next one. */
  becomes: TextLine.max(MOMENT_WORDS.becomes).optional(),
  /** What is new in the picture, compared with the moment before: the user reads it. */
  new: TextLine.max(MOMENT_WORDS.new).optional(),
  /** Where that is; empty where nothing is new. */
  newIn: z.array(NewIn).max(NewIn.options.length).optional(),
  /** The big moment. */
  big: z.literal(true).optional(),
  /** One of the hardest to make: it is tried before the film is made. */
  hard: z.literal(true).optional(),
});
export type SheetMoment = z.infer<typeof SheetMoment>;

/** The sheet of every step. The engine says which fields and how many answers a step takes. */
export const Sheet = z.strictObject({
  /** What the user reads first, in plain words; Markdown. */
  say: Words,
  answers: z.array(SheetAnswer).max(3).optional(),
  found: z.array(SheetFound).max(40).optional(),
  /** What he looks at beside the words, the first one large. */
  pictures: z.array(SheetPicture).min(1).max(8).optional(),
  rows: z.array(SheetRow).min(1).max(6).optional(),
  /** What the Director finds weak, with its second. */
  weak: Words.optional(),
  /** The one question. */
  ask: TextLine.optional(),
  /**
   * Intent: the film's title, and the shape of its picture. Big moment: the name of the moment, over
   * `say`, which is what one should feel there.
   */
  title: TextLine.max(200).optional(),
  format: FormatId.optional(),
  /** Film Plan: the film from its first second to its last. */
  moments: z.array(SheetMoment).min(1).max(MOMENTS_MAX).optional(),
  /** Film Plan: the song or the voice, cut to the moments: it begins with the film. */
  sound: FilePath.optional(),
  /** Film Plan: the page of a plan that the user brought, or of an earlier framevise. */
  page: FilePath.optional(),
  /** Look: the same clips settle the big moment too. */
  alsoMoment: z.boolean().optional(),
  /** Film: the whole film. */
  file: FilePath.optional(),
  /** Film: the user's own words that ask for a film without sound. */
  silent: Words.optional(),
  /** Film, from its second round: what the user asked for, and what came of each. */
  asked: z.array(SheetAsked).min(1).max(20).optional(),
  /** From the second round, or after a yes with comments: what became of each of them. */
  came: z.array(SheetCame).optional(),
  /** What the Director changed without being asked. */
  own: z.array(TextLine.max(200)).max(OWN_MAX).optional(),
  /** Film: the line that has to stand beside the film where it is posted, such as its song's. */
  credit: TextLine.max(300).optional(),
  /** Big moment and Film: the parts of its sound; of a big moment they are those of each clip. */
  sounds: SheetSounds.optional(),
  /** Big moment and Film: its scenes. Without them those of the approved plan are taken. */
  scenes: z.array(SheetScene).min(1).max(SCENES_MAX).optional(),
  /** Film Plan, Big moment and Film: voices or songs to choose from. */
  takes: z.array(SheetTake).min(2).max(3).optional(),
});
export type Sheet = z.infer<typeof Sheet>;

/** What the engine measured of a shown picture, clip or sound. */
export const ShownMedia = z.strictObject({
  path: FilePath,
  w: z.int().positive().optional(),
  h: z.int().positive().optional(),
  seconds: z.number().positive().optional(),
  /** Whether a clip has sound. */
  sound: z.boolean().optional(),
  /** How often it was made again while the step waited: its path stays, and its bytes are others. */
  again: z.int().positive().optional(),
});
export type ShownMedia = z.infer<typeof ShownMedia>;

/** The film plan while the Director still writes it: what of its sheet can be read already. */
export const PlanDraft = z.strictObject({
  say: Words.optional(),
  rows: z.array(SheetRow).max(6).optional(),
  moments: z.array(SheetMoment).max(MOMENTS_MAX),
  sound: FilePath.optional(),
  /** The user changed the moments since, and the sound is still cut to the old ones. */
  uncut: z.literal(true).optional(),
  /** Those of its files that are there. */
  media: z.array(ShownMedia),
});
export type PlanDraft = z.infer<typeof PlanDraft>;

/**
 * What a step showed the user in one round. Every path in it is of a copy in `shown/<step>/<n>/`,
 * so it stays as it was while the makers write on. A picture or a sound that was not made yet has its
 * path and no `media`: it is copied there as soon as the team has made it. Of Intent each file may be
 * made again until the user answers.
 */
export const Shown = z.strictObject({
  /** 1 for the first time the step is shown. */
  round: z.int().positive(),
  /** When it was shown; absent of what an earlier framevise showed. */
  at: z.iso.datetime({ offset: true }).optional(),
  sheet: Sheet,
  media: z.array(ShownMedia),
  /**
   * Those the team may still make while the step waits: the file, and the copy's `path` in the sheet.
   * They were not there when it was shown; of Intent it is every file. One is there once `media` has
   * its path.
   */
  late: z
    .array(z.strictObject({ file: FilePath, path: FilePath }))
    .min(1)
    .optional(),
});
export type Shown = z.infer<typeof Shown>;

/**
 * What the user says of a find with one press. `like` and `no` stand until he says another or `none`;
 * `again` and `leave` are his answers to a source that did not open.
 */
export const FindMark = z.enum(["like", "no", "none", "again", "leave"]);
export type FindMark = z.infer<typeof FindMark>;

/** What a note on a new film is about: the step it was shown in, and an answer or a row of it. */
export const NoteAt = z.strictObject({
  step: StepId,
  /** The round it was read in; the engine fills it. */
  round: z.int().positive().optional(),
  /** The id of an answer. */
  answer: Slug.optional(),
  /** A row of the sheet, or of the film plan's table, from 1; its head is not counted. */
  row: z.int().positive().optional(),
  /** A picture beside the words (`Sheet.pictures`), from 1: of Intent, one of its sketches. */
  picture: z.int().positive().optional(),
  /** A moment of the film plan, from 1. */
  moment: z.int().positive().optional(),
  /** The sheet's one question. */
  ask: z.literal(true).optional(),
  /** While the team works: one of the pictures and clips it saved (`RoomWork.files`). */
  file: FilePath.optional(),
  /** One of the finds on the table, by its id. */
  find: Slug.optional(),
  /** What he said of that find with one press. */
  mark: FindMark.optional(),
  /** A version of a place (`Idea`) and a voice or song to choose (`SheetTake`), by its id. */
  idea: Slug.optional(),
  take: Slug.optional(),
  /** He wants that one used. It is his wish for the film, and no yes to the step. */
  use: z.literal(true).optional(),
});
export type NoteAt = z.infer<typeof NoteAt>;

/** What a look is made of, each of which may come from another version than the one he picked. */
export const LOOK_PARTS = ["movement", "letters", "colours"] as const;
export type LookPart = (typeof LOOK_PARTS)[number];

/** On Look: from which answer, by its id, each part comes. One that he left alone is absent. */
export const LookMix = z.strictObject({
  movement: Slug.optional(),
  letters: Slug.optional(),
  colours: Slug.optional(),
});
export type LookMix = z.infer<typeof LookMix>;

/** A row that the user changed with his answer: what it was, and what it is now. */
export const RowChange = z.strictObject({ name: TextLine, from: TextLine, to: TextLine });
export type RowChange = z.infer<typeof RowChange>;
