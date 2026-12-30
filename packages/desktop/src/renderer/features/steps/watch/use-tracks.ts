/**
 * The sound of the film taken apart: he leaves one out to hear the others. While all are on, the
 * film's own sound plays, never the sum of them. With one off the separate files play in its place
 * and are held to the picture, which goes on as ever: they begin, stop and jump with it.
 */
import type { SheetSounds, SoundPart } from "@framevise/spec";
import { useEffect, useMemo, useState } from "react";
import type { Tracks } from "../../../shared/player/Timeline.tsx";
import type { Source } from "../../../shared/review/Files.tsx";
import type { Clips, Item } from "../use-clips.tsx";
import { createMix, follow, type Mix } from "./mix.ts";

const NONE: ReadonlySet<string> = new Set();

export function useTracks(of: {
  clips: Clips;
  /** The clip whose sound it is. */
  item: Item | undefined;
  sounds: SheetSounds | undefined;
  source: Source;
}): Tracks | undefined {
  const { clips, item, sounds, source } = of;
  const { client, film, revision } = source;
  // Told anew with each word of the engine: the same files are no change.
  const told = JSON.stringify(sounds ?? {});
  const files = useMemo(
    () =>
      Object.entries(JSON.parse(told) as SheetSounds).filter((one): one is [SoundPart, string] =>
        Boolean(one[1]),
      ),
    [told],
  );
  // Another round or another film begins with all of them.
  const key = item && files.length > 1 ? `${film} ${revision} ${item.key}` : undefined;
  const [left, setLeft] = useState<{ key: string | undefined; off: ReadonlySet<string> }>();
  const off = key !== undefined && left?.key === key ? left.off : NONE;
  // biome-ignore lint/correctness/useExhaustiveDependencies: as he goes to another
  useEffect(() => setLeft(undefined), [key]);
  const [broken, setBroken] = useState<string>();
  const apart = off.size > 0 && broken !== key;
  const video = item && (clips.clipOf(item)?.video as HTMLVideoElement | undefined);
  const heard = item !== undefined && clips.heard?.key === item.key;

  const [mix, setMix] = useState<Mix>();
  const { onInstead } = clips;
  const itemKey = item?.key;
  useEffect(() => {
    if (!apart || !video) return;
    const context = new AudioContext();
    let end = () => {};
    let gone = false;
    const read = async ([part, path]: [SoundPart, string]) => {
      const file = await fetch(client.mediaUrl(film, path, revision));
      if (!file.ok) throw new Error(`no ${part}`);
      return [part, await context.decodeAudioData(await file.arrayBuffer())] as const;
    };
    // Until all of them are here the film has its own sound.
    Promise.all(files.map(read)).then(
      (sounds) => {
        if (gone) return;
        const made = createMix(context, new Map(sounds));
        const leave = follow(video, made);
        end = () => {
          leave();
          made.end();
        };
        setMix(made);
        onInstead(itemKey);
      },
      () => !gone && setBroken(key),
    );
    return () => {
      gone = true;
      end();
      context.close();
      setMix(undefined);
      onInstead(undefined);
    };
  }, [apart, video, files, client, film, revision, itemKey, key, onInstead]);
  useEffect(() => {
    mix?.hear(new Set(heard ? files.map(([part]) => part).filter((part) => !off.has(part)) : []));
  }, [mix, heard, off, files]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new for each clip, as `onTrack` is
  const parts = useMemo(() => new Set<string>(files.map(([part]) => part)), [files, key]);
  if (key === undefined || broken === key) return undefined;
  return {
    parts,
    off,
    onTrack: (part) => {
      const next = new Set(off);
      if (!next.delete(part)) next.add(part);
      setLeft({ key, off: next });
    },
  };
}
