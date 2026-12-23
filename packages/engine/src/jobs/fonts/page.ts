/**
 * The question framevise asks the page before each picture: is the first font each shown text names
 * there, and which letters does it hold. The browser's own font matching answers, so a font set by
 * a file, a variable, a script or the `font:` shorthand is one case. A letter is measured in the
 * family with `fv-none` behind it, a font of ours holding every character as an empty glyph 3 em
 * wide: what the family lacks measures exactly that.
 *
 * Asked about: every text node shown in the frame, in the page, its shadow roots and its frames;
 * `::before`, `::after`, `::first-letter`, `::first-line`, `::marker`; the value or placeholder of
 * a field; and `fillText` on a canvas. A face in error that would have drawn one of the letters is
 * told with its file.
 *
 * Known limits, what the browser can paint that is not asked about, so a stand-in there passes:
 * - a closed shadow root written in the HTML (no script can reach it);
 * - text of a worker's canvas (told as unchecked), of `drawElementImage`, and of WebGL drawn from
 *   glyphs of the page's own making;
 * - an SVG or other picture file, also as a background or through `object` and `embed`;
 * - what the browser itself writes: a `select`'s options, a button's or a file field's own label,
 *   date fields, the summary of a `details` that has none, a broken picture's `alt`, a
 *   `::placeholder` rule's font, the controls and captions of `video`, validation bubbles;
 * - text in a `clipPath` whose `svg` is off the frame, and a `symbol` of a hidden `svg` drawn by
 *   `use`;
 * - first drawn offline, a symbol the renderer's face of a family lacks and the whole family holds;
 * - `::scroll-marker`, `::scroll-button`, `@page` margin boxes;
 * - text outside the frame whose shadow or reflection falls inside it;
 * - a font the renderer draws in another's place under the name asked (Helvetica from Inter).
 */

/**
 * `fv-none`: a TrueType font of one empty glyph, 3 em wide, mapped from every code point (a `cmap`
 * of format 13), with just the tables a browser asks for.
 */
const BLANK_FONT = [
  "AAEAAAAKAIAAAwAgT1MvMiWaLnQAAACsAAAATmNtYXAAIQA0AAAA/AAAAChnbHlmAAAAAAAAASQA",
  "AAAEaGVhZF8TQOUAAAEoAAAANmhoZWEDIgryAAABYAAAACRobXR4C7gAAAAAAYQAAAAGbG9jYQAA",
  "AAAAAAGMAAAABm1heHAAAwACAAABlAAAACBuYW1lAZkR0wAAAbQAAABEcG9zdAADAAAAAAH4AAAA",
  "IAAAC7gBkAAFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "AAAgICAgAEAAAP//AyD/OAAAAyAAyAAAAAAAAQADAAoAAAAMAA0AAAAAABwAAAAAAAAAAQAAAAAA",
  "EP//AAAAAQAAAAAAAQAAAAEAAAAAAABfDzz1AAAD6AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "AAgAAgAAAAAAAAABAAADIP84AAALuAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQu4AAAAAAAAAAAA",
  "AAAAAAAAAQAAAAIAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAQANgADAAEECQABAA4AAAAD",
  "AAEECQACAA4AAAADAAEECQAEAA4AAAADAAEECQAGAA4AAABmAHYALQBuAG8AbgBlAAMAAAAAAAAA",
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
].join("");

/** A shown text, as the page tells it. */
export interface Said {
  /** The families its list names before any generic one, unquoted. */
  named: string[];
  weight: string;
  style: string;
  /** Whether the first is there: a face of it loaded, or the Mac has it. */
  there: boolean;
  /** Whether a loaded face has this weight and style; true of a font of the Mac. */
  exact: boolean;
  /** The files of the first's faces in error that would have drawn letters it lacks. */
  broken?: string[];
  /** Whether it is there and the browser left it out: `font-display: optional`. */
  skipped: boolean;
  /** Whether its faces are the ones the renderer put in the page. */
  own: boolean;
  /** Its letters by the first named family that holds each; `""` for those none holds. */
  by: Record<string, string>;
}

/** What the page answers before one picture. */
export interface Answer {
  /** Whether `fv-none` loaded: without it nothing was measured. */
  blankOk: boolean;
  said: Said[];
  /** Text drawn where the page cannot be asked. */
  unseen: string[];
}

