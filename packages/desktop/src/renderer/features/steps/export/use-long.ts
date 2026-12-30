/** Whether something has been so for longer than it usually is, so that it is worth a word. */
import { useEffect, useState } from "react";

const LONG_MS = 4_000;

export function useLong(on: boolean): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLong(true), LONG_MS);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [on]);
  return on && long;
}
