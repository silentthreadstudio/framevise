/**
 * What is left unpainted in a copy of a page, so that a check can tell what drew a line: the styles
 * and scripts added to it, and the copy they are added to.
 */
import { realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readRecord } from "../checks/run.ts";
import { inside } from "../film/confine.ts";
import { TEXT_MAX_BYTES } from "../film/fingerprint.ts";
import type { PageFrame, Unpaint } from "./page-copies.ts";
import { copyProject } from "./page-copy.ts";

/*
 * Only paint is taken away, never layout, so a script that measures text finds what it found. Text
 * is unpainted by its fill, not by `color`, which borders and shapes may take theirs from.
 */
const TEXT_STYLE =
  "*,*::before,*::after{-webkit-text-fill-color:transparent!important;" +
  "-webkit-text-stroke-color:transparent!important;text-shadow:none!important;" +
  "text-decoration-color:transparent!important;text-emphasis-color:transparent!important;" +
  "caret-color:transparent!important;transition:none!important}" +
  "::marker{color:transparent!important}" +
  "text,text *{fill:transparent!important;stroke:transparent!important}";

/*
 * Boxes and simple shapes, by what is allowed rather than by a list of tricks: one goes only when
 * nothing can give what it paints another outline or picture. So not under a clip, a mask or a
 * filter, on itself or above it; not with a background image, a border image, a url() paint or more
 * than one shadow, on itself or an ancestor short of a ground (a quarter of the frame or more); and
 * not around anything clipped or masked, which could take its colour from it. Whatever stays is
 * seen in the copy and "could not tell". A ground keeps its colour, so that what survives is still
 * seen against it; paths, polygons, pictures and canvases are never unpainted.
 *
 * The marks are taken off and set again each frame, as what a film clips may change.
 */
const BARE_STYLE =
  "[data-fv-bare]{transition:none!important}" +
  '[data-fv-bare~="edge"]{border-color:transparent!important;outline-color:transparent!important}' +
  '[data-fv-bare~="box"]{background-color:transparent!important;box-shadow:none!important}' +
  '[data-fv-bare~="shape"]{fill:transparent!important;stroke:transparent!important}';

const SHAPES_RUN = `const none = (v) => !v || v === "none";
const cuts = (s) => !none(s.clipPath) || !none(s.maskImage) || !none(s.webkitMaskImage) ||
  !none(s.webkitMaskBoxImageSource) || !none(s.filter) || !none(s.backdropFilter);
const paints = (s) => !none(s.backgroundImage) || !none(s.borderImageSource) ||
  s.boxShadow.replace(/\\([^)]*\\)/g, "").includes(",") ||
  String(s.fill).startsWith("url") || String(s.stroke).startsWith("url");
const pseudo = (e, test) => ["::before", "::after"].some((part) => {
  const s = getComputedStyle(e, part);
  return s.content !== "none" && s.content !== "normal" && test(s);
});
const ground = (e) => {
  const r = e.getBoundingClientRect();
  return r.width * r.height >= innerWidth * innerHeight / 4;
};
// Pictures the CLI's element list leaves out, so nothing can ask whether one was hidden: what lies
// under one is not unpainted, and a line that it may draw stays in the copy.
const UNLISTED = "image,use,input[type=image],iframe,object,embed," +
  ":is([data-composition-id=captions],.caption-layer,#caption-stage) :is(canvas,img,video)";
const shadowed = (root) => [...root.querySelectorAll("*")].flatMap((e) => e.shadowRoot
  ? [...e.shadowRoot.querySelectorAll("canvas,img,video,image,use,input[type=image]"), ...shadowed(e.shadowRoot)]
  : []);
const run = () => {
  const unlisted = [...document.querySelectorAll(UNLISTED), ...shadowed(document)]
    .filter((e) => getComputedStyle(e).visibility !== "hidden")
    .map((e) => e.getBoundingClientRect());
  const under = (e) => {
    const r = e.getBoundingClientRect();
    return unlisted.some((p) =>
      p.left < r.right && r.left < p.right && p.top < r.bottom && r.top < p.bottom);
  };
  const all = [...document.querySelectorAll("body *")]
    .filter((e) => e.localName !== "script" && e.localName !== "style" && e.style);
  for (const e of all) e.removeAttribute("data-fv-bare");
  const around = new Set();
  for (const e of all) {
    if (!cuts(getComputedStyle(e)) && !pseudo(e, cuts)) continue;
    for (let n = e.parentElement; n; n = n.parentElement) around.add(n);
  }
  const plain = (e) => {
    if (around.has(e) || pseudo(e, (s) => cuts(s) || paints(s))) return false;
    for (let n = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (cuts(s) || ((n === e || !ground(n)) && paints(s))) return false;
    }
    return true;
  };
  const marks = all.map((e) => {
    if (under(e)) return false;
    if (e instanceof HTMLElement) return plain(e) && (ground(e) ? "edge" : "edge box");
    const shape = /^(circle|ellipse|rect|line)$/.test(e.localName) &&
      !e.closest("defs,symbol,clipPath,mask,pattern,marker") && !used(e);
    return shape && !ground(e) && plain(e) && "shape";
  });
  for (const [i, e] of all.entries()) if (marks[i]) e.setAttribute("data-fv-bare", marks[i]);
};`;

