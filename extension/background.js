// Gradient Auto-Sync: the part that keeps time.
//
// Every 5 minutes, while the browser is open, it opens a page nobody sees (offscreen.html)
// that looks at your grades in Schoology and hands them to Gradient when they changed. This file starts
// that page, remembers the result, and closes the page again. If Schoology will not
// answer the hidden page, it reads through a Schoology tab you have open instead.

const SCHOOLOGY = 'https://fuhsd.schoology.com';

const EVERY_MINUTES = 5;
const STUCK_AFTER = 3 * 60 * 1000;

async function schedule() {
  const alarm = await chrome.alarms.get('check');
  if (!alarm || alarm.periodInMinutes !== EVERY_MINUTES) chrome.alarms.create('check', { delayInMinutes: EVERY_MINUTES, periodInMinutes: EVERY_MINUTES });
}

async function check() {
  const { startedAt = 0 } = await chrome.storage.local.get('startedAt');
  if (await chrome.offscreen.hasDocument()) {
    // A check is already running. If it has been running far too long, start over.
    if (Date.now() - startedAt < STUCK_AFTER) return;
    await chrome.offscreen.closeDocument().catch(() => {});
  }
  await chrome.storage.local.set({ startedAt: Date.now() });
  await chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: ['DOM_PARSER', 'IFRAME_SCRIPTING'],
      justification: 'Read your grades from Schoology and hand them to the Gradient site.',
    })
    .catch(() => {});
}

// The same reader, run inside a Schoology tab that is already open and logged in.
async function readInTab() {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: `${SCHOOLOGY}/*`, status: 'complete' });
  } catch (e) { /* no tabs to try */ }
  for (const tab of tabs) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['reader.js'] });
      const [run] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async () => {
          try {
            const payload = await window.GradientReader.read('', location.hostname, () => {});
            return { ok: true, packed: await window.GradientReader.encode(payload), syncedAt: payload.syncedAt, classes: payload.courses.length };
          } catch (err) {
            return { ok: false, code: (err && err.code) || 'error' };
          }
        },
      });
      if (run && run.result && run.result.ok) return run.result;
    } catch (e) { /* a sleeping or closed tab: try the next one */ }
  }
  return { ok: false };
}

async function save(msg) {
  const now = Date.now();
  if (msg.ok && msg.same) {
    // The quick look found nothing new.
    await chrome.storage.local.set({ status: 'ok', checkedAt: now, error: '' });
  } else if (msg.ok) {
    await chrome.storage.local.set({ status: 'ok', checkedAt: now, packed: msg.packed, syncedAt: msg.syncedAt, classes: msg.classes, error: '', mark: msg.mark || '', fullAt: now });
  } else {
    await chrome.storage.local.set({ status: msg.code === 'login' ? 'login' : 'error', checkedAt: now, error: String(msg.message || '').slice(0, 200) });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  schedule();
  check();
});
chrome.runtime.onStartup.addListener(() => {
  schedule();
  check();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'check') check();
});

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || sender.id !== chrome.runtime.id) return undefined;
  if (msg.type === 'check-now') {
    check().then(() => respond({ ok: true }));
    return true;
  }
  if (msg.type === 'last') {
    chrome.storage.local.get(['mark', 'fullAt']).then(respond);
    return true;
  }
  if (msg.type === 'read-in-tab') {
    readInTab().then(respond);
    return true;
  }
  if (msg.type === 'result') {
    save(msg).then(() => respond({ ok: true }));
    return true;
  }
  if (msg.type === 'finished') chrome.offscreen.closeDocument().catch(() => {});
  return undefined;
});
