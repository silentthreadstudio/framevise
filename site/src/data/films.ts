/**
 * The films the site shows. `madeWith` is a fact and not a hope: only films that went through the
 * framevise process have it. `checked` is the owner's word that the rights of every song, voice, font
 * and picture in it, and its name, are clear: without it a film appears on no page of a production
 * build.
 */
export interface Film {
  name: string;
  /** The finished film, as it is called in the folder `npm run films` reads. */
  file: string;
  madeWith: boolean;
  checked: boolean;
  /** Of an upright film shown in a 4:5 place: where the cut begins, from 0 (top) to 1. */
  top?: number;
  /** What has to stand beside it. */
  credit?: { text: string; url: string };
}

export const FILMS = {
  lio: {
    name: "Lío",
    file: "Lio.mp4",
    madeWith: true,
    checked: false,
    credit: {
      text: "Music: No Frills Cumbia, Kevin MacLeod (incompetech.com), CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
    },
  },
  bricks: { name: "Bricks", file: "Bricks.mp4", madeWith: true, checked: false },
  orbe: { name: "Orbe", file: "Orbe.mp4", madeWith: false, checked: false },
  brota: { name: "Brota", file: "Brota.mp4", madeWith: false, checked: false },
  circle: { name: "One circle", file: "One circle.mp4", madeWith: false, checked: false },
  cursor: { name: "The cursor", file: "The cursor.mp4", madeWith: false, checked: false },
  sign: { name: "Sign here", file: "Sign here.mp4", madeWith: false, checked: false },
  llm: { name: "LLM film", file: "LLM film.mp4", madeWith: false, checked: false },
  juno: { name: "Hey Juno", file: "Hey Juno.mp4", madeWith: false, checked: false },
  panel: {
    name: "The last panel",
    file: "Blot - The last panel.mp4",
    madeWith: false,
    checked: false,
  },
  hey: { name: "Hey, you", file: "Blot - Hey you.mp4", madeWith: false, checked: false, top: 0.5 },
  noes: { name: "Forty-seven noes", file: "Forty-seven noes.mp4", madeWith: false, checked: false },
} satisfies Record<string, Film>;

export type FilmId = keyof typeof FILMS;

/** The films on the wall of the first page, and the second at which each is joined. */
export const WALL: { id: FilmId; from: number }[] = [
  { id: "noes", from: 9 },
  { id: "lio", from: 15.4 },
  { id: "brota", from: 8 },
  { id: "cursor", from: 27 },
  { id: "orbe", from: 21 },
  { id: "llm", from: 36 },
  { id: "juno", from: 10 },
  { id: "sign", from: 15 },
  { id: "bricks", from: 17.6 },
];
