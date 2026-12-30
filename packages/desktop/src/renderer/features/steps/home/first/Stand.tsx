/**
 * One thing in the middle of the page, and who of the team stands on it: cream while he rests, blue
 * and moving while it is being done. The thing's edge says the same, and is green once it is there.
 */
import type { ReactNode } from "react";
import { Icon } from "../../../../shared/ui/index.ts";
import { Figure } from "../../team/Figure.tsx";
import type { Member } from "../../team/team.ts";

export type Tone = "rest" | "team" | "done" | "wrong";

export function Stand(props: {
  who: readonly Member[];
  tone: Tone;
  children: ReactNode;
  className?: string;
}) {
  const { who, tone, children, className } = props;
  return (
    <div className={["stand", className].filter(Boolean).join(" ")} data-tone={tone}>
      <div className="stand-who">
        {who.map((one, at) => (
          <Figure key={one} who={one} works={tone === "team"} at={at} />
        ))}
      </div>
      <div className="stand-on">
        {children}
        {tone === "done" && (
          <span className="stand-tick">
            <Icon name="done" />
          </span>
        )}
      </div>
    </div>
  );
}
