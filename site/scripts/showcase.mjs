/**
 * Reads `showcase/`, at the top of the repository: one folder for each film, its recipe and its
 * credits written for people. Only while the site is built, never in the browser.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Astro and the scripts both run in `site/`. */
const SHOWCASE = join(process.cwd(), "../showcase");

/**
 * @typedef {object} Page
 * @property {Record<string, string>} facts the lines between the two rules at its head
 * @property {string} title
 * @property {(heading: string) => string} part what stands under a heading; "" is under the title
 * @property {(heading: string) => string[]} list a heading's list, without the dashes
 * @property {(heading: string) => string[][]} rows a heading's table, without its head
 */

/**
 * One page of a film; undefined where the film has none.
 * @param {string} id
 * @param {"recipe" | "credits"} name
 * @returns {Page | undefined}
 */
export function read(id, name) {
  const file = join(SHOWCASE, id, `${name}.md`);
  if (!existsSync(file)) return undefined;
  const wrong = (/** @type {string} */ what) => new Error(`showcase/${id}/${name}.md: ${what}`);

  const [, head, body] = /^---\n([\s\S]*?)---\n([\s\S]*)$/.exec(readFileSync(file, "utf8")) ?? [];
  if (head === undefined || body === undefined) throw wrong("no lines between two --- at its head");
  const facts = Object.fromEntries(
    head
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const at = line.indexOf(": ");
        if (at < 0) throw wrong(`"${line}" is not "name: value"`);
        return [line.slice(0, at), line.slice(at + 2).trim()];
      }),
  );

  const [, title, rest] = /^\s*# (.+)\n([\s\S]*)$/.exec(body) ?? [];
  if (!title || rest === undefined) throw wrong("no title");
  const parts = new Map(
    `## \n${rest}`
      .split(/^## /m)
      .slice(1)
      .map((text) => {
        const end = text.indexOf("\n");
        return [text.slice(0, end).trim(), text.slice(end).trim()];
      }),
  );
  const part = (/** @type {string} */ heading) => {
    const text = parts.get(heading);
    if (!text) throw wrong(heading ? `nothing under "${heading}"` : "nothing under the title");
    return text;
  };
  return {
    facts,
    title,
    part,
    list: (heading) =>
      part(heading)
        .split("\n")
        .filter((line) => line.startsWith("- "))
        .map((line) => line.slice(2)),
    rows: (heading) =>
      part(heading)
        .split("\n")
        .slice(2)
        .map((line) =>
          line
            .split("|")
            .slice(1, -1)
            .map((cell) => cell.trim()),
        ),
  };
}
