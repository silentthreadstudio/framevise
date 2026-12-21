import type { ReactNode } from "react";

function Root({ children }: { children: ReactNode }) {
  return <section className="panel">{children}</section>;
}

function Title({ children }: { children: ReactNode }) {
  return <h2 className="panel-title">{children}</h2>;
}

function Body({ children }: { children: ReactNode }) {
  return <p className="panel-body">{children}</p>;
}

/** A titled block of the shell: `Panel.Root` around `Panel.Title` and `Panel.Body`. */
export const Panel = { Root, Title, Body };
