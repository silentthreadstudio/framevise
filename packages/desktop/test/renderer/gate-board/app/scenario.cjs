/** What only the built app proves. Each step throws with what it saw. */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const run = require("../../electron-films.cjs");

const ROOT = process.env.ROOT;

module.exports = async ({ electron, app, win }) => {
  const requests = [];
  electron.session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["http://127.0.0.1/*"] },
    (details, done) => {
      const { Origin: origin, Range: range } = details.requestHeaders;
      requests.push({ url: details.url, method: details.method, origin, range });
      done({});
    },
  );
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const js = (code) => win().webContents.executeJavaScript(code);
  const until = async (code, what) => {
    console.log(`STEP until ${what}`);
    const end = Date.now() + 25_000;
    let last;
    while (Date.now() < end) {
      try {
        if (await js(`!!(${code})`)) return;
      } catch (error) {
        last = error;
      }
      await pause(50);
    }
    const page = await js("document.body.innerText").catch(() => "(no page)");
    throw new Error(`never ${what}${last ? ` (${last.message})` : ""}\n${page}`);
  };
  const expect = async (code, what) => {
    if (!(await js(`!!(${code})`))) {
      throw new Error(`not so: ${what}\n${await js("document.body.innerText")}`);
    }
  };
  const step = (name) => run(join(__dirname, "films.ts"), name, ROOT);
  const journal = (film, stage) =>
    JSON.parse(readFileSync(join(ROOT, "films", film, "decisions", `${stage}.json`), "utf8"))
      .decisions;

  const approve = "document.querySelector('.verdicts .primary')";
  const changes = "document.querySelector('.verdicts .secondary')";
  const click = (code) => js(`(${code}).click()`);
  const button = (label) =>
    `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('${label}'))`;
  // React listens for `input`, and reads the value the element's own setter stored.
  const type = (selector, text) =>
    js(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, ${JSON.stringify(text)});
      e.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  const go = async (gate, ready) => {
    app.emit("open-url", { preventDefault() {} }, `framevise://gate/${gate}`);
    const film = gate.split(".")[0];
    await until(
      `location.hash === '#gate/${gate}' && document.querySelector('.board')?.dataset.film === '${film}' && (${ready})`,
      `opened ${gate}`,
    );
  };
  const loaded =
    "!/^(Loading|Reading)/.test(document.getElementById('why-not')?.textContent ?? '')";

  // The app is open first, and the engine starts after it.
  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");

  // A tick holds for the files that were there when it was made.
  await go("bin-film.research", `document.querySelector('.check') && ${loaded}`);
  await click("document.querySelector('.check input')");
  await until(`!${approve}.disabled`, "approvable once ticked");
  await step("bin-again");
  await until("!document.querySelector('.check input').checked", "unticked by the new round");
  await expect(`${approve}.disabled`, "Approve waits for another look");

  // A pick and a note hold for the round they were made in.
  await go("concept-film.concept", `document.querySelector('.idea') && ${loaded}`);
  await click("document.querySelector('#pick-paper')");
  await type(".field textarea", "Ship the paper one.");
  await step("concept-again");
  await until("document.querySelector('.ideas').textContent.includes('CGI')", "round two shown");
  await until(loaded, "loaded");
  await expect("!document.querySelector('.idea [aria-pressed=true]')", "nothing picked");
  await expect("document.querySelector('.field textarea').value === ''", "the note is empty");
  await expect(
    "document.querySelector('.earlier').textContent.includes('Ship the paper one.')",
    "the words are kept",
  );

  // A decision with its pick reaches the journal, without the earlier words.
  // A digit typed into the note is a digit; anywhere else it picks, and focus goes with the pick.
  const digit = (code) =>
    js(`(${code}).dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))`);
  await digit("document.querySelector('.field textarea')");
  await expect("!document.querySelector('.idea [aria-pressed=true]')", "typing picks nothing");
  await digit("document.body");
  await until("document.activeElement.id === 'pick-ledger'", "picked by its number");
  await expect("document.querySelector('.picked-name').textContent === 'Idea 2, Ledger'", "named");
  await click(approve);
  await until("document.querySelector('.decided')", "decided");
  const [last] = journal("concept-film", "concept").slice(-1);
  if (last.pick !== "ledger" || last.note) throw new Error(JSON.stringify(last));

  await until("document.activeElement.id === 'verdict'", "focus on the verdict");
  await expect("document.title === 'Choose the storyboard · Two beats · Framevise'", "the title");

  // The next gate waiting is offered and opens only when asked for.
  await until("document.querySelector('.next-up button')", "offered what comes next");
  await expect("location.hash === '#gate/concept-film.concept'", "stayed on the decided gate");
  await click("document.querySelector('.next-up button')");
  await until("location.hash === '#gate/bin-film.research'", "went on to the next one");

  // Focus is never left on the page's body.
  await click(button("All films"));
  await until("document.activeElement.textContent === 'Your films'", "focus on the films heading");
  await expect("document.title === 'Films · Framevise'", "the films title");
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/nobody.research");
  await until(
    "document.activeElement.textContent === 'Nothing to review here'",
    "focus on a gate that is not there",
  );

  // An open still note holds up both verdicts and survives leaving the gate.
  const stills = `document.querySelectorAll('.still img').length === 2 && ${loaded}`;
  await go("still-film.styleframes", stills);
  await until(`!${approve}.disabled`, "approvable");
  // The page still moves in from the films, and what moves cannot be drawn on (move.ts).
  await until("!document.documentElement.matches(':active-view-transition')", "the page at rest");
  // A drag lands in source pixels, fitted to the window or at true pixels.
  const mouse = (type, x, y) =>
    win().webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  for (const scale of ["Fit to window", "True pixels"]) {
    await click(button(scale));
    await pause(200);
    const area = await js(`(() => {
      const layer = document.querySelector('.region-layer');
      layer.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = layer.getBoundingClientRect();
      return { x, y, width, height };
    })()`);
    const at = (share) => [
      Math.round(area.x + area.width * share),
      Math.round(area.y + area.height * share),
    ];
    mouse("mouseDown", ...at(0.25));
    mouse("mouseMove", ...at(0.75));
    mouse("mouseUp", ...at(0.75));
    await until("document.querySelector('.note-form input')", `a region at ${scale}`);
    const box = await js("[...document.querySelectorAll('.note-form input')].map((i) => +i.value)");
    const near = [480, 270, 960, 540].every((v, i) => Math.abs(box[i] - v) <= 24);
    if (!near) throw new Error(`${scale}: ${box} drawn across ${JSON.stringify(area)}`);
    await click(button("Cancel"));
  }

  await click("document.querySelector('[id=\"note-quay-16x9\"]')");
  await type("#note-text", "The horizon is wrong.");
  await until(`${approve}.disabled && ${changes}.disabled`, "both verdicts held");
  await go("bin-film.research", "document.querySelector('.check')");
  await go("still-film.styleframes", stills);
  await expect("document.querySelector('#note-text').value === 'The horizon is wrong.'", "kept");
  await click(button("Keep note"));
  await until(`!${changes}.disabled`, "the kept note can be sent");

  // A passing load error on a whole still: said, never ticked past, and loaded again in place.
  let cancel = 0;
  /** A part of the URL of the reads the engine gives no answer to. */
  let mute;
  electron.session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://127.0.0.1/*"] },
    (details, done) => {
      if (mute && details.url.includes(mute)) return done({ cancel: true });
      const hit = details.resourceType === "image" && details.url.includes("16x9.png");
      if (hit && cancel > 0) cancel -= 1;
      else return done({});
      done({ cancel: true });
    },
  );
  const again = "document.querySelector('#why-not .load-again')";
  const pressAgain = () => js(`(${again}).focus(), (${again}).click()`);
  const said = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  const unshown = async () => {
    win().webContents.reload();
    await pause(300);
    await until(`${said("Did not show:")} && ${again} && ${loaded}`, "said it did not show");
    await expect(`${approve}.disabled`, "Approve is off");
    await expect("!document.querySelector('.check')", "no tick is offered");
    await expect("document.querySelector('.still img[hidden]')", "no broken-image icon");
  };
  cancel = 1;
  await unshown();
  await pressAgain();
  await until(`${said("Everything loaded this time.")} && !${approve}.disabled`, "shown");
  await until("document.activeElement.id === 'why-not'", "kept focus where the button was");
  // The same line takes what goes wrong next, so the focus on it is not dropped.
  await js("document.querySelector('.still img').dispatchEvent(new Event('error'))");
  await until(again, "said the next failure");
  await expect("document.activeElement.id === 'why-not'", "focus is not on the body");

  // Still not there after Load again: now, and only now, the tick is offered.
  cancel = 2;
  await unshown();
  await pressAgain();
  await until(
    `${said("still did not show after loading again")} && document.querySelector('.check')`,
    "offered",
  );
  await expect(`document.activeElement === ${again}`, "focus stays on Load again");
  await expect(`${approve}.disabled`, "Approve waits for the tick");
  await click("document.querySelector('.check input')");
  await until(`!${approve}.disabled`, "approvable once ticked");

  // Shown after Load again, checked or not, a file that fails later is said as it first was.
  await go("hum-film.research", `document.querySelector('.check') && ${loaded}`);
  await js("document.querySelector('audio').dispatchEvent(new Event('error'))");
  await until(`${said("Did not show:")} && ${again}`, "said the sound did not show");
  await pressAgain();
  await until(`${said("Cannot be checked here")} && !${again} && ${loaded}`, "the sound is back");
  await js("document.querySelector('audio').dispatchEvent(new Event('error'))");
  await until(`${said("Did not show:")} && ${again}`, "said the later failure");
  await expect(`${approve}.disabled && !document.querySelector('.check')`, "held, with no tick");
  await expect(`!${said("after loading again")}`, "not counted as tried");
  await go("still-film.styleframes", stills);

  // A still with a third of its bytes is not loaded, and the gate can still be sent back.
  await step("cut-still");
  win().webContents.reload();
  await pause(300);
  await until(`location.hash === '#gate/still-film.styleframes' && ${stills}`, "reloaded");
  await expect(
    "document.querySelector('.earlier').textContent.includes('The horizon is wrong.')",
    "the note on the earlier still is kept, not sent",
  );
  await until("document.body.innerText.includes('Not all there')", "said it is not whole");
  await type(".field textarea", "The wide still stops half way down.");
  await until(`${approve}.disabled && !${changes}.disabled`, "cut still: changes only");
  await step("whole-still");
  win().webContents.reload();
  await pause(300);
  await until(`${stills} && !${approve}.disabled`, "whole again");

  // With no engine there is nothing to load from: no button, and it loads by itself afterwards.
  const engine = () => JSON.parse(readFileSync(join(ROOT, "home", "engine.lock"), "utf8")).pid;
  cancel = 1;
  await unshown();
  process.kill(engine(), "SIGTERM");
  await until("document.querySelector('[data-part=bar]').dataset.engine !== 'online'", "gone");
  await expect(`!${again} && ${said("loads the files again then")}`, "no Load again offline");
  await step("start");
  await until(`${stills} && !${approve}.disabled`, "loaded again by itself");

  // A silent engine is said to be silent, not a bad link, and can be asked again.
  const tryAgain = button("Try again");
  const press = () => js(`(${tryAgain}).focus(), (${tryAgain}).click()`);
  const answers = async () => {
    mute = undefined;
    await js(`(${tryAgain}).focus(), (${tryAgain}).click()`);
  };
  await click(button("All films"));
  await until(
    "document.querySelector('.home[data-home=films] .films-grid .film-open')",
    "the films",
  );
  mute = "/room/v0/films/still-film?";
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/still-film.styleframes");
  await until(`${said("The engine did not answer.")} && ${tryAgain}`, "said the engine is silent");
  await expect(`!${said("Check the link")}`, "the link is not blamed");
  await press();
  await until(said("Tried again 1 time."), "answered the second try");
  await press();
  await until(said("Tried again 2 times."), "answered the third try");
  await answers();
  await until(`${stills} && !${approve}.disabled`, "opened on the next try");
  await expect("document.activeElement !== document.body", "focus is not on the body");
  mute = "/room/v0/films?";
  await click(button("All films"));
  await until(`${said("did not answer")} && ${tryAgain}`, "the films read is silent");
  await press();
  await until(said("Tried again 1 time."), "the films list answered the second try");
  await answers();
  await until(
    "document.querySelector('.home[data-home=films] .films-grid .film-open')",
    "listed on the next try",
  );
  await expect("document.activeElement.textContent === 'Your films'", "focus on the films heading");

  // film.json that did not come is said so, and Load again reads it.
  mute = "still-film/film.json";
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/still-film.styleframes");
  const silentShape = said("The engine did not answer when film.json was read.");
  await until(`${silentShape} && ${again}`, "said film.json did not come");
  await expect(`${approve}.disabled`, "Approve waits for film.json");
  mute = undefined;
  await pressAgain();
  await until(`${stills} && !${approve}.disabled`, "film.json read");
  await expect("document.activeElement !== document.body", "focus is not on the body");

  // A later read of the gate that fails says so at each try, and nothing claims all is well.
  mute = "/room/v0/films/still-film?";
  await js("document.querySelector('.still img').dispatchEvent(new Event('error'))");
  await until(again, "offered Load again");
  await pressAgain();
  const stale = said("Could not read the gate again");
  await until(`${stale} && ${stills} && !${again}`, "the files came, the gate did not");
  await expect(`!${said("Everything loaded this time.")}`, "no all is well beside a failure");
  await press();
  await until(said("Tried 2 times."), "answered the second try");
  await press();
  await until(said("Tried 3 times."), "answered the third try");
  await answers();
  await until(`!${stale}`, "read again");
  await expect("document.activeElement !== document.body", "focus is not on the body");

  // A video loads with range requests; cut, it cannot be approved.
  await go("cut-film.research", `document.querySelector('video') && ${loaded}`);
  await until(`!${approve}.disabled`, "a whole video can be approved");
  await step("cut-video");
  win().webContents.reload();
  await pause(300);
  await until(`document.querySelector('video') && ${loaded}`, "reloaded");
  await type(".field textarea", "The video stops early.");
  await until(`${approve}.disabled && !${changes}.disabled`, "cut video: changes only");

  // What follows a verdict is drawn once, after deciding and after a reload.
  await click(changes);
  await until("document.querySelector('.decided') && document.querySelector('.next-up')", "sent");
  const once = async () => {
    await expect("document.querySelectorAll('.next-up').length === 1", "one next-up");
    await expect(
      "[...document.querySelectorAll('.side summary')].filter((s) => s.textContent.startsWith('On this page')).length === 1",
      "one On this page",
    );
  };
  await once();
  win().webContents.reload();
  await pause(300);
  await until("document.querySelector('.decided') && document.querySelector('.next-up')", "back");
  await once();

  // Every request reached the engine as the room.
  const asked = requests.filter((r) => r.method !== "OPTIONS");
  const stranger = asked.find((r) => r.origin !== "framevise-room://app");
  if (stranger) throw new Error(`asked without the room's origin: ${JSON.stringify(stranger)}`);
  for (const [what, found] of [
    ["a fetch", asked.some((r) => r.url.includes("/room/v0/films/"))],
    ["the event stream", asked.some((r) => r.url.includes("/room/v0/events"))],
    ["a video range", asked.some((r) => r.url.includes("quay.mp4") && r.range)],
  ]) {
    if (!found) throw new Error(`no request seen for ${what}`);
  }
};
