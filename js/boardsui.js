// The leaderboard screens: the list of boards, one board, and the invite page.

import * as S from './store.js';
import { state } from './store.js';
import * as B from './boards.js';
import { remoteBackend } from './remote.js';

const SAVED_KEY = 'gradient.boards.v1';
const PENDING_KEY = 'gradient.join.v1';
const MODE_KEY = 'gradient.boardmode.v1';

let h = null; // helpers handed over by app.js
let token = 0; // bumps on every draw, so a slow answer never paints over a newer page
let open = null; // the board on screen: { code, res, mode }

export function initBoards(helpers) {
  h = helpers;
}

// Called whenever another page is drawn, so a slow answer cannot paint over it.
export function leaveBoards() {
  token++;
  open = null;
}

// ---- Which service: made-up friends in the demo, the shared database otherwise ----

let demo = null;
let demoFor = null;
let real;

function service() {
  if (!state.data) return null;
  if (state.data.source === 'demo') {
    if (demoFor !== state.data) {
      demo = B.demoService(() => state.data, () => state.settings);
      demoFor = state.data;
    }
    return demo;
  }
  if (real === undefined) {
    const backend = remoteBackend();
    real = backend
      ? B.boardService({
          backend,
          saved: {
            read() {
              try { return JSON.parse(localStorage.getItem(SAVED_KEY)); } catch (e) { return null; }
            },
            write(v) {
              try { localStorage.setItem(SAVED_KEY, JSON.stringify(v)); } catch (e) { /* carry on */ }
            },
          },
          getData: () => state.data,
          getSettings: () => state.settings,
        })
      : null;
  }
  return real;
}

// ---- Invites that arrive before any grades are loaded ---------------------------

export function setPending(code) {
  try { localStorage.setItem(PENDING_KEY, code); } catch (e) { /* fine */ }
}
export function takePending() {
  try {
    const code = B.tidyCode(localStorage.getItem(PENDING_KEY));
    localStorage.removeItem(PENDING_KEY);
    return B.validCode(code) ? code : null;
  } catch (e) {
    return null;
  }
}
export function hasPending() {
  try { return B.validCode(B.tidyCode(localStorage.getItem(PENDING_KEY))); } catch (e) { return false; }
}

