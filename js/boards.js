// Groups: what gets shared, how a change is tracked, and where it is kept.
// (The app calls them groups. The code and the database still say "board".)
//
// Only a display name and the numbers on a board ever leave the browser. Classes,
// assignments and what-if edits never do: every number here is worked out from the
// real grades, with the same GPA rules for everyone.
//
// A board:  { code, kind: 'gpa' | 'class', name, classTitle, owner, createdAt }
// An entry: { uid, name, updatedAt, week, ... }
//   gpa board:   weighted, unweighted, prevWeighted, prevUnweighted, count,
//                weekWeighted, weekUnweighted, weekMove
//   class board: percent, prevPercent, rounds, weekPercent
// "prev" is the value before the last time the number moved, so value - prev is the
// green or red change shown on the Semester tab.
// "week" names the week the entry was last synced in, and the week* numbers are where
// things stood when that week began, so value - week value is the score on the Week tab.

import { DEFAULT_SETTINGS, gradeOf, calibration, gpaOf, letterOf, detectLevel, historyOf, percentBefore } from './engine.js';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // nothing that reads as 0/O or 1/I/L
const CODE_LENGTH = 8;
const MOVED = 0.004;

const HOUR = 3600000;

const round = (n, places = 2) => (n == null ? null : Math.round(n * 10 ** places) / 10 ** places);
const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : null);
const cap = (key) => `${key[0].toUpperCase()}${key.slice(1)}`;

// ---- Weeks ----------------------------------------------------------------------
// The weekly board starts over every Monday at midnight, California time, so the
// cutoff is the same moment for everyone in a group.

const ZONE = 'America/Los_Angeles';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
let clockFormat = null;

function wallClock(t) {
  clockFormat ||= new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = {};
  for (const part of clockFormat.formatToParts(new Date(t))) p[part.type] = part.value;
  return { day: DAYS.indexOf(p.weekday), date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second) };
}

// { id: the Monday's date, start: the moment that Monday began }
export function weekOf(t = Date.now()) {
  const now = wallClock(t);
  let start = t - (t % 1000) - (((now.day * 24 + now.hour) * 60 + now.minute) * 60 + now.second) * 1000;
  // When the clocks change during the week this lands an hour off midnight.
  const at = wallClock(start).hour;
  if (at === 23) start += HOUR;
  else if (at === 1) start -= HOUR;
  return { id: wallClock(start).date, start };
}

const histories = new WeakMap();
function historyFor(course, cal) {
  if (!histories.has(course)) histories.set(course, historyOf(course, course.assignments, cal));
  return histories.get(course);
}

export function makeCode() {
  const bytes = new Uint32Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}
export const tidyCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
export const showCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
export const validCode = (code) => new RegExp(`^[A-Z0-9]{${CODE_LENGTH}}$`).test(code);
export const tidyName = (s, max = 24) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---- The numbers that go on a board ------------------------------------------

// Boards ignore a person's own GPA boosts and plus/minus setting, so everyone is
// scored the same way. Fixing a class's level, or leaving a class out, still applies.
export function standardSettings(settings) {
  return { ...DEFAULT_SETTINGS, levels: { ...((settings && settings.levels) || {}) }, excluded: { ...((settings && settings.excluded) || {}) } };
}

export function gpaSnapshot(data, settings) {
  const st = standardSettings(settings);
  const week = weekOf(data.syncedAt ?? Date.now());
  const entries = [];
  const atStart = []; // the same classes as they stood when the week began
  const moves = [];
  for (const course of data.courses) {
    if (st.excluded[course.id]) continue;
    const cal = calibration(course);
    const g = gradeOf(course, course.assignments, cal);
    if (g.percent == null) continue;
    const level = st.levels[course.id] || detectLevel(course.title);
    entries.push({ percent: g.percent, level, rounds: g.rounds });
    const was = percentBefore(historyFor(course, cal), week.start);
    if (was == null) continue;
    atStart.push({ percent: was, level, rounds: g.rounds });
    moves.push(g.percent - was);
  }
  const g = gpaOf(entries, st);
  const w = atStart.length ? gpaOf(atStart, st) : null;
  // Kept to four places so a change of one grade step (say 1/6) shows as +0.17, not +0.16.
  return {
    weighted: round(g.weighted, 4),
    unweighted: round(g.unweighted, 4),
    count: g.count,
    week: week.id,
    weekWeighted: w ? round(w.weighted, 4) : null,
    weekUnweighted: w ? round(w.unweighted, 4) : null,
    // The average change across classes this week. It splits ties, since a GPA only
    // moves when a letter grade does.
    weekMove: moves.length ? round(moves.reduce((a, b) => a + b, 0) / moves.length) : null,
  };
}

