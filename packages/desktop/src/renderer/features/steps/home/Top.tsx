/**
 * The top of the pages with no film open: Films and Tools as two tabs, and at the right end what
 * waits for him or is missing on his computer, and a new version. The first steps have none of it.
 */
import type { RoomFilmSummary } from "@framevise/spec";
import { Icon } from "../../../shared/ui/index.ts";
import { isHis } from "./listed.ts";
import { UpdateKey } from "./update/UpdateKey.tsx";

export function Top(props: {
  status: string;
  /** Said in place of the rest while framevise does not answer. */
  said: string | undefined;
  films: readonly RoomFilmSummary[] | undefined;
  gateId: string | null;
  /** There is no film yet: the first steps are open. */
  first?: boolean | undefined;
  /** How many tools are missing, once that is known. */
  missing: number | undefined;
  onFilms(): void;
  onOpen(gateId: string): void;
}) {
  const { status, said, films = [], gateId, first, missing, onFilms, onOpen } = props;
  const inTools = gateId === "tools";
  const online = status === "online";
  const waiting = films.filter(isHis).length;
  const lacks = online && missing !== undefined && missing > 0;
  const line = lacks ? `${missing} ${missing === 1 ? "tool is" : "tools are"} missing` : "";
  /** The film he makes now needs it; with none, there is time. */
  const now = lacks && films.some((film) => film.stage !== null) ? "" : undefined;
  return (
    <header
      className="bar"
      data-part="bar"
      data-steps=""
      data-home=""
      data-first={first ? "" : undefined}
      data-engine={status}
    >
      {!first && (
        <nav className="home-nav" aria-label="Pages">
          <button
            type="button"
            className="bare home-tab"
            aria-current={inTools ? undefined : "page"}
            onClick={onFilms}
          >
            <span className="home-face">
              <Icon name="films" />
            </span>
            Films
          </button>
          <button
            type="button"
            className="bare home-tab"
            aria-current={inTools ? "page" : undefined}
            onClick={() => onOpen("tools")}
          >
            <span className="home-face">
              <Icon name="tools" />
            </span>
            Tools
          </button>
        </nav>
      )}
      <div className="home-turn" role="status">
        {!online ? (
          <span>{said}</span>
        ) : inTools ? (
          missing !== undefined && (
            <span data-lacks={lacks ? "" : undefined} data-now={now}>
              {line || "Everything a film needs is here"}
            </span>
          )
        ) : (
          waiting > 0 && (
            <span data-now="">
              {waiting === 1 ? "1 film waits for you" : `${waiting} films wait for you`}
            </span>
          )
        )}
      </div>
      {/* The first steps say it themselves, one thing at a time. */}
      {!inTools && lacks && films.length > 0 && (
        <button
          type="button"
          className="bare home-tools"
          data-now={now}
          onClick={() => onOpen("tools")}
        >
          {line}
        </button>
      )}
      {!first && <UpdateKey />}
    </header>
  );
}
