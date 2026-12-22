import type { ReactNode } from "react";

/** One choice of a few, as buttons that say which is pressed. */
export function Segmented({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="segmented">
      <legend className="sr-only">{label}</legend>
      {children}
    </fieldset>
  );
}
