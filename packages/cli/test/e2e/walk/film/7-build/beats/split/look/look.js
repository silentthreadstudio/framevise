// Draws inside each piece's box: the same lighter core as the dot.
for (const piece of document.querySelectorAll(".piece")) {
  const core = document.createElement("div");
  core.style.cssText = "position:absolute;inset:30%;background:#c4f5e1";
  piece.append(core);
}
