/**
 * The first time: from an app that was just installed to the words he pastes into his chat. One step
 * fills the page; the line over it says which are done, and leads to each. What is done already asks
 * nothing, and the page goes on by itself. Once there is a film none of it is shown, and the Tools
 * keep all of it.
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import type { SetupAsk, SetupState } from "../../../../../preload/bridge.ts";
import type { Connection } from "../../../../shared/engine/index.ts";
import { Icon } from "../../../../shared/ui/index.ts";
import { useTools } from "../../tools/use-tools.ts";
import { Command } from "./Command.tsx";
import { Film } from "./Film.tsx";
import { Folder } from "./Folder.tsx";
import { Get } from "./Get.tsx";
import { doneOf, type FirstStep, firstOpen, NAMES, stepsOf } from "./model.ts";
import { useSetup } from "./use-setup.ts";

/** So long a step that has just been done is seen to be done. */
const SEEN_MS = 1_300;

export interface StepProps {
  setup: { state: SetupState; busy?: SetupAsk["act"]; ask(ask: SetupAsk): Promise<unknown> };
  heading: RefObject<HTMLHeadingElement | null>;
  done: boolean;
}

export function FirstSteps(props: {
  connection: Connection;
  heading: RefObject<HTMLHeadingElement | null>;
  /** He had a film before: only the last page is for him, where nothing is missing for it. */
  again: boolean;
}) {
  const { connection, heading, again } = props;
  const tools = useTools(connection);
  const { state, busy, ask } = useSetup(
    ({ command, hosts }) => command?.state === "line" || hosts.length === 0,
  );
  const going = tools.getting.now !== undefined || tools.installing !== undefined;
  const done = doneOf(state, tools.data, going);
  const steps = state ? stepsOf(state) : [];
  const next = firstOpen(steps, done);
  /** The one he pressed, or that was up when it got done: it stays until its end was seen. */
  const [held, setHeld] = useState<FirstStep>();
  const open = held ?? next;
  const [picked, setPicked] = useState(false);
  const known = state !== undefined && (tools.data !== undefined || tools.error !== undefined);

  const was = useRef<FirstStep>(undefined);
  useEffect(() => {
    if (!known) return;
    const before = was.current;
    was.current = next;
    // The step on screen has just been done.
    if (before && before !== next && !picked) setHeld(before);
  }, [known, next, picked]);
  const isDone = done[open];
  useEffect(() => {
    if (held === undefined || picked || !isDone) return;
    const timer = setTimeout(() => setHeld(undefined), SEEN_MS);
    return () => clearTimeout(timer);
  }, [held, picked, isDone]);
  // Another step is another page: whoever does not see it is told by its heading.
  const line = state?.command?.state === "line";
  const last = useRef<string>(undefined);
  useEffect(() => {
    if (!known) return;
    // The line to paste takes the place of the button he pressed.
    const page = open === "command" ? `${open} ${line}` : open;
    if (last.current !== undefined && last.current !== page) {
      heading.current?.focus({ preventScroll: true });
    }
    last.current = page;
  }, [known, open, line, heading]);

  if (!state || !known) {
    return (
      <main className="home-page start" aria-busy>
        <h1 ref={heading} tabIndex={-1} className="sr-only">
          Your first steps
        </h1>
      </main>
    );
  }
  const step = { setup: { state, ask, ...(busy ? { busy } : {}) }, heading, done: isDone };
  if (again && done.folder) {
    return (
      <main className="home-page start" data-step="film">
        <section className="start-step">
          <Film {...step} />
        </section>
      </main>
    );
  }
  return (
    <main className="home-page start" data-step={open}>
      <nav aria-label="First steps">
        <ol className="start-way">
          {steps.map((one) => {
            const works = one === "tools" ? going : one === open && busy !== undefined;
            return (
              <li
                key={one}
                data-state={works ? "team" : done[one] ? "done" : one === open ? "now" : "later"}
              >
                <button
                  type="button"
                  className="bare"
                  aria-current={one === open ? "step" : undefined}
                  onClick={() => {
                    setHeld(one);
                    setPicked(one !== next);
                  }}
                >
                  {done[one] && <Icon name="done" />}
                  {NAMES[one]}
                  {done[one] && <span className="sr-only">, done</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <section className="start-step" key={open}>
        {open === "command" ? (
          <Command {...step} />
        ) : open === "folder" ? (
          <Folder {...step} />
        ) : open === "tools" ? (
          <Get connection={connection} tools={tools} heading={heading} done={isDone} />
        ) : (
          <Film {...step} />
        )}
      </section>
    </main>
  );
}
