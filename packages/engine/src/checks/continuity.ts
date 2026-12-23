/**
 * Object constancy (D64): at each beat change the outgoing beat carries something into the next, or
 * the next declares a hard cut, and every carry a beat declares holds in every format. A carried
 * name is an element's `id`, or one of the names in its `data-k` (a canvas lists what it draws
 * there), looked for on the page that is the beat's root for the format.
 *
 * It reads the page's markup, not what is drawn: a hidden element or one in a `<template>` counts,
 * one a script creates is not seen, and pages loaded by `data-composition-src` are not read.
 */
import type { BeatRef, FormatId } from "@framevise/spec";
import { TEXT_MAX_BYTES } from "../film/fingerprint.ts";
import type { FilmFolder } from "../film/read.ts";
import type { CheckReport, Finding } from "./report.ts";
import { readRecord } from "./run.ts";
import { judged } from "./voice.ts";

/** What a page's markup names, and whether it loads pages of its own. */
export interface PageNames {
  names: Set<string>;
  loads: boolean;
}

/** Elements whose content is text, never markup. */
const TEXT_ONLY = new Set(
  "script style textarea title xmp iframe noembed noframes noscript plaintext".split(" "),
);

/** The match of a sticky or global pattern from `at`. */
function from(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/** Just past the next `end` from `at`, or the end of the text. */
function past(text: string, end: string, at: number): number {
  const found = text.indexOf(end, at);
  return found < 0 ? text.length : found + end.length;
}

interface Tag {
  attributes: Map<string, string>;
  selfClosed: boolean;
  end: number;
}

/** The rest of a tag, from just past its name; undefined when the file ends inside it. */
function tagFrom(html: string, at: number): Tag | undefined {
  const attributes = new Map<string, string>();
  let i = at;
  for (;;) {
    const gap = from(/[\t\n\f\r /]*/y, html, i)?.[0] ?? "";
    i += gap.length;
    if (i >= html.length) return undefined;
    if (html[i] === ">") return { attributes, selfClosed: gap.endsWith("/"), end: i + 1 };
    // Its first character may be `=`, which starts no value there.
    const name = from(/[^\t\n\f\r />][^\t\n\f\r />=]*/y, html, i)?.[0] as string;
    i += name.length;
    i += from(/[\t\n\f\r ]*/y, html, i)?.[0].length ?? 0;
    let value = "";
    if (html[i] === "=") {
      i++;
      i += from(/[\t\n\f\r ]*/y, html, i)?.[0].length ?? 0;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        if (close < 0) return undefined;
        value = html.slice(i + 1, close);
        i = close + 1;
      } else {
        value = from(/[^\t\n\f\r >]*/y, html, i)?.[0] ?? "";
        i += value.length;
      }
    }
    // As a browser does, the first of two alike wins.
    const key = name.toLowerCase();
    if (!attributes.has(key)) attributes.set(key, value);
  }
}

/**
 * The names a page's start tags give, read as a browser splits a page into tags: nothing in a
 * comment, in a script or other text, or inside an attribute's value counts. Character references
 * are not decoded.
 */