// Runs in the film's page before its own scripts. `@@FONT@@` is `fv-none`.
const SCRIPT = String.raw`
(() => {
  if (window.__fvFonts) return;
  // Taken before the page's own elements: a document or a form gives their names in place of its
  // own properties (<img name="fonts">).
  const doc = document;
  const fontSet = doc.fonts;
  const reader = (proto, name) => {
    const { get, value } = Object.getOwnPropertyDescriptor(proto, name);
    return get ? (on) => get.call(on) : (on, ...args) => value.apply(on, args);
  };
  const find = reader(Document.prototype, "querySelectorAll");
  const walkerOf = reader(Document.prototype, "createTreeWalker");
  const headOf = reader(Document.prototype, "head");
  const ofDocument = ["styleSheets", "adoptedStyleSheets"].map((n) => reader(Document.prototype, n));
  const tagOf = reader(Element.prototype, "localName");
  const idOf = reader(Element.prototype, "id");
  const shadowOf = reader(Element.prototype, "shadowRoot");
  const visible = reader(Element.prototype, "checkVisibility");
  const parentOf = reader(Node.prototype, "parentElement");
  const textOf = reader(Node.prototype, "textContent");
  const rootOf = reader(Node.prototype, "getRootNode");
  const NONE = "fv-none";
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|math|emoji|fangsong|-apple-system|BlinkMacSystemFont|-webkit-[a-z-]+)$/i;
  const face = new FontFace(NONE, Uint8Array.from(atob("@@FONT@@"), (c) => c.charCodeAt(0)));
  let blankOk = false;
  face.load().then(() => { blankOk = true; }, () => {});
  fontSet.add(face);
  const ctx = new OffscreenCanvas(1, 1).getContext("2d");
  const measure = ctx.measureText.bind(ctx);
  const parsed = doc.createElement("i").style;
  const has = (family, weight, style, c) => {
    ctx.font = style + " " + weight + " 100px " + family + ", " + NONE;
    return Math.abs(measure(c).width - 300) > 0.01;
  };
  const listOf = (v) => v.match(/"(?:[^"\\]|\\.)*"|[^,\s][^,]*/g) ?? [];
  const plain = (f) => f.trim().replace(/^["']|["']$/g, "");
  const same = (a, b) => plain(a).toLowerCase() === plain(b).toLowerCase();
  const OURS = "style[data-hyperframes-deterministic-fonts]";
  const renderers = (family) => [...find(doc, OURS)].some((s) =>
    [...(s.sheet?.cssRules ?? [])].some((r) => same(r.style?.getPropertyValue("font-family") ?? "", family)));
  /** Every rule of a sheet, those of its imports and groups among them; undefined if unreadable. */
  const rulesOf = (sheet) => {
    const all = (rules) => [...rules].flatMap((r) => [r, ...(r.styleSheet ? rulesOf(r.styleSheet) ?? [] : []),
      ...(r.cssRules ? all(r.cssRules) : [])]);
    try { return all(sheet.cssRules); } catch {}
  };
  const sheetsOf = (root) => (root === doc ? ofDocument.flatMap((sheets) => [...sheets(doc)])
    : [...root.styleSheets, ...root.adoptedStyleSheets]);
  const weights = (w) => w.replace(/normal/g, "400").replace(/bold/g, "700").split(" ").map(Number);
  /** How far a face is from a weight and style in CSS's order of choice: the lower is taken. */
  const far = (f, w, upright) => {
    const [a, b = a] = weights(f.weight);
    const d = w >= a && w <= b ? 0
      : w >= 400 && w <= 500 ? (a > w && a <= 500 ? a - w : b < w ? 1000 + w - b : 2000 + a)
      : w < 400 ? (b < w ? w - b : 1000 + a - w) : (a > w ? a - w : 1000 + w - b);
    return ((f.style === "normal") === upright ? 0 : 1e4) + d;
  };
  const covers = (f, code) => f.unicodeRange.split(",").some((part) => {
    const [a, b = a.replaceAll("?", "F")] = part.trim().slice(2).split("-");
    return code >= parseInt(a.replaceAll("?", "0"), 16) && code <= parseInt(b, 16);
  });
  const described = (weight, style, range) =>
    [weights(weight || "400"), style || "normal", (range || "U+0-10FFFF").toUpperCase().replace(/\s/g, "")].join("|");
  /** The files the rules of these faces name, as written. */
  const filesOf = (family, faces) => {
    const wanted = new Set(faces.map((f) => described(f.weight, f.style, f.unicodeRange)));
    const rules = [doc, ...shadows].flatMap(sheetsOf).flatMap((s) => rulesOf(s) ?? []);
    return [...new Set(rules.flatMap((r) => {
      if (!(r instanceof CSSFontFaceRule)) return [];
      const get = (p) => r.style.getPropertyValue(p);
      if (!same(get("font-family"), family) ||
        !wanted.has(described(get("font-weight"), get("font-style"), get("unicode-range")))) return [];
      return [...get("src").matchAll(/url\("((?:[^"\\]|\\.)*)"\)/g)].map(([, at]) =>
        at.startsWith("data:") ? "data#" + (at.length - at.indexOf(",") - 1) + "#" + at.slice(Math.max(at.indexOf(",") + 1, at.length - 60)) : at.slice(0, 120));
    }))];
  };
  const good = new Set();
  let bad = new Map();
  const shadows = new Set();
  const unseen = new Set();
  const judge = (list, weight, style, text) => {
    // Private-use letters stay: they are what an icon font draws.
    const chars = [...new Set(text.normalize("NFC"))].filter((c) => !/[\p{Z}\p{Cc}\p{Cf}\p{Cs}\p{Cn}\p{M}\p{Emoji_Presentation}\uFE0F]/u.test(c));
    if (!chars.length) return;
    const key = [list, weight, style, chars.sort().join("")].join("|");
    if (good.has(key)) return;
    const named = [];
    for (const f of listOf(list)) {
      if (GENERIC.test(f.trim())) break;
      named.push(f.trim());
    }
    if (!named.length) return void good.add(key);
    // A page may clear its fonts, and ours with them.
    fontSet.add(face);
    const faces = [...fontSet].filter((f) => same(f.family, named[0]));
    const loaded = faces.filter((f) => f.status === "loaded");
    const there = loaded.length > 0 || (!faces.length && [...chars, "A", "a"].some((c) => has(named[0], weight, style, c)));
    const by = {};
    for (const c of chars) {
      const f = named.find((n) => has(n, weight, style, c));
      const k = f ? plain(f) : "";
      by[k] = (by[k] ?? "") + c;
    }
    const w = Number(weight);
    const exact = !faces.length || loaded.some((f) => {
      const [a, b = a] = f.weight.replace("normal", "400").replace("bold", "700").split(" ").map(Number);
      return w >= a && w <= b && (f.style === "normal") === (style === "normal");
    });
    const skipped = loaded.length > 0 && loaded.every((f) => f.display === "optional") &&
      ![...chars, "A", "a"].some((c) => has(named[0], weight, style, c));
    const said = { named: named.map(plain), weight, style, there, exact, skipped, own: faces.length > 0 && renderers(named[0]), by };
    if (faces.some((f) => f.status === "error")) {
      // Of each letter the family does not draw: was the face the browser would take one in error?
      const lost = new Set(chars.filter((c) => !has(named[0], weight, style, c)).flatMap((c) => {
        const able = faces.filter((f) => covers(f, c.codePointAt(0)));
        const best = Math.min(...able.map((f) => far(f, w, style === "normal")));
        return able.filter((f) => f.status === "error" && far(f, w, style === "normal") === best);
      }));
      if (lost.size) said.broken = filesOf(named[0], [...lost]);
    }
    if (there && exact && !skipped && !by[""] && !said.broken) good.add(key);
    bad.set(key, said);
  };
  for (const P of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
    for (const m of ["fillText", "strokeText"]) {
      const real = P.prototype[m];
      P.prototype[m] = function (t, ...a) {
        parsed.font = this.font;
        const w = parsed.fontWeight;
        judge(parsed.fontFamily, w === "normal" ? "400" : w === "bold" ? "700" : w, parsed.fontStyle, String(t));
        return real.call(this, t, ...a);
      };
    }
  }
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (o) {
    const root = attach.call(this, o);
    shadows.add(root);
    return root;
  };
  const offscreen = HTMLCanvasElement.prototype.transferControlToOffscreen;
  HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
    unseen.add("a canvas drawn by a worker");
    return offscreen.call(this);
  };
  const cased = (s, t) => (s.textTransform === "none" && !/small/.test(s.fontVariantCaps) ? t : t + t.toUpperCase() + t.toLowerCase());
  // One range, let go after each walk: every live range is moved at each change of the page.
  const range = doc.createRange();
  /** The slot each slotted node is drawn in: assignedSlot hides those of a closed root. */
  let slots = new Map();
  const slotsOf = (root) => {
    for (const s of root.querySelectorAll("slot")) for (const n of s.assignedNodes()) slots.set(n, s);
  };
  const above = (n) => {
    const known = slots.get(n) ?? parentOf(n);
    if (known) return known;
    const root = rootOf(n);
    return root === doc ? undefined : root.host;
  };
  /** Whether what e writes in style s is seen: a display: contents element has no box of its own. */
  const shown = (e, s) => {
    if (s.visibility !== "visible") return false;
    while (e && getComputedStyle(e).display === "contents") e = above(e);
    return !!e && visible(e, { opacityProperty: true });
  };
  const styled = (s, text) => judge(s.fontFamily, s.fontWeight, s.fontStyle, cased(s, text));
  /** What a computed content writes: its strings, a counter's digits and the quote marks. */
  const written = (content) => {
    if (content === "none" || content === "normal") return "";
    const value = content.replace(/url\("(?:[^"\\]|\\.)*"\)/g, "");
    let text = (value.match(/"(?:[^"\\]|\\.)*"/g) ?? []).map((q) => q.slice(1, -1).replace(
      /\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_, hex, c) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : c))).join("");
    if (/counters?\(/.test(value)) text += "0123456789";
    if (/-quote/.test(value)) text += "\u201C\u201D\u2018\u2019";
    return text;
  };
  // Symbol markers are drawn as shapes, by no font.
  const SHAPES = /^(none|disc|circle|square|disclosure-open|disclosure-closed)$/;
  // Asking every element its first letter and line costs, so only where a rule of its tree names
  // one. A sheet that cannot be read may.
  const firsts = (sheet) => rulesOf(sheet)?.some((r) => r.selectorText?.includes(":first-l")) ?? true;
  const pseudos = (n, s, lettered) => {
    for (const p of ["::before", "::after"]) {
      const g = getComputedStyle(n, p);
      const text = written(g.content);
      // Most have none, and whether it is seen costs more than what it writes.
      if (text && g.display !== "none" && shown(n, g)) styled(g, text);
    }
    if (s.display.includes("list-item")) {
      const m = getComputedStyle(n, "::marker");
      const type = s.listStyleType;
      const own = m.content !== "normal" ? written(m.content)
        : SHAPES.test(type) || s.listStyleImage !== "none" ? ""
        : /^["']/.test(type) ? type.slice(1, -1) : "0123456789.";
      if (shown(n, m)) styled(m, own);
    }
    if (lettered && s.display !== "inline" && s.display !== "contents") {
      for (const p of ["::first-letter", "::first-line"]) {
        const f = getComputedStyle(n, p);
        const other = f.fontFamily !== s.fontFamily || f.fontWeight !== s.fontWeight || f.fontStyle !== s.fontStyle;
        if (other && shown(n, f)) styled(f, textOf(n));
      }
    }
  };
  const walk = (root) => {
    const walker = walkerOf(doc, root, 5);
    const lettered = sheetsOf(root).some(firsts);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3) {
        const e = above(n);
        const inside = parentOf(n);
        if (!n.data.trim() || !e || /^(script|style|title|noscript|template)$/i.test(inside && tagOf(inside))) continue;
        const s = getComputedStyle(e);
        if (!shown(e, s)) continue;
        range.selectNodeContents(n);
        const b = range.getBoundingClientRect();
        if (b.right <= 0 || b.bottom <= 0 || b.left >= innerWidth || b.top >= innerHeight || !b.width) continue;
        styled(s, n.data);
        continue;
      }
      const shadow = shadowOf(n);
      if (shadow) {
        shadows.add(shadow);
        slotsOf(shadow);
      }
      const tag = tagOf(n);
      if (/^i?frame$/.test(tag) && getComputedStyle(n).opacity !== "0") {
        try {
          const inner = n.contentWindow.__fvFonts();
          for (const x of inner.said) bad.set("frame" + JSON.stringify(x), x);
          for (const x of inner.unseen) unseen.add(x);
        } catch {
          unseen.add("a frame " + String(idOf(n) || n.src).slice(0, 60));
        }
      }
      if (/^(head|script|style|meta|link|title|template|noscript|br)$/.test(tag)) continue;
      const s = getComputedStyle(n);
      const field = /^(input|textarea)$/.test(tag);
      const boxed = field && /^(checkbox|radio)$/.test(n.type);
      if (field && !boxed && !/^(hidden|range|color|image|password)$/.test(n.type) && shown(n, s)) {
        styled(s, n.value || n.placeholder || "");
      }
      // A replaced element draws no pseudo-element; a tick box and a radio button do.
      if (boxed || !/^(img|input|textarea|select|video|canvas|iframe|frame)$/.test(tag)) pseudos(n, s, lettered);
    }
  };
  window.__fvFonts = () => {
    slots = new Map();
    for (const s of shadows) if (s.host.isConnected) slotsOf(s);
    walk(doc);
    for (const s of shadows) if (s.host.isConnected) walk(s);
    range.selectNodeContents(headOf(doc));
    const said = [...bad.values()];
    bad = new Map();
    return { blankOk, said, unseen: [...unseen] };
  };
})();
`;

/** The script for `Page.addScriptToEvaluateOnNewDocument`. */
export const pageScript = () => SCRIPT.replace("@@FONT@@", BLANK_FONT);
