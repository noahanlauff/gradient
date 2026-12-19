import * as S from './store.js';
import { state } from './store.js';
import { impacts, historyOf, summarize, summaryText, letterOf, isCounted, latestChange, DAY } from './engine.js';
import { createChart, sparkline } from './chart.js';
import * as Boards from './boardsui.js';

const SCHOOLOGY = 'https://fuhsd.schoology.com';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const one = (n) => (n == null ? '–' : (Math.round(n * 10) / 10).toFixed(1));
const two = (n) => (n == null ? '–' : (Math.round(n * 100) / 100).toFixed(2));
const signed = (n, places = 2) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(places)}%`;
const trim = (n) => (n == null ? '' : String(Math.round(n * 100) / 100));
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// "today", "yesterday", "Tue", then a date once it is more than a week back.
function dayWord(t) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - t) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return new Date(t).toLocaleDateString(undefined, { weekday: 'short' });
  return fmtDate(t);
}

const viewEl = $('#view');
const barEl = $('#bar');
const statusEl = $('#status');

function ago(t) {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

// Count a number up or down to its new value. Falls back to setting it straight away
// when motion is off or the tab is in the background.
function tween(el, to, format, ms = 450) {
  if (!el) return;
  const from = el._value;
  el._value = to;
  cancelAnimationFrame(el._raf);
  clearTimeout(el._done);
  if (to == null || from == null || from === to || reduce() || document.hidden) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const k = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - k) ** 3;
    el.textContent = format(from + (to - from) * eased);
    if (k < 1) el._raf = requestAnimationFrame(tick);
  };
  el._raf = requestAnimationFrame(tick);
  el._done = setTimeout(() => {
    cancelAnimationFrame(el._raf);
    el.textContent = format(to);
  }, ms + 80);
}

function toast(text) {
  const root = $('#toast-root');
  const t = document.createElement('div');
  t.className = 'toast glass';
  t.textContent = text;
  root.replaceChildren(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 360);
  }, 2600);
}

// ---- Routing ---------------------------------------------------------------

function route() {
  const board = Boards.routeOf(location.hash);
  if (!state.data) {
    // An invite opened before any grades are loaded waits until the first sync.
    if (board && board.name === 'join') Boards.setPending(board.id);
    return { name: 'welcome' };
  }
  if (board) return board;
  const m = location.hash.match(/^#\/class\/(.+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (S.courseById(id)) return { name: 'class', id };
  }
  return { name: 'home' };
}

let current = null;
let chart = null;
let ctx = null; // the open class page
let introPlayed = false;
let homeScroll = 0;
let pressedCard = null;
let shownGpa = {};
const seenEdited = new Set();

function teardown() {
  Boards.leaveBoards();
  if (chart) chart.destroy();
  if (ctx && ctx.observer) ctx.observer.disconnect();
  chart = null;
  ctx = null;
  cancelAnimationFrame(statusEl._raf);
  clearTimeout(statusEl._done);
  statusEl._value = undefined;
  statusEl.classList.remove('live', 'whatif');
}

// Once the big grade has scrolled out of view, the top bar carries it, so a change made
// far down the assignment list is still seen.
function updateBar() {
  const live = !!(ctx && ctx.headHidden && ctx.percent != null);
  if (!live) {
    if (statusEl.classList.contains('live')) {
      cancelAnimationFrame(statusEl._raf);
      clearTimeout(statusEl._done);
      statusEl._value = undefined;
      statusEl.classList.remove('live', 'whatif');
      updateStatus();
    }
    return;
  }
  statusEl.classList.add('live');
  statusEl.classList.toggle('whatif', !!ctx.edited);
  const rounds = ctx.rounds;
  tween(statusEl, ctx.percent, (x) => `${one(x)}% ${letterOf(x, state.settings, rounds) || ''}`);
}

function setLetter(el, text) {
  if (el.textContent === text) return;
  const first = el.textContent === '';
  el.textContent = text;
  if (first || reduce()) return;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

// Swap what is on screen with a short cross-fade instead of a hard cut.
function swap(fn) {
  if (document.startViewTransition && !reduce() && !document.hidden) document.startViewTransition(fn);
  else fn();
}

function draw(r, from) {
  teardown();
  barEl.hidden = r.name === 'welcome';
  updateStatus();
  if (r.name === 'welcome') drawWelcome();
  else if (r.name === 'home') drawHome();
  else if (r.name === 'boards') Boards.drawList();
  else if (r.name === 'board') Boards.drawBoard(r.id);
  else if (r.name === 'join') Boards.drawJoin(r.id);
  else drawClass(r.id);
  current = r;
  if (r.name === 'home' && from && from.name === 'class') {
    window.scrollTo(0, homeScroll);
    return from.id;
  }
  if (!from || from.name !== r.name || from.id !== r.id) window.scrollTo(0, 0);
  return null;
}

function render({ animate = true } = {}) {
  const r = route();
  const from = current;
  if (from && from.name === 'home') homeScroll = window.scrollY;
  const canAnimate = animate && document.startViewTransition && !reduce() && from && !document.hidden;
  if (!canAnimate) {
    draw(r, from);
    return;
  }
  // The tapped card grows into the class header, and shrinks back on the way out.
  if (r.name === 'class' && pressedCard) pressedCard.style.viewTransitionName = 'hero';
  const transition = document.startViewTransition(() => {
    const backFrom = draw(r, from);
    if (backFrom) {
      const card = $(`.class-card[data-course="${CSS.escape(backFrom)}"]`);
      if (card) {
        card.style.viewTransitionName = 'hero';
        pressedCard = card;
      }
    }
  });
  transition.finished.finally(() => {
    if (pressedCard) pressedCard.style.viewTransitionName = '';
    pressedCard = null;
  });
}

// Redraw in place after a setting changes, keeping the scroll position.
function redraw() {
  const y = window.scrollY;
  draw(route(), null);
  window.scrollTo(0, y);
}

function updateStatus() {
  if (!state.data || statusEl.classList.contains('live')) return;
  if (state.data.source === 'demo') {
    statusEl.textContent = 'Demo grades';
    return;
  }
  // With auto-sync on, a check that found nothing new still counts: the grades shown
  // were confirmed against Schoology at that moment.
  const checked = extension && extension.status === 'ok' && extension.checkedAt ? extension.checkedAt : 0;
  statusEl.textContent = `Synced ${ago(Math.max(state.data.syncedAt, checked))}`;
}

// ---- Welcome ---------------------------------------------------------------

function drawWelcome() {
  viewEl.innerHTML = `
    <section class="welcome">
      <div class="mark rise" style="--i:0">Gradient</div>
      <h1 class="rise" style="--i:2">Your grades and GPA on one screen.</h1>
      <p class="rise" style="--i:3">A free, simple GPA tracker for your Schoology classes.</p>
      <div class="preview rise" style="--i:4" aria-hidden="true"><span class="p-real">87.4%</span><span class="p-arrow">→</span><span class="p-if">90.1%</span></div>
      ${Boards.hasPending() ? '<p class="invite-note rise" style="--i:4">You were invited to a group. Connect Schoology and you will land in it.</p>' : ''}
      <div class="cta rise" style="--i:5">
        <button class="btn primary" data-act="connect">Connect Schoology</button>
        <button class="btn" data-act="demo">Try the demo</button>
      </div>
      <p class="fine rise" style="--i:6">Made for FUHSD students. Your grades stay in this browser.</p>
    </section>`;
}

// ---- Home ------------------------------------------------------------------

function gpaBlock(key, label, now, real, max, edited) {
  const fill = now == null ? 0 : Math.max(0, Math.min(1, now / max));
  let was = '';
  if (edited && real != null && now != null) was = Math.abs(real - now) > 0.004 ? `Real <b>${two(real)}</b>` : 'Same as your real GPA';
  return `
    <div class="gpa">
      <span class="micro">${label}</span>
      <span class="gpa-num" data-gpa="${key}">${two(now)}</span>
      <span class="was">${was}</span>
      <div class="meter" style="--v:${fill.toFixed(4)};--ticks:${Math.ceil(max)}"><i></i></div>
      <div class="meter-scale"><span>0.0</span><span>${max.toFixed(1)}</span></div>
    </div>`;
}

function cardHTML({ course, v }, i, intro, pulse) {
  const hist = S.realHistory(course);
  const s = summarize(hist);
  const level = S.levelOf(course);
  const letter = letterOf(v.now.percent, state.settings, v.real.rounds) || '';
  let trend = '';
  if (s.kind === 'up' || s.kind === 'down') trend = `<span class="delta ${s.kind}" title="Change over the last 3 weeks">${s.kind === 'up' ? '▲' : '▼'} ${one(Math.abs(s.delta))}%</span>`;
  else if (s.kind === 'flat') trend = '<span class="delta" title="Change over the last 3 weeks">steady</span>';
  const line = sparkline(v.edited ? historyOf(course, v.list, v.cal) : hist, { whatif: v.edited });
  // The latest real grade update: how far it moved the grade, what it was, and when.
  const last = latestChange(hist);
  let latest = '';
  if (last) {
    const dir = last.delta > 0.004 ? ' up' : last.delta < -0.004 ? ' down' : '';
    latest = `<span class="chg${dir}">${signed(last.delta, Math.abs(last.delta) < 0.1 && dir ? 2 : 1)}</span><span class="latest-what"><b>${esc(last.title) || 'Graded'}</b>${last.count > 1 ? ` +${last.count - 1} more` : ''} · ${dayWord(last.t)}</span>`;
  }
  return `
    <a class="card class-card${v.edited ? ' whatif' : ''}${intro ? ' rise' : ''}${pulse ? ' pulse' : ''}" style="--i:${i + 3}" href="#/class/${encodeURIComponent(course.id)}" data-course="${esc(course.id)}">
      <span class="card-top">
        ${level !== 'regular' ? `<span class="level ${level}">${level === 'ap' ? 'AP' : 'Honors'}</span>` : ''}
        ${v.edited ? '<span class="tag-whatif">What-if</span>' : ''}
        ${trend}
      </span>
      <span class="card-title">${esc(course.title)}</span>
      <span class="card-sub">${esc(course.section) || '&nbsp;'}</span>
      <span class="card-grade"><span class="pct">${one(v.now.percent)}<small>%</small></span><span class="letter">${letter}</span></span>
      <span class="card-latest"${last ? ' title="Latest grade update"' : ''}>${latest}</span>
      <span class="card-foot"><span class="was">${v.edited ? `Real <b>${one(v.real.percent)}%</b>` : ''}</span>${line}</span>
    </a>`;
}

function drawHome() {
  const g = S.gpaView();
  const rows = S.gradedCourses();
  const gradedIds = new Set(rows.map((x) => x.course.id));
  const others = [...state.data.courses.filter((c) => !gradedIds.has(c.id)).map((c) => c.title), ...(state.data.other || []).map((o) => o.title)];
  const intro = !introPlayed;
  const maxWeighted = 4 + Math.max(0, Number(state.settings.apBoost) || 0, Number(state.settings.honorsBoost) || 0);
  const left = rows.length - g.count;

  viewEl.innerHTML = `
    <section class="card hero${g.edited ? ' whatif' : ''}${intro ? ' rise' : ''}" style="--i:0">
      <div class="hero-top">
        <span class="micro">GPA · ${g.count} ${g.count === 1 ? 'class' : 'classes'}${left > 0 ? ` · ${left} left out` : ''}</span>
        ${g.edited || S.anyEdits() ? '<span class="tag-whatif">What-if</span><button class="chip-btn cyan" data-act="reset-all">Reset all</button>' : ''}
      </div>
      <div class="gpas">
        ${gpaBlock('weighted', 'Weighted', g.now.weighted, g.real.weighted, maxWeighted, g.edited)}
        ${gpaBlock('unweighted', 'Unweighted', g.now.unweighted, g.real.unweighted, 4, g.edited)}
      </div>
    </section>
    ${Boards.homeHTML(intro)}
    <div class="section-head${intro ? ' rise' : ''}" style="--i:2">
      <h2>Classes</h2>
      <span class="micro">${state.data.student.name ? esc(state.data.student.name) + ' · ' : ''}${esc(rows[0] ? rows[0].course.period : '')}</span>
    </div>
    <section class="grid">
      ${rows.map((x, i) => cardHTML(x, i, intro, x.v.edited && !seenEdited.has(x.course.id))).join('') || '<p class="empty">No graded classes yet.</p>'}
    </section>
    ${others.length ? `<details class="other"><summary>${others.length} ${others.length === 1 ? 'section has' : 'sections have'} no grades and ${others.length === 1 ? 'is' : 'are'} left out</summary><ul>${others.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>` : ''}`;

  // The GPA counts to its new value: up from a little below on first sight, and from
  // whatever it last showed when a what-if change or a setting has moved it.
  for (const key of ['weighted', 'unweighted']) {
    const el = $(`[data-gpa="${key}"]`);
    const value = g.now[key];
    if (value == null) continue;
    const from = intro ? Math.max(0, value - 1) : shownGpa[key];
    if (from != null && Math.abs(from - value) > 0.004) {
      el._value = from;
      el.textContent = two(from);
      tween(el, value, two, intro ? 700 : 600);
    }
    shownGpa[key] = value;
  }
  seenEdited.clear();
  for (const x of rows) if (x.v.edited) seenEdited.add(x.course.id);
  introPlayed = true;
  Boards.mountHome();
}

// ---- Class page --------------------------------------------------------------

const ICON_UNDO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 5 4 9l4 4M4.5 9H14a5.5 5.5 0 0 1 0 11H9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function drawClass(id) {
  const course = S.courseById(id);
  viewEl.innerHTML = `
    <article class="class-page">
      <header class="card class-head" id="c-head">
        <a class="back" href="#/"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m14 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>All classes</a>
        <div class="head-row">
          <div class="head-titles">
            <h1>${esc(course.title)}</h1>
            <div class="card-sub">${esc([course.section, course.period].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="head-grade">
            <div class="line"><span class="pct"><span id="c-pct"></span><small>%</small></span><span class="letter" id="c-letter"></span></div>
          </div>
        </div>
        <div class="head-tools" id="c-tools"></div>
      </header>
      <section class="card summary" id="c-summary">
        <p id="c-sum"></p>
        <button class="btn small" data-act="why" id="c-why" hidden>See what happened</button>
        <div class="if-wrap" id="c-if"><p class="if-line"></p></div>
      </section>
      <section class="card chart-card" id="c-chart-card">
        <div class="chart-head">
          <span class="micro">Grade over time</span>
          <div class="legend"><span><i></i>Real</span><span class="l-if" id="c-legend-if" hidden><i></i>What-if</span></div>
        </div>
        <div id="c-chart"></div>
        <div class="detail" id="c-detail"></div>
      </section>
      <div class="split">
        <section class="card cats" id="c-cats"></section>
        <section class="card work">
          <div class="work-head"><h2>Assignments</h2><button class="chip-btn" data-act="add">+ Add assignment</button></div>
          <ul class="rows" id="c-rows"></ul>
        </section>
      </div>
    </article>`;

  ctx = { id, course, highlight: null, detail: 'hint', wasEdited: null, headHidden: false };
  if ('IntersectionObserver' in window) {
    ctx.observer = new IntersectionObserver(
      ([entry]) => {
        if (!ctx) return;
        ctx.headHidden = !entry.isIntersecting;
        updateBar();
      },
      { rootMargin: '-84px 0px 0px 0px' }
    );
    ctx.observer.observe($('#c-head .head-grade'));
  }
  chart = createChart($('#c-chart'), {
    onScrub(point) {
      ctx.detail = 'day';
      showDay(point);
    },
  });
  renderRows();
  refreshClass();
  showHint();
}

function sortedList(v) {
  const added = v.list.filter((a) => a.added);
  const byDate = (a, b) => (b.gradedAt ?? b.due ?? 0) - (a.gradedAt ?? a.due ?? 0);
  // Work the teacher has switched off sinks to the bottom, so the list opens on what counts.
  const off = (a) => (a.hidden || a.dropped) && !a.edited;
  const rest = v.list.filter((a) => !a.added && !off(a)).sort(byDate);
  const quiet = v.list.filter((a) => !a.added && off(a)).sort(byDate);
  return [...added, ...rest, ...quiet];
}

function impactChip(value) {
  if (value == null) return '<span class="impact">—</span>';
  const cls = value > 0.004 ? ' pos' : value < -0.004 ? ' neg' : '';
  return `<span class="impact${cls}">${signed(value)}</span>`;
}

function metaOf(course, a, original) {
  const cat = course.categories.find((c) => String(c.id) === String(a.categoryId));
  const parts = [];
  if (cat && course.categories.length > 1) parts.push(esc(cat.title));
  if (a.gradedAt) parts.push(`graded ${fmtDate(a.gradedAt)}`);
  else if (a.due) parts.push(`due ${fmtDate(a.due)}`);
  const src = original || a;
  const flags = [];
  if (src.exception === 3) flags.push('Missing');
  if (src.exception === 1) flags.push('Excused');
  if (src.dropped) flags.push('Dropped');
  if (src.hidden) flags.push('Not counted by your teacher');
  if (src.factor != null && src.factor !== 1 && src.factor !== 0) flags.push(`Counts ×${trim(src.factor)}`);
  if (src.earned != null && !src.max && src.exception === 0) flags.push('Extra credit');
  return parts.join(' · ') + (flags.length ? `${parts.length ? ' · ' : ''}<span class="flag">${flags.join(' · ')}</span>` : '');
}

function rowHTML(course, a, impact) {
  const original = a.added ? null : course.assignments.find((x) => x.id === a.id);
  const counted = isCounted(a);
  const canCount = a.earned != null || a.exception === 3;
  const earnedValue = a.exception === 3 && a.earned == null ? '' : trim(a.earned);
  const edits = state.edits[course.id];
  const changed = (edits && edits.changed[a.id]) || {};
  const main = a.added
    ? `<div class="row-main new-fields">
         <input class="in title-in" data-field="title" type="text" maxlength="80" placeholder="Assignment name" value="${esc(a.title)}" aria-label="Assignment name">
         ${course.categories.length > 1 ? `<select data-field="categoryId" aria-label="Category">${course.categories.map((c) => `<option value="${esc(c.id)}"${String(c.id) === String(a.categoryId) ? ' selected' : ''}>${esc(c.title)}</option>`).join('')}</select>` : ''}
       </div>`
    : `<div class="row-main"><span class="row-title">${esc(a.title)}</span><span class="row-meta">${metaOf(course, a, original)}</span></div>`;
  return `
    <li class="row-wrap">
      <div class="row${a.edited && !a.added ? ' edited' : ''}${a.added ? ' added' : ''}${counted ? '' : ' off'}" data-id="${esc(a.id)}">
        <button class="tick" data-act="count" aria-pressed="${counted}" aria-label="Count this assignment"${canCount ? '' : ' disabled'}><i></i></button>
        ${main}
        ${impactChip(impact)}
        <div class="score">
          <input class="in${'earned' in changed ? ' changed' : ''}" data-field="earned" type="text" inputmode="decimal" autocomplete="off" placeholder="${a.exception === 3 ? '0' : '–'}" value="${earnedValue}" aria-label="Points earned">
          <span>/</span>
          <input class="in${'max' in changed ? ' changed' : ''}" data-field="max" type="text" inputmode="decimal" autocomplete="off" placeholder="–" value="${trim(a.max)}" aria-label="Points possible">
        </div>
        <button class="undo" data-act="${a.added ? 'remove' : 'undo'}" aria-label="${a.added ? 'Remove this assignment' : 'Undo this change'}">${a.added ? ICON_X : ICON_UNDO}</button>
      </div>
    </li>`;
}

function renderRows() {
  const v = S.view(ctx.course);
  const imps = impacts(ctx.course, v.list, v.cal);
  const list = sortedList(v);
  $('#c-rows').innerHTML = list.map((a) => rowHTML(ctx.course, a, imps[a.id])).join('') || '<li class="empty">Nothing here yet. Add an assignment to start planning.</li>';
}

// Update everything that depends on the grade, without rebuilding the inputs the
// person may be typing in.
function refreshClass() {
  const course = ctx.course;
  const v = S.view(course);
  const head = $('#c-head');
  head.classList.toggle('whatif', v.edited);
  const letterEl = $('#c-letter');
  const rounds = v.real.rounds;
  // The letter follows the number as it counts, and pops when it crosses a grade line.
  tween($('#c-pct'), v.now.percent, (x) => {
    setLetter(letterEl, letterOf(x, state.settings, rounds) || '');
    return one(x);
  });
  ctx.percent = v.now.percent;
  ctx.edited = v.edited;
  ctx.rounds = rounds;
  updateBar();

  const tools = $('#c-tools');
  if (v.edited !== ctx.wasEdited) {
    const basis = `${v.real.weighted ? 'Weighted by category' : 'Total points'}${v.real.rounds ? ' · Schoology rounds this grade' : ''}`;
    tools.innerHTML = v.edited
      ? `<span class="tag-whatif pop">What-if</span><span class="was" id="c-was"></span><button class="chip-btn cyan pop" data-act="reset">Reset<span class="wide"> to real</span></button>`
      : `<span class="was">${basis}</span>`;
    ctx.wasEdited = v.edited;
  }
  if (v.edited) {
    const d = v.now.percent != null && v.real.percent != null ? v.now.percent - v.real.percent : null;
    $('#c-was').innerHTML = `Real grade <b>${one(v.real.percent)}%</b>${d != null ? ` · ${signed(d, 1)}` : ''}`;
  }
  $('#c-legend-if').hidden = !v.edited;

  // Summary in words
  const real = S.realHistory(course);
  const s = summarize(real);
  ctx.summary = s;
  const canExplain = s.kind === 'up' || s.kind === 'down' || s.kind === 'flat';
  let ifText = '';
  if (v.edited && v.now.percent != null && v.real.percent != null) {
    const d = v.now.percent - v.real.percent;
    ifText = Math.abs(d) < 0.05 ? `Your what-if changes leave this class at ${one(v.now.percent)}%.` : `With your what-if changes this class would be ${one(v.now.percent)}%, ${d > 0 ? 'up' : 'down'} ${one(Math.abs(d))}% from your real grade.`;
  }
  $('#c-sum').textContent = summaryText(s);
  $('#c-why').hidden = !canExplain;
  if (ifText) $('#c-if .if-line').textContent = ifText;
  $('#c-if').classList.toggle('open', !!ifText);

  // Chart
  const whatif = v.edited ? historyOf(course, v.list, v.cal) : null;
  // Where the what-if line leaves the real one: the last day they still agree.
  let branch = 0;
  if (whatif) {
    while (branch < whatif.length && branch < real.length && whatif[branch].t === real[branch].t && Math.abs(whatif[branch].percent - real[branch].percent) < 0.005) branch++;
    branch = Math.max(0, branch - 1);
  }
  chart.update({ real, whatif, branch, highlight: ctx.highlight });
  if (ctx.detail === 'movers') showMovers();

  // Categories
  const realCats = new Map(v.real.categories.map((c) => [String(c.id), c]));
  $('#c-cats').innerHTML =
    '<span class="micro">Categories</span>' +
    v.now.categories
      .map((c) => {
        const before = realCats.get(String(c.id));
        const changed = v.edited && before && ((before.percent == null) !== (c.percent == null) || (c.percent != null && before.percent != null && Math.abs(c.percent - before.percent) > 0.004));
        const meta = v.now.weighted ? `${trim(c.weight) || 0}% of grade · ${c.count} graded` : `${trim(c.earned)} / ${trim(c.max)} pts`;
        return `<div class="cat${changed ? ' changed' : ''}"><span class="cat-name">${esc(c.title)}</span><span class="cat-pct">${c.percent == null ? '–' : one(c.percent) + '%'}</span><span class="cat-meta">${meta}</span></div>`;
      })
      .join('');

  // Rows: only the bits that change
  const imps = impacts(course, v.list, v.cal);
  const byId = new Map(v.list.map((a) => [a.id, a]));
  const changedMap = (v.edits && v.edits.changed) || {};
  for (const row of $$('#c-rows .row')) {
    const a = byId.get(row.dataset.id);
    if (!a) continue;
    const counted = isCounted(a);
    row.classList.toggle('edited', !!a.edited && !a.added);
    row.classList.toggle('off', !counted);
    const tick = $('.tick', row);
    tick.setAttribute('aria-pressed', String(counted));
    tick.disabled = !(a.earned != null || a.exception === 3);
    const chip = $('.impact', row);
    const value = imps[a.id];
    chip.textContent = value == null ? '—' : signed(value);
    chip.className = `impact${value == null ? '' : value > 0.004 ? ' pos' : value < -0.004 ? ' neg' : ''}`;
    const ch = changedMap[a.id] || {};
    $('[data-field="earned"]', row).classList.toggle('changed', 'earned' in ch);
    $('[data-field="max"]', row).classList.toggle('changed', 'max' in ch);
  }
}

// What sits under the graph until it is touched: the last few real grade updates.
function showHint() {
  ctx.detail = 'hint';
  const recent = [];
  const hist = S.realHistory(ctx.course);
  for (let i = hist.length - 1; i >= 0 && recent.length < 3; i--) {
    for (const it of [...hist[i].items].reverse()) if (it.delta != null && recent.length < 3) recent.push({ ...it, t: hist[i].t });
  }
  $('#c-detail').innerHTML = `
    ${recent.length ? `<div class="detail-head"><b>Latest updates</b></div><ul class="movers">${recent.map((it) => moverHTML(it, it.t)).join('')}</ul>` : ''}
    <p class="detail-hint">Drag across the graph to see what was graded each day.</p>`;
}

function moverHTML(item, showDate) {
  const score = item.missing ? 'missing' : item.earned != null ? `${trim(item.earned)}/${item.max ? trim(item.max) : '–'}` : '';
  return `<li><button class="mover" data-row="${esc(item.id)}"><span class="m-title">${esc(item.title) || 'New assignment'}</span><span class="m-meta">${showDate ? fmtDate(showDate) + ' · ' : ''}${score}</span>${item.delta == null ? '<span class="impact">first</span>' : impactChip(item.delta)}</button></li>`;
}

function showDay(point) {
  $('#c-detail').innerHTML = `
    <div class="detail-head"><b>${fmtDate(point.t)}</b><span class="detail-hint">grade after this day: ${one(point.percent)}%</span></div>
    <ul class="movers">${point.items.map((it) => moverHTML(it)).join('')}</ul>`;
}

function showMovers(animate) {
  const s = ctx.summary;
  const items = [];
  for (const p of S.realHistory(ctx.course)) {
    if (p.t <= s.fromT || p.t > s.toT + 1) continue;
    for (const it of p.items) if (it.delta != null) items.push({ ...it, t: p.t });
  }
  items.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const top = items.slice(0, 8);
  ctx.detail = 'movers';
  $('#c-detail').innerHTML = `
    <div class="detail-head"><b>Since ${fmtDate(s.fromT)}</b><span class="detail-hint">${items.length} graded${items.length > top.length ? `, the ${top.length} biggest changes first` : items.length > 1 ? ', biggest change first' : ''}</span></div>
    ${top.length ? `<ul class="movers">${top.map((it) => moverHTML(it, it.t)).join('')}</ul>` : '<p class="detail-hint">Nothing was graded in this stretch.</p>'}`;
  if (animate && !reduce()) {
    $$('#c-detail .detail-head, #c-detail .movers li, #c-detail > p').forEach((node, i) => {
      node.classList.add('rise');
      node.style.setProperty('--i', i);
    });
  }
}

function setRowInputs(row, a) {
  $('[data-field="earned"]', row).value = a.exception === 3 && a.earned == null ? '' : trim(a.earned);
  $('[data-field="max"]', row).value = trim(a.max);
  $$('.in', row).forEach((i) => i.classList.remove('bad'));
}

// ---- Sheets ------------------------------------------------------------------

let sheetClose = null;

function openSheet(html, onMount) {
  if (sheetClose) sheetClose(true);
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet glass" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div>`;
  $('#sheet-root').appendChild(back);
  document.documentElement.style.overflow = 'hidden';
  const opener = document.activeElement;
  const close = (instant) => {
    if (sheetClose !== close) return;
    sheetClose = null;
    document.documentElement.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    back.classList.remove('open');
    if (instant) back.remove();
    else setTimeout(() => back.remove(), 480);
    if (opener && opener.focus) opener.focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  sheetClose = close;
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => {
    if (e.target === back || e.target.closest('[data-act="close"]')) close();
  });
  if (onMount) onMount(back, close);
  requestAnimationFrame(() => requestAnimationFrame(() => back.classList.add('open')));
  if (document.hidden) back.classList.add('open');
  const first = $('[data-act="close"]', back);
  if (first) first.focus({ preventScroll: true });
}

const closeBtn = `<button class="icon-btn" data-act="close" aria-label="Close">${ICON_X}</button>`;

function settingsHTML() {
  const st = state.settings;
  const rows = state.data ? S.gradedCourses() : [];
  return `
    <div class="sheet-head"><h2>Settings</h2>${closeBtn}</div>
    <h3>GPA</h3>
    <label class="field"><span>AP classes add</span><input class="in" data-set="apBoost" type="text" inputmode="decimal" value="${trim(st.apBoost)}"></label>
    <label class="field"><span>Honors classes add</span><input class="in" data-set="honorsBoost" type="text" inputmode="decimal" value="${trim(st.honorsBoost)}"></label>
    <div class="field"><span>Count plus and minus<small>${st.plusMinus ? 'On: a C+ is 2.3 and a C- is 1.7.' : 'Off: a C-, C and C+ are all worth 2.0.'}</small></span><button class="switch" data-set="plusMinus" aria-pressed="${st.plusMinus}" aria-label="Count plus and minus"></button></div>
    <label class="field"><span>Round grades to a whole percent<small>Decides whether an 89.5% is an A.</small></span>
      <select data-set="rounding">
        <option value="auto"${st.rounding === 'auto' ? ' selected' : ''}>Match Schoology</option>
        <option value="always"${st.rounding === 'always' ? ' selected' : ''}>Always</option>
        <option value="never"${st.rounding === 'never' ? ' selected' : ''}>Never</option>
      </select></label>
    <p style="margin-top:8px">The AP and Honors boost applies to grades of C or better.</p>
    ${rows.length ? `<h3>Classes</h3>${rows
      .map(({ course }) => {
        const level = S.levelOf(course);
        const inGpa = !st.excluded[course.id];
        return `<div class="field class-field"><span>${esc(course.title)}<small>${inGpa ? 'In your GPA' : 'Left out of your GPA'}</small></span>
          <div class="seg" role="group" aria-label="Level">${['regular', 'honors', 'ap'].map((l) => `<button data-level="${l}" data-course="${esc(course.id)}" aria-pressed="${level === l}">${l === 'ap' ? 'AP' : l === 'honors' ? 'Honors' : 'Regular'}</button>`).join('')}</div>
          <button class="switch" data-include="${esc(course.id)}" aria-pressed="${inGpa}" aria-label="Include in GPA"></button></div>`;
      })
      .join('')}` : ''}
    <h3>Your grades</h3>
    <p>${!state.data ? 'No grades loaded.' : state.data.source === 'demo' ? 'You are looking at made-up demo grades.' : `Read from Schoology ${ago(state.data.syncedAt)} and kept only in this browser.`}</p>
    <div class="sheet-actions">
      <button class="btn small" data-act="connect">Sync from Schoology</button>
      ${state.data ? `<button class="btn small" data-act="forget">${state.data.source === 'demo' ? 'Leave the demo' : 'Forget my grades here'}</button>` : ''}
    </div>`;
}

function openSettings() {
  openSheet(settingsHTML(), (back, close) => {
    const sheet = $('.sheet', back);
    const rerender = () => {
      const y = sheet.scrollTop;
      sheet.innerHTML = `<div class="sheet-grip"></div>${settingsHTML()}`;
      sheet.scrollTop = y;
      S.saveSettings();
      if (state.data) redraw();
    };
    sheet.addEventListener('change', (e) => {
      const key = e.target.dataset.set;
      if (!key) return;
      if (key === 'rounding') state.settings.rounding = e.target.value;
      else {
        const n = Number(String(e.target.value).replace(',', '.'));
        if (isFinite(n) && n >= 0 && n <= 5) state.settings[key] = n;
      }
      rerender();
    });
    sheet.addEventListener('click', (e) => {
      const sw = e.target.closest('.switch');
      const lvl = e.target.closest('[data-level]');
      if (sw && sw.dataset.set) {
        state.settings[sw.dataset.set] = !state.settings[sw.dataset.set];
        rerender();
      } else if (sw && sw.dataset.include) {
        if (state.settings.excluded[sw.dataset.include]) delete state.settings.excluded[sw.dataset.include];
        else state.settings.excluded[sw.dataset.include] = true;
        rerender();
      } else if (lvl) {
        state.settings.levels[lvl.dataset.course] = lvl.dataset.level;
        rerender();
      } else if (e.target.closest('[data-act="forget"]')) {
        S.forget();
        shownGpa = {};
        seenEdited.clear();
        close();
        location.hash = '#/';
        render();
      } else if (e.target.closest('[data-act="connect"]')) {
        openConnect();
      }
    });
  });
}

function bookmarkCode() {
  const app = new URL('./', location.href).href;
  return `javascript:(function(){if(!/(^|\\.)schoology\\.com$/.test(location.hostname)){location.href='${SCHOOLOGY}/grades/grades';return}var s=document.createElement('script');s.src='${app}sync.js?t='+Date.now();document.body.appendChild(s)})();`;
}

function connectHTML(device) {
  const tab = (id, label) => `<button class="chip-btn${device === id ? ' cyan' : ''}" data-device="${id}">${label}</button>`;
  const open = `<a class="btn small" href="${SCHOOLOGY}/grades/grades" target="_blank" rel="noopener">Open Schoology</a>`;
  const copy = '<button class="btn small" data-act="copy">Copy the code</button>';
  let steps;
  if (device === 'computer') {
    steps = `
      <li><div>Show your bookmarks bar<small>Press Ctrl+Shift+B, or Cmd+Shift+B on a Mac.</small></div></li>
      <li><div>Drag this button onto the bookmarks bar<br><a class="bookmark" data-act="bookmark" href="${esc(bookmarkCode())}">Gradient</a></div></li>
      <li><div>Open Schoology and log in the way you normally do<br><span style="display:inline-block;margin-top:8px">${open}</span></div></li>
      <li><div>Click the Gradient bookmark<small>Your grades open here a few seconds later.</small></div></li>`;
  } else if (device === 'auto') {
    steps = `
      <li><div>Download Gradient Auto-Sync and unzip it<br><a class="btn small" style="margin-top:8px" href="gradient-autosync.zip" download>Download</a><small style="margin-top:8px">Keep the unzipped folder somewhere it can stay, like Documents.</small></div></li>
      <li><div>Open your browser's extensions page<small>Type chrome://extensions into the address bar and press Enter. In Edge it is edge://extensions.</small></div></li>
      <li><div>Turn on Developer mode<small>The switch is in the top right corner of that page.</small></div></li>
      <li><div>Click Load unpacked and pick the gradient-autosync folder</div></li>
      <li><div>Stay logged in to Schoology in that browser<br><span style="display:inline-block;margin-top:8px">${open}</span></div></li>`;
  } else if (device === 'iphone') {
    steps = `
      <li><div>Copy Gradient's code<br><span style="display:inline-block;margin-top:8px">${copy}</span></div></li>
      <li><div>Bookmark this page<small>In Safari tap Share, then Add Bookmark, then Save.</small></div></li>
      <li><div>Swap the bookmark's address for the code<small>Open Bookmarks, tap Edit, tap the Gradient bookmark, clear the address, paste, then tap Done.</small></div></li>
      <li><div>Open Schoology in Safari and log in<small>The Schoology app will not work for this.</small><span style="display:inline-block;margin-top:8px">${open}</span></div></li>
      <li><div>Open Bookmarks and tap Gradient<small>Your grades open here a few seconds later.</small></div></li>`;
  } else {
    steps = `
      <li><div>Copy Gradient's code<br><span style="display:inline-block;margin-top:8px">${copy}</span></div></li>
      <li><div>Bookmark this page<small>In Chrome tap the three dots, then the star.</small></div></li>
      <li><div>Swap the bookmark's address for the code<small>Tap the three dots, Bookmarks, the dots next to Gradient, Edit. Clear the URL, paste, go back.</small></div></li>
      <li><div>Open Schoology in Chrome and log in<br><span style="display:inline-block;margin-top:8px">${open}</span></div></li>
      <li><div>Tap the address bar, type Gradient, and tap the bookmark with the star<small>On Android a bookmark like this only runs from the address bar.</small></div></li>`;
  }
  const auto = device === 'auto';
  let autoNote = '';
  if (extension) {
    autoNote = extension.status === 'login' || extension.status === 'error'
      ? '<p class="auto-note bad">Auto-sync is installed, but it could not read Schoology. Log in to Schoology in this browser.</p>'
      : `<p class="auto-note">Auto-sync is on in this browser${extension.checkedAt ? `. Last checked ${ago(extension.checkedAt)}` : ''}.</p>`;
  }
  return `
    <div class="sheet-head"><h2>Connect Schoology</h2>${closeBtn}</div>
    ${autoNote}
    <p>${auto
      ? 'Auto-sync is a small add-on for Chrome, Edge, Brave or Arc on a computer. It re-checks Schoology every 5 minutes while the browser is open, using the login the browser already has, and keeps Gradient and your groups up to date. No password or key is ever typed into Gradient.'
      : 'Gradient reads your grades from a Schoology tab you are already logged in to. You set up one bookmark, once. No password or key is ever typed into Gradient.'}</p>
    <div class="tabs" role="group" aria-label="Device">${tab('computer', 'Computer')}${tab('iphone', 'iPhone or iPad')}${tab('android', 'Android')}${tab('auto', 'Auto-sync')}</div>
    <ol class="steps">${steps}</ol>
    <p style="margin-top:18px">${auto
      ? 'It does not work on phones, so keep the bookmark there. Your phone still sees your groups update, because the computer does the syncing. School-managed Chromebooks usually do not allow add-ons like this.'
      : 'After that, syncing again is one tap on the bookmark while Schoology is open.'}</p>`;
}

function openConnect() {
  const ua = navigator.userAgent;
  let device = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iphone' : /Android/.test(ua) ? 'android' : 'computer';
  openSheet(connectHTML(device), (back) => {
    const sheet = $('.sheet', back);
    sheet.addEventListener('click', async (e) => {
      const d = e.target.closest('[data-device]');
      if (d) {
        device = d.dataset.device;
        sheet.innerHTML = `<div class="sheet-grip"></div>${connectHTML(device)}`;
        return;
      }
      if (e.target.closest('[data-act="bookmark"]')) {
        e.preventDefault();
        toast('Drag it to your bookmarks bar instead of clicking');
        return;
      }
      if (e.target.closest('[data-act="copy"]')) {
        try {
          await navigator.clipboard.writeText(bookmarkCode());
          toast('Code copied');
        } catch (err) {
          const area = document.createElement('textarea');
          area.value = bookmarkCode();
          sheet.appendChild(area);
          area.select();
          document.execCommand('copy');
          area.remove();
          toast('Code copied');
        }
      }
    });
  });
}

// ---- Events ------------------------------------------------------------------

document.addEventListener('click', (e) => {
  const card = e.target.closest('.class-card');
  if (card) pressedCard = card;

  const actEl = e.target.closest('[data-act]');
  if (!actEl || actEl.closest('.sheet')) return;
  const act = actEl.dataset.act;

  if (act === 'home') return; // a plain link
  if (act === 'settings') return openSettings();
  if (act === 'connect') return openConnect();
  if (act === 'demo') {
    S.startDemo();
    history.replaceState(null, '', '#/');
    return render();
  }
  if (act === 'reset-all') {
    S.resetAll();
    swap(redraw);
    return tell('ready'); // grades that arrived during the what-if can load now
  }
  if (Boards.handle(act, actEl)) return;
  if (!ctx) return;

  const row = actEl.closest('.row');
  if (act === 'reset') {
    S.resetCourse(ctx.id);
    return swap(() => {
      if (!ctx) return;
      renderRows();
      refreshClass();
    });
  }
  if (act === 'why') {
    const s = ctx.summary;
    ctx.highlight = { from: s.fromT, to: s.toT };
    chart.update({ highlight: ctx.highlight });
    showMovers(true);
    return $('#c-chart-card').scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'start' });
  }
  if (act === 'add') {
    const id = S.addAssignment(ctx.id, ctx.course.categories[0] ? ctx.course.categories[0].id : '');
    const v = S.view(ctx.course);
    const a = v.list.find((x) => x.id === id);
    const holder = document.createElement('ul');
    holder.innerHTML = rowHTML(ctx.course, a, null);
    const li = holder.firstElementChild;
    li.classList.add('closed');
    const rows = $('#c-rows');
    const empty = $('.empty', rows);
    if (empty) empty.remove();
    rows.prepend(li);
    void li.offsetHeight;
    li.classList.remove('closed');
    refreshClass();
    return $('.title-in', li).focus({ preventScroll: false });
  }
  if (!row) return;
  const id = row.dataset.id;
  if (act === 'count') {
    S.setCounted(ctx.id, id, actEl.getAttribute('aria-pressed') !== 'true');
    return refreshClass();
  }
  if (act === 'undo') {
    S.undoEdit(ctx.id, id);
    setRowInputs(row, ctx.course.assignments.find((a) => a.id === id));
    return refreshClass();
  }
  if (act === 'remove') {
    S.removeAdded(ctx.id, id);
    const li = row.closest('.row-wrap');
    li.classList.add('closed');
    setTimeout(() => li.remove(), 280);
    return refreshClass();
  }
});

