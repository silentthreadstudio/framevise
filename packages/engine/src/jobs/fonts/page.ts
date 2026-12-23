/**
 * The question framevise asks the page before each picture: is the first font each shown text names
 * there, and which letters does it hold. The browser's own font matching answers, so a font set by
 * a file, a variable, a script or the `font:` shorthand is one case. A letter is measured in the
 * family with `fv-none` behind it, a font of ours holding every character as an empty glyph 3 em
 * wide: what the family lacks measures exactly that.
 */

/** A table of `length` bytes, filled by `write` in big-endian 16 and 32 bit numbers. */
function table(
  length: number,
  write: (put: { u16(...v: number[]): void; u32(...v: number[]): void }) => void,
): Buffer {
  const bytes = Buffer.alloc(length);
  let at = 0;
  write({
    u16: (...values) => {
      for (const v of values) at = bytes.writeUInt16BE(v & 0xffff, at);
    },
    u32: (...values) => {
      for (const v of values) at = bytes.writeUInt32BE(v >>> 0, at);
    },
  });
  return bytes;
}

const padded = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);

/** A font of one empty glyph, 3 em wide, for every code point (cmap format 13). */
export function blankFont(name = "fv-none"): Buffer {
  const EM = 1000;
  const ADVANCE = 3000;
  const text = Buffer.from(name, "utf16le").swap16();
  const names = table(6 + 12 * 4, (w) => {
    w.u16(0, 4, 54);
    for (const id of [1, 2, 4, 6]) w.u16(3, 1, 0x409, id, text.length, 0);
  });
  const tables: Record<string, Buffer> = {
    "OS/2": table(78, (w) => {
      w.u16(0, ADVANCE, 400, 5, 0);
      w.u16(...Array<number>(11).fill(0));
      w.u32(0, 0, 0, 0, 0, 0);
      w.u16(0);
      w.u32(0x20202020);
      w.u16(0x40, 0, 0xffff, 800, -200, 0, 800, 200);
    }),
    cmap: table(12 + 28, (w) => {
      w.u16(0, 1, 3, 10);
      w.u32(12);
      w.u16(13, 0);
      w.u32(28, 0, 1, 0, 0x10ffff, 1);
    }),
    glyf: table(4, (w) => w.u32(0)),
    head: table(54, (w) => {
      w.u32(0x10000, 0x10000, 0, 0x5f0f3cf5);
      w.u16(0, EM);
      w.u32(0, 0, 0, 0);
      w.u16(0, 0, 0, 0, 0, 8, 2, 0, 0);
    }),
    hhea: table(36, (w) => {
      w.u32(0x10000);
      w.u16(800, -200, 0, ADVANCE, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1);
    }),
    hmtx: table(6, (w) => w.u16(ADVANCE, 0, 0)),
    loca: table(6, (w) => w.u16(0, 0, 0)),
    maxp: table(32, (w) => {
      w.u32(0x10000);
      w.u16(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0);
    }),
    name: Buffer.concat([names, text]),
    post: table(32, (w) => {
      w.u32(0x30000, 0);
      w.u16(0, 0);
      w.u32(0, 0, 0, 0, 0);
    }),
  };
  const tags = Object.keys(tables);
  const sum = (b: Buffer) => {
    const whole = padded(b);
    let total = 0;
    for (let i = 0; i < whole.length; i += 4) total = (total + whole.readUInt32BE(i)) >>> 0;
    return total;
  };
  let at = 12 + 16 * tags.length;
  const index: Buffer[] = [];
  const body: Buffer[] = [];
  for (const tag of tags) {
    const b = tables[tag] as Buffer;
    const entry = Buffer.alloc(16);
    entry.write(tag, 0, "latin1");
    entry.writeUInt32BE(sum(b), 4);
    entry.writeUInt32BE(at, 8);
    entry.writeUInt32BE(b.length, 12);
    index.push(entry);
    body.push(padded(b));
    at += padded(b).length;
  }
  const header = table(12, (w) => {
    w.u32(0x10000);
    w.u16(tags.length, 128, 3, tags.length * 16 - 128);
  });
  return Buffer.concat([header, ...index, ...body]);
}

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
  const NONE = "fv-none";
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|math|emoji|fangsong|-apple-system|BlinkMacSystemFont|-webkit-[a-z-]+)$/i;
  const face = new FontFace(NONE, Uint8Array.from(atob("@@FONT@@"), (c) => c.charCodeAt(0)));
  let blankOk = false;
  face.load().then(() => { blankOk = true; }, () => {});
  document.fonts.add(face);
  const ctx = new OffscreenCanvas(1, 1).getContext("2d");
  const measure = ctx.measureText.bind(ctx);
  const parsed = document.createElement("i").style;
  const has = (family, weight, style, c) => {
    ctx.font = style + " " + weight + " 100px " + family + ", " + NONE;
    return Math.abs(measure(c).width - 300) > 0.01;
  };
  const listOf = (v) => v.match(/"(?:[^"\\]|\\.)*"|[^,\s][^,]*/g) ?? [];
  const plain = (f) => f.trim().replace(/^["']|["']$/g, "");
  const same = (a, b) => plain(a).toLowerCase() === plain(b).toLowerCase();
  const OURS = "style[data-hyperframes-deterministic-fonts]";
  const renderers = (family) => [...document.querySelectorAll(OURS)].some((s) =>
    [...(s.sheet?.cssRules ?? [])].some((r) => same(r.style?.getPropertyValue("font-family") ?? "", family)));
  const good = new Set();
  let bad = new Map();
  const shadows = new Set();
  const unseen = new Set();
  const judge = (list, weight, style, text) => {
    const chars = [...new Set(text.normalize("NFC"))].filter((c) => !/[\p{Z}\p{C}\p{M}\p{Emoji_Presentation}\uFE0F]/u.test(c));
    if (!chars.length) return;
    const key = [list, weight, style, chars.sort().join("")].join("|");
    if (good.has(key)) return;
    const named = [];
    for (const f of listOf(list)) {
      if (GENERIC.test(f.trim())) break;
      named.push(f.trim());
    }
    if (!named.length) return void good.add(key);
    const faces = [...document.fonts].filter((f) => same(f.family, named[0]));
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
    const said = { named: named.map(plain), weight, style, there, exact, own: faces.length > 0 && renderers(named[0]), by };
    if (there && exact && !by[""]) good.add(key);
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
  const range = document.createRange();
  const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const walk = (root) => {
    const walker = document.createTreeWalker(root, 5);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3) {
        const e = n.parentElement ?? root.host;
        if (!n.data.trim() || !e || /^(script|style|title|noscript|template)$/i.test(e.localName) || !shown(e)) continue;
        range.selectNodeContents(n);
        const b = range.getBoundingClientRect();
        if (b.right <= 0 || b.bottom <= 0 || b.left >= innerWidth || b.top >= innerHeight || !b.width) continue;
        const s = getComputedStyle(e);
        judge(s.fontFamily, s.fontWeight, s.fontStyle, cased(s, n.data));
        continue;
      }
      if (n.shadowRoot) shadows.add(n.shadowRoot);
      if (/^i?frame$/.test(n.localName)) {
        try {
          const inner = n.contentWindow.__fvFonts();
          for (const x of inner.said) bad.set("frame" + JSON.stringify(x), x);
          for (const x of inner.unseen) unseen.add(x);
        } catch {
          unseen.add("a frame " + String(n.id || n.src).slice(0, 60));
        }
      }
      for (const p of ["::before", "::after"]) {
        const s = getComputedStyle(n, p);
        if (/^["']/.test(s.content) && shown(n)) judge(s.fontFamily, s.fontWeight, s.fontStyle, s.content.slice(1, -1));
      }
      if (/^(input|textarea)$/.test(n.localName) && shown(n)) {
        const s = getComputedStyle(n);
        judge(s.fontFamily, s.fontWeight, s.fontStyle, n.value || n.placeholder || "");
      }
    }
  };
  window.__fvFonts = () => {
    walk(document);
    for (const s of shadows) if (s.host.isConnected) walk(s);
    range.selectNodeContents(document.head);
    const said = [...bad.values()];
    bad = new Map();
    return { blankOk, said, unseen: [...unseen] };
  };
})();
`;

/** The script for `Page.addScriptToEvaluateOnNewDocument`. */
export const pageScript = () => SCRIPT.replace("@@FONT@@", blankFont().toString("base64"));
