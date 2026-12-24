/** The transport under the picture: the time with its frame, play and step, and mute. */

import { useRef } from "react";
import { Icon, Notice } from "../../shared/ui/index.ts";
import { moment, timecode } from "./model.ts";
import type { Transport } from "./transport.ts";
import { usePaint, useStanding } from "./use-transport.ts";

export function Controls(props: {
  transport: Transport;
  fps: number;
  /** The file is known to be one whose frames can be counted. */
  numbered: boolean;
  /** The file is still being read. */
  checking: boolean;
  muted: boolean;
  onMute(muted: boolean): void;
  /** The file on screen has no sound track. */
  silent: boolean;
  disabled: boolean;
}) {
  const { transport, fps, disabled } = props;
  const playing = useStanding(transport, (p) => p.playing);
  const off = useStanding(transport, (p) => p.frames === 0) || disabled;
  const unnumbered = off || !props.numbered;
  const why = off ? "No picture" : props.checking ? "Checking the file" : "No frame numbers";

  const scrubber = useRef<HTMLInputElement>(null);
  const readout = useRef<HTMLParagraphElement>(null);
  const said = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  usePaint(transport, ({ shown, wanted, frames }) => {
    const last = Math.max(frames - 1, 0);
    const bar = scrubber.current;
    if (bar) {
      bar.max = String(last);
      bar.value = String(unnumbered ? 0 : wanted);
      const text = unnumbered ? why : `Frame ${wanted} of ${last}, ${timecode(wanted, fps)}`;
      bar.setAttribute("aria-valuetext", text);
    }
    const out = readout.current;
    if (!out || !said.current || !time.current || !count.current) return;
    out.dataset.frame = unnumbered ? "" : String(shown ?? "");
    out.dataset.wanted = String(wanted);
    out.dataset.frames = String(frames);
    // With no file on screen there is no position: the last one belongs to another file. And the
    // number asked for is not said over a picture that may be another.
    const known = !unnumbered && shown !== undefined;
    said.current.textContent = unnumbered ? why : known ? "" : "not yet on screen";
    time.current.textContent = known ? moment(shown / fps) : "";
    count.current.textContent = known ? `frame ${shown} / ${last}` : "";
  });

  return (
    <div className="controls">
      <input
        ref={scrubber}
        type="range"
        className="scrubber"
        aria-label="Position in the film, by frame"
        min={0}
        step={1}
        defaultValue={0}
        disabled={unnumbered}
        onChange={(event) => transport.go(Number(event.target.value))}
      />
      <div className="transport">
        <p className="readout" ref={readout} data-frame="">
          <span className="muted why" ref={said} />
          <span className="timecode" ref={time} />
          <span className="framecount" ref={count} />
        </p>
        <div className="steps">
          <button
            type="button"
            title="Back one frame"
            aria-label="Back one frame"
            disabled={unnumbered}
            onClick={() => transport.step(-1)}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="play"
            title={playing ? "Pause (Space)" : "Play (Space)"}
            aria-label={playing ? "Pause" : "Play"}
            disabled={off}
            onClick={() => transport.toggle()}
          >
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <button
            type="button"
            title="Forward one frame"
            aria-label="Forward one frame"
            disabled={unnumbered}
            onClick={() => transport.step(1)}
          >
            <Icon name="forward" />
          </button>
        </div>
        <button
          type="button"
          className="mute"
          title="Mute (M)"
          aria-label="Mute"
          aria-pressed={props.muted}
          onClick={() => props.onMute(!props.muted)}
        >
          <Icon name={props.muted ? "muted" : "sound"} />
        </button>
      </div>
      {props.silent && <Notice tone="bad">This file has no sound track.</Notice>}
    </div>
  );
}
