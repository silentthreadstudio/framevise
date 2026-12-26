/**
 * The list of what stands on a drawn page, in the meaning of HyperFrames' `snapshot --elements`,
 * which the checks were made with: each element with words of its own (`text`), each picture, clip,
 * canvas and drawing (`media`), and the words of each block of reading together (`block`). A box is
 * what shows of it, as fractions of the frame.
 *
 * Letters drawn on a canvas are pixels, so only the page can name them: its optional
 * `window.texts(second)` gives `{ text, x, y, w, h }` for each line, in the page's pixels, and each
 * is listed as `text` of a `canvas`.
 *
 * Not taken from a box, so it may come out larger than what shows: a mask, a clip-path that is none
 * of `inset`, `polygon`, `circle` and `ellipse` or is not in px and %, and, as in that list, what an
 * element cuts off its own words by its `overflow`.
 */

/** One thing on a page. */
export interface PageElement {
  kind: string;
  tag: string;
  label: string | null;
  box: number[];
}

/** The most of a label that is given; a longer one ends in an ellipsis, as the checks know it. */
const LABEL_MAX = 120;

/** A function of the page that gives its `PageElement`s at a second. */
export const LIST = String.raw`(() => {
  const SKIP = /^(script|style|template|noscript|meta|link)$/;
  const MEDIA = /^(img|video|canvas|svg)$/;
  const INLINE = /^(inline|inline-block|inline-flex|inline-grid|contents|ruby)$/;
  const css = (e) => getComputedStyle(e);
  const flat = (r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
  const tidy = (words) => words.replace(/\s+/g, " ").trim();
  /** Whether an element between two words parts them, as a line break does. */
  const parts = (e) => {
    if (e.localName === "br") return true;
    const s = css(e);
    return s.display !== "none" && !/absolute|fixed/.test(s.position) && s.cssFloat === "none" &&
      !/^(inline|ruby|math|contents)/.test(s.display);
  };
  const ownWords = (e) => {
    let words = "";
    let gap = false;
    for (const n of e.childNodes) {
      if (n.nodeType === 3) {
        if (gap && /\S/.test(n.data)) words += " ";
        gap = gap && !/\S/.test(n.data);
        words += n.data;
      } else if (n.nodeType === 1 && !gap && /\S/.test(words) && parts(n)) gap = true;
    }
    return tidy(words);
  };
  const cut = (r, by) => {
    const c = { l: Math.max(r.l, by.l), t: Math.max(r.t, by.t), r: Math.min(r.r, by.r), b: Math.min(r.b, by.b) };
    return c.r - c.l > 0.5 && c.b - c.t > 0.5 ? c : null;
  };
  const cutAll = (rects, by) => (Object.values(by).some(Number.isNaN) ? rects : rects.map((r) => cut(r, by)).filter(Boolean));
  /** The region a clip-path leaves, NaN where it is not known; undefined without one. */
  const clipped = (e, value) => {
    const [, shape, inner] = /^(inset|polygon|circle|ellipse)\((.*)\)$/.exec(value) ?? [];
    if (!shape) return undefined;
    const b = e.getBoundingClientRect();
    const scale = e.offsetWidth ? b.width / e.offsetWidth : 1;
    const length = (v, whole) => {
      if (/^-?[\d.]+%$/.test(v)) return (whole * parseFloat(v)) / 100;
      return /^-?[\d.]+px$/.test(v) || Number(v) === 0 ? parseFloat(v) * scale : NaN;
    };
    if (shape === "inset") {
      const [top, right = top, bottom = top, left = right] = inner.split(" round ")[0].trim().split(/\s+/);
      return { l: b.left + length(left, b.width), t: b.top + length(top, b.height),
        r: b.right - length(right, b.width), b: b.bottom - length(bottom, b.height) };
    }
    if (shape === "polygon") {
      const points = inner.replace(/^(nonzero|evenodd),\s*/, "").split(/,\s*/).map((p) => p.trim().split(/\s+/));
      const xs = points.map(([x]) => b.left + length(x, b.width));
      const ys = points.map(([, y]) => b.top + length(y, b.height));
      return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
    }
    const [size, at = "50% 50%"] = inner.split(/\s*\bat\s+/);
    const [x, y = "50%"] = at.trim().split(/\s+/);
    const radii = size.trim().split(/\s+/);
    const round = Math.hypot(b.width, b.height) / Math.SQRT2;
    const rx = length(radii[0], shape === "circle" ? round : b.width);
    const ry = shape === "circle" ? rx : length(radii[1], b.height);
    const [cx, cy] = [b.left + length(x, b.width), b.top + length(y, b.height)];
    return { l: cx - rx, t: cy - ry, r: cx + rx, b: cy + ry };
  };
  const cuts = (v) => /hidden|clip|scroll|auto/.test(v);
  /** Whether an element holds the fixed ones in it, as the frame else does. */
  const holds = (s) => [s.transform, s.translate, s.rotate, s.scale, s.perspective, s.filter, s.backdropFilter].some((v) => v && v !== "none") ||
    /paint|layout|strict|content/.test(s.contain);
  /** What of these rectangles of e the boxes and clip-paths around it let through. */
  const shown = (e, rects) => {
    // An absolute or fixed element is not cut by the boxes between it and the one it stands in.
    let from = null;
    for (let n = e; n && rects.length; n = n.parentElement) {
      const s = css(n);
      const past = from && !holds(s) && (from === "fixed" || s.position === "static");
      if (n !== e && !past && n !== document.body && n !== document.documentElement && (cuts(s.overflowX) || cuts(s.overflowY))) {
        const b = flat(n.getBoundingClientRect());
        const [x, y] = [cuts(s.overflowX), cuts(s.overflowY)];
        rects = cutAll(rects, { l: x ? b.l : -Infinity, r: x ? b.r : Infinity, t: y ? b.t : -Infinity, b: y ? b.b : Infinity });
      }
      const region = clipped(n, s.clipPath);
      if (region) rects = cutAll(rects, region);
      if (!past) from = /absolute|fixed/.test(s.position) ? s.position : null;
    }
    return rects;
  };
  const visible = (e) => {
    if (SKIP.test(e.localName)) return false;
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    for (let n = e; n; n = n.parentElement) if (parseFloat(css(n).opacity) < 0.05) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const wordRects = (e) => [...e.childNodes].flatMap((n) => {
    if (n.nodeType !== 3) return [];
    const range = document.createRange();
    range.selectNodeContents(n);
    return [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).map(flat);
  });
  const fraction = (v, whole) => Math.round(Math.min(1, Math.max(0, v / whole)) * 1e4) / 1e4;
  const box = (rects) => [
    fraction(Math.min(...rects.map((r) => r.l)), innerWidth), fraction(Math.min(...rects.map((r) => r.t)), innerHeight),
    fraction(Math.max(...rects.map((r) => r.r)), innerWidth), fraction(Math.max(...rects.map((r) => r.b)), innerHeight),
  ];
  /** The words of a block that these elements of it hold, as they are read. */
  const read = (block, owners) => {
    const walker = document.createTreeWalker(block, 5);
    let words = "";
    let last = null;
    let gap = false;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1) {
        gap ||= parts(n);
        continue;
      }
      const owner = n.parentElement;
      if (!owners.has(owner) || !/\S/.test(n.data)) continue;
      if (last && (gap || !(last.contains(owner) || owner.contains(last)))) words += " ";
      words += n.data;
      [last, gap] = [owner, false];
    }
    return tidy(words);
  };
  /** The lines the page says it draws on its canvases, with the box it gives each. */
  const named = (second) => {
    if (typeof window.texts !== "function") return [];
    const lines = window.texts(second);
    const whole = (l) => typeof l?.text === "string" && [l.x, l.y, l.w, l.h].every(Number.isFinite);
    if (!Array.isArray(lines) || !lines.every(whole)) {
      throw Error("window.texts has to give a list of { text, x, y, w, h }, the last four in pixels");
    }
    return lines.map(({ text, x, y, w, h }) => ({ words: tidy(text), rect: { l: x, t: y, r: x + w, b: y + h } }));
  };
  return (second) => {
    const list = [];
    const add = (kind, e, words, rects) => {
      if (!rects.length) return;
      const b = box(rects);
      const label = words !== null && words.length > ${LABEL_MAX} ? words.slice(0, ${LABEL_MAX - 1}) + "…" : words;
      if (b[2] > b[0] && b[3] > b[1]) list.push({ kind, tag: e.localName, label, box: b });
    };
    const blocks = new Map();
    for (const e of document.querySelectorAll("body *")) {
      if (!visible(e)) continue;
      const words = ownWords(e);
      const rects = words ? shown(e, wordRects(e)) : [];
      if (rects.length) {
        add("text", e, words, rects);
        let block = e;
        while (block !== document.body && INLINE.test(css(block).display)) block = block.parentElement;
        const known = blocks.get(block) ?? { rects: [], owners: new Set() };
        known.rects.push(...rects);
        blocks.set(block, known);
        known.owners.add(e);
      }
      if (MEDIA.test(e.localName)) add("media", e, null, shown(e, [flat(e.getBoundingClientRect())]));
    }
    for (const [block, { rects, owners }] of blocks) add("block", block, read(block, owners), rects);
    for (const { words, rect } of named(second)) if (words) add("text", { localName: "canvas" }, words, [rect]);
    return list;
  };
})()`;
