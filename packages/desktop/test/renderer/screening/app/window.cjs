/**
 * The window's own parts in the built app: the current approval's colour, the count and the title
 * in the bar, what the menu offers, and a start whose engine answers and dies. The films list is
 * rewritten on its way to the page, through the debugger.
 */
const { rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { BUN, DESKTOP, ROOT } = process.env;

module.exports = async ({ app, win }) => {
  const { Menu } = require("electron");
  const h = require("./lib.cjs")({ app, win });
  const { js, until, expect, step, go, pause, shot, click } = h;
  const bar = "document.querySelector('[data-part=bar]')";
  await until(bar, "drawn");
  await step("make");
  await step("gates");
  await until(
    `${bar}.dataset.engine === 'online' && document.querySelector('.home[data-home=films] .strip-part')`,
    "films",
  );

  const offered = () =>
    ["all-films", "next-waiting"].map(
      (id) => Menu.getApplicationMenu().getMenuItemById(id).enabled,
    );
  const offers = async (all, next, when) => {
    await pause(200);
    const [a, n] = offered();
    if (a !== all || n !== next) throw new Error(`${when}: All Films ${a}, Next Waiting ${n}`);
  };
  await offers(false, true, "on the films");

  let rewrite = (films) => films;
  const debug = win().webContents.debugger;
  debug.attach();
  debug.on("message", async (_, method, params) => {
    if (method !== "Fetch.requestPaused") return;
    const { requestId, request, responseStatusCode, responseHeaders } = params;
    if (request.method !== "GET") return debug.sendCommand("Fetch.continueRequest", { requestId });
    const got = await debug.sendCommand("Fetch.getResponseBody", { requestId });
    const list = JSON.parse(Buffer.from(got.body, got.base64Encoded ? "base64" : "utf8"));
    list.films = rewrite(list.films);
    await debug.sendCommand("Fetch.fulfillRequest", {
      requestId,
      responseCode: responseStatusCode,
      responseHeaders: responseHeaders.filter((x) => x.name.toLowerCase() !== "content-length"),
      body: Buffer.from(JSON.stringify(list)).toString("base64"),
    });
  });
  await debug.sendCommand("Fetch.enable", {
    patterns: [{ urlPattern: "*/room/v0/films\\?*", requestStage: "Response" }],
  });
  const reread = async (change, ready) => {
    rewrite = change;
    win().webContents.reload();
    await pause(300);
    await until(`${bar}?.dataset.engine === 'online' && (${ready})`, `reread: ${ready}`);
  };
  await go("beat-film.beat", "document.querySelector('.approvals')");
  await offers(true, true, "on a film with others waiting");

  const size = async (width) => {
    win().setContentSize(width, 860);
    await until(`innerWidth === ${width}`, `${width} wide`);
  };
  /** The colour of the current mark beside the colour a token names. */
  const mark = (token) =>
    js(`(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--${token})';
      const want = getComputedStyle(probe).color;
      probe.remove();
      const li = document.querySelector('.approvals [aria-current]');
      return getComputedStyle(li, '::before').backgroundColor === want;
    })()`);
  /** The mark is drawn like the others: its name and line run its whole width. */
  const whole = `[...document.querySelectorAll('.approvals li')].every((li) =>
    Math.abs(li.firstElementChild.getBoundingClientRect().width - li.getBoundingClientRect().width) < 1)`;
  const current = "document.querySelector('.approvals [aria-current]')";
  await size(1440);
  if (!(await mark("owner"))) throw new Error("a waiting gate is not yellow");
  await reread(
    (films) => films.map((f) => ({ ...f, gate: f.film === "beat-film" ? null : f.gate })),
    `${current}?.textContent.includes('with your agent')`,
  );
  if (!(await mark("agent"))) throw new Error("the agent's approval is not blue");
  await expect(whole, "the agent's mark is as wide as its place");
  await shot("agent-has-it", 1440);

  const only = (films) =>
    films.map((f) => ({ ...f, gate: f.film === "beat-film" ? f.gate : null }));
  await reread(only, current);
  await offers(true, false, "on the only film that waits");
  const none = (films) => films.map((f) => ({ ...f, gate: null }));
  await reread(none, `${current}?.textContent.includes('with your agent')`);
  await offers(true, false, "with nothing waiting");

  // The count: one width from none to more than 99, so nothing beside it moves.
  const many = (n) => (films) => {
    const one = films.find((f) => f.film === "beat-film");
    const rest = Array.from({ length: n }, (_, i) => ({
      ...one,
      film: `more-${i}`,
      gate: { ...one.gate, gate_id: `more-${i}.beat` },
    }));
    return [...none(films), ...rest];
  };
  const places = () =>
    js(`JSON.stringify([...document.querySelectorAll('.bar > *, .approvals li')]
      .map((e) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().width)]))`);
  const name = "getComputedStyle(document.querySelector('.approvals li > span')).position";
  for (const width of [420, 1132, 1440]) {
    await size(width);
    const seen = new Set();
    for (const [n, said] of [
      [0, ""],
      [1, "1"],
      [12, "12"],
      [99, "99"],
      [120, "99+"],
    ]) {
      await reread(many(n), `document.querySelector('.count')?.textContent === '${said}'`);
      seen.add(await places());
      await shot(`count-${n}-${width}`, width);
      if (width === 1132) await expect(`${name} !== 'absolute'`, `names at 1132 with ${n}`);
    }
    if (seen.size !== 1) throw new Error(`${width}: the bar moves: ${[...seen].join(" / ")}`);
  }

  // A long title takes the room a wide window has; a short one keeps the usual width.
  const long = "A very long title about how the tide clock keeps the hours of a small harbour town";
  const titled = (title) => (films) =>
    films.map((f) => (f.film === "beat-film" ? { ...f, title } : f));
  const box = "document.querySelector('.bar-title')";
  const fits = `document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('.bar > *')].every((e, i, all) => e.getBoundingClientRect().right <=
      (all[i + 1]?.getBoundingClientRect().left ?? innerWidth) + 0.5)`;
  await reread(titled(long), `${box}.textContent.startsWith('A very long')`);
  for (const [width, least, most] of [
    [1440, 360, 420],
    [1132, 180, 180],
    [420, 120, 260],
  ]) {
    await size(width);
    const wide = await js(`Math.round(${box}.getBoundingClientRect().width)`);
    if (wide < least || wide > most) throw new Error(`a long title at ${width} is ${wide} wide`);
    await expect(fits, `the bar fits at ${width}`);
    await shot(`title-${width}`, width);
  }
  // A right-to-left title runs its own way, and stays over the line under it.
  await size(420);
  const hebrew = "שעון הגאות של עיר הנמל הקטנה ".repeat(3);
  await reread(titled(hebrew), `${box}.textContent.startsWith('שעון')`);
  await expect(
    `getComputedStyle(${box}.firstElementChild).direction === 'rtl' &&
    getComputedStyle(${box}.firstElementChild).textAlign === 'left' && ${fits}`,
    "a right-to-left title",
  );
  await shot("title-rtl", 420);
  await size(1440);
  await reread(titled("Kite"), `${box}.textContent.startsWith('Kite')`);
  await expect(`Math.round(${box}.getBoundingClientRect().width) === 180`, "a short title");
  rewrite = (films) => films;
  debug.detach();
  win().setContentSize(1280, 860);
  await go("beat-film.beat", "document.querySelector('.approvals')");

  // An engine that answers and then dies: the screen says so, however long it lived.
  const lock = join(ROOT, "home", "engine.lock");
  const running = () => JSON.parse(require("node:fs").readFileSync(lock, "utf8")).pid;
  const dies = join(ROOT, "dies.sh");
  const main = join(DESKTOP, "../engine/src/main.ts");
  writeFileSync(
    dies,
    `#!/bin/sh
"${BUN}" --no-env-file --config=/dev/null --tsconfig-override=/dev/null "${main}" serve &
P=$!
while [ ! -f "${lock}" ]; do sleep 0.02; done
sleep "$(cat "${ROOT}/life")"
kill -9 $P
exit 1
`,
    { mode: 0o755 },
  );
  const stopped = "document.querySelector('.not-running')";
  process.kill(running(), "SIGTERM");
  await until(stopped, "stopped");
  await offers(false, false, "while framevise is stopped");
  const button = `${stopped}?.querySelector('button')`;
  process.env.FRAMEVISE_ENGINE = dies;
  for (const life of ["0.1", "1", "4"]) {
    writeFileSync(join(ROOT, "life"), life);
    rmSync(lock, { force: true });
    await until(`${button}.textContent === 'Start framevise'`, "the button");
    await click(button);
    await until(
      `!${stopped}?.querySelector('.by-hand') && (!${button} ||
      ${button}.textContent === 'Starting framevise')`,
      "starting",
    );
    await until(
      `${stopped}?.querySelector('.by-hand')?.textContent.includes('framevise status')`,
      `said it failed, for an engine that lived ${life} s`,
    );
    await expect(`${button}.textContent === 'Start framevise'`, "the button is offered again");
    await expect(
      `document.querySelector('.not-running h1').getAttribute('aria-describedby') === 'did-not-start'`,
      "the heading says it failed",
    );
  }
  await shot("start-failed", 420, 790);
  delete process.env.FRAMEVISE_ENGINE;
  win().setContentSize(1280, 860);
  await click(button);
  await until(`!${stopped} && ${bar}.dataset.engine === 'online'`, "came back");
};
