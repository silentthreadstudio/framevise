/** The submitted files that are not a moment's still: documents to read, pictures, sound and video. */
import type { RoomFile } from "@framevise/spec";
import { type CSSProperties, Fragment, useEffect, useRef, useState } from "react";
import { Notice, Paper, Well } from "../../shared/ui/index.ts";
import type { RoomClient } from "../engine/index.ts";
import { clock, fileTitle } from "../words.ts";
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
 * The short mark beside a file that is not simply there. What to do about it is said once, beside
 * the decision. An unchecked one is never called broken, nor marked as a fault.
 */
export function FileNotice({ load }: { load: Load | undefined }) {
  if (load === "unchecked") return <p className="muted file-note">Cannot be checked here</p>;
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

const PROSE = /\.(md|txt)$/i;

/** A document's own first heading heads its sheet, so nothing is said twice. */
export function headed(text: string, title: string): { heading: string; body: string } {
  const lead = /^\s*#{1,2}[ \t]+(.*)(\r?\n|$)/.exec(text);
  const heading = lead?.[1]?.trim();
  return lead && heading
    ? { heading, body: text.slice(lead[0].length) }
    : { heading: title, body: text };
}

export function SubmittedFile(props: {
  file: RoomFile;
  source: Source;
  /** Told what heads a document's sheet, once it has been read. */
  onHeading?: (path: string, heading: string) => void;
}) {
  const { file, source, onHeading } = props;
  const shown = shownAs(file);
  const { client, film, revision } = source;
  const url = client.mediaUrl(film, file.path, revision);
  const title = fileTitle(named(file.path));
  const paper = shown === "text" && PROSE.test(file.path);
  return (
    <section className="file" id={fileId(file.path)} tabIndex={-1} aria-label={title}>
      {paper ? (
        <Document
          key={url}
          file={file}
          source={source}
          title={title}
          {...(onHeading ? { onHeading } : {})}
        />
      ) : (
        <>
          <h2>{title}</h2>
          {shown === "text" && <TextFile key={url} file={file} source={source} />}
          <FileMedia file={file} source={source} />
          {shown === "none" && <p className="muted file-note">Cannot be shown here</p>}
        </>
      )}
    </section>
  );
}

function Document(props: {
  file: RoomFile;
  source: Source;
  title: string;
  onHeading?: (path: string, heading: string) => void;
}) {
  const { file, source, title, onHeading } = props;
  const read = useText(file, source);
  const { heading, body } = headed(read.text ?? "", title);
  const known = read.text !== undefined;
  useEffect(() => {
    if (known) onHeading?.(file.path, heading);
  }, [known, heading, file.path, onHeading]);
  return (
    <Paper>
      <h2 dir="auto">{heading}</h2>
      <TextBody path={file.path} read={read.text ? { ...read, text: body } : read} />
    </Paper>
  );
}

/** A file's picture, video or sound alone, under whatever heading it is given. */
export function FileMedia(props: {
  file: RoomFile;
  source: Source;
  silent?: boolean;
  /** What a reader hears of a picture; without it, the file's name. */
  alt?: string;
}) {
  const { file, source, silent = false, alt } = props;
  const shown = shownAs(file);
  const url = source.client.mediaUrl(source.film, file.path, source.revision);
  if (shown === "image") {
    const said = alt ?? `Submitted picture: ${fileTitle(named(file.path))}`;
    return <Picture key={url} file={file} source={source} url={url} alt={said} />;
  }
  if (shown !== "video" && shown !== "audio") return null;
  const video = shown === "video";
  return <Playable key={url} video={video} silent={silent} file={file} source={source} url={url} />;
}

interface Shows {
  file: RoomFile;
  source: Source;
  url: string;
}

function Picture({ file, source, url, alt }: Shows & { alt: string }) {
  const { client, film, revision, report } = source;
  const { onShown, onFailed, broken } = useWhole(
    async () => wholePicture(await client.bytes(film, file.path, revision)),
    (load) => report(file.path, load, revision),
  );
  return (
    <>
      <FileNotice load={source.loads.get(file.path)} />
      <Well>
        <img
          className="picture"
          crossOrigin="anonymous"
          src={url}
          alt={alt}
          onLoad={onShown}
          onError={onFailed}
          // Never the browser's broken-image icon: the notice says it.
          hidden={broken}
        />
      </Well>
    </>
  );
}

function Playable(props: Shows & { video: boolean; silent: boolean }) {
  const { video, silent, file, source, url } = props;
  const { client, film, revision, report } = source;
  const Tag = video ? "video" : "audio";
  // Only a picture needs the neutral ground; sound has none to keep.
  const Ground = video ? Well : Fragment;
  const own = video && silent;
  const element = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [ratio, setRatio] = useState<number>();
  const toggle = () => {
    const tag = element.current;
    if (!tag) return;
    if (tag.paused) tag.play().catch(() => setPlaying(false));
    else tag.pause();
  };
  const name = fileTitle(named(file.path));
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
      <Ground>
        <Tag
          {...(own
            ? {
                ref: element,
                muted: true,
                disablePictureInPicture: true,
                onClick: toggle,
                onPlay: () => setPlaying(true),
                onPause: () => setPlaying(false),
                onTimeUpdate: () => setAt(element.current?.currentTime ?? 0),
              }
            : { controls: true })}
          {...(own && ratio
            ? { "data-shaped": "", style: { "--ratio": ratio } as CSSProperties }
            : {})}
          preload="auto"
          crossOrigin="anonymous"
          src={url}
          aria-label={name}
          // A video whose picture cannot be decoded may still load its sound.
          onLoadedData={(event) => {
            const tag = event.currentTarget;
            if (tag instanceof HTMLVideoElement && !tag.videoWidth) return onFailed();
            setLength(Number.isFinite(tag.duration) ? tag.duration : 0);
            if (tag instanceof HTMLVideoElement) setRatio(tag.videoWidth / tag.videoHeight);
            onShown();
          }}
          onError={onFailed}
        />
      </Ground>
      {own && (
        <div className="sketch">
          <button
            type="button"
            className="sketch-toggle"
            aria-label={`${playing ? "Pause" : "Play"} ${name}`}
            data-playing={playing ? "" : undefined}
            disabled={!length}
            onClick={toggle}
          />
          <input
            type="range"
            aria-label={`Position in ${name}`}
            aria-valuetext={`${clock(at)} of ${clock(length)}`}
            min={0}
            max={length}
            step="any"
            value={at}
            disabled={!length}
            style={{ "--at": `${length ? (at / length) * 100 : 0}%` } as CSSProperties}
            onChange={(event) => {
              const to = Number(event.target.value);
              if (element.current) element.current.currentTime = to;
              setAt(to);
            }}
          />
          <span className="sketch-time">
            {clock(at)} / {clock(length)}
          </span>
        </div>
      )}
    </>
  );
}

