/** How much room there is inside an element's padding, told again when it changes. */
import { type RefObject, useLayoutEffect, useState } from "react";

export function useSize(box: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const at = box.current;
    if (!at) return;
    const read = () => {
      const own = getComputedStyle(at);
      const pad = (...sides: string[]) =>
        sides.reduce((sum, side) => sum + Number.parseFloat(own.getPropertyValue(side)), 0);
      const w = at.clientWidth - pad("padding-left", "padding-right");
      const h = at.clientHeight - pad("padding-top", "padding-bottom");
      setSize((was) => (was.w === w && was.h === h ? was : { w, h }));
    };
    read();
    // In the next picture: a size set while sizes are being told would be told again.
    const seen = new ResizeObserver(() => requestAnimationFrame(read));
    seen.observe(at);
    return () => seen.disconnect();
  }, [box]);
  return size;
}
