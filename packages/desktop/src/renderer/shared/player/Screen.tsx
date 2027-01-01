/**
 * One deliverable, loaded and checked as the board checks a video, and on screen only while it is
 * the one chosen. All of them are mounted, so each has loaded and a switch between them is at once.
 */
import type { RoomFile } from "@framevise/spec";
import { useEffect, useRef } from "react";
import type { RoomClient } from "../engine/index.ts";
import { type Report, useWhole } from "../review/loads.ts";
import type { Size } from "../review/model.ts";
import { endDecodes, wholeMedia } from "../review/whole.ts";
import { type Facts, probe } from "./mp4.ts";

/** What is known of a file once it is on screen. */
export interface Seen {
  size?: Size;
  facts?: Facts;
}

export interface ScreenProps {
  client: RoomClient;
  film: string;
  file: RoomFile;
  label: string;
  revision: string;
  active: boolean;
  /** Another one lies over it, which it is to take the place of: nobody is told of it yet. */
  under?: boolean;
  /** It comes over the other one now. */
  comes?: boolean;
  muted: boolean;
  report: Report;
  onSeen(path: string, revision: string, seen: Seen): void;
  onElement(path: string, element: HTMLVideoElement | null): void;
}

export function Screen(props: ScreenProps) {
  const { client, film, file, revision } = props;
  const url = client.mediaUrl(film, file.path, revision);
  const held = useRef(props);
  held.current = props;
  // The check runs on after the screen is taken away; what it finds then is about another revision.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const seen = (part: Seen) => {
    if (!gone.current) held.current.onSeen(file.path, revision, part);
  };
  const { onShown, onFailed, broken } = useWhole(
    async () => {
      const read = (from: number, to: number) =>
        client.bytes(film, file.path, revision, [from, to]);
      const whole = await wholeMedia(read, file.bytes);
      if (whole !== "whole") return whole;
      const facts = await probe(read, file.bytes);
      if (facts) seen({ facts });
      return endDecodes(url, "video");
    },
    (load) => held.current.report(file.path, load, revision),
  );
  const element = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    held.current.onElement(file.path, element.current);
    return () => held.current.onElement(file.path, null);
  }, [file.path]);
  return (
    <video
      ref={element}
      className="screen-video"
      data-active={props.active ? "" : undefined}
      data-comes={props.comes ? "" : undefined}
      data-path={file.path}
      preload="auto"
      playsInline
      muted={props.muted}
      crossOrigin="anonymous"
      src={url}
      aria-label={props.label}
      aria-hidden={props.active && !props.under ? undefined : true}
      hidden={broken}
      // A video whose picture cannot be decoded may still load its sound.
      onLoadedData={(event) => {
        const { videoWidth: w, videoHeight: h } = event.currentTarget;
        if (!w) return onFailed();
        seen({ size: { w, h } });
        onShown();
      }}
      onError={onFailed}
    />
  );
}
