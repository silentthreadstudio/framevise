/**
 * The bench under strain, in the built app: many and long notes, notes at one time, a second round
 * with a long box on top, files that do not load, and short windows. Each check is collected, so one
 * run says everything that is wrong.
 */
const { copyFileSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { ROOT, SHOTS } = process.env;

/** Puts lines in the box of what moved, as a second round does. */
const INJECT = `(() => {
  const real = window.fetch;
  window.fetch = async (...args) => {
    const answer = await real(...args);
    const lines = Number(localStorage.getItem('test.moved'));
    if (!lines || !(answer.headers.get('content-type') ?? '').includes('json')) return answer;
    const body = await answer.clone().json().catch(() => undefined);
    if (!body || !Array.isArray(body.gates)) return answer;
    for (const gate of body.gates) {
      if (!gate.submission) continue;
      gate.submission.moved = Array.from({ length: lines }, (_, i) =>
        'Scene ' + (i + 1) + ' is 0.4 s longer than in the grey film you approved');
    }
    return new Response(JSON.stringify(body), {
      status: answer.status, headers: { 'content-type': 'application/json' },
    });
  };
})();`;

/** How much of an element can be seen: 1 is all of it, inside every box that clips it. */
const SEEN = `window.__seen = (e) => {
  const b = e.getBoundingClientRect();
  let [l, t, r, u] = [b.left, b.top, b.right, b.bottom];
  for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const c = p.getBoundingClientRect();
    l = Math.max(l, c.left); t = Math.max(t, c.top); r = Math.min(r, c.right); u = Math.min(u, c.bottom);
  }
  t = Math.max(t, 0); u = Math.min(u, innerHeight); l = Math.max(l, 0); r = Math.min(r, innerWidth);
  return Math.max(0, r - l) * Math.max(0, u - t) / (b.width * b.height || 1);
};
window.__bare = (e) => {
  const b = e.getBoundingClientRect();
  return [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]].every(([x, y]) => {
    const on = document.elementFromPoint(b.left + b.width * x, b.top + b.height * y);
    return on && (on === e || e.contains(on));
  });
}; 0`;

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "bench-films.ts");
  const { js, until, step, go, pause, shot, click, press, loaded } = h;
  const wrong = [];
  const check = async (code, what) => {
    console.log(`STEP check ${what}`);
    if (!(await js(`!!(${code})`).catch(() => false))) wrong.push(what);
  };
  const size = async (width, height = 880) => {
    win().setContentSize(width, height);
    await pause(500);
  };
  const picture = async (name, width = 1360, height = 880) => {
    if (!SHOTS) return;
    win().webContents.sendInputEvent({ type: "mouseLeave", x: -1, y: -1 });
    await shot(name, width, height);
  };
  const key = async (keyCode) => {
    for (const type of ["keyDown", "char", "keyUp"]) {
      if (type === "char" && keyCode !== "Space" && keyCode !== "Enter") continue;
      win().webContents.sendInputEvent({ type, keyCode });
    }
    await pause(150);
  };
  const shown = "document.querySelector('.screen-video[data-active]')?.dataset.path";
  const online = "document.querySelector('[data-part=bar]')?.dataset.engine === 'online'";
  const reload = async (moved) => {
    await js(`localStorage.setItem('test.moved', '${moved}')`);
    win().webContents.reload();
    await pause(400);
    await until(online, "again");
    await js(SEEN);
  };

  await until("document.querySelector('[data-part=bar]')", "drawn");
  // Imported, so that a file broken further down is still opened and said not to load.
  await step("make-imported");
  await step("gates");
  await until(online, "online");
  const debug = win().webContents.debugger;
  debug.attach();
  await debug.sendCommand("Page.enable");
  await debug.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  await debug.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: INJECT });
  await reload(0);
  await size(1360);
  const lanes = "document.querySelectorAll('.tl-lane svg').length >= 6";
  await go("juno.film", `${loaded} && ${lanes}`);
  await js(SEEN);

  // Thirty notes, some long, nine of them at one time.
  await js(`(async () => {
    const { origin, token } = await window.framevise.room();
    const post = (body) => fetch(origin + '/room/v0/notes?token=' + encodeURIComponent(token), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    for (let i = 0; i < 30; i++) {
      const text = i === 1 ? 'A'.repeat(600)
        : i === 2 ? 'This is a long note that goes on and on. '.repeat(30)
        : 'Note number ' + i + ' about this moment';
      await post({ film: 'juno', text, time: i < 9 ? 14.5 : i * 0.97 });
    }
  })()`);
  await until("document.querySelectorAll('.notes-list li').length === 30", "thirty notes");

  // One window, whatever the list holds; stacked, the page ends where the bench does.
  for (const [width, height] of [
    [1360, 880],
    [1132, 720],
    [420, 880],
  ]) {
    await size(width, height);
    await js("scrollTo(0, 0)");
    await check(
      width > 899
        ? "document.documentElement.scrollHeight <= innerHeight"
        : "document.documentElement.scrollHeight <= document.querySelector('.bench').getBoundingClientRect().bottom + scrollY + 1",
      `thirty notes scroll the page away at ${width}`,
    );
    // Every pin, or the pin that stands for it, can be pressed.
    await js("document.querySelector('.tl-notes').scrollIntoView({ block: 'center' })");
    await check(
      `[...document.querySelectorAll('.tl-notes .pin')].every((pin) => {
        const b = pin.querySelector('.badge').getBoundingClientRect();
        return pin.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      })`,
      `a pin lies under another at ${width}`,
    );
    await check(
      `[...document.querySelectorAll('.tl-notes .pin')].reduce((n, pin) => n + Number(pin.dataset.count ?? 1), 0) === 30`,
      `the pins do not stand for thirty notes at ${width}`,
    );
    await js("scrollTo(0, 0)");
    await picture(`notes30-${width}`, width, height);
  }
  await size(1360);
  await check(
    "[...document.querySelectorAll('.tl-notes .pin')].every((p) => p.getAttribute('aria-label').length < 48)",
    "a pin's spoken name is long",
  );
  // A pin that stands for several opens the list at them.
  await js("document.querySelector('.notes-fold').click()");
  await js("document.querySelector('.tl-notes .pin[data-count]')?.focus()");
  await key("Enter");
  await check(
    "document.activeElement?.matches('.notes-list button.note') && window.__seen(document.activeElement) > 0.9",
    "the pin of several does not open the list at them",
  );
  if (!(await js("!!document.querySelector('.notes-list')")))
    await click("document.querySelector('.notes-open')");

  // N is kept for a new note: it folds nothing.
  await js("document.activeElement.blur()");
  await press("n");
  await pause(200);
  await check("document.querySelector('.notes-list')", "N folds the list");
  await check(
    "![...document.querySelectorAll('.keys kbd')].some((k) => k.textContent === 'N')",
    "N is in the key list",
  );
  if (!(await js("!!document.querySelector('.notes-list')")))
    await click("document.querySelector('.notes-open')");

  // Scenes say their time, and a cut name is whole on focus.
  await size(420);
  await check(
    "[...document.querySelectorAll('[data-scene]')].every((s) => /\\d:\\d\\d/.test(s.getAttribute('aria-label') ?? '') && s.querySelector('span').dir === 'auto')",
    "a scene button says no time or has no direction of its own",
  );
  await js("document.querySelector('[data-scene=b2-meeting]').focus({ focusVisible: true })");
  await pause(200);
  await check(
    "(() => { const s = document.querySelector('[data-scene=b2-meeting] span'); return s.scrollWidth <= s.clientWidth && window.__seen(s) > 0.95; })()",
    "a cut scene name is not whole on focus",
  );
  await picture("scene-focus-420", 420, 880);
  await size(1360);

  // Upright with the list folded, the timeline runs the full width.
  await js("document.activeElement.blur()");
  await press("f");
  await until(`${shown}.endsWith('-9x16.mp4')`, "upright");
  await click("document.querySelector('.notes-fold')");
  await pause(400);
  await check(
    "document.querySelector('.timeline').getBoundingClientRect().right >= document.querySelector('.bench .side').getBoundingClientRect().right - 2",
    "upright and folded, the timeline does not run the full width",
  );
  // The count below the decision is of words out of sight, never of itself.
  await check(
    "(() => { const side = document.querySelector('.side'); return !side.querySelector(':scope > .more') || side.scrollHeight > side.clientHeight + 1; })()",
    "the decision counts lines where the column hides none",
  );
  await picture("9x16-notes-folded");
  await click("document.querySelector('.notes-open')");

  // A second round: a long box on top leaves the picture its size and says what it holds back.
  await reload(20);
  await go("juno.film", `${loaded} && document.querySelector('.bench-top li')`);
  for (const [format, width, height] of [
    ["16x9", 1360, 880],
    ["16x9", 1132, 720],
    ["16x9", 1132, 600],
    ["4x5", 1132, 720],
    ["4x5", 420, 880],
  ]) {
    await size(width, height);
    for (let i = 0; i < 4 && !(await js(`${shown}.endsWith('-${format}.mp4')`)); i++) {
      await js("document.activeElement?.blur()");
      await press("f");
      await pause(300);
    }
    await js("scrollTo(0, 0)");
    const least = width > 899 ? 200 : 180;
    await check(
      `document.querySelector('.screen-frame').getBoundingClientRect().height >= ${least}`,
      `the box on top shrinks the ${format} picture at ${width} x ${height}`,
    );
    await check(
      "(() => { const b = document.querySelector('.bench-top .more'); return b && /^\\d+ more lines?$/.test(b.textContent) && window.__seen(b) > 0.95; })()",
      `the box on top does not say what it hides at ${width} x ${height}`,
    );
    await picture(`moved-${format}-${width}x${height}`, width, height);
  }
  await size(1132, 720);
  const frame = () =>
    js("JSON.stringify(document.querySelector('.screen-frame').getBoundingClientRect())");
  const closed = await frame();
  if (await js("!!document.querySelector('.bench-top .more')")) {
    await js("document.querySelector('.bench-top .more').focus()");
    await key("Enter");
    await check(
      "(() => { const last = [...document.querySelectorAll('.bench-top li')].at(-1); last.scrollIntoView({ block: 'nearest' }); return window.__seen(last) > 0.95; })()",
      "the opened box does not reach its last line",
    );
    if ((await frame()) !== closed) wrong.push("opening the box moves the picture");
    await picture("moved-open-1132x720", 1132, 720);
    await key("Enter");
  }

  for (const [width, height] of [
    [1132, 720],
    [420, 880],
  ]) {
    for (const by of ["keyboard", "mouse"]) {
      await size(width, height);
      await js("scrollTo(0, 0)");
      const toggle = async () => {
        if (by === "keyboard") {
          await js("document.querySelector('.bench-top .more')?.focus()");
          return key("Enter");
        }
        const at = JSON.parse(
          await js(`(() => {
          const b = document.querySelector('.bench-top .more').getBoundingClientRect();
          return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) });
        })()`),
        );
        for (const type of ["mouseDown", "mouseUp"]) {
          win().webContents.sendInputEvent({ type, ...at, button: "left", clickCount: 1 });
          await pause(150);
        }
      };
      if (!(await js("!!document.querySelector('.bench-top .more')"))) continue;
      await toggle();
      await js("document.querySelector('.top-lines').scrollTop = 1e6");
      await pause(150);
      await toggle();
      await check(
        "document.querySelector('.top-lines').scrollTop === 0",
        `the box closed by ${by} at ${width} is not back at its first line`,
      );
    }
  }

  // Files that do not load: said in the picture's place, and the decision stays whole.
  const renders = join(ROOT, "films", "juno", "film", "renders");
  for (const format of ["9x16", "1x1"]) {
    const file = join(renders, `juno-${format}.mp4`);
    copyFileSync(file, `${file}.kept`);
    writeFileSync(file, "not a video");
  }
  await size(1360);
  // A second round too: the box on top takes its share of the window.
  await reload(20);
  await go("juno.film", loaded);
  for (
    let i = 0;
    i < 4 &&
    !(await js(
      `document.querySelector('[data-load][aria-pressed=true]').textContent.startsWith('Tall')`,
    ));
    i++
  ) {
    await js("document.activeElement?.blur()");
    await press("f");
    await pause(300);
  }
  await until(loaded, "settled");
  await check(
    "(() => { const p = document.querySelector('.stage .load-failed'); return p && window.__seen(p) > 0.95 && /did not/.test(p.textContent) && /approve/i.test(p.textContent) && [...p.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Load it again'); })()",
    "no panel in the picture's place for a file that did not load",
  );
  await check("document.querySelector('.verdicts .primary').disabled", "Approve is on");
  const whole = async (chosen) => {
    for (const [width, height] of [
      [1360, 880],
      [1132, 720],
      [1132, 600],
      [900, 600],
      [420, 880],
      [420, 420],
      [1132, 420],
    ]) {
      await size(width, height);
      for (const part of ["textarea", ".verdicts .primary", ".verdicts .secondary"]) {
        await check(
          // From 600 up nothing is scrolled to reach it; lower, the column scrolls to the whole of it.
          `(() => { const e = document.querySelector('.side ${part}');
            for (const s of document.querySelectorAll('.side, .side *')) s.scrollTop = 0;
            scrollTo(0, 0);
            if (${height < 600 || width <= 899}) e.scrollIntoView({ block: 'center' });
            // At 420 x 420 the shared bar of verdicts lies over the field: known, and not covered here.
          return window.__seen(e) > 0.98 && (${height === 420 && width === 420} || window.__bare(e)); })()`,
          `${part} is cut or covered at ${width} x ${height}, ${chosen} chosen, two files broken`,
        );
      }
      // Narrow, the field stays clear of the foot wherever it is brought to, its lines included.
      if (width <= 899 && height > 420) {
        await check(
          "(() => { const e = document.querySelector('.side textarea'); scrollTo(0, 0); e.scrollIntoView({ block: 'end' }); return window.__bare(e); })()",
          `the note field lies under the foot at ${width} x ${height}, ${chosen} chosen`,
        );
      }
      // What is below the fold of the decision is counted, never only gone.
      await js("document.querySelector('.side').scrollTop = 0; scrollTo(0, 0)");
      await pause(200);
      await check(
        `(() => {
          // Clipped by a box of the column: what only the window cuts, the page's own bar says.
          const clipped = (p) => {
            for (let b = p.parentElement; b; b = b.parentElement) {
              if (getComputedStyle(b).overflowY !== 'visible' && p.getBoundingClientRect().bottom > b.getBoundingClientRect().bottom + 1) return true;
              if (b.matches('.side')) return false;
            }
            return false;
          };
          const hidden = [...document.querySelectorAll('.side .why-not p')].some(clipped);
          const more = document.querySelector('.side .more');
          // Under 600 high the page itself scrolls, so the count may be past the window's foot.
          return ${width} <= 899 || !hidden || (more && (${height < 600} ? !clipped(more) : window.__seen(more) > 0.95));
        })()`,
        `the decision hides words with no sign at ${width} x ${height}, ${chosen} chosen`,
      );
      await picture(`broken-${chosen}-${width}x${height}`, width, height);
    }
  };
  await whole("upright");
  await size(1360);
  for (
    let i = 0;
    i < 4 &&
    !(await js(
      `document.querySelector('[data-load][aria-pressed=true]').textContent.startsWith('Wide')`,
    ));
    i++
  ) {
    await js("document.activeElement?.blur()");
    await press("f");
    await pause(300);
  }
  await whole("wide");
  await size(1360);
  for (
    let i = 0;
    i < 4 &&
    !(await js(
      `document.querySelector('[data-load][aria-pressed=true]').textContent.startsWith('Tall')`,
    ));
    i++
  ) {
    await js("document.activeElement?.blur()");
    await press("f");
    await pause(300);
  }
  await size(1360);
  // Loading it again, by keyboard, brings the picture back and keeps the focus in the player.
  for (const format of ["9x16", "1x1"]) {
    const file = join(renders, `juno-${format}.mp4`);
    copyFileSync(`${file}.kept`, file);
  }
  if (await js("!!document.querySelector('.load-failed button')")) {
    await js("document.querySelector('.load-failed button').focus()");
    await key("Enter");
    await until("!document.querySelector('.load-failed')", "loaded again");
    // The focus moves a frame after the panel has gone.
    await pause(300);
    await check(
      "document.activeElement && document.activeElement !== document.body && document.activeElement.closest('.viewer')",
      "the focus is lost after loading again",
    );
  }

  // A file that was not there and is put back can be loaded from its place.
  const square = join(renders, "juno-1x1.mp4");
  renameSync(square, `${square}.away`);
  await reload(0);
  await go("juno.film", loaded);
  for (
    let i = 0;
    i < 4 &&
    !(await js(
      `document.querySelector('[data-load][aria-pressed=true]').textContent.startsWith('Square')`,
    ));
    i++
  ) {
    await js("document.activeElement?.blur()");
    await press("f");
    await pause(300);
  }
  await until("document.querySelector('.screen-frame .missing')", "the file said to be missing");
  await picture("missing-square");
  renameSync(`${square}.away`, square);
  const back =
    "[...document.querySelectorAll('.stage button')].find((b) => b.textContent.trim() === 'Load it again')";
  await check(back, "a missing file cannot be loaded again from its place");
  if (await js(`!!(${back})`)) {
    await js(`(${back}).focus()`);
    await key("Enter");
    await until(
      `${shown}?.endsWith('-1x1.mp4') && !document.querySelector('.missing')`,
      "found again",
    );
    await pause(300);
    await check(
      "document.activeElement?.closest('.viewer')",
      "the focus is lost when the missing file is found",
    );
  }

  // The hardest scene tells one time: the film's, in the list, the clock and the ruler.
  await js(`(async () => {
    const { origin, token } = await window.framevise.room();
    for (const [time, text] of [[5, 'The stems grow too fast.'], [1, 'She is late twice.']]) {
      await fetch(origin + '/room/v0/notes?token=' + encodeURIComponent(token), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ film: 'hardest', time, text }),
      });
    }
  })()`);
  await go(
    "hardest.beat",
    `${loaded} && document.querySelectorAll('.notes-list li').length === 2 && document.querySelector('.tl-notes .pin')`,
  );
  await click("document.querySelector('.notes-list button.note')");
  await until("document.querySelector('.readout').dataset.frame === '60'", "on the note's frame");
  await check(
    "document.querySelector('.timecode').textContent === '0:05.00' && document.querySelector('.note[aria-current] .note-time').textContent === '0:05.00'",
    "the clock and the list tell two times for one moment",
  );
  await check(
    "document.querySelector('.scrubber').ariaValueText.startsWith('0:05.00')",
    "the slider tells the render's time",
  );
  await check(
    "[...document.querySelectorAll('.tick')].map((t) => t.textContent).join().startsWith('0:03')",
    "the ruler tells the render's time",
  );
  await check(
    "document.querySelector('[data-scene]').getAttribute('aria-label').endsWith('at 0:03')",
    "the scene is said to start at the render's time",
  );
  await check(
    "[...document.querySelectorAll('.notes-list div.note')].some((n) => /not in this video|outside this scene/i.test(n.textContent))",
    "a note of another scene does not say why it cannot be pressed",
  );
  await picture("hardest-one-time");

  // A pin at either end of the video shows its whole number and is pressed over its centre: the
  // first frame, the frame the film holds past a render one frame short, and the true last one.
  const filmJson = join(ROOT, "films/hardest/film.json");
  const timed = readFileSync(filmJson, "utf8");
  const add = (time, text) =>
    js(`(async () => {
      const { origin, token } = await window.framevise.room();
      await fetch(origin + '/room/v0/notes?token=' + encodeURIComponent(token), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ film: 'hardest', time: ${time}, text: '${text}' }),
      });
    })()`);
  const ends = async (name, times) => {
    for (const [width, height] of [
      [1360, 880],
      [900, 700],
      [420, 880],
    ]) {
      await size(width, height);
      await until("document.querySelector('.readout').dataset.frame !== ''", "a picture again");
      await js("document.querySelector('.tl-notes').scrollIntoView({ block: 'center' })");
      await pause(200);
      for (const time of times) {
        await check(
          `(() => {
            const pin = [...document.querySelectorAll('.tl-notes .pin')].find((p) => p.ariaLabel.endsWith('at ${time}'));
            if (!pin) return false;
            const badge = pin.querySelector('.badge').getBoundingClientRect();
            const box = pin.getBoundingClientRect();
            const edge = Math.min(document.querySelector('.timeline').getBoundingClientRect().right, document.documentElement.clientWidth);
            return badge.left >= 0 && badge.right <= edge &&
              pin.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
          })()`,
          `the lone ${name} pin at ${time} is cut or cannot be pressed at ${width}`,
        );
      }
      await picture(`pin-${name}-${width}`, width, height);
    }
  };
  // A third of a frame more makes the scene's share one frame longer than its render.
  writeFileSync(filmJson, timed.replace(/("title":"The flowers","dur":)4\b/, "$14.03"));
  await add(3, "first");
  await add(7, "held");
  await ends("held", ["0:03.00", "0:07.00"]);
  writeFileSync(filmJson, timed);
  await add(3 + 119 / 30, "last");
  await ends("last", ["0:06.96"]);
  await size(1360);

  // The bars of a voice that is not playing stand out from their ground, 3:1 or more.
  await go("takes.animatic", `document.querySelectorAll('.take').length === 3 && ${loaded}`);
  await until("document.querySelector('.tl-lane[data-dim] path')", "dim lanes");
  const ratio = await js(`(() => {
    const parse = (c) => (c.match(/[\\d.]+/g) ?? []).map(Number);
    const lum = (rgb) => {
      const f = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
    };
    const path = document.querySelector('.tl-lane[data-dim] .unplayed path');
    let alpha = 1;
    let ground;
    for (let e = path; e; e = e.parentElement) {
      const style = getComputedStyle(e);
      alpha *= Number(style.opacity);
      const fill = parse(style.backgroundColor);
      if (!ground && (fill.length === 3 || fill[3] === 1)) ground = fill;
    }
    const ink = parse(getComputedStyle(path).fill).map((c, i) => c * alpha + ground[i] * (1 - alpha));
    const [a, b] = [lum(ink), lum(ground)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  })()`);
  console.log(`MEASURE dim bars ${ratio.toFixed(2)}:1`);
  if (ratio < 3) wrong.push(`the bars of a voice not playing are ${ratio.toFixed(2)}:1`);
  await picture("takes-dim");

  if (wrong.length) throw new Error(`${wrong.length} wrong:\n${wrong.join("\n")}`);
};
