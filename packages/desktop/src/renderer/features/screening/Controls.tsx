/** The scrubber, play and step buttons, where the picture is, and the keys that do the same. */

import { Notice } from "../../shared/ui/index.ts";
import { timecode } from "./model.ts";
import type { Position, Transport } from "./transport.ts";

export function Controls(props: {
  transport: Transport;
  position: Position;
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
  /** What F, T and B do here, when there is more than one to choose from. */
  choices: { formats: boolean; takes: boolean; beats: boolean };
}) {
  const { transport, position, fps, disabled, choices } = props;
  const { shown, wanted, playing, frames } = position;
  const last = Math.max(frames - 1, 0);
  const off = disabled || frames === 0;
  const unnumbered = off || !props.numbered;
  const why = off ? "No picture" : props.checking ? "Checking the file" : "No frame numbers";
  return (
    <div className="controls">
      <input
        type="range"
        className="scrubber"
        aria-label="Position in the film, by frame"
        aria-valuetext={unnumbered ? why : `Frame ${wanted} of ${last}, ${timecode(wanted, fps)}`}
        min={0}
        max={last}
        step={1}
        value={unnumbered ? 0 : wanted}
        disabled={unnumbered}
        onChange={(event) => transport.go(Number(event.target.value))}
      />
      <div className="control-row">
        <button type="button" disabled={unnumbered} onClick={() => transport.step(-1)}>
          Back 1
        </button>
        <button type="button" className="play" disabled={off} onClick={() => transport.toggle()}>
          {playing ? "Pause" : "Play"}
        </button>
        <button type="button" disabled={unnumbered} onClick={() => transport.step(1)}>
          Forward 1
        </button>
        <p
          className="readout"
          data-frame={unnumbered ? "" : (shown ?? "")}
          data-wanted={wanted}
          data-frames={frames}
        >
          {/* With no file on screen there is no position: the last one belongs to another file. */}
          {unnumbered ? (
            <span className="muted">{why}</span>
          ) : shown === undefined ? (
            // The number asked for is not said over a picture that may be another.
            <span className="muted">not yet on screen</span>
          ) : (
            <>
              <span className="timecode">{timecode(shown, fps)}</span>
              <span>
                frame {shown} <span className="muted">/ {last}</span>
              </span>
            </>
          )}
        </p>
        <button
          type="button"
          className="mute"
          aria-pressed={props.muted}
          onClick={() => props.onMute(!props.muted)}
        >
          Mute
        </button>
      </div>
      {props.silent && <Notice tone="bad">This file has no sound track.</Notice>}
      <p className="keys">
        <span>
          <kbd>Space</kbd> play or pause
        </span>
        {props.numbered && (
          <>
            <span>
              <kbd>←</kbd> <kbd>→</kbd> one frame
            </span>
            <span>
              <kbd>Shift</kbd> with an arrow, one second
            </span>
            <span>
              <kbd>Home</kbd> <kbd>End</kbd> first and last
            </span>
          </>
        )}
        <span>
          <kbd>M</kbd> mute
        </span>
        {choices.formats && (
          <span>
            <kbd>F</kbd> next format
          </span>
        )}
        {choices.takes && (
          <span>
            <kbd>T</kbd> next take
          </span>
        )}
        {choices.beats && (
          <span>
            <kbd>B</kbd> next beat
          </span>
        )}
      </p>
    </div>
  );
}
