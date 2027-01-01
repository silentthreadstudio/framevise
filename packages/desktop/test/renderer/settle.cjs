/**
 * Waits for the page itself, never for a length of time: how long a page takes to come to rest is
 * the machine's affair, and no test may depend on it. The only limit is one that a page which never
 * comes to rest runs into.
 */
const LIMIT_MS = 25_000;
/** So many pictures in a row without a change. */
const STILL = 3;

const AT_REST = `new Promise((done) => {
  const end = performance.now() + ${LIMIT_MS};
  let still = 0;
  let last;
  const look = () => {
    const moving = document.activeViewTransition || document.getAnimations().some((one) =>
      one.playState === 'running' && Number.isFinite(one.effect?.getComputedTiming().endTime));
    const world = document.querySelector('.world')?.style.transform;
    const now = [innerWidth, innerHeight, scrollX, scrollY, world].join();
    still = moving || now !== last ? 0 : still + 1;
    last = now;
    if (still >= ${STILL} || performance.now() > end) done(still >= ${STILL});
    else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})`;

module.exports = (win) => {
  const js = (code) => win().webContents.executeJavaScript(code);
  return {
    /** Nothing moves any more, and what the last input changed is drawn. */
    settled: async () => {
      if (!(await js(AT_REST))) throw new Error("the page never came to rest");
    },
    /** The next pictures are drawn: what an input changed is there, what it set in motion may run. */
    drawn: () =>
      js("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))"),
    /** Loaded again: what is asked of the page afterwards is asked of the new one. */
    reload: async () => {
      const loaded = new Promise((done) => win().webContents.once("did-finish-load", done));
      win().webContents.reload();
      await loaded;
    },
  };
};
