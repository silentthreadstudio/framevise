/** The menu that fills the screen: it comes down over the page, and its words rise one by one. */
const SHEET = { duration: 520, easing: "cubic-bezier(0.7, 0, 0.15, 1)" };
const WORD = {
  duration: 560,
  easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
  fill: "backwards" as const,
};

export function runMenu(): void {
  const button = document.querySelector<HTMLButtonElement>("#menu-open");
  const menu = document.querySelector<HTMLDialogElement>("#menu");
  if (!button || !menu) return;
  const films = [...menu.querySelectorAll<HTMLVideoElement>("video")];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const sheet = [{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0)" }];
  button.hidden = false;
  let closing = false;

  const show = (page?: string | null) => {
    for (const film of films) {
      if (page) film.classList.toggle("on", film.dataset.page === page);
      if (!film.classList.contains("on") || !film.checkVisibility()) {
        film.pause();
        continue;
      }
      if (!film.src) film.src = film.dataset.src ?? "";
      // Without movement, or where nothing may play by itself, its first picture stays.
      if (still.matches) film.preload = "auto";
      else film.play().catch(() => {});
    }
  };

  button.addEventListener("click", () => {
    menu.showModal();
    // Not its first link, which would stand there marked before anybody used a key.
    menu.focus();
    document.documentElement.style.overflow = "hidden";
    show();
    if (still.matches) return;
    menu.animate(sheet, SHEET);
    for (const [i, word] of menu.querySelectorAll("li span").entries()) {
      word.animate([{ transform: "translateY(120%)" }, { transform: "none" }], {
        ...WORD,
        delay: 180 + i * 60,
      });
    }
  });

  const close = async () => {
    if (closing || !menu.open) return;
    closing = true;
    if (!still.matches) {
      await menu.animate(sheet, { ...SHEET, duration: 360, direction: "reverse" }).finished;
    }
    menu.close();
    closing = false;
  };
  menu.querySelector("#menu-close")?.addEventListener("click", close);
  menu.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  menu.addEventListener("close", () => {
    document.documentElement.style.overflow = "";
    for (const film of films) film.pause();
  });
  for (const link of menu.querySelectorAll("li a")) {
    for (const way of ["pointerenter", "focus"]) {
      link.addEventListener(way, () => show(link.getAttribute("href")));
    }
  }
  // Back from another page, the browser may show this one as it was left.
  addEventListener("pageshow", ({ persisted }) => persisted && menu.open && menu.close());
}
