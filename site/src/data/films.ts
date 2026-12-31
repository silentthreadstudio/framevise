import { read } from "../../scripts/showcase.mjs";

/** The films the site shows, in this order. Each has its folder in `showcase/`. */
const IDS = [
  "lio",
  "bricks",
  "orbe",
  "brota",
  "circle",
  "cursor",
  "sign",
  "llm",
  "juno",
  "panel",
  "hey",
  "noes",
] as const;

export type FilmId = (typeof IDS)[number];

export interface Film {
  name: string;
  /**
   * The owner's word that the rights of every song, voice, font and picture in it, and its name, are
   * clear: without it a film appears on no page of a production build.
   */
  checked: boolean;
  /** What has to stand beside it. */
  credit?: { text: string; url: string };
}

function film(id: FilmId): Film {
  const page = read(id, "credits");
  if (!page) throw new Error(`showcase/${id}/credits.md is missing`);
  const { checked, beside, link } = page.facts;
  if (checked !== "yes" && checked !== "no") {
    throw new Error(`showcase/${id}/credits.md: "checked" is yes or no`);
  }
  return {
    name: page.title,
    checked: checked === "yes",
    ...(beside && link ? { credit: { text: beside, url: link } } : {}),
  };
}

export const FILMS = Object.fromEntries(IDS.map((id) => [id, film(id)])) as Record<FilmId, Film>;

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
