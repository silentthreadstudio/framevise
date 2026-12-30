/**
 * A picture of the film. The browser's sign for a broken one is never seen: while the file is
 * written or missing the last picture of it stays, else its place is quiet, and it is asked for
 * again by itself.
 */
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { fileOf, loadPicture, until } from "./loads.ts";

export function Picture({
  src,
  onLoad,
  onFailed,
  ...rest
}: Omit<ComponentProps<"img">, "src" | "crossOrigin" | "onError"> & {
  src: string;
  /** It did not load this time. */
  onFailed?: () => void;
}) {
  const [good, setGood] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const kept = good !== undefined && fileOf(good) === fileOf(src) ? good : undefined;
  const shown = kept ?? src;
  const waits = kept === undefined && failed === src;
  const asks = waits || shown !== src;
  const told = useRef(onFailed);
  told.current = onFailed;
  useEffect(() => {
    if (!asks) return;
    return until(
      () => loadPicture(src),
      () => setGood(src),
      () => told.current?.(),
    );
  }, [asks, src]);
  return (
    // biome-ignore lint/a11y/useAltText: whoever shows it says what it is
    <img
      {...rest}
      src={waits ? undefined : shown}
      crossOrigin="anonymous"
      data-waits={waits ? "" : undefined}
      onLoad={(event) => {
        setGood(shown);
        onLoad?.(event);
      }}
      onError={() => {
        setGood(undefined);
        setFailed(src);
        onFailed?.();
      }}
    />
  );
}
