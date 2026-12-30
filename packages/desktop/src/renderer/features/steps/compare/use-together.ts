/**
 * Clips held against each other: they play as one, again and again, and one of them is heard. The
 * line of time under them stays the film's, on the second of the film that they are of.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Clip, createGroup, type Group } from "../../../shared/player/group.ts";
import { probe } from "../../../shared/player/mp4.ts";
import type { Player, Position } from "../../../shared/player/transport.ts";
import { useStanding } from "../../../shared/player/use-transport.ts";
import type { Source } from "../../../shared/review/Files.tsx";

export interface Part {
  key: string;
  path: string;
  /** Seconds of the whole file. */
  seconds: number;
  /** Where in it the part begins, and how long that is. */
  from?: number | undefined;
  lasts?: number | undefined;
  sound: boolean;
}

/** What the player drives in place of the film. */
export interface Stands {
  transport: Player;
  ready: boolean;
  loud: boolean;
  silent: boolean;
  onMute(): void;
}

export interface Together {
  group: Group;
  ready: boolean;
  /** Their pictures are on screen, or are too late to wait for. */
  seen: boolean;
  /** The one he hears. */
  heard: string | undefined;
  hear(key: string | undefined): void;
  element(key: string): (video: HTMLVideoElement | null) => void;
}

/** The film gives its place to them after this time, whatever is still missing. */
const LATE_MS = 1_200;
/** More than any file has: its index is found before that is read. */
const ANY_SIZE = 2 ** 40;

export function useTogether(props: {
  /** Names what is held against each other; another name begins anew. */
  of: string | undefined;
  parts: readonly Part[];
  source: Source;
  /** The rate that is taken where a file does not tell its own. */
  rate: number;
  /** The one that is heard first; none while the film is quiet. */
  first: string | undefined;
}): Together {
  const { of, parts, source } = props;
  const group = useMemo(() => createGroup({ loops: true }), []);
  const [videos, setVideos] = useState<ReadonlyMap<string, HTMLVideoElement>>(new Map());
  const [facts, setFacts] = useState<ReadonlyMap<string, { rate: number; frames: number }>>(
    new Map(),
  );
  const refs = useRef(new Map<string, (video: HTMLVideoElement | null) => void>());
  const element = useCallback((key: string) => {
    const had = refs.current.get(key);
    if (had) return had;
    const made = (video: HTMLVideoElement | null) =>
      setVideos((last) => {
        const next = new Map(last);
        if (video) next.set(key, video);
        else next.delete(key);
        return next;
      });
    refs.current.set(key, made);
    return made;
  }, []);

  const { client, film, revision } = source;
  const paths = parts.map(({ path }) => path).join("\n");
  const usual = useRef(props.rate);
  usual.current = props.rate;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the paths name the parts
  useEffect(() => {
    let gone = false;
    for (const { path, seconds } of parts) {
      const none = () => ({
        rate: usual.current,
        frames: Math.max(1, Math.round(seconds * usual.current)),
      });
      probe((from, to) => client.bytes(film, path, revision, [from, to]), ANY_SIZE)
        .then((told) => told ?? none(), none)
        .then(({ rate, frames }) => {
          if (!gone) setFacts((last) => new Map(last).set(path, { rate, frames }));
        });
    }
    return () => {
      gone = true;
    };
  }, [paths, client, film, revision]);

  const ready = new Map<string, Clip>(
    parts.flatMap(({ key, path, from, lasts }): [string, Clip][] => {
      const video = videos.get(key);
      const known = facts.get(path);
      if (!video || !known) return [];
      const part = { ...(from ? { from } : {}), ...(lasts === undefined ? {} : { lasts }) };
      return [[key, { video, ...known, ...part }]];
    }),
  );
  // Those that are there wait for the last of them: they are never seen to start one by one.
  const all = parts.length > 0 && ready.size === parts.length;
  useEffect(() => group.set(all ? ready : new Map()));
  useEffect(() => () => group.set(new Map()), [group]);

  const [asked, setAsked] = useState<{ of: string | undefined; key: string | undefined }>();
  const wanted = asked && asked.of === of ? asked.key : props.first;
  const heard = parts.find(({ key, sound }) => key === wanted && sound)?.key;
  useEffect(() => group.lead(heard ?? parts[0]?.key), [group, heard, parts]);

  // They come and play; who wants things to stand still starts them himself.
  const begun = useRef<string>(undefined);
  useEffect(() => {
    if (!of) begun.current = undefined;
    if (!of || !all || begun.current === of) return;
    begun.current = of;
    group.go(0);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) group.toggle();
  });

  const [came, setCame] = useState<string>();
  const shown = useStanding(group, (p) => p.shown !== undefined);
  useEffect(() => {
    if (!of) return setCame(undefined);
    if (all && shown) return setCame(of);
    const late = setTimeout(setCame, LATE_MS, of);
    return () => clearTimeout(late);
  }, [of, all, shown]);
  const seen = parts.length === 0 || came === of;

  return { group, ready: all, seen, heard, element, hear: (key) => setAsked({ of, key }) };
}

/**
 * The clips as the film's own player sees them: on the seconds of the film that they are of. To go
 * anywhere else leaves them.
 */
export function asFilm(of: {
  clips: Group;
  film: Group;
  /** The second of the film where they begin. */
  from: number;
  leave(frame: number): void;
}): Player {
  const { clips, film, from, leave } = of;
  let last: { of: Position; frames: number; is: Position } | undefined;
  return {
    current() {
      const now = clips.current();
      const { frames } = film.current();
      if (last?.of === now && last.frames === frames) return last.is;
      const at = (frame: number) =>
        Math.min(frames - 1, Math.round((from + frame / clips.rate()) * film.rate()));
      const is = {
        ...{ frames, playing: now.playing, wanted: at(now.wanted) },
        shown: now.shown === undefined ? undefined : at(now.shown),
      };
      last = { of: now, frames, is };
      return is;
    },
    subscribe: (listener) => clips.subscribe(listener),
    go(frame) {
      const own = Math.round((frame / film.rate() - from) * clips.rate());
      if (own >= -1 && own < clips.current().frames) clips.go(own);
      else leave(frame);
    },
    step: (by) => clips.step(by),
    toggle: () => clips.toggle(),
  };
}
