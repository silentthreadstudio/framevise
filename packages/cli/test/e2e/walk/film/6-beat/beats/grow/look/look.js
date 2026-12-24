// Draws inside the dot's box: a lighter core that follows its size.
const core = document.createElement("div");
core.style.cssText = "position:absolute;inset:30%;border-radius:50%;background:#ffd9a0";
document.getElementById("dot").append(core);
