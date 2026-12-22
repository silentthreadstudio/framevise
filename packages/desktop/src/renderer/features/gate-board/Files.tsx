/** The submitted files that are not a moment's still: documents to read, pictures, sound and video. */
import type { RoomFile } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import { Markdown } from "./Markdown.tsx";
import { type Load, shownAs } from "./model.ts";

export interface Source {
  client: RoomClient;
  film: string;
  /** Changes when the files must be loaded again. */
  revision: string;
  report(path: string, load: Load, revision: string): void;
}

export const fileId = (path: string) => `file-${path.replace(/[^A-Za-z0-9]/g, "-")}`;

export function size(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function SubmittedFile({ file, source }: { file: RoomFile; source: Source }) {
  const shown = shownAs(file);
  const { client, film, path, revision } = { ...source, path: file.path };
  const url = client.mediaUrl(film, path, revision);
  const done = (load: Load) => source.report(path, load, revision);
  return (
    <section className="file" id={fileId(path)} tabIndex={-1} aria-label={path}>
      <h2>
        {path} <span className="muted">{size(file.bytes)}</span>
      </h2>
      {shown === "text" && <TextFile key={url} file={file} source={source} />}
      {shown === "image" && (
        <img
          key={url}
          className="picture"
          crossOrigin="anonymous"
          src={url}
          alt={`Submitted file ${path}`}
          onLoad={() => done("ready")}
          onError={() => done("failed")}
        />
      )}
      {(shown === "video" || shown === "audio") && (
        <Playable key={url} video={shown === "video"} url={url} path={path} done={done} />
      )}
      {shown === "none" && (
        <p className="notice">
          The room cannot show this kind of file. Open it in the film folder before you decide.
        </p>
      )}
    </section>
  );
}

function Playable(props: {
  video: boolean;
  url: string;
  path: string;
  done: (load: Load) => void;
}) {
  const Tag = props.video ? "video" : "audio";
  return (
    <Tag
      controls
      preload="auto"
      crossOrigin="anonymous"
      src={props.url}
      aria-label={props.path}
      onLoadedData={() => props.done("ready")}
      onError={() => props.done("failed")}
    />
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
