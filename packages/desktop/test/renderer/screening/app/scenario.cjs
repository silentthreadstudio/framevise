/**
 * The screening room in the built app. Each step throws with what it saw. With SHOTS set it keeps a
 * picture of each state there; with MEASURE set it takes the full 200 seeks a format and holds the
 * median to 150 ms.
 */
const { MEASURE } = process.env;

module.exports = async ({ app, win }) => {
  const {
    pause,
    js,
    until,
    expect,
    step,
    journal,
    shot,
    both,
    approve,
    changes,
    click,
    type,
    press,
    go,
    loaded,
    readout,
    atFrame,
  } = require("./lib.cjs")({ app, win });

  /** The frame number on the picture that is on screen, read off its strip. */
  const PICTURE = `(() => {
    const video = document.querySelector('.screen-video[data-active]');
    const scale = Math.max(1, Math.floor((video.videoWidth * 0.8) / 96));
    const canvas = document.createElement('canvas');
    canvas.width = 96 * scale;
    canvas.height = 6 * scale;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    let n = 0;
    for (let bit = 0; bit < 16; bit++) {
      const [r] = context.getImageData((bit * 6 + 3) * scale, 3 * scale, 1, 1).data;
      if (r > 128) n |= 1 << bit;
    }
    return n;
  })()`;

  /** Does `act`, waits for the room to report frame `n`, and reads the picture. */
  const timed = (n, act) =>
    js(`new Promise((resolve) => {
      const readout = document.querySelector('.readout');
      let from;
      const done = (timedOut) => {
        clearTimeout(timer);
        watch.disconnect();
        resolve({ ms: performance.now() - from, picture: ${PICTURE}, said: readout.dataset.frame, timedOut });
      };
      const watch = new MutationObserver(() => readout.dataset.frame === '${n}' && done(false));
      watch.observe(readout, { attributes: true, attributeFilter: ['data-frame'] });
      const timer = setTimeout(() => done(true), 4000);
      from = performance.now();
      ${act};
    })`);
  const scrub = (n) => `(() => {
    const e = document.querySelector('.scrubber');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${n}');
    e.dispatchEvent(new Event('input', { bubbles: true }));
  })()`;
  const arrow = (key) =>
    `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, cancelable: true }))`;

  const measure = async (format, frames) => {
    const count = MEASURE ? 100 : 20;
    // A fixed seed: the same frames every run.
    let seed = 7;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    const results = [];
    const run = async (kind, n, act) => {
      const r = await timed(n, act);
      results.push({ kind, n, ...r, exact: !r.timedOut && r.picture === n });
    };
    let now = Number(await js(`${readout}.dataset.frame`));
    for (let i = 0; i < count; i++) {
      let n = random() % frames;
      if (n === now) n = (n + 1) % frames;
      await run("random", n, scrub(n));
      now = n;
    }
    // Runs of ten steps, forwards and back, from places across the film.
    for (let i = 0; i < count / 10; i++) {
      const by = i % 2 ? -1 : 1;
      let n = 20 + (random() % (frames - 40));
      await js(scrub(n));
      await atFrame(n);
      for (let k = 0; k < 10; k++) {
        n += by;
        await run(by > 0 ? "forward" : "back", n, arrow(by > 0 ? "ArrowRight" : "ArrowLeft"));
      }
    }
    const median = (list) => {
      const sorted = list.map((r) => r.ms).sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const p95 = results.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(results.length * 0.95)];
    const by = (kind) => median(results.filter((r) => r.kind === kind)).toFixed(1);
    const exact = results.filter((r) => r.exact).length;
    console.log(
      `MEASURE ${format}: ${exact}/${results.length} exact; median ${median(results).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (random ${by("random")}, forward ${by("forward")}, back ${by("back")})`,
    );
    const wrong = results.filter((r) => !r.exact);
    if (wrong.length) throw new Error(`not exact: ${JSON.stringify(wrong.slice(0, 5))}`);
    if (MEASURE && median(results) > 150) throw new Error(`median ${median(results)} ms`);
  };

  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");

  // The beat gate: both formats load, the player opens on frame 0.
  await go("beat-film.beat", `${readout}?.dataset.frame === '0' && !${approve}.disabled`);
  await expect("document.querySelectorAll('.screen-video').length === 2", "both formats mounted");
  await expect("document.activeElement.tagName === 'H1'", "focus on the title");
  await expect(`${readout}.dataset.frames === '600'`, "600 frames");
  await expect(`${PICTURE} === 0`, "frame 0 on screen");
  await measure("16x9 1920x1080", 600);

  // Keys, and a switch of format that keeps the frame.
  await press("Home");
  await atFrame(0);
  await press("ArrowRight", true);
  await atFrame(30);
  await press(".");
  await atFrame(31);
  await press(",");
  await atFrame(30);
  await press("End");
  await atFrame(599);
  await expect(`${PICTURE} === 599`, "last frame on screen");
  for (let i = 0; i < 5; i++) await press("ArrowRight");
  await atFrame(599);
  await js(scrub(137));
  await atFrame(137);
  await press("f");
  await until("document.querySelector('.screen-video[data-active]').videoWidth === 1080", "9x16");
  await atFrame(137);
  await expect(`${PICTURE} === 137`, "the same frame in 9x16");
  await measure("9x16 1080x1920", 600);
  await js(scrub(137));
  await atFrame(137);

  // The system's own keys: Tab walks the controls in reading order, and Space plays from the title.
  const key = async (keyCode, modifiers = []) => {
    for (const type of ["keyDown", "char", "keyUp"]) {
      if (type === "char" && keyCode !== "Space") continue;
      win().webContents.sendInputEvent({ type, keyCode, modifiers });
    }
    await pause(80);
  };
  const focused = () =>
    js(`(() => {
      const e = document.activeElement;
      const ring = getComputedStyle(e).outlineStyle !== 'none';
      return (e.getAttribute('aria-label') || e.textContent.trim() || e.tagName) + (ring ? '' : ' (no ring)');
    })()`);
  // A hidden page has no focus, and so no rings; this says it has, and takes the focus from nobody.
  win().webContents.debugger.attach();
  await win().webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {
    enabled: true,
  });
  await js("document.querySelector('h1').focus()");
  const order = [];
  for (let i = 0; i < 9; i++) {
    await key("Tab");
    order.push(await focused());
    if (order.at(-1).startsWith("Play")) await shot("keyboard-focus");
  }
  console.log(`MEASURE tab order: ${order.join(" > ")}`);
  if (order.some((o) => o.endsWith("(no ring)")))
    throw new Error(`no focus ring: ${order.join(" > ")}`);
  await js("document.activeElement.blur()");
  await js(scrub(100));
  await atFrame(100);
  await key("Right");
  await atFrame(101);
  await key("Left");
  await atFrame(100);
  await key("Space");
  await until(`${readout}.dataset.frame > 110`, "played by the Space key");
  await key("Space");
  await until("document.querySelector('.screen-video[data-active]').paused", "paused by Space");

  // Play moves on, Pause stops on a frame the readout and the picture agree on.
  await press("m");
  await expect("document.querySelector('.screen-video[data-active]').muted", "muted");
  await press(" ");
  await until(`${readout}.dataset.frame > 170`, "playing");
  await press(" ");
  await pause(600);
  await expect("document.querySelector('.screen-video[data-active]').paused", "paused");
  await expect(`${PICTURE} === Number(${readout}.dataset.frame)`, "paused on the frame it says");
  await press("m");

  // A key typed into the note is the note's.
  const before = await js(`${readout}.dataset.frame`);
  await js("document.querySelector('.field textarea').focus()");
  await press("ArrowLeft");
  await pause(300);
  await expect(`${readout}.dataset.frame === '${before}'`, "the note kept its arrow");
  await js("document.activeElement.blur()");
  await js(scrub(137));
  await atFrame(137);
  await both("beat-ready");

  // Decided here, the beat gate reaches the journal.
  await click(approve);
  await until("document.querySelector('.decided')", "decided");
  await pause(300);
  await expect(`${PICTURE} === 137`, "the picture stays after the decision");
  await expect("!document.querySelector('.screen-wait')", "nothing loads again");
  if (journal("beat-film", "beat").at(-1).verdict !== "approve") throw new Error("no approval");
  await both("beat-decided");

  // The rough cut: two takes side by side, and the pick goes with the decision.
  await go("cut-film.animatic", `document.querySelectorAll('.take').length === 2 && ${loaded}`);
  await atFrame(0);
  await expect("document.querySelectorAll('.screen-video').length === 4", "every take and format");
  await expect(`${approve}.disabled`, "no approval without a pick");
  await expect(`document.body.innerText.includes('Pick a take to approve.')`, "says why");
  await js(scrub(42));
  await atFrame(42);
  await press("t");
  await atFrame(42);
  await expect("document.querySelector('.take-watch[aria-pressed=true]')", "a take on screen");
  await both("rough-cut-unpicked");
  const onScreen = "document.querySelector('.screen-video[data-active]').dataset.path";
  const heard = (id) => `document.querySelector('[data-take=${id}] .take-heard').textContent`;
  await expect(`${heard("paper")} === 'Not played yet'`, "paper not played");
  // Picked, the second take is put on screen at the same frame.
  await click("document.querySelector('input[value=paper]')");
  await until(`${onScreen}.includes('paper')`, "shown");
  await atFrame(42);
  await until(`!${approve}.disabled`, "approvable once picked");
  await press(" ");
  await until(`${heard("paper")} === 'Played'`, "said it was played");
  await press(" ");
  await expect(`${heard("ledger")} === 'Not played yet'`, "ledger not played");
  await js(scrub(42));
  await atFrame(42);
  // The button's name, as it is read out, says which take.
  const named = async () => {
    const debug = win().webContents.debugger;
    const { nodes } = await debug.sendCommand("Accessibility.getFullAXTree");
    return nodes.find((n) => n.role?.value === "button" && n.name?.value.startsWith("Approve"))
      ?.name.value;
  };
  if ((await named()) !== "Approve paper") throw new Error(`button is ${await named()}`);
  await both("rough-cut-picked");
  // Left and opened again, the picked take is the one on screen.
  await js("location.hash = ''");
  await pause(200);
  await go("cut-film.animatic", `document.querySelectorAll('.take').length === 2 && ${loaded}`);
  await until(`${onScreen}.includes('paper')`, "opened on the pick");
  // Look at the other, decide: the room goes back to the one decided on.
  await press("t");
  await until(`${onScreen}.includes('ledger')`, "the other take");
  if ((await named()) !== "Approve paper") throw new Error("the button lost its take");
  await click(approve);
  await until("document.querySelector('.decided')", "decided");
  await until(`${onScreen}.includes('paper')`, "the picked take after deciding");
  const cut = journal("cut-film", "animatic").at(-1);
  if (cut.pick !== "paper") throw new Error(JSON.stringify(cut));
  await both("rough-cut-decided");

  // The film gate: a declared format with no render holds up approval.
  await go("last-film.film", `document.querySelector('.problems') && ${loaded}`);
  await atFrame(0);
  await expect(`${approve}.disabled`, "no approval with a format missing");
  await expect("document.body.innerText.includes('No file for 9:16.')", "names it");
  await type(".field textarea", "The vertical cut is missing.");
  await until(`!${changes}.disabled`, "it can still be sent back");
  await both("film-missing");
  await press("f");
  await until("document.querySelector('.screen-frame .missing')", "says there is no file");
  await until(
    "document.querySelector('.readout').textContent === 'No picture'",
    "no position shown",
  );
  await both("film-missing-format");

  // Half written, it is not all there; whole, it loads with Load again.
  await step("vertical-cut");
  win().webContents.reload();
  await pause(300);
  await until(`document.querySelector('.problems') && ${loaded}`, "reloaded");
  await until("document.body.innerText.includes('Not all there')", "said it is not whole");
  await expect(`${approve}.disabled`, "Approve is off");
  await both("film-cut-short");
  await step("vertical-whole");
  await js("document.querySelector('#why-not .load-again').focus()");
  await click("document.querySelector('#why-not .load-again')");
  await until(`!document.querySelector('.problems') && !${approve}.disabled`, "whole again");
  await expect(
    "document.querySelector('.facts').textContent.includes('640 × 360')",
    "the size is still said",
  );
  await expect(`${readout}.dataset.frames === '90'`, "the frame count is the file's");
  await until("document.activeElement.id === 'why-not'", "kept focus where the button was");
  await expect("document.body.innerText.includes('Everything loaded this time.')", "says so");
  await both("film-ready");

  // A file that shows and whose bytes do not arrive to be checked holds up approval.
  let unsent = true;
  // The reads of the check, not the one byte that asks how long the file is.
  const headers = win().webContents.session.webRequest;
  headers.onBeforeSendHeaders({ urls: ["http://*/*"] }, (d, done) => {
    const sized = Object.values(d.requestHeaders).includes("bytes=0-0");
    done({ cancel: unsent && !sized && d.resourceType === "xhr" && d.url.includes("-9x16.mp4") });
  });
  win().webContents.reload();
  await pause(300);
  await until(
    "document.body.innerText.includes('could not be checked in full') && document.querySelector('#why-not .load-again')",
    "said it was not checked",
  );
  await expect(`${approve}.disabled && !document.querySelector('.check')`, "held, with no tick");
  await both("film-unread");
  unsent = false;
  headers.onBeforeSendHeaders(null);
  await click("document.querySelector('#why-not .load-again')");
  await until(`!${approve}.disabled`, "checked on the next try");

  // A silent engine is said to be silent, and can be asked again.
  let mute = true;
  win().webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, (d, done) => {
    done({ cancel: mute && d.url.includes("/room/v0/films/beat-film?") });
  });
  const tryAgain =
    "[...document.querySelectorAll('button')].find((b) => b.textContent === 'Try again')";
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/beat-film.beat");
  await until(
    `document.body.innerText.includes('The engine did not answer.') && ${tryAgain}`,
    "silent",
  );
  await expect("!document.body.innerText.includes('Check the link')", "the link is not blamed");
  await both("beat-silent");
  await click(tryAgain);
  await until("document.body.innerText.includes('Tried again 1 time.')", "answered the second try");
  mute = false;
  await click(tryAgain);
  await until(`${readout}?.dataset.frame === '0' && ${loaded}`, "opened on the next try");
  win().webContents.session.webRequest.onBeforeRequest(null);
  await go("last-film.film", `${readout}?.dataset.frame === '0' && !${approve}.disabled`);

  // A file at another rate and with no sound is not approved.
  await step("vertical-wrong");
  win().webContents.reload();
  await pause(300);
  await until(`document.querySelector('.problems') && ${loaded}`, "reloaded");
  await until("document.body.innerText.includes('runs at 25 fps')", "said the rate");
  await expect(`${approve}.disabled`, "Approve is off");
  await press("f");
  await until("document.body.innerText.includes('no sound track')", "said there is no sound");
  await both("film-wrong-rate");
};