export function pageNames(html: string): PageNames {
  const names = new Set<string>();
  let loads = false;
  /** How many `<svg>` or `<math>` are open: in one, `<title />` holds no text. */
  let foreign = 0;
  let i = html.indexOf("<");
  while (i >= 0) {
    let next: number;
    const tag = from(/<(\/?)([a-z][^\t\n\f\r />]*)/iy, html, i);
    if (html.startsWith("<!--", i)) {
      const close = from(/--!?>/g, html, i + 2);
      next = close ? close.index + close[0].length : html.length;
    } else if (html.startsWith("<![CDATA[", i)) next = past(html, "]]>", i);
    else if (tag) {
      const [start, slash, written = ""] = tag;
      const name = written.toLowerCase();
      const read = tagFrom(html, i + start.length);
      if (!read) break;
      next = read.end;
      const svg = name === "svg" || name === "math";
      if (slash) {
        if (svg && foreign > 0) foreign--;
      } else {
        const id = read.attributes.get("id");
        if (id) names.add(id);
        for (const k of read.attributes.get("data-k")?.split(/[\t\n\f\r ]+/) ?? []) {
          if (k) names.add(k);
        }
        loads ||= read.attributes.has("data-composition-src");
        if (svg && !read.selfClosed) foreign++;
        if (name === "plaintext") break;
        if (TEXT_ONLY.has(name) && !(foreign > 0 && read.selfClosed)) {
          const close = from(new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi"), html, next);
          next = close ? close.index : html.length;
        }
      }
    } else if (/^<[!?/]/.test(html.slice(i, i + 2))) next = past(html, ">", i);
    else next = i + 1;
    i = html.indexOf("<", next);
  }
  return { names, loads };
}

/** A page's names, or why it could not be read and whether that fails. */
type Page = PageNames | { why: string; ok: false | null };

function readPage(dir: string, beat: string, path: string | undefined): Page {
  const fix = `fix it, or the roots in beats/${beat}/beat.json`;
  if (path === undefined) return { ok: null, why: `beat ${beat} has no page: ${fix}` };
  const found = readRecord(dir, path, TEXT_MAX_BYTES);
  if (!found) return { ok: null, why: `${path} is not there: ${fix}` };
  if ("why" in found) return { ok: found.ok, why: `${path} ${found.why}: ${fix}` };
  return pageNames(found.bytes.toString("utf8"));
}

/**
 * Every beat change of the film in each format (all the film's when `formats` is absent): one
 * finding for each carry that fails or cannot be judged, else one that passes. A film with no carry
 * anywhere planned none, so it is not judged. `files` lists the pages read.
 */
export function checkContinuity(
  folder: FilmFolder,
  options: { formats?: readonly FormatId[] } = {},
): CheckReport {
  const { dir, film, beats } = folder;
  const unjudged = (message: string) =>
    judged("continuity", [{ ok: null, subject: film.id, message }]);
  if (!("beats" in film)) return unjudged("the film has no beats");
  if (!film.beats.some((b) => b.carries?.length)) {
    return unjudged("no beat names a carry: add `carries` to the beats in film.json to check them");
  }
  if (film.beats.length < 2) return unjudged("one beat: no beat change to judge");

  const read = new Map<string, Page>();
  const files = new Set<string>();
  const pageOf = (beat: BeatRef, format: FormatId) => {
    const path = beats[beat.id]?.roots[format];
    const key = path ?? `${beat.id} ${format}`;
    if (path !== undefined) files.add(path);
    const page = read.get(key) ?? readPage(dir, beat.id, path);
    read.set(key, page);
    return { path, page };
  };

  const findings: Finding[] = [];
  for (const format of options.formats ?? (Object.keys(film.formats) as FormatId[])) {
    for (const [i, next] of film.beats.entries()) {
      const prev = film.beats[i - 1];
      if (!prev) continue;
      const change = { subject: `${prev.id} into ${next.id}`, format };
      const between = `from beat ${prev.id} into beat ${next.id}`;
      const cut = next.transitionIn?.kind === "hard-cut" ? next.transitionIn : undefined;
      const carries = prev.carries ?? [];
      if (carries.length === 0) {
        const message = cut
          ? `hard cut declared: ${cut.reason}`
          : `nothing carries ${between} (${format}): add \`carries\` to beat ${prev.id} in ` +
            `film.json, or give beat ${next.id} a hard-cut transitionIn with its reason`;
        findings.push({ ...change, ok: cut !== undefined, message });
        continue;
      }
      let kept = true;
      for (const { element, becomes = element } of carries) {
        const what = `the carry of "${element}" ${between} (${format})`;
        for (const [beat, name] of [
          [prev, element],
          [next, becomes],
        ] as const) {
          const { path, page } = pageOf(beat, format);
          if ("names" in page && page.names.has(name)) continue;
          kept = false;
          let ok: false | null = false;
          let why: string;
          if ("why" in page) {
            ok = page.ok;
            why = page.why;
          } else if (page.loads) {
            ok = null;
            why =
              `${path} loads other pages (data-composition-src), which this check does not read: ` +
              `list "${name}" in the data-k of the element that loads it`;
          } else {
            why =
              `"${name}" is not in ${path}: give an element there id="${name}" or list it in a ` +
              `data-k (one a script makes is not seen), or change the carry in film.json`;
          }
          const verb = ok === false ? "is broken" : "cannot be judged";
          findings.push({ ...change, ok, message: `${what} ${verb}: ${why}` });
        }
      }
      if (kept) {
        const names = carries.map((c) => c.element).join(", ");
        findings.push({ ...change, ok: true, message: `carried ${between}: ${names}` });
      }
    }
  }
  return { ...judged("continuity", findings), files: [...files].sort() };
}
