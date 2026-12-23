/**
 * Ordinary pages whose takes once differed, by too little to see: what a layer is drawn from was
 * left to chance. Twelve takes of each, also in the gate.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { app, click, hold, html, record, same, say, server, skip } from "./pages.ts";

const TWELVE = 12;
const BOX = "width:200px;height:40px;background:#36c;";

const taken = (page: string, steps: TapeStep[]) =>
  same({ "index.html": page, "server.mjs": server("") }, steps, {}, TWELVE);

describe("takes of a page that moves are equal", { skip }, () => {
  // Known to differ now and then. Before the page's animation frames ran on the film's, no more
  // than 4 takes of 12 were alike.
  let sliding: ReturnType<typeof record>[] | undefined;
  const slides = () => {
    if (sliding) return Promise.all(sliding);
    const folder = app({
      "index.html": html(`<style>#hov{${BOX}margin-top:20px;transition:background .4s,transform .4s}
#hov:hover{background:#f80;transform:translateX(60px)}</style><div id="hov">hover</div>
<div id="q" style="width:40px;height:40px;background:#c33"></div><script>
const f = () => {
  q.style.transform = "translateX(" + (100 + 90 * Math.sin(performance.now() / 300)) + "px)";
  requestAnimationFrame(f);
};
requestAnimationFrame(f);</script>`),
      "server.mjs": server(""),
    });
    const steps: TapeStep[] = [hold(200), { do: "move", to: { page: "#hov" }, ms: 200 }, hold(500)];
    // One after another, as in `same`.
    sliding = [];
    let last: Promise<unknown> = Promise.resolve();
    for (let i = 0; i < TWELVE; i++) {
      const next: ReturnType<typeof record> = last.then(() => record(folder, steps));
      sliding.push(next);
      last = next;
    }
    return Promise.all(sliding);
  };

  test("most takes of a hover slide beside a box moved by animation frames are one", async () => {
    const takes = await slides();
    for (const take of takes) {
      assert.equal(take.hashes.events, takes[0]?.hashes.events);
      assert.deepEqual(take.errors, []);
    }
    const frames = takes.map((take) => take.hashes.frames);
    const alike = frames.map((one) => frames.filter((other) => other === one).length);
    assert.ok(Math.max(...alike) >= 9, `takes like each one: ${alike}`);
  });

  const faint =
    "not solved: 1 of 12 takes differed in frame 21, a 16x64 px patch, by up to 40/255 levels;" +
    " in another run 1 of 12 differed in 7 frames";
  test("a hover slide beside a box moved by animation frames", { todo: faint }, async () => {
    const takes = await slides();
    for (const take of takes) assert.deepEqual(take.hashes, takes[0]?.hashes);
  });

  // Known to differ: one element that moves and fades at once is drawn from tiles of which the
  // browser chooses the ones to draw again. Larger tiles cure it, and change every take's pixels.
  const todo = "a layer that moves and fades may differ by a few levels at its edge";
  test("an element that enters, its from class taken off two frames later", { todo }, async () => {
    await taken(
      html(`<style>.p{${BOX}height:120px;transition:transform .4s,opacity .4s}
.from{transform:translateY(43px);opacity:0}</style><button id="go">go</button><div id="r"></div>
<script>go.onclick = () => {
  const p = document.createElement("div");
  p.className = "p from";
  p.textContent = "entered";
  r.append(p);
  requestAnimationFrame(() => requestAnimationFrame(() => p.classList.remove("from")));
};</script>`),
      [...click("#go"), hold(900)],
    );
  });

  test("an animation the page moves itself, by animation frames", async () => {
    await taken(
      html(`<button id="go">go</button><div id="s" style="${BOX}">scrubbed</div><script>
const a = s.animate({ transform: ["none", "translate(87px,11px)"] }, { duration: 1000, fill: "both" });
a.pause();
go.onclick = () => {
  const t0 = performance.now();
  const f = () => {
    const p = Math.min(1, (performance.now() - t0) / 500);
    a.currentTime = 999 * (1 - (1 - p) ** 3);
    if (p < 1) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
};</script>`),
      [...click("#go"), hold(900)],
    );
  });

  test("a toast whose page asks the server as its transition starts", async () => {
    const run = await taken(
      html(`<style>.t{${BOX}height:70px;position:fixed;right:20px;bottom:30px;opacity:0;
transform:translateY(calc(100% + 13px)) scale(.96);
transition:transform .35s cubic-bezier(.21,1.02,.73,1) .12s,opacity .35s ease .12s}
.t.show{opacity:1;transform:none}</style><button id="go">go</button><div class="t" id="t">Saved</div>
<script>const told = (what) => ${say("what")};
for (const e of ["transitionrun", "transitionstart", "transitionend"])
  t.addEventListener(e, (v) => told([e, v.propertyName, Math.round(performance.now())]));
go.onclick = async () => {
  await fetch("/save");
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 700);
};</script>`),
      [...click("#go"), hold(1500)],
    );
    assert.ok(run.said.length > 0, "no event");
  });

  test("a smooth scroll jumps, and the take says so", async () => {
    const run = await taken(
      html(`<button id="go">go</button><div id="s" style="height:200px;overflow:auto">
<div style="height:900px;background:linear-gradient(#c33,#36c)">x</div></div><script>
go.onclick = () => {
  s.scrollTo({ top: 400, behavior: "smooth" });
  setTimeout(() => ${say("s.scrollTop")}, 50);
};</script>`),
      [...click("#go"), hold(900)],
    );
    assert.deepEqual(run.said, [400]);
    assert.equal(run.notShown?.length, 1, run.notShown?.join(" "));
    assert.match(run.notShown?.[0] as string, /smooth scroll is not shown.*requestAnimationFrame/);
  });

  test("a scroll that only the style makes smooth is named too", async () => {
    const run = await taken(
      html(`<style>#s{height:200px;overflow:auto;scroll-behavior:smooth}</style>
<a id="go" href="#end">go</a><div id="s"><div style="height:900px"></div><p id="end">end</p></div>`),
      [...click("#go"), hold(300)],
    );
    assert.match(run.notShown?.[0] as string, /smooth scroll is not shown/);
  });
});