export function routeOf(hash) {
  if (hash === '#/boards') return { name: 'boards' };
  const m = hash.match(/^#\/(board|join)\/([A-Za-z0-9-]+)$/);
  if (!m) return null;
  const code = B.tidyCode(m[2]);
  return B.validCode(code) ? { name: m[1], id: code } : { name: 'boards' };
}

// After a sync from Schoology, bring every board up to date.
export function synced() {
  const svc = service();
  if (svc && state.data.source !== 'demo') svc.pushAll();
}

// ---- Small pieces -----------------------------------------------------------------

const BACK = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m14 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const PODIUM = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 20V9h6v11M3.5 20v-6H9M15 20v-8h5.5v8M2.5 20h19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const keyOf = (board, mode) => (board.kind === 'gpa' ? mode : 'percent');
const kindLabel = (board) => (board.kind === 'gpa' ? 'GPA' : board.classTitle || 'Class');

function mode() {
  try { return localStorage.getItem(MODE_KEY) === 'unweighted' ? 'unweighted' : 'weighted'; } catch (e) { return 'weighted'; }
}
function setMode(m) {
  try { localStorage.setItem(MODE_KEY, m); } catch (e) { /* fine */ }
}

function changeChip(entry, key) {
  const d = B.changeOf(entry, key);
  if (d == null) return `<span class="chg">${entry[`prev${key[0].toUpperCase()}${key.slice(1)}`] == null ? 'new' : '—'}</span>`;
  const sign = d > 0 ? '+' : '−';
  const text = key === 'percent' ? `${sign}${Math.abs(d).toFixed(Math.abs(d) < 0.1 ? 2 : 1)}%` : `${sign}${Math.abs(d).toFixed(2)}`;
  return `<span class="chg ${d > 0 ? 'up' : 'down'}" title="Change since the last time this moved">${text}</span>`;
}

function valueHTML(board, entry, key) {
  if (entry[key] == null) return '<span class="lb-val"><b>–</b></span>';
  if (board.kind === 'gpa') return `<span class="lb-val"><b>${h.two(entry[key])}</b></span>`;
  return `<span class="lb-val"><b>${B.boardLetter(entry)}</b><small>${h.one(entry.percent)}%</small></span>`;
}

function inviteLink(code) {
  return `${new URL('./', location.href).href}#/join/${code}`;
}

function notOn() {
  return `
    <section class="card board-note">
      <h2>Leaderboards are not switched on yet</h2>
      <p>They need a shared place online to keep everyone's numbers, and that has not been connected. Try the demo to see how they look.</p>
    </section>`;
}

function headHTML(backHref, backText, inner) {
  return `<header class="card board-head"><a class="back" href="${backHref}">${BACK}${backText}</a>${inner}</header>`;
}

// ---- The list of boards -----------------------------------------------------------

export async function drawList() {
  const mine = ++token;
  open = null;
  const svc = service();
  h.viewEl.innerHTML = `
    <article class="boards-page">
      ${headHTML('#/', 'All classes', `
        <h1>Leaderboards</h1>
        <p class="lede">See how your GPA or one class grade compares with friends. Only that number and the name you pick are shared, and only with people who have the invite.</p>
        ${svc ? `<div class="board-actions">
          <button class="btn small primary" data-act="b-new" data-kind="gpa">New GPA board</button>
          <button class="btn small" data-act="b-new" data-kind="class">New class board</button>
          <button class="btn small" data-act="b-join">Join with a code</button>
        </div>` : ''}`)}
      <section class="board-list" id="b-list">${svc ? '<p class="empty">Loading your boards…</p>' : notOn()}</section>
    </article>`;
  if (!svc) return;

  const members = svc.mine().boards;
  const cards = await Promise.all(
    members.map(async (member) => {
      try {
        const res = await svc.open(member.code);
        if (!res) {
          svc.forgetBoard(member.code);
          return '';
        }
        if (res.removed) return '';
        const key = keyOf(res.board, mode());
        const rows = B.ranked(res.entries, key);
        const me = rows.find((r) => r.entry.uid === res.uid);
        const place = me && me.place ? `You're ${B.ordinal(me.place)} of ${rows.length}` : `${rows.length} ${rows.length === 1 ? 'person' : 'people'}`;
        return `
          <a class="card board-card" href="#/board/${member.code}">
            <span class="micro">${h.esc(kindLabel(res.board))}</span>
            <span class="board-name">${h.esc(res.board.name)}</span>
            <span class="board-place">${place}</span>
            ${me ? `<span class="board-mine">${valueHTML(res.board, me.entry, key)}${changeChip(me.entry, key)}</span>` : ''}
          </a>`;
      } catch (err) {
        return `<div class="card board-card"><span class="board-name">Could not load a board</span><span class="board-place">Check your connection and try again.</span></div>`;
      }
    })
  );
  if (mine !== token) return;
  const html = cards.join('');
  h.$('#b-list').innerHTML = html || '<p class="empty">You are not on any boards yet. Start one, or join with a code a friend sent you.</p>';
  if (!h.reduce()) h.$$('#b-list .board-card').forEach((el, i) => { el.classList.add('rise'); el.style.setProperty('--i', i); });
}

// ---- One board ----------------------------------------------------------------------

export async function drawBoard(code) {
  const mine = ++token;
  open = null;
  const svc = service();
  h.viewEl.innerHTML = `<article class="boards-page">${headHTML('#/boards', 'Leaderboards', '<h1>&nbsp;</h1>')}<section id="b-body">${svc ? '<p class="empty">Loading…</p>' : notOn()}</section></article>`;
  if (!svc) return;
  let res;
  try {
    res = await svc.open(code);
  } catch (err) {
    if (mine !== token) return;
    h.$('#b-body').innerHTML = '<p class="empty">This board could not be loaded. Check your connection and try again.</p>';
    return;
  }
  if (mine !== token) return;
  if (!res) {
    svc.forgetBoard(code);
    h.$('.board-head h1').textContent = 'Board not found';
    h.$('#b-body').innerHTML = '<p class="empty">This board does not exist any more.</p>';
    return;
  }
  if (res.removed) {
    h.$('.board-head h1').textContent = res.board.name;
    h.$('#b-body').innerHTML = '<p class="empty">You were removed from this board by the person who runs it.</p>';
    return;
  }
  if (!res.member) {
    history.replaceState(null, '', `#/join/${code}`);
    return drawJoin(code);
  }
  open = { code, res, mode: mode() };
  paintBoard(true);
}

function rowsHTML() {
  const { res } = open;
  const key = keyOf(res.board, open.mode);
  return B.ranked(res.entries, key)
    .map(({ entry, place }) => {
      const me = entry.uid === res.uid;
      return `
        <li class="lb-row${me ? ' me' : ''}${place === 1 ? ' first' : ''}">
          <span class="lb-rank">${place ?? '–'}</span>
          <span class="lb-who"><b>${h.esc(entry.name)}${me ? '<i>You</i>' : ''}</b><small>${entry.updatedAt ? `updated ${h.ago(entry.updatedAt)}` : 'not synced yet'}</small></span>
          ${changeChip(entry, key)}
          ${valueHTML(res.board, entry, key)}
          ${res.owner ? (me ? '<span class="lb-kick" aria-hidden="true"></span>' : `<button class="lb-kick" data-act="b-kick" data-uid="${h.esc(entry.uid)}" aria-label="Remove ${h.esc(entry.name)} from this board">${h.ICON_X}</button>`) : ''}
        </li>`;
    })
    .join('');
}

function paintBoard(intro) {
  const { res, code } = open;
  const board = res.board;
  const n = res.entries.length;
  h.viewEl.innerHTML = `
    <article class="boards-page">
      ${headHTML('#/boards', 'Leaderboards', `
        <div class="head-row">
          <div class="head-titles">
            <h1>${h.esc(board.name)}</h1>
            <div class="card-sub">${board.kind === 'gpa' ? 'GPA board' : h.esc(board.classTitle)} · ${n} ${n === 1 ? 'person' : 'people'}</div>
          </div>
        </div>
        <div class="board-tools">
          <button class="btn small primary" data-act="b-invite">Invite friends</button>
          ${board.kind === 'gpa' ? `<div class="seg" role="group" aria-label="GPA type">${['weighted', 'unweighted'].map((m) => `<button data-act="b-mode" data-mode="${m}" aria-pressed="${open.mode === m}">${m === 'weighted' ? 'Weighted' : 'Unweighted'}</button>`).join('')}</div>` : ''}
        </div>`)}
      <section class="card lb"><ol class="lb-rows" id="b-rows">${rowsHTML()}</ol></section>
      <p class="board-fine">${board.kind === 'gpa'
        ? 'Each GPA updates when that person syncs from Schoology. Everyone is scored the same way: AP adds 1, Honors adds 0.5, and a plus or minus counts the same as the plain letter.'
        : 'Each grade updates when that person syncs from Schoology. The change is how far the grade moved the last time it changed.'}</p>
      <div class="board-foot">
        <button class="btn small" data-act="b-leave">Leave this board</button>
        ${res.owner ? '<button class="btn small" data-act="b-delete">Delete this board</button>' : ''}
      </div>
    </article>`;
  if (intro && !h.reduce()) h.$$('#b-rows .lb-row').forEach((el, i) => { el.classList.add('rise'); el.style.setProperty('--i', i); });
}

// Fetch the board again without disturbing the page (when the tab comes back into view).
export async function refreshOpen() {
  if (!open) return;
  const svc = service();
  const code = open.code;
  const mine = token;
  try {
    const res = await svc.open(code);
    if (mine !== token || !open || open.code !== code) return;
    if (!res || !res.member) return drawBoard(code);
    open.res = res;
    const rows = h.$('#b-rows');
    if (rows) rows.innerHTML = rowsHTML();
  } catch (e) { /* keep what is on screen */ }
}

// ---- Joining from an invite link ----------------------------------------------------

function classOptions(preferTitle) {
  const rows = S.gradedCourses();
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const match = preferTitle ? rows.find((x) => norm(x.course.title) === norm(preferTitle)) : null;
  return rows.map((x) => `<option value="${h.esc(x.course.id)}"${match && match.course.id === x.course.id ? ' selected' : ''}>${h.esc(x.course.title)}</option>`).join('');
}

function nameField(svc) {
  const name = svc.mine().name || (state.data.student && state.data.student.name) || '';
  return `<label class="field form-field"><span>Your name on the board<small>This is what the others see. A first name or nickname is enough.</small></span><input class="in text" data-f="me" type="text" maxlength="24" autocomplete="off" value="${h.esc(name)}"></label>`;
}

function joinFields(svc, board) {
  return `
    ${board.kind === 'class' ? `<label class="field form-field"><span>Which of your classes is this?<small>Only this class's grade is shared.</small></span><select data-f="course">${classOptions(board.classTitle)}</select></label>` : ''}
    ${nameField(svc)}
    <p class="form-error" hidden></p>`;
}

function readForm(root) {
  const get = (f) => {
    const el = h.$(`[data-f="${f}"]`, root);
    return el ? el.value : '';
  };
  return { name: B.tidyName(get('name'), 40), me: B.tidyName(get('me')), course: get('course'), code: B.tidyCode(get('code')) };
}

function fail(root, text) {
  const el = h.$('.form-error', root);
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

async function doJoin(svc, root, board, button) {
  const f = readForm(root);
  if (!f.me) return fail(root, 'Type the name you want shown on the board.');
  button.disabled = true;
  try {
    svc.setName(f.me);
    await svc.join(board.code, f.course);
    return true;
  } catch (err) {
    button.disabled = false;
    fail(root, err.message || 'That did not work. Try again.');
    return false;
  }
}

export async function drawJoin(code) {
  const mine = ++token;
  open = null;
  const svc = service();
  const shell = (title, body) => {
    h.viewEl.innerHTML = `<article class="boards-page">${headHTML('#/boards', 'Leaderboards', `<h1>${title}</h1>`)}<section id="b-body">${body}</section></article>`;
  };
  if (!svc) return shell('Join a leaderboard', notOn());
  shell('Join a leaderboard', '<p class="empty">Finding the board…</p>');
  let board = null;
  let count = 0;
  try {
    board = await svc.find(code);
    if (board && svc.membership(code)) {
      history.replaceState(null, '', `#/board/${code}`);
      return drawBoard(code);
    }
    if (board) count = (await svc.open(code)).entries.length;
  } catch (err) {
    if (mine !== token) return;
    return shell('Join a leaderboard', '<p class="empty">The board could not be loaded. Check your connection and open the invite again.</p>');
  }
  if (mine !== token) return;
  if (!board) {
    const demoNote = state.data.source === 'demo' ? ' You are in the demo, which only has made-up boards. Leave the demo in Settings and connect Schoology, then open the invite again.' : '';
    return shell('Board not found', `<p class="empty">No board has the code ${h.esc(B.showCode(code))}.${demoNote}</p>`);
  }
  shell(`Join ${h.esc(board.name)}`, `
    <section class="card board-form" id="b-join-form">
      <p>${board.kind === 'gpa' ? 'A GPA board' : `A class board for ${h.esc(board.classTitle)}`} with ${count} ${count === 1 ? 'person' : 'people'} on it. Joining shares ${board.kind === 'gpa' ? 'your weighted and unweighted GPA' : 'your grade in that one class'} and the name below with everyone on the board. Nothing else is shared.</p>
      ${joinFields(svc, board)}
      <div class="sheet-actions"><button class="btn primary" data-act="b-join-go">Join board</button><a class="btn" href="#/boards">Not now</a></div>
    </section>`);
  h.$('#b-join-form')._board = board;
}

