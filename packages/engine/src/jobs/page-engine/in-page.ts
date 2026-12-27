/**
 * What framevise runs inside a new page: it waits for the page to be ready, draws a second of it,
 * and waits until everything that second shows is there. It is put in before the page's own
 * scripts, so it keeps the browser's functions as they were. Whether each text's font is there is
 * asked by the script of `fonts/page.ts`, put in beside it.
 *
 * It works in the browser's own page and, for a whole film, in the page that the stage
 * (`stage.ts`) holds in a frame.
 */
import { LIST } from "./elements.ts";

/** Why a page cannot be drawn, as the page itself tells it. */
export type PageFault =
  | { fault: "ready" | "draw" }
  | { fault: "chip" }
  | { fault: "font" | "no font" | "clip" | "picture"; name: string }
  // The stage alone tells these.
  | { fault: "gone" | "size" }
  | { fault: "late"; name: string; second: number }
  | { fault: "paint" | "packing"; name: string };

/** The id of the frame in which the stage holds the page it films. */
export const STAGE_FRAME = "fv-stage-frame";
/** The function the browser gives a page that is filmed: it tells which picture is begun. */
export const TELL = "__fvTell";

/** The functions of `window.__fvPage`; each gives its `PageFault`, or nothing. */
export const IN_PAGE = `(() => {
  if (window !== top && frameElement?.id !== "${STAGE_FRAME}") return;
  const frame = requestAnimationFrame.bind(window);
  const doc = document;
  let chip = true;
  addEventListener("webglcontextlost", () => { chip = false; }, true);
  const nameOf = (url) => (url.startsWith("data:") || url.startsWith("blob:") ? "" : url);
  const familyOf = (f) => f.family.replace(/["']/g, "").toLowerCase();
  const nextFrame = () => new Promise((done) => frame(done));
  /** Waits until a clip that looks for its picture has it, or cannot have it. */
  const moved = (v) => new Promise((done) => {
    for (const what of ["seeked", "loadeddata", "error"]) v.addEventListener(what, done, { once: true });
  });
  /** Waits for the fonts, pictures and clips of the page; whether the page was drawn too early. */
  const settled = async () => {
    let early = false;
    // The browser asks for a font or a background only once it lays the page out.
    doc.body?.offsetHeight;
    if (doc.fonts.status === "loading") {
      early = true;
      await doc.fonts.ready;
    }
    const broken = [...doc.fonts].find((f) => f.status === "error");
    if (broken) return { fault: "font", name: broken.family.replace(/["']/g, "") };
    for (const i of doc.images) {
      if (i.complete ? i.naturalWidth || !i.currentSrc : i.loading === "lazy") continue;
      early ||= !i.complete;
      try {
        await i.decode();
      } catch {
        return { fault: "picture", name: nameOf(i.currentSrc) };
      }
    }
    for (const v of doc.querySelectorAll("video")) {
      // 3, no source, is also said for some frames before the first one is tried.
      for (let i = 0; i < 10 && v.networkState === 3 && !v.error; i++) await nextFrame();
      while (!v.error && (v.seeking || (v.networkState === 2 && v.readyState < 2))) await moved(v);
      if (v.error || v.networkState === 3) return { fault: "clip", name: nameOf(v.currentSrc) };
    }
    return { early };
  };
  const draw = async (second, text, draft) => {
    await window.draw(second, draft ? { text, draft } : { text });
    for (const a of doc.getAnimations()) {
      a.pause();
      a.currentTime = second * 1000;
    }
  };
  /** Draws a second with all it shows; why that cannot be, if it cannot. */
  const shown = async (second, text, draft) => {
    await draw(second, text, draft);
    let after = await settled();
    if (after.early) {
      await draw(second, text, draft);
      after = await settled();
    }
    return after.fault && after;
  };
  /** One picture of a film; a script that fails as its 3D goes is no fault of the script. */
  const pictured = async (second, draft) => {
    // So that this window, and not the stage, is where the page's script was called from: a
    // relative address it goes to is taken from there.
    await null;
    try {
      return await shown(second, true, draft);
    } catch (e) {
      await nextFrame();
      await nextFrame();
      if (chip) throw e;
      return { fault: "chip" };
    }
  };
  /** What a drawn page lacks that it does not wait for: its 3D, or a font it names. */
  const missing = () => {
    if (!chip) return { fault: "chip" };
    // One the page names itself is there by now, however early it was first written with.
    const named = new Set([...doc.fonts].map((f) => familyOf(f)));
    const lost = window.__fvFonts().said.find((s) => !s.there && !named.has(s.named[0].toLowerCase()));
    if (lost) return { fault: "no font", name: lost.named[0] };
  };
  window.__fvPage = {
    async ready() {
      if (!("ready" in window)) return { fault: "ready" };
      await window.ready;
      if (typeof window.draw !== "function") return { fault: "draw" };
      const { fault, name } = await settled();
      return fault && { fault, name };
    },
    async draw(second, text) {
      const fault = await shown(second, text);
      if (fault) return fault;
      await nextFrame();
      await nextFrame();
      return missing();
    },
    /** One picture of a film: it is painted by the stage, which waits for no frame of the browser. */
    film: async (second, draft) => (await pictured(second, draft)) ?? missing(),
    /** Whether its 3D is gone, which the browser tells only after the picture is drawn. */
    chip: () => (chip ? undefined : { fault: "chip" }),
    /** Draws the pictures from one to another that are not kept, for a page that remembers. */
    async before(from, to, fps, draft) {
      for (let picture = from; picture < to; picture++) {
        ${TELL}(String(picture));
        const fault = await pictured(picture / fps, draft);
        if (fault) return fault;
      }
    },
    list: ${LIST},
  };
})();`;
