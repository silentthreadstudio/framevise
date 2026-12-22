/**
 * Reads one at a time. A request made during a read is answered by one more read after it, so every
 * answer is used and a steady stream of events cannot keep the page from moving on. A closed reader
 * drops what arrives late: it was asked for another film or connection.
 */
export type Answer<T> = { data: T } | { error: unknown };

export function createReader<T>(read: () => Promise<T>, done: (answer: Answer<T>) => void) {
  let busy = false;
  let again = false;
  let closed = false;
  const run = async () => {
    busy = true;
    do {
      again = false;
      let answer: Answer<T>;
      try {
        answer = { data: await read() };
      } catch (error) {
        answer = { error };
      }
      if (!closed) done(answer);
    } while (again && !closed);
    busy = false;
  };
  return {
    ask() {
      if (busy) again = true;
      else if (!closed) void run();
    },
    close() {
      closed = true;
    },
  };
}
