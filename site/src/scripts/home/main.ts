/**
 * The first page is one film that the scroll plays. GSAP moves the numbers in `state.ts`; here they
 * are drawn: the paper world in WebGL, the boards and the circle on a flat canvas above it.
 */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import measured from "../../data/one-circle-loudness.json";
import { bench, split, where } from "./bench.ts";
import { anyBoard, boards } from "./boards.ts";
import { direct, LONG, RESTED, STILLS, yeses } from "./direct.ts";
import { clamp, lerp, type Pen, shape, sheetOf, smooth } from "./draw.ts";
import { type Addresses, LENGTH, Media } from "./media.ts";
import { paperWorld } from "./paper.ts";
import { frame, measure, S, screen } from "./state.ts";
import { HERO, PICKUP, wall } from "./wall.ts";

const TOTAL = HERO + LONG - PICKUP;
/** While the film plays on its time line, the circle is the head that runs along it. */
const [BENCH_FROM, BENCH_TO] = [14.3, 21.2];

const one = <T extends Element>(what: string) => document.querySelector(what) as T;
const stage = one<HTMLElement>("#stage");
const hero = one<HTMLElement>("#hero");
const end = one<HTMLElement>("#end");
const foot = one<HTMLElement>("#foot");
const notes = [...document.querySelectorAll<HTMLElement>(".note")];
const steps = [...document.querySelectorAll<HTMLElement>("#say-1 li")];
const key = one<HTMLElement>("#yes-key");
/** The full stops of the headlines, by number; 0 has none, 9 is the last. */
const dots = [
  undefined,
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => one<HTMLElement>(`#say-${i} .dot`)),
  one<HTMLElement>("#end .dot"),
];

const media = new Media(JSON.parse(one("#films").textContent ?? "{}") as Addresses);
/** How loud the film is, twenty times a second. */
const loudness = measured.map((part) => part / 100);
const lanes = split(loudness);
const film = gsap.timeline({ paused: true });

const paperCanvas = one<HTMLCanvasElement>("#paper");
const flatCanvas = one<HTMLCanvasElement>("#flat");
const wallCanvas = one<HTMLCanvasElement>("#wall");
const flat = flatCanvas.getContext("2d") as Pen;
const hung = wallCanvas.getContext("2d", { alpha: false }) as Pen;
const paper = paperWorld(paperCanvas, () => media.words);

function size(w: number, h: number) {
  const ratio = devicePixelRatio || 1;
  measure(w, h);
  const [low, high] = [Math.min(ratio, 1.5), Math.min(ratio, screen.upright ? 2.5 : 2)];
  paper?.size(Math.round(w * low), Math.round(h * low));
  for (const [canvas, g, k] of [
    [flatCanvas, flat, high],
    [wallCanvas, hung, low],
  ] as const) {
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  }
  const at = film.progress();
  direct(film);
  film.progress(at);
}

/** Where the circle is in the picture. */
function home() {
  const t = film.time();
  if (t >= BENCH_FROM && t < BENCH_TO) {
    const { x, top } = where();
    const y = top - (screen.upright ? 9 : 14) + (1 - S.bench) * screen.h * 0.2;
    return { x: x(S.play * LENGTH), y, r: screen.upright ? 8 : 13 };
  }
  const r = frame();
  const at = (x: number, y: number, far: number) => ({
    ...{ x: r.x + x * r.k, y: r.y + y * r.k },
    r: far * r.k,
  });
  if (S.run > 0.5 && S.runOut < 0.5) return at(1000, 230, 30);
  if (S.yes > 0.5) return at(900, 980, 46);
  if (S.make > 0.5) return at(980, 1276, 19);
  if (S.idea > 0.5 && S.ideaOut < 0.5) {
    const k = clamp(S.pick);
    return at(lerp(812, 206, k), lerp(392, lerp(723, 699, k), k), lerp(34, 52, k));
  }
  const p = paper?.project(S.wx, S.wy, -36.8 * S.spread);
  return p ? { x: p.x, y: p.y, r: p.k * S.cr } : at(S.wx, S.wy, S.cr);
}

