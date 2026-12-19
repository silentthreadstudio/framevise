/**
 * A second process for processes.test.ts: `holder.ts <path> <adapter> <hold|crash>`.
 *   hold   opens the journal, prints `held`, and closes it when stdin ends.
 *   crash  commits one job, then prints `mid` inside an open transaction and spins until killed.
 * Either way it exits on its own after 10 s, so a failed test never leaves it running.
 */
const [path, adapter, mode] = process.argv.slice(2);
if (!path || !adapter || !mode) throw new Error("usage: holder.ts <path> <adapter> <hold|crash>");

const { openJournal } = await import("../../../src/journal/index.ts");
const { openDb } =
  adapter === "bun:sqlite"
    ? await import("../../../src/journal/db/bun.ts")
    : await import("../../../src/journal/db/node.ts");

const LIMIT_MS = 10_000;
setTimeout(() => process.exit(2), LIMIT_MS).unref();

const journal = openJournal(path, openDb);
if (mode === "hold") {
  process.stdout.write("held\n");
  process.stdin.on("end", () => {
    journal.close();
    process.exit(0);
  });
  process.stdin.resume();
} else {
  journal.appendJob("hashmap", { id: "committed", kind: "render", status: "done" });
  journal.transaction(() => {
    for (let i = 0; i < 1000; i++) {
      journal.appendJob("hashmap", { id: `uncommitted-${i}`, kind: "render", status: "queued" });
    }
    process.stdout.write("mid\n");
    const end = Date.now() + LIMIT_MS;
    while (Date.now() < end) {}
  });
}
