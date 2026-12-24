/** Which key does what, and when a key belongs to the control that has the focus instead. */
export type Command =
  | { do: "toggle" | "first" | "last" | "mute" | "format" | "take" | "beat" | "lanes" | "notes" }
  | { do: "step"; by: -1 | 1; second: boolean };

export interface Press {
  key: string;
  shift: boolean;
  /** Control, Option or Command is down: the key is the system's or the browser's. */
  chord: boolean;
  /** The focused element's tag, lower case, and an input's type. */
  tag: string;
  type?: string;
}

export function command({ key, shift, chord, tag, type }: Press): Command | undefined {
  if (chord) return undefined;
  const writing =
    tag === "textarea" ||
    (tag === "input" && type !== "range" && type !== "radio" && type !== "checkbox");
  if (writing || tag === "audio" || tag === "select") return undefined;
  const lower = key.toLowerCase();
  // Space presses a focused button, box or summary; anywhere else it is the player's.
  if (key === " ") {
    const pressable = tag === "button" || tag === "summary" || tag === "input";
    return pressable && type !== "range" ? undefined : { do: "toggle" };
  }
  if (lower === "k") return { do: "toggle" };
  if (lower === "m") return { do: "mute" };
  if (lower === "f") return { do: "format" };
  if (lower === "t") return { do: "take" };
  if (lower === "b") return { do: "beat" };
  if (lower === "l") return { do: "lanes" };
  if (lower === "n") return { do: "notes" };
  // Arrows move between radio buttons.
  if (type === "radio") return undefined;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    return { do: "step", by: key === "ArrowLeft" ? -1 : 1, second: shift };
  }
  if (key === "," || key === ".") return { do: "step", by: key === "," ? -1 : 1, second: false };
  if (key === "Home") return { do: "first" };
  if (key === "End") return { do: "last" };
  return undefined;
}
