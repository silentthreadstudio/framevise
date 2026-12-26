/**
 * What framevise runs inside a new page: it waits for the page to be ready, draws a second of it,
 * and waits until everything that second shows is there. It is put in before the page's own
 * scripts, so it keeps the browser's functions as they were. Whether each text's font is there is
 * asked by the script of `fonts/page.ts`, put in beside it.
 */
import { LIST } from "./elements.ts";

/** Why a page cannot be drawn, as the page itself tells it. */
export type PageFault =
  | { fault: "ready" | "draw" | "chip" }
  | { fault: "font" | "no font" | "clip" | "picture"; name: string };

/** The functions of `window.__fvPage`; each gives its `PageFault`, or nothing. */
export const IN_PAGE = `(() => {
  if (window !== top) return;
  const frame = requestAnimationFrame.bind(window);
  const doc = document;
  let chip = true;
  addEventListener("webglcontextlost", () => { chip = false; }, true);
  const nameOf = (url) => (url.startsWith("data:") || url.startsWith("blob:") ? "" : url);
  const familyOf = (f) => f.family.replace(/["']/g, "").toLowerCase();
  const nextFrame = () => new Promise((done) => frame(done));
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
      while (!v.error && (v.seeking || (v.networkState === 2 && v.readyState < 2))) await nextFrame();
      if (v.error || v.networkState === 3) return { fault: "clip", name: nameOf(v.currentSrc) };
    }
    return { early };
  };
  const draw = async (second, text) => {
    await window.draw(second, { text });
    for (const a of doc.getAnimations()) {
      a.pause();
      a.currentTime = second * 1000;
    }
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
      await draw(second, text);
      let after = await settled();
      if (after.early) {
        await draw(second, text);
        after = await settled();
      }
      if (after.fault) return after;
      await nextFrame();
      await nextFrame();
      if (!chip) return { fault: "chip" };
      // One the page names itself is there by now, however early it was first written with.
      const named = new Set([...doc.fonts].map((f) => familyOf(f)));
      const lost = window.__fvFonts().said.find((s) => !s.there && !named.has(s.named[0].toLowerCase()));
      if (lost) return { fault: "no font", name: lost.named[0] };
    },
    list: ${LIST},
  };
})();`;
