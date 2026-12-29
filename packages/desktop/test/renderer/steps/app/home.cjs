/**
 * The first screen, all films and the tools in the built app. First over the real engine: the first
 * film opens by itself. Then with invented answers in its place, so that every state is seen; no
 * press there reaches the engine, and nothing is installed.
 */
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const run = require("../../electron-films.cjs");
const hand = require("./hand.cjs");
const fakes = require("./home-fakes.cjs");

const { ROOT } = process.env;
const HEIGHTS = { 1000: 720, 1440: 900 };

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const { key, type, press, allInReach, home, tabTo } = await hand(win(), pause);
  await home();
  const both = async (name, reach = true) => {
    for (const width of [1000, 1440]) {
      win().setContentSize(width, HEIGHTS[width]);
      await until(`innerWidth === ${width}`, `${width} wide`);
      await pause(350);
      const over = "document.documentElement.scrollWidth - document.documentElement.clientWidth";
      same(await js(over), 0, `${name} slides sideways at ${width}`);
      if (reach) await allInReach(name);
      await shot(`${name}-${width}`, width, HEIGHTS[width]);
    }
    await home();
  };
  /** The clipboard of the computer is left alone. */
  const clipboard = () =>
    js(
      "window.__clip = ''; navigator.clipboard.writeText = async (t) => { window.__clip = t; }; 0",
    );
  const text = (selector) => js(`document.querySelector('${selector}')?.textContent ?? ''`);
  const ground = () => js("getComputedStyle(document.querySelector('.step')).backgroundColor");

  await run(join(__dirname, "../../data/start.ts"));
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await until("document.querySelector('.home[data-home=first]')", "the first screen");

  // The first screen, over the real engine.
  await clipboard();
  await expect("document.activeElement.matches('.bar-write')", "the field has the keyboard");
  await both("page-first-empty");
  await type("A film about why ice floats");
  await both("page-first-writing");
  await press(".bar-act");
  await expect("document.querySelector('.bar-act').textContent === 'Use Claude Code'", "OpenCode");
  await press(".bar-main");
  await until("window.__clip", "copied");
  same(
    await js("window.__clip"),
    "Make a video with framevise: A film about why ice floats",
    "line",
  );
  await both("page-first-copied-opencode");
  await press(".bar-act");
  // New words that are not copied: the first film does not take the window from him.
  await press(".bar-write");
  await type(", and fish");
  await run(join(__dirname, "real-films.ts"), "look-tall", ROOT);
  await until("document.querySelector('.first-title')?.dataset.state === 'here'", "told of it");
  await pause(5_000);
  await expect("location.hash === '' || location.hash === '#'", "not opened while he writes");
  await both("page-first-film-here");
  // Back to the copied words: nothing is in the way, so it opens by itself.
  await press(".bar-write");
  for (const _ of ", and fish") await key("Backspace", "");
  await until("location.hash.startsWith('#gate/look-tall.')", "the first film opened by itself");

  // Real films on the films page: the pictures are read from the engine, a clip among them.
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/look-tall.looks");
  await pause(300);
  await press(".film-name");
  await until("document.querySelector('.home[data-home=films] .strip-part video')", "its clip");
  await pause(1_500);
  await both("page-films-real-one");

  // From here the answers are invented.
  const state = { films: [], unopened: undefined, tools: "ffmpeg", silent: false, sketches: false };
  const posts = [];
  const { debugger: debug } = win().webContents;
  const answer = (requestId, body, type = "application/json", code = 200) =>
    debug.sendCommand("Fetch.fulfillRequest", {
      requestId,
      responseCode: code,
      responseHeaders: [
        { name: "Content-Type", value: type },
        { name: "Access-Control-Allow-Origin", value: "*" },
        { name: "Access-Control-Allow-Headers", value: "content-type" },
      ],
      body: Buffer.from(body).toString("base64"),
    });
  debug.on("message", (_event, method, { requestId, request }) => {
    if (method !== "Fetch.requestPaused") return;
    const path = new URL(request.url).pathname.replace("/room/v0/", "");
    const on = async () => {
      if (path === "events") return debug.sendCommand("Fetch.continueRequest", { requestId });
      if (request.method === "OPTIONS") return answer(requestId, "", "text/plain", 204);
      if (request.method === "POST") {
        posts.push({ path, body: request.postData });
        if (path.startsWith("tools/")) {
          const [, id, what] = path.split("/");
          state.tools = what === "stop" ? "stopped" : "installing";
          return answer(
            requestId,
            JSON.stringify(fakes.tools(state.tools).find((t) => t.id === id)),
          );
        }
        return answer(requestId, JSON.stringify({ message: "not in this walk" }), undefined, 409);
      }
      if (path === "tools") {
        if (state.silent)
          return debug.sendCommand("Fetch.failRequest", { requestId, errorReason: "Failed" });
        return answer(requestId, JSON.stringify({ tools: fakes.tools(state.tools) }));
      }
      if (path === "films") {
        const { films, unopened } = state;
        return answer(requestId, JSON.stringify({ films, ...(unopened ? { unopened } : {}) }));
      }
      if (path.startsWith("films/")) {
        const slug = path.split("/")[1];
        return answer(requestId, JSON.stringify(fakes.detail(slug, state.sketches)));
      }
      if (path.startsWith("media/")) {
        const [, slug, file] = path.split("/");
        const [w, h, ground, one, two, kind] = fakes.PICTURES[slug] ?? fakes.PICTURES.loaf;
        const turned = file.match(/pic-(\d)/)?.[1];
        const shapes = ["boat", "pool", "kite"];
        return answer(
          requestId,
          fakes.art(w, h, ground, one, two, turned ? shapes[turned] : kind),
          "image/svg+xml",
        );
      }
      return debug.sendCommand("Fetch.continueRequest", { requestId });
    };
    on().catch((error) => console.log(`FAKE ${error.message}`));
  });
  await debug.sendCommand("Fetch.enable", { patterns: [{ urlPattern: "*/room/v0/*" }] });

  /** Leaves for the tools and comes back: all is read again. */
  const visit = async (films, unopened) => {
    Object.assign(state, { films, unopened });
    app.emit("open-url", { preventDefault() {} }, "framevise://gate/tools");
    await until("document.querySelector('.home[data-home=tools]')", "away");
    await press(".home-films");
    const part = films.length ? "films" : "first";
    await until(`document.querySelector('.home[data-home=${part}]')`, `the ${part}`);
    await until("[...document.images].every((i) => i.complete && i.naturalWidth)", "drawn");
    await pause(500);
  };

  await visit([fakes.ONE]);
  await both("page-films-one");
  await visit(fakes.THREE);
  await until("document.querySelector('.home .strip-part[aria-selected=true] img')", "faces");
  await pause(400);
  await both("page-films-three");
  const first = await ground();
  await press(".home .strip-part", { nth: 1 });
  await pause(900);
  if ((await ground()) === first) throw new Error("the ground did not follow the chosen film");
  await both("page-films-three-wide-chosen");
  await visit(fakes.MANY, fakes.GONE);
  await pause(600);
  await both("page-films-many", false);
  // Tall, wide and square thumbnails keep their shapes.
  const shapes = await js(
    "[...document.querySelectorAll('.home .strip-part')].map((p) => Math.round(p.querySelector('img,video,.strip-blank').getBoundingClientRect().width))",
  );
  console.log(`MEASURE thumbnail widths ${shapes.join(" ")}`);
  console.log(
    `MEASURE probe ${await js("(()=>{const l=document.querySelector('.home .parts-strip'),p=l.children[0],m=p.querySelector('img,video,.strip-blank'),c=getComputedStyle;return [innerWidth,p.getAttribute('style'),c(m).width,c(m).height,c(p).padding,c(p).backgroundColor,c(l).padding,c(l).height,c(l).backgroundColor,l.parentElement.className,c(l.parentElement).backgroundColor,p.className,m.tagName].join(' ; ')})()")}`,
  );
  await home();
  await press(".home .strip-part", { nth: 0 });
  for (let i = 1; i < 7; i++) await key("ArrowRight");
  await pause(900);
  await both("page-films-gone", false);
  await key("ArrowLeft");
  await pause(900);
  await both("page-films-done", false);
  for (let i = 0; i < 5; i++) {
    const name = await text(".home-title");
    if (name.startsWith("A very long")) break;
    await key("ArrowLeft");
  }
  await pause(900);
  await both("page-films-long-name", false);
  for (let i = 0; i < 6 && (await text(".home-title")) !== "Stuck"; i++) await key("ArrowRight");
  await pause(900);
  await both("page-films-stopped", false);
  await visit(fakes.THIRTY);
  await pause(900);
  await expect("document.querySelector('.film-more')", "says that there are more");
  await both("page-films-thirty", false);
  await home();
  await press(".film-more");
  await pause(900);
  await both("page-films-thirty-scrolled", false);

  // Finding, and a search without a hit.
  await visit(fakes.MANY);
  await type("kit");
  await until("document.querySelectorAll('.home .strip-part').length === 1", "one found");
  await both("page-films-find");
  for (const _ of "kit") await key("Backspace", "");
  await type("a film about why ice floats");
  await until("document.querySelector('.home-line')", "a new idea");
  await both("page-films-no-hit");
  await clipboard();
  await key("Enter");
  await until("window.__clip", "copied");
  same(
    await js("window.__clip"),
    "Make a video with framevise: a film about why ice floats",
    "line",
  );
  await both("page-films-no-hit-copied");
  await key("Escape");
  await press(".bar-act");
  await both("page-films-actions", false);
  await key("Escape");

  // The tools.
  const toolsAs = async (what, sel = "") => {
    state.tools = what;
    app.emit("open-url", { preventDefault() {} }, "framevise://gate/look-tall.looks");
    await pause(300);
    app.emit("open-url", { preventDefault() {} }, "framevise://gate/tools");
    await until(
      `document.querySelector('.home[data-home=tools] .tool-name') ${sel}`,
      `tools ${what}`,
    );
    await pause(500);
  };
  await toolsAs("ffmpeg");
  await both("page-install-ffmpeg-missing");
  await clipboard();
  await press(".tool-command button");
  same(await js("window.__clip"), "brew install ffmpeg", "the command");
  // Nothing was asked to install by looking.
  same(posts.filter((p) => p.path.startsWith("tools/")).length, 0, "no install without a press");
  await press(".bar-main");
  await until("document.querySelector('.tool-output')", "its output");
  same(posts.at(-1), { path: "tools/ffmpeg/install", body: "{}" }, "the press");
  await both("page-install-installing");
  state.tools = "done";
  await until("document.querySelector('.tool-ready')", "installed");
  await press(".tool-more");
  await both("page-install-done");
  await toolsAs("ffmpeg");
  await press(".bar-main");
  await until("document.querySelector('.bar-main').textContent === 'Stop'", "can stop");
  await press(".bar-main");
  await until("document.querySelector('.tool-state')", "stopped");
  same(posts.at(-1).path, "tools/ffmpeg/stop", "the stop");
  await both("page-install-stopped");
  await toolsAs("failed");
  await both("page-install-failed");
  await toolsAs("no-brew");
  await both("page-install-no-homebrew");
  await toolsAs("several");
  await both("page-install-several-missing");
  await press(".home .strip-part", { nth: 1 });
  await both("page-install-film-tools");
  await clipboard();
  await press(".tool-command button");
  await expect(
    "window.__clip.endsWith('animejs@5.1.0') && window.__clip.startsWith('npm install')",
    "copied whole",
  );
  await press(".home .strip-part", { nth: 2 });
  await both("page-install-voices");
  await press(".home .strip-part", { nth: 3 });
  await both("page-install-blender");
  await press(".home .strip-part", { nth: 4 });
  await both("page-install-uv");
  await toolsAs("all-there");
  await both("page-install-all-there");
  await press(".bar-write");
  await type("blend");
  await key("Enter");
  await until("document.querySelector('.tool-name').textContent === 'Blender'", "found by name");
  state.silent = true;
  await toolsAs(
    "ffmpeg",
    "&& document.querySelector('.tool-name').textContent.includes('did not')",
  );
  await both("page-install-no-answer");
  state.silent = false;
  await press(".bar-main");
  await until("document.querySelector('.tool-name').textContent === 'ffmpeg'", "answered again");

  // A note on one sketch of an intent.
  Object.assign(state, { films: fakes.THREE, unopened: undefined, sketches: true });
  await go("kite.intent", "document.querySelector('.step[data-step=intent] .strip-part img')");
  await press(".parts-strip .strip-part", { nth: 1 });
  await type("More light here");
  await expect(
    "document.querySelector('.bar-sel b').textContent === 'The middle'",
    "names the sketch",
  );
  await both("page-note-on-sketch", false);
  await home();
  await key("Enter");
  await until("document.querySelector('.bar-waiting')", "the note waits");
  await press(".bar-waiting");
  await until(
    "document.querySelector('.waits').textContent.includes('On The middle')",
    "on the sketch",
  );
  await key("Escape");
  await press(".bar-main");
  await pause(600);
  console.log(
    `MEASURE sent ${posts
      .filter((p) => !p.path.startsWith("tools/"))
      .map((p) => `${p.path} ${p.body}`)
      .join(" | ")}`,
  );
};
