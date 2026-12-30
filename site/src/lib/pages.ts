import { FILMS } from "../data/films.ts";
import { RECIPES } from "../data/recipes.ts";
import { PAGES, SITE } from "../site.ts";
import { shown } from "./films.ts";

/** Every page that may be found, a draft and a film that is held back not among them. */
export const found = [
  ...PAGES.filter((page) => !("draft" in page)),
  ...RECIPES.filter(({ id }) => shown(id)).map(({ id, line }) => ({
    path: `/recipes/${id}`,
    name: `${FILMS[id].name}, a recipe`,
    line,
  })),
].map((page) => ({ ...page, url: new URL(page.path, SITE.url).href }));

export const text = (body: string, type = "text/plain") =>
  new Response(body, { headers: { "Content-Type": `${type}; charset=utf-8` } });