// ---- Sheets ---------------------------------------------------------------------------

function openCreate(kind) {
  const svc = service();
  if (!svc) return;
  const rows = S.gradedCourses();
  if (kind === 'class' && !rows.length) return h.toast('You need a graded class first');
  const first = rows[0] ? rows[0].course.title : '';
  h.openSheet(`
    <div class="sheet-head"><h2>${kind === 'gpa' ? 'New GPA board' : 'New class board'}</h2>${h.closeBtn}</div>
    <p>${kind === 'gpa' ? 'Everyone who joins shares their weighted and unweighted GPA.' : 'Everyone who joins shares their grade in one class: the letter, the percent, and how much it last moved.'}</p>
    ${kind === 'class' ? `<label class="field form-field"><span>Class</span><select data-f="course">${classOptions()}</select></label>` : ''}
    <label class="field form-field"><span>Board name</span><input class="in text" data-f="name" type="text" maxlength="40" autocomplete="off" value="${h.esc(kind === 'gpa' ? 'My group' : first)}"></label>
    ${nameField(svc)}
    <p class="form-error" hidden></p>
    <div class="sheet-actions"><button class="btn primary" data-act="b-create">Create board</button></div>`,
  (back, close) => {
    const sheet = h.$('.sheet', back);
    let named = false;
    sheet.addEventListener('input', (e) => { if (e.target.dataset.f === 'name') named = true; });
    sheet.addEventListener('change', (e) => {
      if (e.target.dataset.f !== 'course' || named) return;
      const c = S.courseById(e.target.value);
      if (c) h.$('[data-f="name"]', sheet).value = c.title.slice(0, 40);
    });
    sheet.addEventListener('click', async (e) => {
      const button = e.target.closest('[data-act="b-create"]');
      if (!button) return;
      const f = readForm(sheet);
      if (!f.name) return fail(sheet, 'Give the board a name.');
      if (!f.me) return fail(sheet, 'Type the name you want shown on the board.');
      button.disabled = true;
      try {
        svc.setName(f.me);
        const code = await svc.create({ kind, name: f.name, courseId: f.course });
        close(true);
        location.hash = `#/board/${code}`;
        setTimeout(() => openInvite(code, f.name), 420);
      } catch (err) {
        button.disabled = false;
        fail(sheet, err.message || 'That did not work. Try again.');
      }
    });
  });
}