// Hidden, not removed, so that nothing moves; said in the sheet and again each frame on the element.
// A film can still write over both after this runs, so the reader does not take it on trust: it asks
// the copy's element list whether a canvas, picture or video stayed.
const PICTURE_STYLE = "canvas,img,video{visibility:hidden!important;transition:none!important}";

const PICTURES_RUN = `const run = () => {
  for (const e of document.querySelectorAll("canvas,img,video")) {
    e.style.setProperty("visibility", "hidden", "important");
  }
};`;

// Text painted by its background is text: that background goes with it.
const TEXT_RUN = `const run = () => {
  for (const e of document.querySelectorAll("body *")) {
    if (e.localName === "script" || e.localName === "style" || !e.style) continue;
    const s = getComputedStyle(e);
    if (String(s.backgroundClip || s.webkitBackgroundClip).includes("text")) {
      e.style.setProperty("background", "none", "important");
    }
  }
};`;

/*
 * The plain copy changes nothing but this, which the text copy does too: a drawing caught midway in
 * a transition would else stand elsewhere in the text copy alone, and be taken for text.
 */
const PLAIN_STYLE = "<style>*,*::before,*::after{transition:none!important}</style>";

/** What is added to a copy of a page: it runs again each frame, after whatever the film sets. */
function unpainting(unpaint: Exclude<Unpaint, "none">): string {
  const [style, run] = {
    text: [TEXT_STYLE, TEXT_RUN],
    shapes: [BARE_STYLE, SHAPES_RUN],
    pictures: [PICTURE_STYLE, PICTURES_RUN],
  }[unpaint];
  return `<style>${style}</style><script>(() => {
const used = (e) => [...document.querySelectorAll("use")].some((u) => {
  const id = (u.getAttribute("href") || u.getAttribute("xlink:href") || "").slice(1);
  return id && e.closest("[id='" + CSS.escape(id) + "']");
});
${run}
// The element list leaves out what carries either mark, and what it leaves out cannot be asked about.
const listed = () => {
  for (const e of document.querySelectorAll("[data-layout-ignore]")) {
    e.removeAttribute("data-layout-ignore");
  }
  for (const e of document.querySelectorAll("[data-layout-check='ignore']")) {
    e.removeAttribute("data-layout-check");
  }
};
const each = () => { listed(); run(); };
const again = () => { each(); requestAnimationFrame(again); };
addEventListener("DOMContentLoaded", each);
again();
})();</script>`;
}

/** The text of a file of the copy, or of the renderer's answer about it, read to `max` bytes. */
export function readLimited(dir: string, path: string, max: number, what: string): string {
  const found = readRecord(dir, path, max);
  if (!found) throw new Error(`${what} is not there`);
  if ("why" in found) throw new Error(`${what} ${found.why}`);
  return found.bytes.toString("utf8");
}

/**
 * Copies the project of a page into `scratch`, a folder of the copy's own, and leaves `unpaint`
 * unpainted in the page: the copy's folder, the page's file in it, and what was left out.
 */
export function unpaintedCopy(
  { film, project, composition }: PageFrame,
  unpaint: Unpaint,
  scratch: string,
): { copy: string; file: string; leftOut: string | undefined } {
  const copy = join(scratch, "project");
  const held = realpathSync.native(scratch);
  const leftOut = copyProject(film, { project, composition }, copy, held);
  return { copy, file: unpaintIn(copy, composition, unpaint, held), leftOut };
}

/** Leaves `unpaint` unpainted in the page of a copy, which lies in `held`; gives the page's file. */
export function unpaintIn(
  copy: string,
  composition: string,
  unpaint: Unpaint,
  held: string,
): string {
  const file = join(copy, composition);
  // The one write into the copy goes to a real path inside the scratch folder, or not at all.
  if (!inside(held, join(realpathSync.native(dirname(file)), basename(file)))) {
    throw new Error(`${composition} is not inside the project`);
  }
  const html = readLimited(copy, composition, TEXT_MAX_BYTES, composition);
  const added = unpaint === "none" ? PLAIN_STYLE : unpainting(unpaint);
  const end = html.lastIndexOf("</body>");
  writeFileSync(file, end < 0 ? html + added : html.slice(0, end) + added + html.slice(end));
  return file;
}
