// Gradient Auto-Sync: one check, start to finish. This page is never shown.
//
// 1. Read the grades from Schoology with the login the browser already has. If that
//    does not work from here, ask background.js to read through an open Schoology tab.
// 2. Tell background.js what happened, so the popup and any open Gradient tab know.
// 3. Open Gradient out of sight and hand it the grades, so it can save them and bring
//    your groups up to date even when no Gradient tab is open.

const SCHOOLOGY = 'https://fuhsd.schoology.com';
const APP = 'https://noahanlauff.github.io/gradient/';

const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});
let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  send({ type: 'finished' });
}
setTimeout(finish, 2 * 60 * 1000); // never linger, whatever happens

(async () => {
  let got;
  try {
    const payload = await window.GradientReader.read(SCHOOLOGY, new URL(SCHOOLOGY).hostname, () => {});
    got = { packed: await window.GradientReader.encode(payload), syncedAt: payload.syncedAt, classes: payload.courses.length };
  } catch (err) {
    const viaTab = await chrome.runtime.sendMessage({ type: 'read-in-tab' }).catch(() => null);
    if (!viaTab || !viaTab.ok) {
      await send({ type: 'result', ok: false, code: err && err.code ? err.code : 'error', message: String((err && err.message) || err) });
      return finish();
    }
    got = viaTab;
  }
  const packed = got.packed;
  await send({ type: 'result', ok: true, packed, syncedAt: got.syncedAt, classes: got.classes });

  const frame = document.createElement('iframe');
  let handed = false;
  window.addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || e.origin !== new URL(APP).origin || !e.data) return;
    if (e.data.gradient === 'ready' && !handed) {
      handed = true;
      frame.contentWindow.postMessage({ gradient: 'fresh', packed }, new URL(APP).origin);
    } else if (e.data.gradient === 'done') {
      setTimeout(finish, 1000);
    }
  });
  frame.src = `${APP}#/`;
  document.body.appendChild(frame);
  setTimeout(finish, 45 * 1000);
})();
