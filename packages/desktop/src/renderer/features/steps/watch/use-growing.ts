/**
 * The video of the film that grows. Each time a scene came there is a new one: it is read and loaded
 * beside the one on screen, and takes its place on the same picture, whether that plays or stands.
 */
import { useCallback, useEffect, useState } from "react";
import { samples } from "../../../shared/player/samples.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import type { Item } from "../use-clips.tsx";
import type { Growing } from "./grow.ts";

/** How long until a file that did not answer is asked for again. */
const AGAIN_MS = 2_000;
/** So long a scene takes to come over its sketch in the picture (grow.css). */
const COMES_MS = 500;

/** A video of it, and how its scenes stood in it. */
export interface Version {
  item: Item;
  growing: Growing;
}

/** `like`: the shape of the film, for a file that does not say how large its picture is. */
export function useGrowing(growing: Growing, source: Source, like: { w: number; h: number }) {
  const { client, film, revision } = source;
  const [now, setNow] = useState<Version>();
  const [read, setRead] = useState<Version>();
  const [next, setNext] = useState<Version>();
  const [comes, setComes] = useState(false);
  const [tries, setTries] = useState(0);
  const { path } = growing;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a path is one video, and never another
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const bytes = await client.size(film, path, revision);
      const range = (from: number, to: number) => client.bytes(film, path, revision, [from, to]);
      const { w, h } = (await samples(range, bytes).catch(() => undefined)) ?? like;
      if (gone) return;
      const media = { path, w, h, seconds: growing.seconds };
      const files = { files: [{ path, kind: "video" as const, bytes }], media: [media] };
      const item = { key: "film", title: "as far as it is", path, files, media, round: 1 };
      setRead({ item, growing });
    };
    look().catch(() => {
      if (!gone) timer = setTimeout(() => setTries((n) => n + 1), AGAIN_MS);
    });
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [client, film, path, revision, tries]);
  // One that is overtaken while it loads is left out; one that is coming comes to its end.
  useEffect(() => {
    if (!read || comes || read === now || read === next) return;
    if (now) setNext(read);
    else setNow(read);
  }, [read, now, next, comes]);
  const take = useCallback(() => {
    if (!next) return;
    setNow(next);
    setNext(undefined);
    setComes(false);
  }, [next]);
  useEffect(() => {
    if (!comes) return;
    const timer = setTimeout(take, COMES_MS);
    return () => clearTimeout(timer);
  }, [comes, take]);
  return {
    /** What is on screen; nothing until the first one was read. */
    now,
    /** The one that is to take its place. */
    next,
    /** It does so now, over the one on screen. */
    comes,
    /** The new one is there: at once, or `over` the one before. */
    arrive: useCallback((over: boolean) => (over ? setComes(true) : take()), [take]),
  };
}
