/** The whole window while the app and its engine close and the new app takes their place. */
import { useEffect, useRef } from "react";
import { Logo } from "../../../../shared/ui/index.ts";

export function Updating({ version }: { version: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // What plays under it would be heard and not seen.
    for (const media of document.querySelectorAll<HTMLMediaElement>("video, audio")) media.pause();
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <main className="updating">
      <Logo />
      <h1 ref={heading} tabIndex={-1}>
        Updating to {version}
      </h1>
      <p>Framevise opens again by itself.</p>
      <div className="updating-line" aria-hidden="true">
        <i />
      </div>
    </main>
  );
}
