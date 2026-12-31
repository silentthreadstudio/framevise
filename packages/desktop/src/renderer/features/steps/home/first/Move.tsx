/**
 * The only page of an app that lies on its disk image or in a hidden copy: it has to be moved
 * first. Nothing else is started from there.
 */
import { useEffect, useRef, useState } from "react";
import type { FrameviseBridge } from "../../../../../preload/bridge.ts";
import { BOX, Icon } from "../../../../shared/ui/index.ts";

export function Move({ bridge }: { bridge: Pick<FrameviseBridge, "move"> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const move = async () => {
    setFailed(undefined);
    setBusy(true);
    // It answers only when the app is still here.
    setFailed((await bridge.move()).failed);
    setBusy(false);
  };
  return (
    <div className="step home" data-home="move">
      <div className="window-strip move-bar">framevise</div>
      <main className="home-page start">
        <section className="start-step">
          <h1 ref={heading} tabIndex={-1}>
            Move Framevise to Applications
          </h1>
          <p className="start-say">It cannot work from where it is now.</p>
          <div className="move-way" data-busy={busy ? "" : undefined}>
            <svg className="move-app" viewBox="0 0 100 100" aria-hidden="true">
              <rect className="move-tile" x="2" y="2" width="96" height="96" rx="24" />
              <g transform="translate(23.5 27.4) scale(1.1)">
                <path className="logo-box" d={BOX} />
                <circle className="logo-dot" cx="43" cy="36" r="9" />
              </g>
            </svg>
            <span className="move-arrow">
              <Icon name="later" />
            </span>
            <span className="move-to">
              <Icon name="folder" />
              <b>Applications</b>
            </span>
          </div>
          {failed && (
            <p className="start-wrong" role="alert">
              {failed}
            </p>
          )}
          <button
            type="button"
            className="bare home-key start-go"
            data-tone={busy ? undefined : "go"}
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : move}
          >
            {busy ? "Moving it" : failed ? "Try again" : "Move it for me"}
          </button>
          <p className="start-note">
            Or drag it there in the Finder, and open it from Applications. An older Framevise there
            goes to the Trash.
          </p>
        </section>
      </main>
    </div>
  );
}
