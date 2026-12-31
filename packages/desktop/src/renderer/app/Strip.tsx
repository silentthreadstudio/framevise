/**
 * The window's own strip, which any Mac app has: the window buttons, and in the middle what is
 * open. It drags the window and a double press zooms it; everything to press starts under it.
 */
export const Strip = ({ name }: { name?: string | undefined }) => (
  <div className="window-strip" data-part="strip">
    <span dir="auto">{name ?? "framevise"}</span>
  </div>
);
