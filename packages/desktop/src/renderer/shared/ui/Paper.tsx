import type { ReactNode } from "react";

/** A sheet for words to be read. A picture is never put on it or beside it. */
export function Paper({ children }: { children: ReactNode }) {
  return <div className="paper">{children}</div>;
}
