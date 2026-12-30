/** Brings his comments in the open talk before his eyes, and lights them up for a moment. */
import { ownKey } from "../use-clips.tsx";

const LIT_MS = 1_800;

export function pointOut(keys: readonly string[]): void {
  // The talk may only just open.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const own = new Set(keys.map(ownKey));
      const found = [...document.querySelectorAll<HTMLElement>(".talk > [data-note]")].filter(
        ({ dataset }) => own.has(dataset.note ?? ""),
      );
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      found[0]?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
      for (const one of found) {
        one.dataset.lit = "";
        setTimeout(() => delete one.dataset.lit, LIT_MS);
      }
    }),
  );
}
