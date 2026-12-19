// Gradient Auto-Sync: one check, start to finish. This page is never shown.
//
// 0. Take a quick look first (two small requests). If the grades are the same as last
//    time, stop there. Everything is read in full when something changed, and at least
//    every 30 minutes, so new assignments without a grade still show up.
// 1. Read the grades from Schoology with the login the browser already has. If that
//    does not work from here, ask background.js to read through an open Schoology tab.
// 2. Tell background.js what happened, so the popup and any open Gradient tab know.
// 3. Open Gradient out of sight and hand it the grades, so it can save them and bring
//    your groups up to date even when no Gradient tab is open.

const SCHOOLOGY = 'https://fuhsd.schoology.com';
const APP = 'https://noahanlauff.github.io/gradient/';

const FULL_EVERY = 30 * 60 * 1000;

// A fingerprint of the grades Schoology reports right now, or null if it cannot be had.
async function quickLook() {
  try {
    const get = (path) => fetch(SCHOOLOGY + path, { credentials: 'include', headers: { Accept: 'application/json' } });
    const me = await (await get('/v1/users/me')).json();
    const uid = me && (me.uid || me.id);
    if (!uid) return null;
    const res = await get(`/v1/users/${uid}/grades`);
    if (!res.ok) return null;
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(await res.text()));
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    return null;
  }
}

const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});
let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  send({ type: 'finished' });
}
setTimeout(finish, 2 * 60 * 1000); // never linger, whatever happens

(async () => {
  const last = (await chrome.runtime.sendMessage({ type: 'last' }).catch(() => null)) || {};
  const mark = await quickLook();
  if (mark && mark === last.mark && Date.now() - (last.fullAt || 0) < FULL_EVERY) {
    await send({ type: 'result', ok: true, same: true });
    return finish();
  }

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
  await send({ type: 'result', ok: true, packed, syncedAt: got.syncedAt, classes: got.classes, mark });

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
