// Gradient Auto-Sync: the little window behind the toolbar button.

const SCHOOLOGY = 'https://fuhsd.schoology.com';
const stateEl = document.getElementById('state');
const detailEl = document.getElementById('detail');
const nowEl = document.getElementById('now');
const openEl = document.getElementById('open');
const APP = openEl.href;

function ago(t) {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours} hr ago` : `${Math.round(hours / 24)} days ago`;
}

async function show() {
  const s = await chrome.storage.local.get(['status', 'checkedAt', 'classes', 'syncedAt']);
  stateEl.className = '';
  openEl.textContent = 'Open Gradient';
  openEl.href = APP;
  if (!s.status) {
    stateEl.textContent = 'Checking for the first time…';
    detailEl.textContent = 'This takes a few seconds.';
  } else if (s.status === 'ok') {
    stateEl.textContent = 'Auto-sync is on';
    stateEl.className = 'good';
    detailEl.textContent = `Last checked ${ago(s.checkedAt)}. Read ${s.classes} ${s.classes === 1 ? 'class' : 'classes'}.`;
  } else if (s.status === 'login') {
    stateEl.textContent = 'Log in to Schoology';
    stateEl.className = 'bad';
    detailEl.textContent = 'Log in to Schoology in this browser, then press Check now. If you are logged in and still see this, keep a Schoology tab open: auto-sync can read through it.';
    openEl.textContent = 'Open Schoology';
    openEl.href = `${SCHOOLOGY}/grades/grades`;
  } else {
    stateEl.textContent = 'Schoology could not be read';
    stateEl.className = 'bad';
    detailEl.textContent = `Last tried ${ago(s.checkedAt)}. Make sure you are logged in to Schoology in this browser. It will try again by itself.${s.syncedAt ? ` The last good read was ${ago(s.syncedAt)}.` : ''}`;
    openEl.textContent = 'Open Schoology';
    openEl.href = `${SCHOOLOGY}/grades/grades`;
  }
}

nowEl.addEventListener('click', async () => {
  nowEl.disabled = true;
  nowEl.textContent = 'Checking…';
  await chrome.runtime.sendMessage({ type: 'check-now' }).catch(() => {});
  setTimeout(() => {
    nowEl.disabled = false;
    nowEl.textContent = 'Check now';
  }, 8000);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.checkedAt) {
    nowEl.disabled = false;
    nowEl.textContent = 'Check now';
  }
  show();
});
show();