function openJoinByCode() {
  const svc = service();
  if (!svc) return;
  h.openSheet(`
    <div class="sheet-head"><h2>Join with a code</h2>${h.closeBtn}</div>
    <p>Type the 8-character code a friend sent you. If they sent a link, opening it does the same thing.</p>
    <label class="field form-field"><span>Code</span><input class="in text code-in" data-f="code" type="text" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345"></label>
    <p class="form-error" hidden></p>
    <div class="sheet-actions"><button class="btn primary" data-act="b-find">Find board</button></div>`,
  (back, close) => {
    const sheet = h.$('.sheet', back);
    const go = () => {
      const f = readForm(sheet);
      if (!B.validCode(f.code)) return fail(sheet, 'A code has 8 letters and numbers.');
      close(true);
      location.hash = `#/join/${f.code}`;
    };
    sheet.addEventListener('click', (e) => { if (e.target.closest('[data-act="b-find"]')) go(); });
    sheet.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    setTimeout(() => h.$('[data-f="code"]', sheet).focus(), 60);
  });
}

function openInvite(code, name) {
  const link = inviteLink(code);
  h.openSheet(`
    <div class="sheet-head"><h2>Invite friends</h2>${h.closeBtn}</div>
    <p>Send this link to the people you want on ${h.esc(name)}. Anyone who has it can join and see the board, so only share it with them.</p>
    <div class="invite-link">${h.esc(link)}</div>
    <p>Or give them the code <b class="invite-code">${B.showCode(code)}</b> to type in under "Join with a code".</p>
    <div class="sheet-actions">
      <button class="btn primary" data-act="b-copy">Copy the link</button>
      ${navigator.share ? '<button class="btn" data-act="b-share">Share…</button>' : ''}
    </div>`,
  (back) => {
    const sheet = h.$('.sheet', back);
    sheet.addEventListener('click', async (e) => {
      if (e.target.closest('[data-act="b-share"]')) {
        try { await navigator.share({ title: 'Gradient leaderboard', text: `Join ${name} on Gradient`, url: link }); } catch (err) { /* closed */ }
        return;
      }
      if (!e.target.closest('[data-act="b-copy"]')) return;
      try {
        await navigator.clipboard.writeText(link);
      } catch (err) {
        const area = document.createElement('textarea');
        area.value = link;
        sheet.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      h.toast('Invite link copied');
    });
  });
}

// ---- Clicks on the pages --------------------------------------------------------------

// A button that asks once more before doing something that cannot be undone.
function confirmTap(el, text) {
  if (el.dataset.armed) return true;
  el.dataset.armed = '1';
  const before = el.innerHTML;
  el.textContent = text;
  el.classList.add('armed');
  setTimeout(() => {
    if (!el.isConnected) return;
    delete el.dataset.armed;
    el.innerHTML = before;
    el.classList.remove('armed');
  }, 3200);
  return false;
}

// Returns true when the click was one of ours.
export function handle(act, el) {
  if (!act.startsWith('b-')) return false;
  const svc = service();
  if (!svc) return true;
  if (act === 'b-new') openCreate(el.dataset.kind);
  else if (act === 'b-join') openJoinByCode();
  else if (act === 'b-join-go') {
    const form = h.$('#b-join-form');
    doJoin(svc, form, form._board, el).then((ok) => {
      if (!ok) return;
      h.toast(`You're on ${form._board.name}`);
      location.hash = `#/board/${form._board.code}`;
    });
  } else if (!open) return true;
  else if (act === 'b-invite') openInvite(open.code, open.res.board.name);
  else if (act === 'b-mode') {
    if (open.mode === el.dataset.mode) return true;
    open.mode = el.dataset.mode;
    setMode(open.mode);
    h.swap(() => { if (open) paintBoard(false); });
  } else if (act === 'b-kick') {
    if (!confirmTap(el, 'Remove?')) return true;
    const uid = el.dataset.uid;
    const code = open.code;
    svc.kick(code, uid).then(() => {
      if (!open || open.code !== code) return;
      open.res.entries = open.res.entries.filter((e) => e.uid !== uid);
      h.swap(() => { if (open) paintBoard(false); });
    }, () => h.toast('That did not work. Try again.'));
  } else if (act === 'b-leave' || act === 'b-delete') {
    if (!confirmTap(el, act === 'b-leave' ? 'Tap again to leave' : 'Tap again to delete for everyone')) return true;
    const code = open.code;
    (act === 'b-leave' ? svc.leave(code) : svc.destroy(code)).then(() => {
      h.toast(act === 'b-leave' ? 'You left the board' : 'Board deleted');
      location.hash = '#/boards';
    }, () => h.toast('That did not work. Try again.'));
  }
  return true;
}