export function classSnapshot(course, syncedAt = Date.now()) {
  const week = weekOf(syncedAt ?? Date.now());
  if (!course) return { percent: null, rounds: false, week: week.id, weekPercent: null };
  const cal = calibration(course);
  const g = gradeOf(course, course.assignments, cal);
  return { percent: round(g.percent), rounds: !!g.rounds, week: week.id, weekPercent: round(percentBefore(historyFor(course, cal), week.start)) };
}

// Letter with its plus or minus, whatever the person's own GPA settings say.
export const boardLetter = (entry) => letterOf(entry.percent, DEFAULT_SETTINGS, !!entry.rounds);

const TRACKED = [['weighted', 'prevWeighted'], ['unweighted', 'prevUnweighted'], ['percent', 'prevPercent']];
const WEEKLY = ['week', 'weekWeighted', 'weekUnweighted', 'weekMove', 'weekPercent'];
const same = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= MOVED : (a ?? null) === (b ?? null));

// Fold today's numbers into what the board already holds. When a number has moved, the
// old one is kept as "prev". dirty says whether anything needs saving.
export function nextEntry(prev, fresh) {
  const entry = { ...fresh };
  let dirty = !prev || prev.name !== fresh.name || prev.updatedAt !== fresh.updatedAt || !!prev.rounds !== !!fresh.rounds;
  for (const [key, was] of TRACKED) {
    if (!(key in fresh)) continue;
    const old = prev ? prev[key] : null;
    if (old != null && fresh[key] != null && Math.abs(old - fresh[key]) > MOVED) {
      entry[was] = old;
      dirty = true;
    } else {
      entry[was] = prev && prev[was] != null ? prev[was] : null;
      if ((old == null) !== (fresh[key] == null)) dirty = true;
    }
  }
  for (const key of WEEKLY) if (key in fresh && !same(prev ? prev[key] : null, fresh[key])) dirty = true;
  return { entry, dirty };
}

// Entries come from other people, so they are checked before anything is shown.
export function cleanEntry(raw, kind) {
  if (!raw || typeof raw !== 'object') return null;
  const uid = String(raw.uid ?? '').slice(0, 128);
  if (!uid) return null;
  const base = { uid, name: tidyName(raw.name) || 'Someone', updatedAt: num(raw.updatedAt, 0, 4e12), week: /^\d{4}-\d{2}-\d{2}$/.test(raw.week) ? raw.week : null };
  if (kind === 'gpa') {
    return {
      ...base,
      weighted: num(raw.weighted, 0, 5),
      unweighted: num(raw.unweighted, 0, 4),
      prevWeighted: num(raw.prevWeighted, 0, 5),
      prevUnweighted: num(raw.prevUnweighted, 0, 4),
      count: num(raw.count, 0, 40),
      weekWeighted: num(raw.weekWeighted, 0, 5),
      weekUnweighted: num(raw.weekUnweighted, 0, 4),
      weekMove: num(raw.weekMove, -200, 200),
    };
  }
  return { ...base, percent: num(raw.percent, 0, 200), prevPercent: num(raw.prevPercent, 0, 200), rounds: !!raw.rounds, weekPercent: num(raw.weekPercent, 0, 200) };
}

export function cleanBoard(raw) {
  if (!raw || typeof raw !== 'object' || !validCode(String(raw.code ?? ''))) return null;
  const kind = raw.kind === 'class' ? 'class' : 'gpa';
  return {
    code: raw.code,
    kind,
    name: tidyName(raw.name, 40) || (kind === 'gpa' ? 'GPA group' : 'Class group'),
    classTitle: kind === 'class' ? tidyName(raw.classTitle, 80) : '',
    owner: String(raw.owner ?? '').slice(0, 128),
    createdAt: num(raw.createdAt, 0, 4e12),
  };
}

