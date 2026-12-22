/** The submitted files that are not a moment's still: documents to read, pictures, sound and video. */
import type { RoomFile } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import { type Report, useWhole } from "./loads.ts";
import { Markdown } from "./Markdown.tsx";
import { type Load, named, shownAs } from "./model.ts";
import { endDecodes, wholeMedia, wholePicture } from "./whole.ts";

export interface Source {
  client: RoomClient;
  film: string;
  /** Changes when the files must be loaded again. */
  revision: string;
  report: Report;
  loads: ReadonlyMap<string, Load>;
}

export const fileId = (path: string) => `file-${encodeURIComponent(path)}`;

/** What is said beside a file that is not simply there. An unchecked one is never called broken. */
export function FileNotice({ load, name }: { load: Load | undefined; name: string }) {
  if (load === "short") {
    return (
      <p className="notice bad">
        This file is broken or not all there. It may still be being written.
      </p>
    );
  }
  if (load === "failed") return <p className="notice bad">{name} did not load.</p>;
  if (load !== "unchecked") return null;
  return (
    <p className="notice">
      {name} cannot be checked or played here. Open it from the film folder, then tick “I have
      looked at it” beside your decision.
    </p>
  );
}

export function size(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function SubmittedFile({ file, source }: { file: RoomFile; source: Source }) {
  const shown = shownAs(file);
  const { client, film, revision } = source;
  const url = client.mediaUrl(film, file.path, revision);
  const name = named(file.path);
  return (
    <section className="file" id={fileId(file.path)} tabIndex={-1} aria-label={name}>
      <h2>
        {name} <span className="muted">{size(file.bytes)}</span>
      </h2>
      {shown === "text" && <TextFile key={url} file={file} source={source} />}
      {shown === "image" && <Picture key={url} file={file} source={source} url={url} />}
      {(shown === "video" || shown === "audio") && (
        <Playable key={url} video={shown === "video"} file={file} source={source} url={url} />
      )}
      {shown === "none" && (
        <p className="notice">
          This kind of file cannot be shown here. Open it from the film folder, then tick “I have
          looked at it” beside your decision.
        </p>
      )}
    </section>
  );
}

interface Shows {
  file: RoomFile;
  source: Source;
  url: string;
}

function Picture({ file, source, url }: Shows) {
  const { client, film, revision, report } = source;
  const { onShown, onFailed } = useWhole(
    async () => wholePicture(await client.bytes(film, file.path, revision)),
    (load) => report(file.path, load, revision),
  );
  return (
    <>
      <FileNotice load={source.loads.get(file.path)} name={named(file.path)} />
      <img
        className="picture"
        crossOrigin="anonymous"
        src={url}
        alt={`Submitted file ${named(file.path)}`}
        onLoad={onShown}
        onError={onFailed}
      />
    </>
  );
}

function Playable({ video, file, source, url }: Shows & { video: boolean }) {
  const { client, film, revision, report } = source;
  const Tag = video ? "video" : "audio";
  const { onShown, onFailed } = useWhole(
    async () => {
      const read = (from: number, to: number) =>
        client.bytes(film, file.path, revision, [from, to]);
      const whole = await wholeMedia(read, file.bytes);
      if (whole !== "whole") return whole;
      return (await endDecodes(url, Tag)) ? "whole" : "unchecked";
    },
    (load) => report(file.path, load, revision),
  );
  return (
    <>
      <FileNotice load={source.loads.get(file.path)} name={named(file.path)} />
      <Tag
        controls
        preload="auto"
        crossOrigin="anonymous"
        src={url}
        aria-label={named(file.path)}
        // A video whose picture cannot be decoded may still load its sound.
        onLoadedData={(event) => {
          const element = event.currentTarget;
          if (element instanceof HTMLVideoElement && !element.videoWidth) onFailed();
          else onShown();
        }}
        onError={onFailed}
      />
    </>
  );
}

function TextFile({ file, source }: { file: RoomFile; source: Source }) {
  const [read, setRead] = useState<{ text?: string; cut?: boolean; error?: string }>({});
  const held = useRef(source);
  held.current = source;
  useEffect(() => {
    let gone = false;
    const { client, film, revision, report } = held.current;
    client.text(film, file.path, revision).then(
      ({ text, cut }) => {
        if (gone) return;
        setRead({ text, cut });
        report(file.path, cut ? "cut" : "ready", revision);
      },
      (error: Error) => {
        if (gone) return;
        setRead({ error: error.message });
        report(file.path, "failed", revision);
      },
    );
    return () => {
      gone = true;
    };
  }, [file.path]);

  if (read.error) return <p className="notice bad">Could not load this file: {read.error}</p>;
  if (read.text === undefined) return <p className="muted">Loading.</p>;
  if (read.text === "") return <p className="muted">The file is empty.</p>;
  return (
    <>
      {read.cut && <p className="notice bad">Only the start of this file is shown.</p>}
      {/\.(md|txt)$/i.test(file.path) ? (
        <Markdown text={read.text} />
      ) : (
        // A scrolling region has to take focus to be read by keyboard.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
        <pre className="source" tabIndex={0}>
          {read.text}
        </pre>
      )}
    </>
  );
}
