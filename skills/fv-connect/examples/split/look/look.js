// The look draws here: light, shadow, material. It runs after move.js at every time, so each part
// already stands where it is at that time. It draws nothing yet; the colours are in look.css.
// Keep the braces: move.js uses names of its own at the top level.
{
  const paint = (_t) => {};
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
