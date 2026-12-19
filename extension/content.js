// Gradient Auto-Sync: runs on the Gradient site only.
//
// When Gradient says it is ready, or when a new check finishes, this hands the page the
// grades the extension last read. Gradient checks them exactly as it checks a sync from
// the bookmark.

(() => {
  const KEYS = ['packed', 'status', 'checkedAt'];

  async function hand() {
    try {
      const got = await chrome.storage.local.get(KEYS);
      window.postMessage({ gradient: 'extension', status: got.status || 'new', checkedAt: got.checkedAt || null }, location.origin);
      if (got.packed) window.postMessage({ gradient: 'fresh', packed: got.packed }, location.origin);
    } catch (e) {
      // The extension was reloaded or removed while this tab stayed open.
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source === window && e.origin === location.origin && e.data && e.data.gradient === 'ready') hand();
  });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && KEYS.some((k) => k in changes)) hand();
    });
  } catch (e) { /* as above */ }
})();
