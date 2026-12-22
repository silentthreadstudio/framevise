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

/**
 * What is said beside a file that is not simply there. An unchecked one is never called broken. What
 * to do about the others is said once, beside the decision, so here they are only marked.
 */
export function FileNotice({ load }: { load: Load | undefined }) {
  if (load === "unchecked") {
    return (
      <p className="notice">
        This file cannot be checked or played in full here. Open it from the film folder, then tick
        the box beside your decision.
      </p>
    );
  }
  const mark = load && MARKS[load];
  return mark ? <p className="file-mark">{mark}</p> : null;
}

const MARKS: Partial<Record<Load, string>> = {
  short: "Not all there",
  failed: "Did not load",
  unread: "Not checked",
  unshown: "Not shown",
};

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
          This kind of file cannot be shown here. Open it from the film folder, then tick the box
          beside your decision.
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
  const { onShown, onFailed, broken } = useWhole(
    async () => wholePicture(await client.bytes(film, file.path, revision)),
    (load) => report(file.path, load, revision),
  );
  return (
    <>
      <FileNotice load={source.loads.get(file.path)} />
      <img
        className="picture"
        crossOrigin="anonymous"
        src={url}
        alt={`Submitted file ${named(file.path)}`}
        onLoad={onShown}
        onError={onFailed}
        // Never the browser's broken-image icon: the notice says it.
        hidden={broken}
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
      return endDecodes(url, Tag);
    },
    (load) => report(file.path, load, revision),
  );
  return (
    <>
      <FileNotice load={source.loads.get(file.path)} />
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

  if (read.error) return <p className="file-mark">Did not load: {read.error}</p>;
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
