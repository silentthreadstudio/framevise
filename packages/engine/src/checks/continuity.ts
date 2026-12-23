/**
 * Object constancy (D64): at each beat change the outgoing beat carries something into the next, or
 * the next declares a hard cut, and every carry a beat declares holds in every format. A carried
 * name is an element's `id`, or one of the names in its `data-k` (a canvas lists what it draws
 * there), looked for on the page that is the beat's root for the format.
 *
 * It reads the page's markup, not what shows: a hidden element counts, one a script creates is not
 * seen, and pages loaded by `data-composition-src` are not read. What is never drawn does not
 * count, nor does the id of an element with `data-composition-id`: it names a composition, which
 * every page of it has, not a thing in the picture. Names listed in such an element's `data-k` do.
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
  /** Names it gives only to what does not count. */
  uncounted: Set<string>;
  loads: boolean;
}

/** One part of a page: all outside its templates, or one template, and what stands in it. */
interface Part extends PageNames {
  hosts: string[];
  /** The templates directly in it, by id. */
  templates: Map<string, Part>;
}

const part = (): Part => ({
  names: new Set(),
  uncounted: new Set(),
  loads: false,
  hosts: [],
  templates: new Map(),
});

/** Elements that are never part of the picture. */
const UNDRAWN = new Set("html head body meta link title script style noscript template".split(" "));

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

/** A composition a host asks a template for, and the part the host stands in. */
interface Host {
  in: Part;
  id: string;
}

/**
 * One start tag's names, filed where its element and attributes put them; the host it is, if it
 * may draw a template.
 */
function file(
  to: Part,
  element: string,
  attributes: ReadonlyMap<string, string>,
): Host | undefined {
  const id = attributes.get("id");
  const listed =
    attributes
      .get("data-k")
      ?.split(/[\t\n\f\r ]+/)
      .filter(Boolean) ?? [];
  const composition = attributes.get("data-composition-id");
  const drawn = !UNDRAWN.has(element);
  if (id) (drawn && composition === undefined ? to.names : to.uncounted).add(id);
  for (const name of listed) (drawn ? to.names : to.uncounted).add(name);
  if (attributes.has("data-composition-src")) to.loads = true;
  else if (composition) return { in: to, id: composition };
  return undefined;
}

/**
 * The page outside its templates, with each template a host draws: HyperFrames draws
 * `<template id="X-template">` for an element with `data-composition-id="X"` that holds no element
 * of its own (a script aside), the first of that id, and no other template. A template inside a
 * template is there to be drawn only once the outer one is.
 */
function drawnParts(page: Part): PageNames {
  const templates = new Map(page.templates);
  const hosts = [...page.hosts];
  for (const host of hosts) {
    const id = `${host}-template`;
    const drawn = templates.get(id);
    if (!drawn) continue;
    templates.delete(id);
    for (const name of drawn.names) page.names.add(name);
    for (const name of drawn.uncounted) page.uncounted.add(name);
    page.loads ||= drawn.loads;
    for (const inner of drawn.hosts) hosts.push(inner);
    for (const [name, inner] of drawn.templates) {
      if (!templates.has(name)) templates.set(name, inner);
    }
  }
  return { names: page.names, uncounted: page.uncounted, loads: page.loads };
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
  const page = part();
  /** The page, then each `<template>` open in it. */
  const open: [Part, ...Part[]] = [page];
  /** A host until it is seen to hold an element of its own, or to end without one. */
  let host: Host | undefined;
  const empty = () => {
    host?.in.hosts.push(host.id);
    host = undefined;
  };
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
        if (name !== "script") empty();
        if (svg && foreign > 0) foreign--;
        if (name === "template" && open.length > 1) open.pop();
      } else {
        if (name !== "script") host = undefined;
        const at = open.at(-1) as Part;
        host = file(at, name, read.attributes) ?? host;
        if (name === "template") {
          const inner = part();
          const id = read.attributes.get("id");
          if (id && !at.templates.has(id)) at.templates.set(id, inner);
          open.push(inner);
        }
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
  empty();
  return drawnParts(page);
}

/** A page's names, or why it could not be read and whether that fails. */
type Page = PageNames | { why: string; ok: false | null };

function readPage(dir: string, beat: BeatRef, path: string | undefined): Page {
  const fix = `fix it, or the roots in ${beat.dir.replace(/\/?$/, "/")}beat.json`;
  if (path === undefined) return { ok: null, why: `beat ${beat.id} has no page: ${fix}` };
  const found = readRecord(dir, path, TEXT_MAX_BYTES);
  if (!found) return { ok: null, why: `${path} is not there: ${fix}` };
  if ("why" in found) return { ok: found.ok, why: `${path} ${found.why}: ${fix}` };
  return pageNames(found.bytes.toString("utf8"));
}

const quoted = (carries: readonly { element: string }[]) =>
  carries.map((c) => `"${c.element}"`).join(", ");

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
    const page = read.get(key) ?? readPage(dir, beat, path);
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
      // The last beat's carries have no next page to hold on, so they are said, not judged.
      const after = i === film.beats.length - 1 ? (next.carries ?? []) : [];
      const unchecked = after.length
        ? `; beat ${next.id} is the last, so what it carries (${quoted(after)}) is not checked`
        : "";
      if (carries.length === 0) {
        const message = cut
          ? `hard cut declared: ${cut.reason}`
          : `nothing carries ${between} (${format}): add \`carries\` to beat ${prev.id} in ` +
            `film.json, or give beat ${next.id} a hard-cut transitionIn with its reason`;
        findings.push({ ...change, ok: cut !== undefined, message: message + unchecked });
        continue;
      }
      let kept = true;
      const drop = cut
        ? `; beat ${next.id} declares a hard cut, so dropping the carry is enough`
        : "";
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
          } else if (page.uncounted.has(name)) {
            why =
              `"${name}" in ${path} is only on what is never drawn or a composition's own ` +
              "element: carry the name of a holder, or, where that composition is written " +
              `inline and is the holder, list "${name}" in its data-k`;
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
          findings.push({ ...change, ok, message: `${what} ${verb}: ${why}${drop}` });
        }
      }
      if (kept) {
        const both = cut
          ? `; beat ${next.id} also declares a hard cut, and the plan says both`
          : "";
        const message =
          `carried ${between}: ${quoted(carries)} ` +
          `(named in both pages, not checked that it shows)${both}`;
        findings.push({ ...change, ok: true, message });
      }
      const said = findings.at(-1);
      if (said) said.message += unchecked;
    }
  }
  return { ...judged("continuity", findings), files: [...files].sort() };
}
