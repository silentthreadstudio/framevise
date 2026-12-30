/** Loads a silent clip when it comes near, runs it while it is in sight, and rests it after. */
const still = matchMedia("(prefers-reduced-motion: reduce)");
let watched = false;

export function runClips(): void {
  if (watched) return;
  watched = true;
  const near = new IntersectionObserver(
    (seen) => {
      for (const { target, isIntersecting } of seen) {
        const clip = target as HTMLVideoElement;
        if (!isIntersecting || still.matches) {
          clip.pause();
          continue;
        }
        if (!clip.src) {
          clip.addEventListener("playing", () => clip.classList.add("runs"), { once: true });
          clip.src = clip.dataset.clip ?? "";
        }
        // A phone that saves its battery plays nothing by itself: the picture stays.
        clip.play().catch(() => {});
      }
    },
    { rootMargin: "25% 0px" },
  );
  for (const clip of document.querySelectorAll<HTMLVideoElement>("video[data-clip]")) {
    near.observe(clip);
  }
  still.addEventListener("change", () => {
    for (const clip of document.querySelectorAll<HTMLVideoElement>("video[data-clip]")) {
      near.unobserve(clip);
      near.observe(clip);
    }
  });
}
