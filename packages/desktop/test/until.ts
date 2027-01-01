/** Holds until `there` is, however long this Mac takes; a test that waits in vain ends by itself. */
export async function until(there: () => unknown): Promise<void> {
  while (!there()) await new Promise((resolve) => setTimeout(resolve, 1));
}