// Highest first. Equal numbers share a place, unless tieOf can tell them apart. Anyone
// without a number goes last, with no place.
function rankBy(entries, valueOf, tieOf = () => null) {
  const rows = entries.map((entry) => ({ entry, value: valueOf(entry), tie: tieOf(entry) ?? 0 }));
  rows.sort((a, b) => (a.value == null) - (b.value == null) || (b.value ?? 0) - (a.value ?? 0) || b.tie - a.tie || a.entry.name.localeCompare(b.entry.name));
  let place = 0;
  let last = null;
  return rows.map((row, i) => {
    if (row.value == null) return { ...row, place: null };
    if (!last || Math.abs(last.value - row.value) > MOVED || Math.abs(last.tie - row.tie) > MOVED) place = i + 1;
    last = row;
    return { ...row, place };
  });
}

// The Semester tab. key is 'weighted', 'unweighted' or 'percent'.
export const ranked = (entries, key) => rankBy(entries, (e) => e[key]);

export function changeOf(entry, key) {
  const was = entry[`prev${cap(key)}`];
  if (was == null || entry[key] == null) return null;
  const d = entry[key] - was;
  return Math.abs(d) > MOVED ? d : null;
}

// How far a number has moved since this week began. null until the person has synced
// this week, which is what makes the weekly board start empty every Monday.
export function weekChange(entry, key, weekId) {
  if (!weekId || entry.week !== weekId) return null;
  const was = entry[`week${cap(key)}`];
  if (was == null || entry[key] == null) return null;
  return entry[key] - was;
}

// The Week tab: ranked by this week's change, biggest gain first.
export const rankedWeek = (entries, key, weekId) =>
  rankBy(entries, (e) => weekChange(e, key, weekId), (e) => (key === 'percent' || e.week !== weekId ? null : e.weekMove));

export const ordinal = (n) => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
};

// ---- Where boards are kept ----------------------------------------------------
// A backend is anything with these eight calls. The demo and the tests use the
// in-memory one below; real boards use the shared database in remote.js.

export function memoryBackend(uid = 'me', seed = []) {
  const boards = new Map();
  for (const s of seed) boards.set(s.board.code, { board: { ...s.board }, entries: new Map(s.entries.map((e) => [e.uid, { ...e }])), banned: new Set() });
  const need = (code) => {
    const b = boards.get(code);
    if (!b) throw new Error('That group no longer exists.');
    return b;
  };
  return {
    async uid() { return uid; },
    async create(board) {
      if (boards.has(board.code)) throw new Error('That code is taken.');
      boards.set(board.code, { board: { ...board }, entries: new Map(), banned: new Set() });
    },
    async board(code) { return boards.has(code) ? { ...boards.get(code).board } : null; },
    async entries(code) { return boards.has(code) ? [...boards.get(code).entries.values()].map((e) => ({ ...e })) : []; },
    async put(code, entry) {
      if (need(code).banned.has(entry.uid)) throw new Error('You were removed from this group.');
      need(code).entries.set(entry.uid, { ...entry });
    },
    // Keeps someone from adding themselves back after being removed.
    async ban(code, who) { need(code).banned.add(who); },
    async remove(code, who) { if (boards.has(code)) boards.get(code).entries.delete(who); },
    async destroy(code) { boards.delete(code); },
  };
}

