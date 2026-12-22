import type { ComponentProps } from "react";

/** `decide` is the one vermilion button of a screen, and `quiet` one that reads as a link. */
export type Variant = "decide" | "plain" | "quiet";

const CLASS: Record<Variant, string> = { decide: "primary", plain: "", quiet: "quiet" };

export function Button({
  variant = "plain",
  className,
  ...rest
}: ComponentProps<"button"> & {
  variant?: Variant;
}) {
  const names = [CLASS[variant], className].filter(Boolean).join(" ");
  return <button type="button" {...(names ? { className: names } : {})} {...rest} />;
}
