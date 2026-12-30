/** The tools as they stand on this Mac, read again while one is being installed. */
import { useCallback, useEffect, useRef } from "react";
import { type Connection, useResource } from "../../../shared/engine/index.ts";
import { useGetting } from "./all.ts";

/** How often an install is looked at. */
const POLL_MS = 700;

export function useTools(connection: Connection) {
  const getting = useGetting(connection);
  /** The next reading looks at the computer again, and does not answer from what it knows. */
  const again = useRef(false);
  const { data, error, reload } = useResource(
    connection,
    "tools",
    (engine) => {
      const fresh = again.current;
      again.current = false;
      return engine.tools(fresh);
    },
    () => false,
  );
  const look = useCallback(() => {
    again.current = true;
    reload();
  }, [reload]);
  // He installs in his terminal and comes back: it is looked at again, with nothing to press.
  useEffect(() => {
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [look]);

  const installing = data?.find((one) => one.state === "installing");
  const going = installing !== undefined || getting.now !== undefined;
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(reload, POLL_MS);
    return () => {
      clearInterval(timer);
      // How the last one ended.
      reload();
    };
  }, [going, reload]);
  return { data, error, reload, look, installing, getting };
}
