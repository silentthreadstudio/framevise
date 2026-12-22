/**
 * film.json that does not come when an open gate is read again. Nothing changed, so the player, the
 * pick and the note stay; the read is said to be stale and Approve waits for a fresh one.
 */
module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win });
  const { js, until, expect, step, go, type, click, both, approve, loaded, readout } = h;
  await until("document.querySelector('.engine-state')", "drawn");
  step("make");
  step("gates");
  await until(
    "document.querySelector('.engine-state').textContent === 'Engine connected'",
    "online",
  );
  await go("cut-film.animatic", `document.querySelectorAll('.take').length === 2 && ${loaded}`);
  await click("document.querySelector('input[value=paper]')");
  await type(".field textarea", "my words");
  await until(`!${approve}.disabled`, "approvable");

  let mute = true;
  win().webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, (d, done) => {
    done({ cancel: mute && d.url.includes("/film.json") });
  });
  // Any event of the film reads the gate again.
  await js(`window.framevise.room().then(({ origin, token }) =>
    fetch(origin + '/room/v0/notes?token=' + token, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ film: 'cut-film', text: 'read again' }),
    }))`);
  await until(
    "document.body.innerText.includes('Could not read the gate again')",
    "said the read is stale",
  );
  const stays = async () => {
    await expect("document.querySelectorAll('.screen-video').length === 4", "the player stays");
    await expect(`${readout}.dataset.frames === '150'`, "the frames are still counted");
    await expect("document.querySelector('input[value=paper]').checked", "the pick stays");
    await expect(
      "document.querySelector('.field textarea').value === 'my words'",
      "the note stays",
    );
    await expect("!document.querySelector('.earlier')", "nothing is about an earlier version");
  };
  await stays();
  await expect(`${approve}.disabled`, "Approve waits for a fresh read");
  await expect("document.body.innerText.includes('Approve waits')", "says why");
  await both("silent-reread");

  mute = false;
  await click(
    "[...document.querySelectorAll('.notices button')].find((b) => b.textContent === 'Try again')",
  );
  await until(`!${approve}.disabled`, "approvable once read");
  await stays();
};
