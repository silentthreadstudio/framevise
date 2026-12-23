import type { ComponentProps } from "react";

/**
 * `decide` is the one vermilion button of a screen, `light` the one that starts or plays, and
 * `quiet` one that reads as a link. `large` is a screen's only step.
 */
export type Variant = "decide" | "light" | "plain" | "quiet";

const CLASS: Record<Variant, string> = {
  decide: "primary",
  light: "play",
  plain: "",
  quiet: "quiet",
};

export function Button({
  variant = "plain",
  large = false,
  className,
  ...rest
}: ComponentProps<"button"> & {
  variant?: Variant;
  large?: boolean;
}) {
  const names = [CLASS[variant], large && "large", className].filter(Boolean).join(" ");
  return <button type="button" {...(names ? { className: names } : {})} {...rest} />;
}