document.addEventListener('click', (e) => {
  const mover = e.target.closest('.mover');
  if (!mover || !ctx) return;
  const row = $(`#c-rows .row[data-id="${CSS.escape(mover.dataset.row)}"]`);
  if (!row) return;
  row.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'center' });
  row.classList.remove('flash');
  void row.offsetWidth;
  row.classList.add('flash');
});

viewEl.addEventListener('input', (e) => {
  if (!ctx) return;
  const input = e.target.closest('[data-field]');
  const row = e.target.closest('.row');
  if (!input || !row) return;
  const id = row.dataset.id;
  const field = input.dataset.field;
  if (field === 'title') return S.updateAdded(ctx.id, id, { title: input.value.slice(0, 80) });
  if (field === 'categoryId') {
    S.updateAdded(ctx.id, id, { categoryId: input.value });
    return refreshClass();
  }
  const raw = input.value.trim().replace(',', '.');
  let value = null;
  if (raw !== '') {
    value = Number(raw);
    if (!isFinite(value) || value < 0 || value > 9999) {
      input.classList.add('bad');
      return;
    }
  }
  input.classList.remove('bad');
  S.setField(ctx.id, id, field, value);
  refreshClass();
});

// Enter moves to the next box, the way a spreadsheet would.
viewEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.matches('.row .in')) return;
  const row = e.target.closest('.row');
  if (row.classList.contains('added') && e.target.dataset.field === 'max') return e.target.blur();
  const all = $$('#c-rows .in');
  const next = all[all.indexOf(e.target) + 1];
  if (next) next.focus();
  else e.target.blur();
});
viewEl.addEventListener('focusin', (e) => {
  if (e.target.matches('.score .in')) e.target.select();
});