// saved: { read() -> { name, boards: [{ code, kind, courseId, standing }] }, write(value) }
// It remembers, on this device only, which boards the person is on, and since when
// they have held their place on each.
export function boardService({ backend, saved, getData, getSettings, clock = Date.now }) {
  const mine = () => {
    const v = saved.read() || {};
    return { name: tidyName(v.name), boards: Array.isArray(v.boards) ? v.boards.filter((b) => b && validCode(b.code)) : [] };
  };
  const membership = (code) => mine().boards.find((b) => b.code === code) || null;
  const setBoards = (boards) => saved.write({ ...mine(), boards });

  function fresh(member, uid) {
    const data = getData();
    const base = { uid, name: mine().name || 'Someone', updatedAt: data.syncedAt };
    if (member.kind === 'gpa') return { ...base, ...gpaSnapshot(data, getSettings()) };
    return { ...base, ...classSnapshot(data.courses.find((c) => c.id === member.courseId), data.syncedAt) };
  }

  // My place on each tab, and when this device first saw me in it.
  function standingOf(board, member, entries, uid) {
    const week = weekOf(clock());
    const was = member.standing || {};
    const standing = {};
    for (const key of board.kind === 'gpa' ? ['weighted', 'unweighted'] : ['percent']) {
      for (const span of ['semester', 'week']) {
        const rows = span === 'week' ? rankedWeek(entries, key, week.id) : ranked(entries, key);
        const me = rows.find((r) => r.entry.uid === uid);
        if (!me || me.place == null) continue;
        const old = was[`${span}:${key}`];
        const held = old && typeof old.since === 'number' && (old.place == null || old.place === me.place) && (span === 'semester' || old.week === week.id);
        standing[`${span}:${key}`] = { place: me.place, since: held ? old.since : clock(), ...(span === 'week' ? { week: week.id } : {}) };
      }
    }
    return { standing, week };
  }

  // Bring my own line on one board up to date, and hand back everyone's.
  async function refresh(board, member) {
    const uid = await backend.uid();
    const raw = await backend.entries(board.code);
    let entries = raw.map((e) => cleanEntry(e, board.kind)).filter(Boolean);
    const before = entries.find((e) => e.uid === uid) || null;
    // My line was there and now is not: whoever runs the board took me off it.
    if (member && member.joined && !before) {
      setBoards(mine().boards.filter((b) => b.code !== board.code));
      return { board, entries, uid, member: null, owner: false, removed: true };
    }
    if (!member) return { board, entries, uid, member: null, owner: board.owner === uid, standing: {}, week: weekOf(clock()) };
    const { entry, dirty } = nextEntry(before, fresh(member, uid));
    if (dirty) await backend.put(board.code, entry);
    entries = [...entries.filter((e) => e.uid !== uid), cleanEntry(entry, board.kind)];
    const { standing, week } = standingOf(board, member, entries, uid);
    if (JSON.stringify(standing) !== JSON.stringify(member.standing || {}) && membership(board.code)) {
      setBoards(mine().boards.map((b) => (b.code === board.code ? { ...b, standing } : b)));
    }
    return { board, entries, uid, member: { ...member, standing }, owner: board.owner === uid, standing, week };
  }
  const saveMember = (member) => setBoards([{ ...member, joined: true }, ...mine().boards.filter((b) => b.code !== member.code)]);

  return {
    mine,
    membership,
    setName(name) { saved.write({ ...mine(), name: tidyName(name) }); },

    async find(code) { return cleanBoard(await backend.board(code)); },

    // null means the board is gone.
    async open(code) {
      const board = cleanBoard(await backend.board(code));
      if (!board) return null;
      return refresh(board, membership(code));
    },

    async create({ kind, name, courseId }) {
      const uid = await backend.uid();
      const course = kind === 'class' ? getData().courses.find((c) => c.id === courseId) : null;
      if (kind === 'class' && !course) throw new Error('Pick a class first.');
      const board = cleanBoard({ code: makeCode(), kind, name, classTitle: course ? course.title : '', owner: uid, createdAt: Date.now() });
      await backend.create(board);
      const member = { code: board.code, kind, courseId: course ? course.id : null };
      setBoards([member, ...mine().boards]);
      saveMember((await refresh(board, member)).member);
      return board.code;
    },

    async join(code, courseId) {
      const board = cleanBoard(await backend.board(code));
      if (!board) throw new Error('No group has that code.');
      if (board.kind === 'class' && !getData().courses.some((c) => c.id === courseId)) throw new Error('Pick a class first.');
      const member = { code, kind: board.kind, courseId: board.kind === 'class' ? courseId : null };
      saveMember((await refresh(board, member)).member);
      return board;
    },

    async leave(code) {
      await backend.remove(code, await backend.uid());
      setBoards(mine().boards.filter((b) => b.code !== code));
    },
    forgetBoard(code) { setBoards(mine().boards.filter((b) => b.code !== code)); },
    async kick(code, who) {
      await backend.ban(code, who);
      await backend.remove(code, who);
    },
    async destroy(code) {
      await backend.destroy(code);
      setBoards(mine().boards.filter((b) => b.code !== code));
    },

    // After a sync from Schoology: update my line on every board I am on.
    async pushAll() {
      for (const member of mine().boards) {
        try {
          const board = cleanBoard(await backend.board(member.code));
          if (board) await refresh(board, member);
        } catch (e) { /* one board failing should not stop the rest */ }
      }
    },
  };
}

