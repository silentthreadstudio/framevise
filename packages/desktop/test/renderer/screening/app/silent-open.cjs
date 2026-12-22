/**
 * film.json that does not come when a gate is opened. The files are still submitted, so the room
 * never says there is nothing to approve.
 */
module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win });
  const { until, expect, step, go, both, approve } = h;
  await until("document.querySelector('.engine-state')", "drawn");
  step("make");
  step("gates");
  await until(
    "document.querySelector('.engine-state').textContent === 'Engine connected'",
    "online",
  );
  win().webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, (d, done) => {
    done({ cancel: d.url.includes("/film.json") });
  });
  for (const gate of ["beat-film.beat", "last-film.film", "cut-film.animatic"]) {
    await go(
      gate,
      "document.body.innerText.includes('did not answer when film.json was read') && document.querySelector('#why-not .load-again')",
    );
    await expect("!document.body.innerText.includes('No submitted files')", `${gate} has files`);
    await expect(`${approve}.disabled`, "Approve is off");
    await both(`silent-open-${gate}`);
  }
};