window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#import=')) return boot();
  render();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  updateStatus();
  Boards.refreshOpen();
});

// ---- Auto-sync (the optional browser extension) -------------------------------
// The extension reads Schoology in the background and hands the grades over as a
// message. They are checked exactly like a sync from the bookmark.

const EXTENSION = 'chrome-extension://hmhedchbalbnnjmiehmkccnpopgokbbo';
// True when this copy of Gradient is the hidden one the extension opens to save a sync.
const embedded = window.parent !== window && !!location.ancestorOrigins && location.ancestorOrigins[0] === EXTENSION;

let extension = null; // { status, checkedAt } once the extension has said hello
let freshBusy = false;
let heldNotice = false;

function tell(what) {
  const msg = { gradient: what };
  if (embedded) window.parent.postMessage(msg, EXTENSION);
  else window.postMessage(msg, location.origin);
}

async function takeFresh(packed) {
  if (freshBusy) return;
  freshBusy = true;
  try {
    const data = await S.decodeImport(packed);
    // Real grades take over from the demo, the same as a first sync.
    const had = state.data && state.data.source !== 'demo' ? state.data : null;
    if (had && data.syncedAt <= had.syncedAt) return;
    if (had && S.sameGrades(had, data)) {
      // Nothing moved. Note the time of the check. Groups only need telling when a new
      // week has started, because the weekly board starts again every Monday.
      const newWeek = Boards.weekId(had.syncedAt) !== Boards.weekId(data.syncedAt);
      S.touch(data.syncedAt);
      if (!embedded) updateStatus();
      if (newWeek) await Boards.synced();
      return;
    }
    if (S.anyEdits()) {
      // Do not wipe a what-if in progress. The new grades load once it is reset.
      if (!heldNotice) toast('New grades are in. Reset your what-if changes to load them.');
      heldNotice = true;
      return;
    }
    const first = !had;
    S.setRealData(data);
    heldNotice = false;
    const pushed = Boards.synced();
    if (embedded) {
      await pushed;
      return;
    }
    shownGpa = {};
    seenEdited.clear();
    if (first) {
      const invite = Boards.takePending();
      history.replaceState(null, '', location.pathname + location.search + (invite ? `#/join/${invite}` : '#/'));
      current = null;
      introPlayed = false;
      render({ animate: false });
      toast(`Synced ${data.courses.length} ${data.courses.length === 1 ? 'class' : 'classes'} from Schoology`);
    } else {
      redraw();
      current = route();
      toast('Grades updated from Schoology');
    }
    await pushed;
  } catch (err) {
    // Unreadable data is ignored, the same as a bad link would be.
  } finally {
    freshBusy = false;
  }
}

