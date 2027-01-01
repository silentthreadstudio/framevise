/**
 * The bench in the built app: the four shapes, the timeline by mouse and by keyboard, the notes and
 * their pins, folding and what is remembered of it, no React render while it plays, and the
 * contrast of every word on screen.
 */
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { ROOT } = process.env;

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "bench-films.ts");
  const {
    js,
    until,
    expect,
    step,
    go,
    shot,
    click,
    press,
    loaded,
    readout,
    atFrame,
    settled,
    reload,
  } = h;
  const size = async (width, height = 880) => {
    win().setContentSize(width, height);
    await settled();
    // Narrow or wide, nothing reaches past the page.
    await expect(
      "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
      `no sideways scroll at ${width}`,
    );
  };
  const overflow = () =>
    js(`(() => {
      const d = document.documentElement;
      const wide = [...document.querySelectorAll('body *')]
        .filter((e) => e.getBoundingClientRect().right > d.clientWidth + 0.5 && !e.closest('.tl-track, .tl-over'))
        .slice(0, 6).map((e) => e.tagName + '.' + e.getAttribute('class') + ' ' + Math.round(e.getBoundingClientRect().right));
      return { sw: d.scrollWidth, cw: d.clientWidth, sh: d.scrollHeight, ch: d.clientHeight, iw: innerWidth, ih: innerHeight, wide };
    })()`);
  const picture = async (name) => {
    await size(1360);
    // The pointer leaves the page, so no preview is left in the picture.
    win().webContents.sendInputEvent({ type: "mouseLeave", x: -1, y: -1 });
    await js("scrollTo(0, 0)");
    await shot(`${name}-wide`, 1360, 880);
    console.log(`MEASURE ${name} at 1360: ${JSON.stringify(await overflow())}`);
    await size(420);
    await shot(`${name}-420`, 420, 880);
    console.log(`MEASURE ${name} at 420: ${JSON.stringify(await overflow())}`);
    await size(1360);
  };
  const box = (selector) =>
    js(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    })()`);
  const key = async (keyCode, modifiers = []) => {
    for (const type of ["keyDown", "char", "keyUp"]) {
      if (type === "char" && keyCode !== "Space" && keyCode !== "Enter") continue;
      win().webContents.sendInputEvent({ type, keyCode, modifiers });
    }
    await settled();
  };
  const mouse = async (type, x, y) => {
    win().webContents.sendInputEvent({
      type,
      x: Math.round(x),
      y: Math.round(y),
      button: "left",
      clickCount: 1,
      modifiers: type === "mouseUp" ? [] : ["leftButtonDown"],
    });
    await settled();
  };
  /** Waits for `code` to hold a number close to `want`. */
  const near = (code, want, within, what) =>
    until(`Math.abs((${code}) - ${want}) <= ${within}`, what);
  const at = `Number(${readout}.dataset.frame)`;

  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");
  await size(1360);

  // Commits are counted by a hook React reports to, in place before the page's own scripts.
  const debug = win().webContents.debugger;
  debug.attach();
  await debug.sendCommand("Page.enable");
  await debug.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  await debug.sendCommand("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__commits = 0;
      window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
        onCommitFiberRoot: () => { window.__commits++; },
        onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onScheduleFiberRoot() {},
      };`,
  });
  await reload();
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "again");

  const ready = `${readout}?.dataset.frame === '0' && ${loaded}`;
  const lanes = "document.querySelectorAll('.tl-lane svg').length";
  await go("kite.film", ready);
  await until(`${lanes} === 6`, "three lanes, each played and not");
  await expect(
    "[...document.querySelectorAll('.tl-lane .tl-name')].map((e) => e.textContent).join() === 'Voice,Music,Effects'",
    "the lanes are named",
  );
  const names = await js(
    "[...document.querySelectorAll('[data-scene]')].map((e) => e.textContent)",
  );
  const want = "Running late,The meeting,The taxi,The table,The flowers,Four done,Mum,Call her";
  if (names.join() !== want) throw new Error(`scenes ${names}`);
  // The pictures follow the lanes, and each scene draws its own.
  await until("document.querySelectorAll('.scene[data-drawn]').length === 8", "pictures drawn");
  const up = "!document.querySelector('.preview').hidden";
  const shownPicture = `${up} && !document.querySelector('.preview canvas').hidden`;
  const said = "document.querySelector('.preview').textContent";
  // By the keyboard, a scene shows what the pointer would.
  await js("document.querySelector('[data-scene=b3-taxi]').focus({ focusVisible: true })");
  await expect(`${shownPicture} && ${said} === '0:06.5  The taxi'`, "focus shows its picture");
  await key("Escape");
  await until("document.querySelector('.preview').hidden", "Escape puts it away");
  // At the end of the track the box stays inside it.
  await js("document.querySelector('[data-scene=b8-call]').focus({ focusVisible: true })");
  await expect(
    `${shownPicture} && document.querySelector('.preview').getBoundingClientRect().right <= document.querySelector('.tl-over').getBoundingClientRect().right + 0.5`,
    "the last scene's box is inside the track",
  );
  await js("document.activeElement.blur()");
  await expect(
    "getComputedStyle(document.querySelector('.playhead')).backgroundColor === 'rgb(255, 255, 255)'",
    "the playhead is white",
  );

  // Notes, made as the room's own request makes them: a moment, a stretch and the whole film.
  const ids = await js(`(async () => {
    const { origin, token } = await window.framevise.room();
    const post = async (body) => {
      const answer = await fetch(origin + '/room/v0/notes?token=' + encodeURIComponent(token), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      return (await answer.json()).id;
    };
    return [
      await post({ film: 'kite', time: 14.5, format: '4x5', region: { x: 200, y: 300, w: 500, h: 400 },
        text: 'Let the line grow the flowers. Do not show them already open.' }),
      await post({ film: 'kite', range: [20.2, 23.4], text: 'The music stops too hard before Mum.' }),
      await post({ film: 'kite', time: 26, text: 'The message deletes faster than I can read it.' }),
      await post({ film: 'kite', text: 'The whole film could breathe a little.' }),
    ];
  })()`);
  writeFileSync(join(ROOT, "note"), ids[0]);
  await step("ready");
  await until("document.querySelectorAll('.tl-notes .pin').length === 3", "a pin for each time");
  await expect("document.querySelectorAll('.notes-list li').length === 4", "four notes listed");
  await until(
    "document.querySelector('.notes-list').textContent.includes('The stems now grow out')",
    "the agent's line",
  );
  await expect(
    "!document.querySelector('.notes-list textarea, .notes-list input') && ![...document.querySelectorAll('button')].some((b) => /new note|add note/i.test(b.textContent))",
    "no control makes a note",
  );
  // Each pin sits on its time, in the owner's yellow.
  const track = await box(".tl-notes .tl-track");
  for (const [i, time] of [14.5, 20.2, 26].entries()) {
    const left = await js(
      `parseFloat(getComputedStyle(document.querySelectorAll('.tl-notes .pin')[${i}]).left)`,
    );
    const off = Math.abs(left - (time / 30) * track.w);
    if (off > 1.5) throw new Error(`pin ${i} is ${off} px off its time`);
  }
  await expect(
    "getComputedStyle(document.querySelector('.tl-notes .badge')).backgroundColor === 'rgb(240, 195, 60)'",
    "yellow",
  );
  await click("document.querySelectorAll('.tl-notes .pin')[0]");
  await atFrame(435);
  await expect("document.querySelector('.note[aria-current]')", "the note is marked in the list");
  await click("document.querySelectorAll('.notes-list button.note')[1]");
  await atFrame(606);

  // The scenes by keyboard: Enter and Space open one, and the arrows stay the player's.
  await js("document.querySelector('[data-scene=b5-flowers]').focus()");
  await key("Enter");
  await atFrame(375);
  await expect("document.querySelector('[data-scene=b5-flowers][aria-current]')", "marked");
  await key("Right");
  await atFrame(376);
  await js("document.querySelector('[data-scene=b2-meeting]').focus()");
  await key("Space");
  await atFrame(105);
  await expect("document.querySelector('.screen-video[data-active]').paused", "not played");
  await key("Tab");
  await expect("document.activeElement.dataset.scene === 'b3-taxi'", "Tab goes on");
  await expect("getComputedStyle(document.activeElement).outlineStyle !== 'none'", "with a ring");

  // And by mouse.
  const scene = await box("[data-scene=b6-done]");
  await mouse("mouseDown", scene.x + scene.w / 2, scene.y + scene.h / 2);
  await mouse("mouseUp", scene.x + scene.w / 2, scene.y + scene.h / 2);
  await atFrame(495);

  // A drag along a lane moves the film; the preview says the time and the scene.
  const lane = await box(".tl-lane .tl-track");
  const y = lane.y + lane.h / 2;
  // The pointer alone says where it is; held down, the film itself does.
  win().webContents.sendInputEvent({
    type: "mouseMove",
    x: Math.round(lane.x + lane.w * 0.5),
    y: Math.round(y),
  });
  await until(`${shownPicture} && ${said} === '0:15.0  The flowers'`, "the preview says where");
  await mouse("mouseDown", lane.x + lane.w * 0.1, y);
  await near(at, 90, 2, "pressed at a tenth");
  await mouse("mouseMove", lane.x + lane.w * 0.5, y);
  await near(at, 450, 2, "dragged to the middle");
  await expect("document.querySelector('.preview').hidden", "no box over a film being dragged");
  await mouse("mouseMove", lane.x + lane.w * 0.8, y);
  await near(at, 720, 2, "dragged on");
  await mouse("mouseUp", lane.x + lane.w * 0.8, y);
  // A press on the ruler is the slider's.
  const rule = await box(".scrubber");
  await mouse("mouseDown", rule.x + rule.w * 0.25, rule.y + rule.h / 2);
  await mouse("mouseUp", rule.x + rule.w * 0.25, rule.y + rule.h / 2);
  await near(at, 225, 3, "the ruler");
  await expect(
    "/^0:07\\.\\d\\d, frame \\d+ of 899, The taxi$/.test(document.querySelector('.scrubber').ariaValueText)",
    "the slider says time, frame and scene",
  );
  await expect(
    "/^0:07\\.\\d\\dframe \\d+ \\/ 899$/.test(document.querySelector('.readout').textContent)",
    "the readout too",
  );

  // Playing, nothing is rendered by React; the clock and the playhead move all the same.
  await click("document.querySelector('[data-scene=b1-late]')");
  await atFrame(0);
  await press(" ");
  const shownNow = "Number(document.querySelector('.readout').dataset.frame)";
  await until(`${shownNow} > 20`, "it plays");
  const before = await js(
    "({ n: window.__commits, at: Number(document.querySelector('.readout').dataset.frame), head: document.querySelector('.head-track').style.transform })",
  );
  await until(`${shownNow} > ${before.at + 120}`, "four seconds of it played");
  const after = await js(
    "({ n: window.__commits, at: Number(document.querySelector('.readout').dataset.frame), head: document.querySelector('.head-track').style.transform })",
  );
  console.log(
    `MEASURE commits in 4 s of play: ${after.n - before.n}; frames ${before.at} to ${after.at}`,
  );
  if (!(before.n > 0)) throw new Error("the hook counted nothing");
  if (after.n !== before.n) throw new Error(`${after.n - before.n} renders while playing`);
  if (!(after.at - before.at > 100 && after.head !== before.head)) throw new Error("did not move");
  await press(" ");
  await until("document.querySelector('.screen-video[data-active]').paused", "paused");

  // Every word on screen at 4.5:1 or more against what lies behind it.
  const faint = () =>
    js(`(() => {
      const parse = (c) => (c.match(/[\\d.]+/g) ?? []).map(Number);
      const lum = ([r, g, b]) => {
        const f = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      /** The grounds behind an element: a gradient's colours, or the first solid fill. */
      const behind = (e) => {
        for (; e; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (s.backgroundImage.startsWith('linear-gradient')) {
            return s.backgroundImage.match(/rgb\\([^)]*\\)/g).map(parse);
          }
          const c = parse(s.backgroundColor);
          if (c.length === 3 || c[3] === 1) return [c];
        }
        return [];
      };
      const found = [];
      for (const e of document.querySelectorAll('.bench *')) {
        const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!own || e.closest('[disabled], [hidden], .sr-only')) continue;
        if (!e.checkVisibility({ visibilityProperty: true })) continue;
        const ink = lum(parse(getComputedStyle(e).color));
        for (const ground of behind(e)) {
          const g = lum(ground);
          const ratio = (Math.max(ink, g) + 0.05) / (Math.min(ink, g) + 0.05);
          if (ratio < 4.5) found.push(e.className + ' "' + e.textContent.slice(0, 24) + '" ' + ratio.toFixed(2));
        }
      }
      return found;
    })()`);
  const poor = await faint();
  if (poor.length) throw new Error(`faint words: ${poor.join("; ")}`);

  // The four shapes, F going round them.
  await click("document.querySelector('[data-scene=b5-flowers]')");
  await atFrame(375);
  const shown = "document.querySelector('.screen-video[data-active]').dataset.path";
  const layout = async (format, tall) => {
    await until(`${shown}.endsWith('-${format}.mp4') && ${lanes} === 6`, `on ${format}`);
    await atFrame(375);
    await expect(
      `document.querySelector('.bench').dataset.shape === '${tall ? "tall" : "wide"}'`,
      `${format} layout`,
    );
    const screen = await box(".screen-frame");
    const time = await box(".timeline");
    const side = await box(".bench .side");
    console.log(`MEASURE ${format} picture ${Math.round(screen.w)} x ${Math.round(screen.h)}`);
    // Upright, the timeline stands to the picture's left; else it runs under everything.
    if (tall ? time.x + time.w > screen.x : time.y < screen.y + screen.h) {
      throw new Error(`${format}: the timeline is in the wrong place`);
    }
    await expect(
      "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
      "no sideways scroll",
    );
    await expect(
      "document.querySelector('.timecode').offsetHeight < 40 && document.querySelector('.framecount').offsetHeight < 30",
      "the clock does not wrap",
    );
    await expect(
      "scrollY === 0 && document.documentElement.scrollHeight <= innerHeight",
      "one window",
    );
    if (side.x < screen.x + screen.w) throw new Error(`${format}: the decision is not beside it`);
    await picture(format);
  };
  await layout("16x9", false);
  await press("f");
  await layout("9x16", true);
  await press("f");
  await layout("1x1", false);
  await press("f");
  await layout("4x5", false);

  // Folding: L and the list's button, each remembered for this format, the picture taking the space.
  const open = await box(".screen-frame");
  await press("l");
  await until("document.querySelector('.timeline[data-folded]')", "folded");
  await expect("document.querySelectorAll('.tl-lane').length === 1", "one line");
  const taller = await box(".screen-frame");
  if (!(taller.h > open.h + 60)) throw new Error(`the picture did not grow: ${open.h} ${taller.h}`);
  await picture("4x5-folded");
  // The button by keyboard, too.
  await js("document.querySelector('.lanes-fold').focus()");
  await key("Space");
  await until("!document.querySelector('.timeline[data-folded]')", "opened by Space");
  await key("Enter");
  await until("document.querySelector('.timeline[data-folded]')", "folded by Enter");
  await js("document.querySelector('.notes-fold').focus()");
  await key("Enter");
  await until(
    "!document.querySelector('.notes-list') && document.querySelector('.notes-open')",
    "n",
  );
  await expect("document.activeElement.classList.contains('notes-open')", "focus is not lost");
  await key("Enter");
  await until("document.querySelector('.notes-list')", "back");
  await expect("document.activeElement.classList.contains('notes-fold')", "focus follows");
  await click("document.querySelector('.notes-fold')");
  await until("!document.querySelector('.notes-list')", "folded by its button");
  await press("f");
  await until(`${shown}.endsWith('-16x9.mp4')`, "another format");
  await expect(
    "!document.querySelector('.timeline[data-folded]') && document.querySelector('.notes-list')",
    "which keeps its own",
  );
  const wide = await box(".screen-frame");
  await click("document.querySelector('.notes-fold')");
  await until("!document.querySelector('.notes-list')", "folded");
  const wider = await box(".screen-frame");
  if (!(wider.w > wide.w)) throw new Error("the picture did not take the list's room");
  await picture("16x9-notes-folded");
  await click("document.querySelector('.notes-open')");
  await press("f");
  await press("f");
  await press("f");
  await until(`${shown}.endsWith('-4x5.mp4')`, "back on 4x5");
  await until(
    "document.querySelector('.timeline[data-folded]') && !document.querySelector('.notes-list')",
    "kept",
  );
  await reload();
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "again");
  await go("kite.film", loaded);
  await press("f");
  await press("f");
  await press("f");
  await until(`${shown}.endsWith('-4x5.mp4')`, "4x5 after a reload");
  await expect(
    "document.querySelector('.timeline[data-folded]') && !document.querySelector('.notes-list')",
    "remembered",
  );
  // Narrowing the window folds nothing.
  await press("f");
  await size(420);
  await expect("!document.querySelector('.timeline[data-folded]')", "nothing folds by itself");
  await size(1360);

  // Takes: a voice lane for each, and the one on screen is the one with an edge.
  await go("takes.animatic", `document.querySelectorAll('.take').length === 3 && ${loaded}`);
  // What 4x5 was left as holds for another film of that format.
  await until("document.querySelector('.timeline[data-folded]')", "folded here too");
  await press("l");
  await click("document.querySelector('.notes-open')");
  await until("document.querySelectorAll('.tl-lane').length === 5", "three voices, music, effects");
  await expect("document.querySelectorAll('.tl-lane[data-dim]').length === 2", "two not playing");
  await click("document.querySelector('input[value=breath]')");
  await until(`${shown}.includes('breath')`, "picked and shown");
  await until(
    "document.querySelector('.tl-lane:not([data-dim]) .tl-name').textContent === 'Voice breath'",
    "its lane is lit",
  );
  const takesPoor = await faint();
  if (takesPoor.length) throw new Error(`faint words: ${takesPoor.join("; ")}`);
  // Each voice is named whole, narrow too.
  await size(420);
  await expect(
    "[...document.querySelectorAll('.lane-label')].every((e) => e.scrollWidth <= e.clientWidth)",
    "no lane's name is cut",
  );
  await size(1360);
  await picture("takes");

  // The hardest scene: one scene, its own time from zero.
  await go("hardest.beat", ready);
  await until(`${lanes} === 6`, "its lanes");
  await expect("document.querySelectorAll('[data-scene]').length === 1", "one scene");
  await expect("document.querySelector('[data-scene]').textContent === 'The flowers'", "named");
  await picture("hardest");
};