function circle(clock: number) {
  const t = film.time();
  dots.forEach((dot, i) => {
    if (dot) dot.style.opacity = i === S.dot ? String(1 - S.out) : t > (RESTED[i] ?? 0) ? "1" : "0";
  });
  if (dots[9]) dots[9].style.opacity = "0";
  const onPlan = S.plan > 0.5 && S.planOut < 0.5 && S.idea < 0.5 && t < 43;
  const inPaper = S.spread > 0.001 || Math.abs(S.cz) > 1;
  if (inPaper && !onPlan && S.out < 0.02) return;
  // The film's own picture already holds it: it is drawn only once it has left.
  if (S.video > 0.5 && S.out < 0.02 && !(t >= BENCH_FROM && t < BENCH_TO)) return;
  const a = home();
  const e = smooth(S.out);
  let { x, y, r } = a;
  const dot = dots[S.dot];
  if (dot && S.out > 0) {
    const [b, o] = [dot.getBoundingClientRect(), stage.getBoundingClientRect()];
    // A full stop with few corners looks smaller than a round one.
    const far = (b.width / 2) * (S.sides < 4.5 ? 1.7 : S.sides < 9 ? 1.2 : 1);
    x = lerp(a.x, b.left - o.left + b.width / 2, e);
    y = lerp(a.y, b.top - o.top + b.height / 2, e);
    y -= Math.sin(Math.PI * e) * Math.min(90, screen.h * 0.1);
    r = lerp(a.r, far, S.out < 0.5 ? e : 1 - (1 - e) * (1 - e));
  }
  let turn = 0;
  if (S.sides < 4.5) {
    // A triangle tries to roll, and falls back.
    const q = clock % 3.2;
    if (q < 0.9) turn = -Math.sin((q / 0.9) * Math.PI) * 0.18;
  }
  flat.save();
  if (t > 40.3 && t < 41.9) {
    const f = frame();
    const gap = clamp((478 - S.wy) / 380);
    flat.fillStyle = "rgba(0,0,0,.45)";
    flat.beginPath();
    const [sx, sy] = [f.x + 604 * f.k, f.y + 640 * f.k];
    flat.ellipse(sx, sy, (150 - gap * 70) * f.k, 20 * f.k, 0, 0, 7);
    flat.fill();
  }
  Object.assign(flat, {
    ...{ shadowColor: "rgba(0,0,0,.35)", shadowBlur: r * 0.25, shadowOffsetX: -r * 0.08 },
    fillStyle: "#fd6152",
  });
  shape(flat, x, y, r, S.sides, turn, S.squash);
  flat.fill();
  flat.restore();
}

/** The notes stand beside the frame they are about. */
function layNotes() {
  const r = frame();
  notes.forEach((note, i) => {
    const w = screen.upright ? Math.min(screen.w - 28, 520) : Math.min(430, r.w * 0.82);
    const left = screen.upright ? (screen.w - w) / 2 : r.x - 34;
    const top = screen.upright ? r.y + r.h + 8 : r.y + r.h * (i === 1 ? 0.05 : 0.74);
    note.style.left = `${left}px`;
    note.style.top = `${top}px`;
    note.style.width = `${w}px`;
  });
}

/** The picture on the frame: the running film, one still of it, or its second on the time line. */
function shown() {
  const t = film.time();
  if (S.live > 0.5) {
    const picture = media.sun.now;
    const key = picture instanceof HTMLVideoElement ? picture.currentTime : "first";
    return picture && { picture, key };
  }
  if (t > BENCH_FROM && t < 22.3) return media.sceneAlone(S.play * LENGTH);
  return media.still && { picture: media.still, key: "still" };
}

function draw(clock: number) {
  if (S.video > 0.001) {
    const picture = shown();
    const { video } = S;
    if (!picture) S.video = 0;
    paper?.draw(clock, film.time() >= 12, picture);
    S.video = video;
  } else paper?.draw(clock, film.time() >= 12);
  flat.clearRect(0, 0, screen.w, screen.h);
  boards(flat, clock, media, loudness);
  bench(flat, media, lanes);
  if (film.time() > 33 && film.time() < 44) layNotes();
  circle(clock);
}

/** The clips a board shows run only while that board is there. */
function runClips(t: number) {
  if (t < HERO) return;
  for (const [id, clip] of Object.entries(media.wall)) {
    if (S.make > 0 && (id === "juno" || id === "llm")) clip.play();
    else clip.rest();
  }
  if (S.live > 0.5) media.sun.play();
  else media.sun.rest();
}

/** Seconds of the film that between them show everything once. */
const EVERYTHING = [
  4.7, 6.4, 8, 11.8, 12.6, 14.8, 18, 22, 25, 31.5, 36, 38.5, 42.5, 44.5, 47.5, 51.5, 53, 56, 58.6,
];

/**
 * Work that would hold up a frame is done bit by bit before anybody gets there: the sheets are cut,
 * and each scene is drawn once behind the wall, so that its pictures are ready to be shown.
 */
async function prepare(behindWall: () => boolean) {
  const pause = () => new Promise((done) => setTimeout(done, 30));
  while (paper?.cut()) await pause();
  await media.rest(() => {
    paper?.cut();
  });
  for (const t of EVERYTHING) {
    if (!behindWall()) return;
    film.time(t);
    draw(0);
    flat.getImageData(0, 0, 1, 1);
    film.time(PICKUP);
    await pause();
  }
}