export interface Read {
  text?: string;
  cut?: boolean;
  error?: string;
}

/** A text file's words, read once for each version of it; its load is reported. */
export function useText(file: RoomFile | undefined, source: Source): Read {
  const url = file && source.client.mediaUrl(source.film, file.path, source.revision);
  const [read, setRead] = useState<Read & { url?: string }>({});
  const held = useRef({ file, source });
  held.current = { file, source };
  useEffect(() => {
    let gone = false;
    const { file, source } = held.current;
    if (!file || !url) return;
    const { client, film, revision, report } = source;
    client.text(film, file.path, revision).then(
      ({ text, cut }) => {
        if (gone) return;
        setRead({ url, text, cut });
        report(file.path, cut ? "cut" : "ready", revision);
      },
      (error: Error) => {
        if (gone) return;
        setRead({ url, error: error.message });
        report(file.path, "failed", revision);
      },
    );
    return () => {
      gone = true;
    };
  }, [url]);
  return read.url === url ? read : {};
}

function TextFile({ file, source }: { file: RoomFile; source: Source }) {
  return <TextBody path={file.path} read={useText(file, source)} />;
}

export function TextBody({ path, read }: { path: string; read: Read }) {
  if (read.error) return <p className="file-mark">Did not load: {read.error}</p>;
  if (read.text === undefined) return <p className="muted">Loading.</p>;
  if (read.text === "") return <p className="muted">The file is empty.</p>;
  return (
    <>
      {read.cut && <Notice tone="bad">Only the start of this file is shown.</Notice>}
      {/\.(md|txt)$/i.test(path) ? (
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
