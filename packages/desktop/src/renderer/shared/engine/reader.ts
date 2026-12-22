/**
 * Reads one at a time. A request made during a read is answered by one more read after it, so every
 * answer is used and a steady stream of events cannot keep the page from moving on.
 */
export function oneAtATime(): (read: () => Promise<void>) => void {
  let busy = false;
  let next: (() => Promise<void>) | undefined;
  const run = async (read: () => Promise<void>) => {
    busy = true;
    try {
      await read();
    } finally {
      busy = false;
      const queued = next;
      next = undefined;
      if (queued) void run(queued);
    }
  };
  return (read) => {
    if (busy) next = read;
    else void run(read);
  };
}