function play() {
  gsap.registerPlugin(ScrollTrigger);
  ScrollTrigger.config({ ignoreMobileResize: true });
  let [t, goal, clock, last, dirty] = [0, 0, 0, 0, true];
  let onWall: boolean | undefined;

  const seek = (to: number) => {
    t = to;
    dirty = true;
    if (t < HERO !== onWall) {
      onWall = t < HERO;
      wallCanvas.style.display = onWall ? "" : "none";
      if (!onWall) hero.style.opacity = "0";
    }
    film.time(onWall ? PICKUP : PICKUP + t - HERO);
    const { given, down } = yeses(film.time());
    steps.forEach((step, i) => {
      step.classList.toggle("ok", i < given);
      step.classList.toggle("now", i === given);
    });
    key.classList.toggle("down", down);
    const over = film.time() > LONG - 1.4;
    end.classList.toggle("there", over);
    foot.classList.toggle("there", over);
    runClips(t);
  };

  const fit = () => {
    size(stage.clientWidth, stage.clientHeight);
    seek(t);
  };
  fit();
  let [w, h] = [innerWidth, innerHeight];
  addEventListener("resize", () => {
    // A phone's address bar comes and goes: that is not another screen.
    if (innerWidth === w && Math.abs(innerHeight - h) < 120) return;
    [w, h] = [innerWidth, innerHeight];
    fit();
    ScrollTrigger.refresh();
  });
  ScrollTrigger.create({
    ...{ trigger: "#space", start: "top top", end: "bottom bottom" },
    onUpdate: ({ progress }) => {
      goal = progress * TOTAL;
    },
  });
  goal = clamp(scrollY / (document.documentElement.scrollHeight - innerHeight || 1)) * TOTAL;
  seek(goal);

  const tick = (now: number) => {
    const passed = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    clock += passed;
    if (goal !== t) {
      // The steps of a mouse wheel become one move; a jump to another place stays a jump.
      const gap = goal - t;
      const near = Math.abs(gap) < 0.002 || Math.abs(gap) > 8;
      seek(near ? goal : t + gap * (1 - Math.exp(-passed / 0.075)));
    }
    if (t < HERO) {
      const { words } = wall(hung, t, clock, media);
      hero.style.opacity = String(words);
      hero.style.transform = `translateY(${(words - 1) * 40}px)`;
    } else if (dirty || anyBoard() || (S.birds > 0 && S.video < 1) || S.live > 0.5) {
      draw(clock);
      dirty = false;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // Whoever comes to the last links by keyboard is taken to where they stand.
  const toEnd = () => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  for (const part of [end, foot]) part.addEventListener("focusin", toEnd);
  one("a.skip").addEventListener("click", (event) => {
    event.preventDefault();
    toEnd();
    one<HTMLElement>("#end a").focus({ preventScroll: true });
  });

  media
    .first()
    .then(() => prepare(() => t < HERO))
    .then(() => {
      dirty = true;
    });
}

/** Who asks for less motion gets the same words with still pictures between them. */
async function stills() {
  document.documentElement.classList.remove("film");
  const w = Math.min(document.documentElement.clientWidth - 40, 1000);
  const h = Math.round(w * (w < 600 ? 1.9 : 0.62));
  await media.first();
  await media.rest(() => {});
  while (paper?.cut());
  size(w, h);
  const hang = (before: Element, source: HTMLCanvasElement[], [x, y, cw, ch]: number[]) => {
    const k = 1.6;
    const [canvas, g] = sheetOf((cw ?? 0) * k, (ch ?? 0) * k);
    for (const layer of source) {
      const [sx, sy] = [layer.width / w, layer.height / h];
      const part = [(x ?? 0) * sx, (y ?? 0) * sy, (cw ?? 0) * sx, (ch ?? 0) * sy] as const;
      g.drawImage(layer, ...part, 0, 0, canvas.width, canvas.height);
    }
    canvas.setAttribute("aria-hidden", "true");
    before.before(canvas);
  };
  wall(hung, 0.6, 2, media);
  for (const clip of [media.sun, ...Object.values(media.wall)]) clip.rest();
  hang(hero, [wallCanvas], [0, 0, w, Math.min(h, w)]);
  STILLS.forEach((t, i) => {
    film.seek(t, false);
    S.out = 0;
    draw(2.2);
    const r = frame();
    // Opened, the sheets reach far beyond their frame; the time line and the end fill the width.
    const more = i === 0 ? 0.32 * r.w : 0;
    const wide = i === 1 || i === 8;
    const bottom = i === 1 ? where().bottom : i === 8 ? h * (screen.upright ? 0.62 : 1) : r.y + r.h;
    const left = wide ? 0 : Math.max(0, r.x - more);
    const top = i === 8 ? 0 : Math.max(0, r.y - 12);
    const right = wide ? w : Math.min(w, r.x + r.w + more);
    const crop = [left, top, right - left, Math.min(h, bottom + 12) - top];
    hang(i < 8 ? one(`#say-${i + 1}`) : end, [paperCanvas, flatCanvas], crop);
  });
  gsap.set(["[id^=say-]", ".note", ".note em", "#stamp", "#end", "#foot"], { clearProps: "all" });
  for (const dot of dots) dot?.removeAttribute("style");
  for (const note of notes) note.removeAttribute("style");
}

if (document.documentElement.classList.contains("film")) play();
else stills();
