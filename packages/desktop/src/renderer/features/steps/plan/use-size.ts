/** How large an element is, told again when it changes. */
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

export function useSize<T extends HTMLElement>(): [{ w: number; h: number }, RefObject<T | null>] {
  const box = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const at = box.current;
    if (!at) return;
    const read = () => {
      const [w, h] = [at.clientWidth, at.clientHeight];
      setSize((was) => (was.w === w && was.h === h ? was : { w, h }));
    };
    read();
    // In the next picture: a size set while sizes are being told would be told again.
    const seen = new ResizeObserver(() => requestAnimationFrame(read));
    seen.observe(at);
    return () => seen.disconnect();
  }, []);
  return [size, box];
}
