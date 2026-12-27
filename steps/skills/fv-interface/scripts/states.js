// A page that rearranges itself: the browser lays out every state, we carry each box from state to state, for any second.
// Text never gets stretched: boxes change their real size, words travel one by one.
// const m = fvStates(page, ['', 'two', 'three']);         the class names of the states, laid out by your CSS (grid, flex)
// m.draw(t, [{ at: 1, to: 1, spring: id => soft, late: id => .05 }]);   from `at` on, go to state 1
// Mark moving things with data-id. Words inside [data-words] move on their own. A spring is a function: seconds -> 0..1 (fv-motion, spring.js).
globalThis.fvStates = (page, states) => {
  for (const box of page.querySelectorAll("[data-words]"))
    box.innerHTML = box.textContent
      .trim()
      .split(/\s+/)
      .map(
        (w, i) => `<span data-id="${box.dataset.id}:${i}" style="display:inline-block">${w}</span>`,
      )
      .join(" ");
  const parts = [...page.querySelectorAll("[data-id]")],
    was = page.className,
    zoom = page.getBoundingClientRect().width / page.offsetWidth || 1;
  const shots = states.map((c) => {
    page.className = `${was} ${c}`.trim();
    const o = page.getBoundingClientRect();
    return parts.map((e) => {
      const r = e.getBoundingClientRect(),
        s = getComputedStyle(e),
        up = e.parentElement.closest("[data-id]"),
        b = up && page.contains(up) ? up.getBoundingClientRect() : o;
      return {
        box: [(r.left - b.left) / zoom, (r.top - b.top) / zoom, r.width / zoom, r.height / zoom],
        see: s.display === "none" || !r.width ? 0 : +s.opacity,
      };
    });
  });
  page.className = was;
  const { width, height } = getComputedStyle(page);
  Object.assign(page.style, { width, height, display: "block", position: "relative" });
  for (const e of parts)
    Object.assign(e.style, {
      position: "absolute",
      left: 0,
      top: 0,
      margin: 0,
      display: "block",
      boxSizing: "border-box",
      whiteSpace: e.dataset.id.includes(":") ? "nowrap" : "",
    });
  const calm = (t) => (t <= 0 ? 0 : 1 - Math.exp(-9 * t) * (1 + 9 * t));
  return {
    shots,
    parts,
    draw(t, moves) {
      parts.forEach((e, i) => {
        const id = e.dataset.id;
        let now = [...shots[0][i].box],
          see = shots[0][i].see,
          last = 0;
        for (const m of moves) {
          const k = (m.spring?.(id) ?? calm)(t - m.at - (m.late?.(id) ?? 0)),
            a = shots[last][i],
            b = shots[m.to][i];
          // a thing that was not there yet is born in its new place; a thing that leaves goes from its old one
          const A = a.see ? a.box : b.box,
            B = b.see ? b.box : a.box;
          if (!a.see && b.see && k > 0) now = [...b.box];
          else now = now.map((v, j) => v + (B[j] - A[j]) * k);
          see += (b.see - a.see) * Math.min(1, Math.max(0, k));
          last = m.to;
        }
        e.style.transform = `translate(${now[0]}px,${now[1]}px)`;
        if (!id.includes(":")) {
          e.style.width = `${Math.max(0, now[2])}px`;
          e.style.height = `${Math.max(0, now[3])}px`;
        }
        e.style.opacity = see;
      });
    },
  };
};
