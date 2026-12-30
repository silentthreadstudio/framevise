/** The transport under the picture: the time with its frame, play and step, and mute. */

import { type ReactNode, useRef } from "react";
import { Icon, Notice } from "../ui/index.ts";
import { clock, moment } from "../words.ts";
import { firstFrame, type Scene, sceneBeside } from "./scenes.ts";
import type { Player } from "./transport.ts";
import { usePaint, useStanding } from "./use-transport.ts";

export function Controls(props: {
  transport: Player;
  /** What Play starts, when it is more than the one picture. */
  plays?: string;
  fps: number;
  /** Seconds of the film before the video's first frame: the time said is the film's. */
  offset: number;
  /** The file is known to be one whose frames can be counted. */
  numbered: boolean;
  /** The file is still being read. */
  checking: boolean;
  muted: boolean;
  onMute(muted: boolean): void;
  /** The file on screen has no sound track. */
  silent: boolean;
  disabled: boolean;
  /** Letters are his notes, and no keys of the player. */
  letters?: false;
  /** The player of a step: the second stands large and always, and at the right how long it is. */
  room?: {
    scenes: readonly Scene[];
    /** Absent where it cannot be made to fill the screen. */
    full?: { on: boolean; toggle(): void };
    /** What stands after the last button. */
    more?: ReactNode;
  };
}) {
  const { transport, fps, offset, disabled, room } = props;
  const playing = useStanding(transport, (p) => p.playing);
  const off = useStanding(transport, (p) => p.frames === 0) || disabled;
  const unnumbered = off || !props.numbered;
  // In the room of the film the picture itself says why it is not there.
  const none = room ? "Loading" : "No picture";
  const why = off ? none : props.checking ? "Checking the file" : "No frame numbers";

  const length = useStanding(transport, (p) => p.frames / fps);
  const toScene = (by: -1 | 1) => {
    if (!room) return;
    const { wanted, frames } = transport.current();
    const next = sceneBeside(room.scenes, wanted, fps, by);
    if (next || by > 0) transport.go(next ? firstFrame(next, fps) : frames - 1);
  };

  const readout = useRef<HTMLParagraphElement>(null);
  const said = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  usePaint(transport, ({ shown, wanted, frames }) => {
    const last = Math.max(frames - 1, 0);
    const out = readout.current;
    if (!out || !said.current || !time.current) return;
    out.dataset.frame = unnumbered ? "" : String(shown ?? "");
    out.dataset.wanted = String(wanted);
    out.dataset.frames = String(frames);
    // With no file on screen there is no position: the last one belongs to another file. And the
    // number asked for is not said over a picture that may be another.
    if (room) {
      said.current.textContent = frames > 0 ? "" : why;
      time.current.textContent = frames > 0 ? moment(wanted / fps + offset, 1) : "";
      return;
    }
    const known = !unnumbered && shown !== undefined;
    said.current.textContent = unnumbered ? why : known ? "" : "not yet on screen";
    time.current.textContent = known ? moment(shown / fps + offset) : "";
    if (count.current) count.current.textContent = known ? `frame ${shown} / ${last}` : "";
  });

  return (
    <div className="controls">
      <div className="transport">
        <p className="readout" ref={readout} data-frame="">
          <span className="muted why" ref={said} />
          <span className="timecode" ref={time} />
          {!room && <span className="framecount" ref={count} />}
        </p>
        <div className="steps">
          {room && room.scenes.length > 1 && (
            <button
              type="button"
              title="To the scene before (↑)"
              aria-label="To the scene before"
              disabled={off}
              onClick={() => toScene(-1)}
            >
              <Icon name="sceneBack" />
            </button>
          )}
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
            aria-label={playing ? "Pause" : (props.plays ?? "Play")}
            disabled={off}
            onClick={() => transport.toggle()}
          >
            <Icon name={playing ? "pause" : "play"} />
            {props.plays && <span>{playing ? "Pause" : props.plays}</span>}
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
          {room && room.scenes.length > 1 && (
            <button
              type="button"
              title="To the next scene (↓)"
              aria-label="To the next scene"
              disabled={off}
              onClick={() => toScene(1)}
            >
              <Icon name="sceneNext" />
            </button>
          )}
        </div>
        <div className="transport-end">
          <button
            type="button"
            className="mute"
            title={
              room && props.silent
                ? "This clip has no sound"
                : room
                  ? props.muted
                    ? "Sound on"
                    : "Sound off"
                  : props.letters === false
                    ? "Mute"
                    : "Mute (M)"
            }
            aria-label="Mute"
            aria-pressed={props.muted}
            disabled={room && props.silent}
            onClick={() => props.onMute(!props.muted)}
          >
            <Icon name={props.muted || (room && props.silent) ? "muted" : "sound"} />
          </button>
          {room?.full && (
            <button
              type="button"
              className="full"
              title={room.full.on ? "Back to the page (Esc)" : "Full screen"}
              aria-label="Full screen"
              aria-pressed={room.full.on}
              onClick={room.full.toggle}
            >
              <Icon name={room.full.on ? "small" : "full"} />
            </button>
          )}
          {room?.more}
          {room && length > 0 && (
            <span className="length">
              <span className="sr-only">of </span>
              {clock(length)}
            </span>
          )}
        </div>
      </div>
      {props.silent && !room && <Notice tone="bad">This file has no sound track.</Notice>}
    </div>
  );
}
