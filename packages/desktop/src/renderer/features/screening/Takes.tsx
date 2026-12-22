/** The takes a rough cut offers, side by side: watch or hear each, and pick the one that goes. */
import type { GateOption, RoomFile } from "@framevise/spec";
import { type Source, SubmittedFile } from "../../shared/review/Files.tsx";
import { Notice } from "../../shared/ui/index.ts";
import type { Part } from "./model.ts";

export function Takes(props: {
  options: readonly GateOption[];
  parts: readonly Part[];
  sounds: readonly { option: string; file: RoomFile }[];
  source: Source;
  /** The part on screen. */
  playing: string | undefined;
  /** The takes that have been played. */
  heard: ReadonlySet<string>;
  onWatch(part: string): void;
  pick: string | undefined;
  /** Absent once the gate is decided. */
  onPick?: (id: string) => void;
}) {
  const { options, parts, sounds, source, pick, onPick } = props;
  return (
    <fieldset className="takes">
      <legend>{onPick ? "Pick a take" : "Takes offered"}</legend>
      <div className="take-grid">
        {options.map(({ id, line }) => {
          const video = parts.find((p) => p.option === id);
          const audio = sounds.filter((s) => s.option === id);
          return (
            <div
              className="take"
              key={id}
              data-take={id}
              data-picked={pick === id ? "" : undefined}
            >
              {onPick ? (
                <label className="take-pick">
                  <input
                    type="radio"
                    name="take"
                    value={id}
                    checked={pick === id}
                    onChange={() => onPick(id)}
                  />
                  <span>
                    <strong>{id}</strong> {line}
                  </span>
                </label>
              ) : (
                <p>
                  <strong>{id}</strong> {line}
                  {pick === id && <span className="picked"> Picked</span>}
                </p>
              )}
              {video && (
                <button
                  type="button"
                  className="take-watch"
                  aria-pressed={props.playing === video.id}
                  onClick={() => props.onWatch(video.id)}
                >
                  {props.playing === video.id ? "On screen" : "Watch"}
                  <span className="sr-only"> {id}</span>
                </button>
              )}
              {audio.map(({ file }) => (
                <SubmittedFile key={file.path} file={file} source={source} />
              ))}
              {onPick && (video || audio.length > 0) && (
                <p className="take-heard muted">
                  {props.heard.has(id) ? "Played" : "Not played yet"}
                </p>
              )}
              {!video && audio.length === 0 && (
                <Notice tone="bad">Nothing to hear or watch for this take is here.</Notice>
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
