/**
 * The film is watched while it is being made: a scene comes in the place of its sketch while it
 * plays and while it stands, he comments on a sketch, and there is no yes before all of it is there.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const hand = require("./hand.cjs");

const { ROOT, FRAMEVISE_HOME } = process.env;

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, ...own } = lib({ app, win });
  const { key, type, press } = await hand(win());
  const calm = (on) =>
    win().webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: on ? "reduce" : "no-preference" }],
    });
  /** Those at work move on and on: for a picture they stand. */
  const shot = async (...of) => {
    await calm(true);
    await own.shot(...of);
    await calm(false);
  };
  const { page } = JSON.parse(readFileSync(join(FRAMEVISE_HOME, "engine.lock"), "utf8"));
  const post = async (path, body = {}) => {
    const response = await fetch(`http://127.0.0.1:${page}/room/v0/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
  };
  const turn = (what, film = "grows") => post(`turn/${film}`, what);
  const sent = () =>
    readFileSync(join(ROOT, "sent.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter(({ path }) => path === "messages");
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });

  const video = "document.querySelector('.see-one video:not([aria-hidden])')";
  const path = `${video}?.dataset.path`;
  const ready = `document.querySelector('.player .play:not(:disabled)') && document.querySelector('.scene[data-drawn]')`;
  const state = (i) => `document.querySelectorAll('.tl-scenes li')[${i}]?.dataset.state`;
  const here = "document.querySelector('.see-here')?.innerText.replace(/\\n+/g, ' / ')";
  const tab = "document.querySelector('[data-here] .step-turn')?.textContent";
  /** Every picture that is drawn: whether the film plays, and where the clip on top stands. */
  const watch = () =>
    js(`(() => {
      window.seen = [];
      const look = () => {
        const on = ${video};
        window.seen.push({
          playing: document.documentElement.dataset.playing !== undefined,
          there: Boolean(on) && on.readyState >= 2 && on.videoWidth > 0 && !on.paused,
          at: on?.currentTime ?? -1,
          now: performance.now() / 1000,
          path: on?.dataset.path,
          comes: document.querySelector('[data-comes]') !== null,
        });
        window.looks = requestAnimationFrame(look);
      };
      look();
    })()`);
  const watched = () => js("cancelAnimationFrame(window.looks); window.seen");

  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await go("grows.cut", `${ready} && ${path} === 'growing/1.mp4'`);
  await expect(`${tab} === '1 of 9 ready'`, "the tab says how many are ready");
  await expect(
    `${state(5)} === 'ready' && ${state(2)} === 'making' && ${state(0)} === 'sketch'`,
    "each as it stands",
  );
  await expect(
    "document.querySelectorAll('.scene-by .crew[data-works]').length === 2",
    "two are at work",
  );
  await expect("!document.querySelector('.key-yes')", "no yes");
  await expect(
    "document.body.innerText.includes('You can say yes when every scene is ready.')",
    "and why",
  );
  await shot("grow-start", 1440, 900);

  // It plays, and the scene he is in comes over its sketch.
  await js("document.querySelectorAll('button.scene')[2].click()");
  await until(`${here} === 'First fold / Sketch, being made now'`, "the sketch he is on");
  await expect(
    "document.querySelector('.bar-write').placeholder === 'Say it before it is made'",
    "the field says so",
  );
  await js("document.querySelectorAll('button.scene')[1].click()");
  await press(".player .play");
  await until(`${here}?.startsWith('First fold')`, "it came to the sketch");
  await watch();
  await turn({ ready: [2], making: { 0: "h-move", 4: "h-draw" } });
  await until(`${path} === 'growing/2.mp4' && ${state(2)} === 'ready'`, "the scene is ready");
  const seen = await watched();
  for (const [i, one] of seen.entries()) {
    if (!one.playing || !one.there)
      throw new Error(`it stopped: ${JSON.stringify(seen.slice(Math.max(0, i - 3), i + 3))}`);
    const last = seen[i - 1];
    // The film's clock goes as the page's does, however few pictures a slow machine draws.
    if (last && Math.abs(one.at - last.at - (one.now - last.now)) > 0.25) {
      throw new Error(`it jumped from ${last.at} to ${one.at}`);
    }
  }
  await until(
    "document.querySelector('.page [role=status]:not(.notices)').textContent === '“First fold” is ready. 2 of 9 ready.'",
    "told once",
  );
  await expect(`${tab} === '2 of 9 ready'`, "the tab counts on");

  // While it stands, the second stays his, and so do his words.
  if (await js("document.documentElement.dataset.playing !== undefined"))
    await press(".player .play");
  await js("document.querySelectorAll('button.scene')[4].click()");
  await until(`${here} === 'Alarm / Sketch, being made now'`, "on a sketch");
  await key("ArrowRight");
  await press(".bar-write");
  await type("Let it ring twice");
  const stood = await js("document.querySelector('.readout').dataset.wanted");
  await turn({ ready: [0], making: { 1: "h-move", 4: "h-draw" } });
  await until(`${path} === 'growing/3.mp4' && ${state(0)} === 'ready'`, "another scene is ready");
  await expect(
    `document.querySelector('.readout').dataset.wanted === '${stood}'`,
    "the same second",
  );
  await expect("document.querySelector('.bar-write').value === 'Let it ring twice'", "his words");

  // His comment goes, and is on its second under the line.
  await press(".key-now");
  await until("document.querySelector('.pin[data-tone=team]')", "the team has it");
  const [message] = sent();
  const [note] = message?.body.notes ?? [];
  if (note?.text !== "Let it ring twice" || Math.abs(note.time - Number(stood) / 30) > 0.02) {
    throw new Error(`sent: ${JSON.stringify(message)}`);
  }
  await shot("grow-comment", 1440, 900);
  await watch();
  await turn({ ready: [4, 1], making: { 3: "h-draw", 6: "h-move" } });
  await until(
    "document.querySelector('.pin[data-tone=done]')",
    "its scene came, with what he said",
  );
  await until(`${path} === 'growing/4.mp4' && ${here} === 'Alarm / Ready'`, "and is on screen");
  const came = await watched();
  if (!came.some(({ comes }) => comes)) throw new Error("it did not come over its sketch");
  await expect(`${tab} === '5 of 9 ready'`, "five of nine");
  await shot("grow-half", 1440, 900);

  // Its frames too, and they stay open when a scene comes.
  await js("document.querySelectorAll('button.scene')[2].click()");
  await press(".stage-ways button:nth-of-type(2)");
  await until("document.querySelector('.page-see[data-frames]')", "the frames");
  await js(`(() => {
    window.shut = 0;
    const look = () => {
      if (!document.querySelector('.page-see[data-frames]')) window.shut++;
      window.looks = requestAnimationFrame(look);
    };
    look();
  })()`);
  const frame = await js("document.querySelector('.readout').dataset.wanted");
  await turn({ ready: [3], making: { 7: "h-draw", 6: "h-move" } });
  await until(`${path} === 'growing/5.mp4'`, "a new video under them");
  await until(
    "document.querySelectorAll('.fan canvas').length === 1 && document.querySelector('.scene[data-drawn]')",
    "those of the new video are there",
  );
  await expect(
    `(cancelAnimationFrame(window.looks), window.shut) === 0 && document.querySelector('.readout').dataset.wanted === '${frame}'`,
    "they stayed open, on the same frame",
  );
  await shot("grow-frames", 1440, 900);
  await press(".stage-ways button:nth-of-type(1)");
  await until("!document.querySelector('.page-see[data-frames]')", "the video again");

  for (const width of [1000, 1440, 1900]) {
    const high = { 1000: 700, 1440: 900, 1900: 1000 }[width];
    for (const film of ["grows", "grows-wide", "grows-tall"]) {
      if (film !== "grows")
        await turn(
          { ready: [2], making: { 3: "h-draw", 6: "h-move" }, again: { 2: "h-move" } },
          film,
        );
      await go(`${film}.cut`, ready);
      await js("document.querySelectorAll('button.scene')[2].click()");
      await until(`${here}?.startsWith('First fold')`, "the scene he pressed");
      await shot(`${film}-${width}`, width, high);
      await expect("document.documentElement.scrollWidth <= innerWidth", "nothing slides sideways");
    }
  }

  // Who asks for less movement sees it change at once.
  await go("grows.cut", ready);
  await js("document.querySelectorAll('button.scene')[6].click()");
  await until(`${here} === 'The crust / Sketch, being made now'`, "another sketch");
  await calm(true);
  await watch();
  await turn({ ready: [6], making: { 7: "h-draw", 8: "h-move" } });
  await until(`${here} === 'The crust / Ready'`, "its scene came");
  if ((await watched()).some(({ comes }) => comes)) throw new Error("it moved all the same");
  await calm(false);

  // The whole film is shown: now it is his turn.
  await post("show/grows");
  await until(`${tab} === 'Your turn' && document.querySelector('.key-yes')`, "his yes");

  // A film without sketches waits as before.
  await go("waits.cut", "document.querySelector('.see-title')");
  await expect(
    "document.querySelector('.seconds-ready') && !document.querySelector('.player')",
    "the wait",
  );
};