// ---- Demo ---------------------------------------------------------------------
// Made-up friends, so the demo shows what a full board looks like. Kept in memory only.

export function demoService(getData, getSettings) {
  const data = getData();
  const now = Date.now();
  const week = weekOf(now);
  const lastWeek = weekOf(week.start - HOUR).id;
  const gpa = gpaSnapshot(data, getSettings());
  const bio = data.courses.find((c) => /biology/i.test(c.title)) || data.courses[0];
  const bioNow = classSnapshot(bio, data.syncedAt);
  // Everyone has synced this week except Tessa, so the Week tab shows one person missing.
  const person = (uid, name, hoursAgo, fields) => ({ uid, name, updatedAt: now - hoursAgo * HOUR, week: week.id, ...fields });
  const me = 'demo-me';
  const seed = [
    {
      board: { code: 'DEMA2345', kind: 'gpa', name: 'Lunch table', classTitle: '', owner: me, createdAt: now - 30 * 24 * HOUR },
      entries: [
        person('f1', 'Maya', 2, { weighted: 4.3333, unweighted: 3.8333, prevWeighted: 4.1667, prevUnweighted: 3.6667, count: 6, weekWeighted: 4.1667, weekUnweighted: 3.6667, weekMove: 1.4 }),
        person('f2', 'Jordan', 26, { weighted: 4.1667, unweighted: 3.6667, prevWeighted: 4.3333, prevUnweighted: 3.8333, count: 6, weekWeighted: 4.1667, weekUnweighted: 3.6667, weekMove: -0.8 }),
        person('f3', 'Priya', 5, { weighted: 3.8333, unweighted: 3.5, prevWeighted: null, prevUnweighted: null, count: 6, weekWeighted: 3.8333, weekUnweighted: 3.5, weekMove: 0.3 }),
        person('f4', 'Leo', 9, { weighted: 3.5, unweighted: 3.1667, prevWeighted: 3.3333, prevUnweighted: 3.0, count: 6, weekWeighted: 3.3333, weekUnweighted: 3.0, weekMove: 0.9 }),
        person('f5', 'Tessa', 174, { weighted: 3.0, unweighted: 3.0, prevWeighted: 3.1667, prevUnweighted: 3.1667, count: 6, week: lastWeek, weekWeighted: 3.1667, weekUnweighted: 3.1667, weekMove: -0.6 }),
        person(me, 'Sam', 0, { ...gpa, prevWeighted: round(gpa.weighted - 1 / 6, 4), prevUnweighted: round(gpa.unweighted - 1 / 6, 4) }),
      ],
    },
    {
      board: { code: 'DEMB2345', kind: 'class', name: `${bio.title} crew`, classTitle: bio.title, owner: 'f1', createdAt: now - 12 * 24 * HOUR },
      entries: [
        person('f1', 'Maya', 2, { percent: 91.4, prevPercent: 90.2, rounds: false, weekPercent: 90.2 }),
        person('f2', 'Jordan', 26, { percent: 88.03, prevPercent: 89.1, rounds: false, weekPercent: 89.1 }),
        person('f3', 'Priya', 5, { percent: 84.6, prevPercent: null, rounds: false, weekPercent: 84.6 }),
        person('f4', 'Leo', 9, { percent: 79.3, prevPercent: 77.9, rounds: false, weekPercent: 77.9 }),
        person(me, 'Sam', 0, { ...bioNow, prevPercent: bioNow.percent == null ? null : round(bioNow.percent + 1.1) }),
      ],
    },
  ];
  seed.forEach((s) => s.entries.forEach((e) => { if (e.uid === me) e.updatedAt = data.syncedAt; }));
  const held = (days, keys) => Object.fromEntries(keys.map((k) => [`semester:${k}`, { since: now - days * 24 * HOUR }]));
  let memory = {
    name: 'Sam',
    boards: [
      { code: 'DEMA2345', kind: 'gpa', courseId: null, joined: true, standing: held(6, ['weighted', 'unweighted']) },
      { code: 'DEMB2345', kind: 'class', courseId: bio.id, joined: true, standing: held(2, ['percent']) },
    ],
  };
  return boardService({
    backend: memoryBackend(me, seed),
    saved: { read: () => memory, write: (v) => { memory = v; } },
    getData,
    getSettings,
  });
}