window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || typeof m.gradient !== 'string') return;
  // Only the extension sends these: its script on this page, or its own hidden page.
  const ours = embedded ? e.source === window.parent && e.origin === EXTENSION : e.source === window && e.origin === location.origin;
  if (!ours) return;
  if (m.gradient === 'extension') {
    extension = { status: String(m.status || ''), checkedAt: Number(m.checkedAt) || null };
    if (!embedded) updateStatus();
  } else if (m.gradient === 'fresh' && typeof m.packed === 'string') takeFresh(m.packed).then(() => tell('done'));
});

// ---- Start -------------------------------------------------------------------

async function boot() {
  S.boot();
  if (embedded) return; // nobody is looking: wait for the extension's grades, draw nothing
  if (location.hash.startsWith('#import=')) {
    try {
      const data = await S.decodeImport(location.hash.slice('#import='.length));
      S.setRealData(data);
      Boards.synced();
      const invite = Boards.takePending();
      history.replaceState(null, '', location.pathname + location.search + (invite ? `#/join/${invite}` : '#/'));
      current = null;
      introPlayed = false;
      shownGpa = {};
      seenEdited.clear();
      render({ animate: false });
      toast(`Synced ${data.courses.length} ${data.courses.length === 1 ? 'class' : 'classes'} from Schoology`);
      return;
    } catch (err) {
      history.replaceState(null, '', location.pathname + location.search + '#/');
      render({ animate: false });
      toast('Those grades could not be read. Try the bookmark again.');
      return;
    }
  }
  render({ animate: false });
}

Boards.initBoards({ viewEl, $, $$, esc, one, two, ago, toast, openSheet, closeBtn, reduce, swap, ICON_X });
boot().then(() => tell('ready'));
// Keep "synced 5 min ago" honest while the page sits open.
if (!embedded) setInterval(updateStatus, 30000);
