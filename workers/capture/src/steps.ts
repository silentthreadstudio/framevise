/** What each step of a tape does: real mouse and keyboard input, spread over the take's frames. */
import type { TapeStep, TapeTarget } from "../../../packages/spec/src/workers/capture.ts";
import { coloured } from "./editor.ts";
import { along, easeScroll, keyGap, type Point, type Random } from "./rhythm.ts";
import { type Rig, roundBox, type Take } from "./take.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Mark {
  t: number;
  frame: number;
  box?: Box;
}

export interface StepContext {
  take: Take;
  random: Random;
  marks: Record<string, Mark>;
}

interface Found {
  box: Box;
  /** Where the mouse goes. */
  point: Point;
  text: boolean;
}

/** Where a target is on the screen now. Nothing waits for it: a missing one fails the step. */
async function find({ take }: StepContext, target: TapeTarget): Promise<Found> {
  // One asked for since the last frame is what the next frame shows, and is measured.
  await take.arrive();
  if ("editor" in target) {
    const { line, column, toLine = line } = target.editor;
    const found = await take.page.evaluate(
      ([line, column, toLine]) => {
        const rig = (window as unknown as { rig: Rig }).rig;
        if (Math.max(line, toLine) > rig.lines()) return { lines: rig.lines() };
        return {
          lines: rig.lines(),
          box: rig.box(line, toLine),
          point: rig.point(line, column ?? undefined),
          area: rig.area(),
        };
      },
      [line, column ?? null, toLine] as const,
    );
    if (!found.box) {
      throw new Error(`the editor has no line ${Math.max(line, toLine)}, only ${found.lines}`);
    }
    const { box, point, area } = found;
    if (box.y < area.y || box.y + box.h > area.y + area.h) {
      throw new Error(`line ${line} is not in view; add a scroll step before this one`);
    }
    return { box, point: [point.x + 1, point.y + point.h / 2], text: true };
  }
  const element = await take.app.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const { left, top, width, height } = el.getBoundingClientRect();
    const text = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    return { x: left, y: top, w: width, h: height, text };
  }, target.page);
  if (!element) throw new Error(`no element matches "${target.page}" in the page`);
  if (element.w === 0 || element.h === 0) throw new Error(`"${target.page}" is not on screen`);
  const origin = await take.page.evaluate(() => {
    const box = (document.getElementById("page") as HTMLElement).getBoundingClientRect();
    return { x: box.left, y: box.top };
  });
  const box = { x: element.x + origin.x, y: element.y + origin.y, w: element.w, h: element.h };
  return { box, point: [box.x + box.w / 2, box.y + box.h / 2], text: element.text };
}

async function press({ take }: StepContext, key: string, detail: object = {}) {
  await take.act(async () => {
    // Logged first, so its `t` is no later than that of what it sets off. Its place in the file does
    // not say: a frame's requests are listed by address, so one may come before the key that sent it.
    const event = take.event("key", { key, ...detail });
    if (key === "\n") await take.page.keyboard.press("Enter");
    else if ([...key].length === 1) await take.page.keyboard.type(key);
    else await take.page.keyboard.press(key);
    // A save loads the page again, and Enter may send a form: both bring in a new document.
    await take.arrive(take.page.evaluate(() => (window as unknown as { rig: Rig }).rig.saving));
    await take.settle();
    event.caret = (await take.state()).caret;
  });
}

const frames = (take: Take, ms: number) => Math.max(1, Math.round((ms * take.fps) / 1000));

export async function runStep(context: StepContext, step: TapeStep): Promise<void> {
  const { take, random } = context;
  switch (step.do) {
    case "hold":
      // A wait the tape asks for counts like an input, which `act` sees to: pages that move on
      // across two holds are not going round at once.
      take.scripted();
      return take.advance(step.ms);
    case "move": {
      const { point, text } = await find(context, step.to);
      const from = take.mouse;
      const n = frames(take, step.ms ?? 650);
      for (let i = 1; i <= n; i++) {
        take.mouse = along(from, point, i / n);
        take.cursor = i === n && text ? "text" : "arrow";
        await take.act(() => take.page.mouse.move(...take.mouse));
        await take.nextFrame();
      }
      return;
    }
    case "click":
      await take.act(async () => {
        take.down = true;
        take.event("click", { at: [...take.mouse] });
        await take.page.mouse.down();
      });
      await take.advance(70);
      await take.act(async () => {
        take.down = false;
        await take.page.mouse.up();
      });
      return take.advance(60);
    case "type": {
      const keys = [...step.text];
      for (const [i, key] of keys.entries()) {
        const where = (await take.state()).focus;
        if (!where) throw new Error("nothing has the focus to type into; click first");
        await press(context, key);
        const next = keys[i + 1];
        if (next !== undefined) await take.advance(keyGap(random, where, key, next));
      }
      return;
    }
    case "press":
      await press(context, step.key);
      return take.nextFrame();
    case "scroll": {
      const [from, to] = await take.page.evaluate((line) => {
        const rig = (window as unknown as { rig: Rig }).rig;
        if (line > rig.lines()) return [rig.scrollTop(), null] as const;
        return [rig.scrollTop(), rig.topOfLine(line)] as const;
      }, step.line);
      if (to === null) throw new Error(`the editor has no line ${step.line}`);
      const n = frames(take, step.ms ?? 400);
      for (let i = 1; i <= n; i++) {
        const top = from + (to - from) * easeScroll(i / n);
        await take.act(async () => {
          await take.page.evaluate(
            (top) => (window as unknown as { rig: Rig }).rig.setScrollTop(top),
            top,
          );
          // Before the clock moves: the editor paints what came into view on the film's time.
          await coloured(take.page, take.file);
        });
        await take.nextFrame();
      }
      return;
    }
    case "mark": {
      const box = step.target ? roundBox((await find(context, step.target)).box) : undefined;
      context.marks[step.name] = {
        t: take.now / 1000,
        frame: take.frame,
        ...(box ? { box } : {}),
      };
    }
  }
}
