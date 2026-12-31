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
const SIZES = [
  [1000, 700],
  [1440, 900],
  [1728, 1080],
];

module.exports = async ({ app, win }) => {
  const { js, until, expect, shot, pause } = lib({ app, win });
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const { type, press, hover, tabTo, key, allInReach, home } = await hand(win(), pause);
  await home();

  /** Words that do not fit where they stand: nothing on these pages is cut. */
  const CUT = `[...document.querySelectorAll('.home *, .bar *')].filter((e) => {
    if (e.closest('.sr-only, svg, .tool-output') || !e.checkVisibility()) return false;
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    return own && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline');
  }).map((e) => e.className + ': ' + e.textContent.slice(0, 50))`;
  const everySize = async (name) => {
    for (const [width, height] of SIZES) {
      win().setContentSize(width, height);
      await until(`innerWidth === ${width}`, `${name}, ${width} wide`);
      await pause(350);
      const over = "document.documentElement.scrollWidth - document.documentElement.clientWidth";
      same(await js(over), 0, `${name} slides sideways at ${width}`);
      const longer = "document.documentElement.scrollHeight - innerHeight";
      same(await js(longer), 0, `${name}, the window scrolls beside its page at ${width}`);
      const unseen = `[...document.querySelectorAll('.tool-output')].filter((e) =>
        e.scrollHeight - e.scrollTop - e.clientHeight > 2).length`;
      same(await js(unseen), 0, `${name}, the last line is out of view at ${width}`);
      same(await js(CUT), [], `${name}, words cut at ${width}`);
      await allInReach(name);
      await js("document.querySelector('.step.home')?.scrollTo(0, 0)");
      await shot(`${name}-${width}`, width, height);
    }
    await home();
  };
  /** The clipboard of the computer is left alone. */
  const clipboard = () =>
    js(
      "window.__clip = ''; navigator.clipboard.writeText = async (t) => { window.__clip = t; }; 0",
    );
  const text = (selector) => js(`document.querySelector('${selector}')?.textContent ?? ''`);
  const colour = (selector) => js(`getComputedStyle(document.querySelector('${selector}')).color`);

  await run(join(__dirname, "../../data/start.ts"));
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await until("document.querySelector('.home[data-home=first]')", "the first screen");

  // The first screen, over the real engine.
  await clipboard();
  await expect("!document.querySelector('.home :is(textarea, input)')", "nothing to write in");
  // From a checkout there is no command to link: the folder is first, in a home of the test.
  await until("document.querySelector('.start-folder')", "where his films go");
  same(await text(".start-folder strong"), "~/Framevise", "the folder that is offered");
  await everySize("hm-first-folder");
  await press(".start-go");
  await until("document.querySelector('.start-way [data-state=done]')", "the folder is set up");
  // What this computer has decides whether the tools come next: he looks at each.
  await until("!document.querySelector('.start-folder')", "goes on by itself");
  await press(".start-way button", { nth: 1 });
  await until(
    "document.querySelectorAll('.start-kit li').length === 5",
    "the four tools, and the voice",
  );
  await everySize("hm-first-tools");
  await press(".start-kit button");
  await until("document.querySelector('.start-inside .tool-site')", "about the first one");
  await everySize("hm-first-tool-open");
  await press(".start-way button", { nth: 2 });
  await until("document.querySelector('.start-two')", "the first film");
  await everySize("hm-first-film");
  await press(".snippet button");
  same(await js("window.__clip"), "framevise", "opens the Director in its own folder");
  await until("document.querySelector('.snippet button').textContent === 'Copied'", "says so");
  await press(".snippet button", { nth: 1 });
  same(
    await js("window.__clip"),
    "Make a 30 second video about why bread smells so good.",
    "the example",
  );
  await run(join(__dirname, "real-films.ts"), "look-tall", ROOT);
  await until("location.hash.startsWith('#gate/look-tall.')", "the first film opened by itself");

  // Real films on the films page: the pictures are read from the engine, a clip among them.
  await press(".film-name");
  await until("document.querySelector('.home[data-home=films] .film video')", "its clip");
  await until(
    "(() => { const v = document.querySelector('.film video'); return v.style.opacity === '' && v.currentTime > v.duration * 0.15; })()",
    "a frame from inside the clip",
  );
  await everySize("hm-films-real-one");

  // From here the answers are invented.
  const state = { films: [], unopened: undefined, tools: "ffmpeg", silent: false };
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
        const [, id, what] = path.split("/");
        if (path.startsWith("tools/")) {
          state.tools =
            what === "stop" ? "stopped" : id === "ffmpeg" ? "installing" : "libraries-installing";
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
        return answer(requestId, JSON.stringify(fakes.detail(path.split("/")[1])));
      }
      if (path.startsWith("media/")) {
        const [, slug] = path.split("/");
        const drawn = fakes.art(...(fakes.PICTURES[slug] ?? fakes.PICTURES.loaf));
        return answer(requestId, drawn, "image/svg+xml");
      }
      return debug.sendCommand("Fetch.continueRequest", { requestId });
    };
    on().catch((error) => console.log(`FAKE ${error.message}`));
  });
  await debug.sendCommand("Fetch.enable", { patterns: [{ urlPattern: "*/room/v0/*" }] });

  /** The page is loaded again, so that the row at the top reads the invented films too. */
  const visit = async (films, unopened) => {
    Object.assign(state, { films, unopened });
    await js("history.replaceState(null, '', '#')");
    win().webContents.reload();
    await pause(300);
    const cards = films.length + (unopened?.length ?? 0) + 1;
    await until(`document.querySelectorAll('.film').length === ${cards}`, `${cards} cards`);
    await until("[...document.images].every((i) => i.complete && i.naturalWidth)", "drawn");
    await pause(500);
  };

  state.tools = "ffmpeg";
  await visit([fakes.ONE]);
  await everySize("hm-films-one");
  await visit(fakes.STATES);
  same(
    await js("[...document.querySelectorAll('.film-state')].map((e) => e.textContent)"),
    ["Your turn, Big moment", "At work, Explore", "Done", "Paste it in Claude Code, add your idea"],
    "the states in words",
  );
  await expect("document.querySelector('[data-lead] .film').dataset.state === 'waiting'", "first");
  await expect("document.querySelector('.crew[data-works][data-who=scout]')", "the scout works");
  await expect("!document.querySelector('.home-find')", "no search for three films");
  // A film is being made, and ffmpeg is needed for it.
  same(await text(".home-tools"), "1 tool is missing", "what is missing");
  same(await colour(".home-tools"), await colour(".film-state"), "coral, as his turn");
  await everySize("hm-films-three-states");
  // Who asked his computer for less movement sees none.
  const moving = "document.querySelector('.step.home').getAnimations({ subtree: true }).length";
  const still = (value) =>
    debug.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
  await still("no-preference");
  await until(`${moving} > 0`, "the team moves while it works");
  await still("reduce");
  await until(`${moving} === 0`, "all stand still");
  await still("");
  await visit([fakes.STATES[2]]);
  await expect("!document.querySelector('.home-tools').hasAttribute('data-now')", "it can wait");
  await expect("!document.querySelector('[data-lead]')", "nothing waits, so none is large");
  await everySize("hm-films-all-done");
  await visit(fakes.MANY, fakes.GONE);
  await everySize("hm-films-many");
  await visit(fakes.NINE);
  await everySize("hm-films-nine");

  // Finding, only with more than eight.
  await press(".home-find input");
  await type("boat");
  await until("document.querySelectorAll('.film').length === 2", "two found");
  await everySize("hm-films-find");
  await key("Escape");
  await type("nothing like it");
  await until("document.querySelector('.home-none')", "says that there is none");
  await key("Escape");
  await until("document.querySelectorAll('.film').length === 10", "all again");
  await visit(fakes.THIRTY);
  await everySize("hm-films-thirty");

  // The keyboard goes to the first film and opens it.
  await visit(fakes.STATES);
  await tabTo("[data-lead] button.film");
  await shot("hm-films-focus", 1440, 900);
  await key("Enter");
  await until("location.hash === '#gate/kite.moment'", "opened with the keyboard");

  // The tools.
  const toolsAs = async (what, ready = "document.querySelector('.tool')") => {
    state.tools = what;
    app.emit("open-url", { preventDefault() {} }, "framevise://gate/kite.moment");
    await pause(300);
    app.emit("open-url", { preventDefault() {} }, "framevise://gate/tools");
    await until(`document.querySelector('.home[data-home=tools]') && ${ready}`, `tools ${what}`);
    await pause(500);
  };
  const row = (id) => `[data-tool=${id}]`;
  await toolsAs("all-there");
  await expect("document.querySelectorAll('[data-tool]').length === 6", "one list of all");
  await expect("!document.querySelector('[data-tool] .home-key')", "nothing to install");
  await expect("!document.querySelector('.home :is(textarea, input)')", "nothing to write in");
  await until("document.querySelector('[data-own=folder][data-tone=done]')", "his folder is kept");
  await everySize("hm-tools-all-ready");

  await toolsAs("two-missing");
  same(await text(`${row("film-tools")} .tool-state`), "2 of 6 missing", "how many");
  same(
    await js(`[...document.querySelectorAll('.part-state')].map((e) => e.textContent)`),
    ["Ready", "Ready", "Ready", "Ready", "Missing", "Missing"],
    "each library",
  );
  same(
    await js("new Set([...document.querySelectorAll('.tool-parts a')].map((a) => a.host)).size"),
    6,
    "six websites",
  );
  const command = await text(`${row("film-tools")} .snippet code`);
  same(command.match(/@\d/g)?.length, 2, "only the missing ones are named");
  await everySize("hm-tools-two-missing");
  await clipboard();
  await press(`${row("film-tools")} .snippet button`);
  same(await js("window.__clip"), command, "copied whole");
  // Nothing was asked to install by looking.
  same(posts.length, 0, "no install without a press");
  // Its name opens a row, and shows what would run.
  await press(`${row("blender")} .tool-name`);
  await until(`document.querySelector('${row("blender")} .snippet')`, "shows the command");
  same(posts.length, 0, "not installed by opening");
  await press(`${row("voices")} .tool-name`);
  await everySize("hm-tools-three-open");
  await hover(`${row("film-tools")} .snippet code`);
  await pause(300);
  await expect("!document.querySelector('.full-name, .tool [title]')", "no words float about");
  // One press on a closed row installs, and opens it.
  await press(`${row("film-tools")} .tool-name`);
  await press(`${row("film-tools")} .tool-head .home-key`);
  await until(`document.querySelector('${row("film-tools")}[data-tone=team] pre')`, "it runs");
  same(posts.at(-1), { path: "tools/film-tools/install", body: "{}" }, "the press");
  await everySize("hm-tools-libraries-installing");
  state.tools = "none-installing";
  await until("document.querySelector('[data-tool=film-tools][data-tone=done]')", "ready");
  await expect(
    "document.querySelector('.home > main > [role=status]').textContent === 'Film tools: Ready.'",
    "the end is told",
  );

  await toolsAs("other-version");
  await everySize("hm-tools-other-version");
  await toolsAs("none-of-them");
  same(await text(`${row("film-tools")} .tool-state`), "6 of 6 missing, optional", "it can wait");
  await press(`${row("film-tools")} .tool-name`);
  await everySize("hm-tools-no-library");
  await toolsAs("ffmpeg");
  await everySize("hm-tools-ffmpeg-missing");
  await press(`${row("ffmpeg")} .tool-head .home-key`);
  await until("document.querySelector('.tool-output')", "its output");
  await everySize("hm-tools-installing");
  await press(`${row("ffmpeg")} .tool-head .home-key`);
  await until("document.querySelector('[data-tool=ffmpeg][data-tone=yours]')", "stopped");
  same(posts.at(-1).path, "tools/ffmpeg/stop", "the stop");
  await everySize("hm-tools-stopped");
  await toolsAs("done");
  await toolsAs("failed");
  await expect(
    "document.querySelector('.tool-wrong').textContent.includes('Look at your connection')",
    "says what to try",
  );
  await everySize("hm-tools-failed");
  await toolsAs("no-brew");
  await everySize("hm-tools-no-homebrew");
  state.silent = true;
  await toolsAs("ffmpeg", "document.querySelector('.tools-none button')");
  await everySize("hm-tools-no-answer");
  state.silent = false;
  await press(".tools-none button");
  await until("document.querySelector('.tool')", "answered again");
};
