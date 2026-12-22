import type { ComponentProps } from "react";

/** Holds a picture or a video, on the neutral ground that leaves its colours as they are. */
export function Well({ className, ...rest }: ComponentProps<"div">) {
  return <div className={className ? `well ${className}` : "well"} {...rest} />;
}
