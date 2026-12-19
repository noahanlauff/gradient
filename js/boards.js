// Leaderboards: what gets shared, how a change is tracked, and where it is kept.
//
// Only a display name and the numbers on a board ever leave the browser. Classes,
// assignments and what-if edits never do: every number here is worked out from the
// real grades, with the same GPA rules for everyone.
//
// A board:  { code, kind: 'gpa' | 'class', name, classTitle, owner, createdAt }
// An entry: { uid, name, updatedAt, ... }
//   gpa board:   weighted, unweighted, prevWeighted, prevUnweighted, count
//   class board: percent, prevPercent, rounds
// "prev" is the value before the last time the number moved, so value - prev is the
// green or red change shown on the board.

import { DEFAULT_SETTINGS, gradeOf, calibration, gpaOf, letterOf, detectLevel } from './engine.js';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // nothing that reads as 0/O or 1/I/L
const CODE_LENGTH = 8;
const MOVED = 0.004;

const round = (n, places = 2) => (n == null ? null : Math.round(n * 10 ** places) / 10 ** places);
const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : null);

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
  const entries = [];
  for (const course of data.courses) {
    if (st.excluded[course.id]) continue;
    const g = gradeOf(course, course.assignments, calibration(course));
    if (g.percent == null) continue;
    entries.push({ percent: g.percent, level: st.levels[course.id] || detectLevel(course.title), rounds: g.rounds });
  }
  const g = gpaOf(entries, st);
  // Kept to four places so a change of one grade step (say 1/6) shows as +0.17, not +0.16.
  return { weighted: round(g.weighted, 4), unweighted: round(g.unweighted, 4), count: g.count };
}

export function classSnapshot(course) {
  if (!course) return { percent: null, rounds: false };
  const g = gradeOf(course, course.assignments, calibration(course));
  return { percent: round(g.percent), rounds: !!g.rounds };
}

// Letter with its plus or minus, whatever the person's own GPA settings say.
export const boardLetter = (entry) => letterOf(entry.percent, DEFAULT_SETTINGS, !!entry.rounds);

const TRACKED = [['weighted', 'prevWeighted'], ['unweighted', 'prevUnweighted'], ['percent', 'prevPercent']];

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
  return { entry, dirty };
}

// Entries come from other people, so they are checked before anything is shown.
export function cleanEntry(raw, kind) {
  if (!raw || typeof raw !== 'object') return null;
  const uid = String(raw.uid ?? '').slice(0, 128);
  if (!uid) return null;
  const base = { uid, name: tidyName(raw.name) || 'Someone', updatedAt: num(raw.updatedAt, 0, 4e12) };
  if (kind === 'gpa') {
    return {
      ...base,
      weighted: num(raw.weighted, 0, 5),
      unweighted: num(raw.unweighted, 0, 4),
      prevWeighted: num(raw.prevWeighted, 0, 5),
      prevUnweighted: num(raw.prevUnweighted, 0, 4),
      count: num(raw.count, 0, 40),
    };
  }
  return { ...base, percent: num(raw.percent, 0, 200), prevPercent: num(raw.prevPercent, 0, 200), rounds: !!raw.rounds };
}

export function cleanBoard(raw) {
  if (!raw || typeof raw !== 'object' || !validCode(String(raw.code ?? ''))) return null;
  const kind = raw.kind === 'class' ? 'class' : 'gpa';
  return {
    code: raw.code,
    kind,
    name: tidyName(raw.name, 40) || (kind === 'gpa' ? 'GPA board' : 'Class board'),
    classTitle: kind === 'class' ? tidyName(raw.classTitle, 80) : '',
    owner: String(raw.owner ?? '').slice(0, 128),
    createdAt: num(raw.createdAt, 0, 4e12),
  };
}

// key is 'weighted', 'unweighted' or 'percent'. Highest first; equal numbers share a place.
export function ranked(entries, key) {
  const list = [...entries].sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1) || a.name.localeCompare(b.name));
  let place = 0;
  let last = null;
  return list.map((entry, i) => {
    if (entry[key] == null) return { entry, place: null };
    if (last == null || Math.abs(last - entry[key]) > MOVED) place = i + 1;
    last = entry[key];
    return { entry, place };
  });
}

export function changeOf(entry, key) {
  const was = entry[`prev${key[0].toUpperCase()}${key.slice(1)}`];
  if (was == null || entry[key] == null) return null;
  const d = entry[key] - was;
  return Math.abs(d) > MOVED ? d : null;
}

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
    if (!b) throw new Error('That board no longer exists.');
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
      if (need(code).banned.has(entry.uid)) throw new Error('You were removed from this board.');
      need(code).entries.set(entry.uid, { ...entry });
    },
    // Keeps someone from adding themselves back after being removed.
    async ban(code, who) { need(code).banned.add(who); },
    async remove(code, who) { if (boards.has(code)) boards.get(code).entries.delete(who); },
    async destroy(code) { boards.delete(code); },
  };
}

// saved: { read() -> { name, boards: [{ code, kind, courseId }] }, write(value) }
// It remembers, on this device only, which boards the person is on.
export function boardService({ backend, saved, getData, getSettings }) {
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
    return { ...base, ...classSnapshot(data.courses.find((c) => c.id === member.courseId)) };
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
    if (member) {
      const { entry, dirty } = nextEntry(before, fresh(member, uid));
      if (dirty) await backend.put(board.code, entry);
      entries = [...entries.filter((e) => e.uid !== uid), cleanEntry(entry, board.kind)];
    }
    return { board, entries, uid, member, owner: board.owner === uid };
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
      await refresh(board, member);
      saveMember(member);
      return board.code;
    },

    async join(code, courseId) {
      const board = cleanBoard(await backend.board(code));
      if (!board) throw new Error('No board has that code.');
      if (board.kind === 'class' && !getData().courses.some((c) => c.id === courseId)) throw new Error('Pick a class first.');
      const member = { code, kind: board.kind, courseId: board.kind === 'class' ? courseId : null };
      await refresh(board, member);
      saveMember(member);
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

const HOUR = 3600000;

export function demoService(getData, getSettings) {
  const data = getData();
  const now = Date.now();
  const gpa = gpaSnapshot(data, getSettings());
  const bio = data.courses.find((c) => /biology/i.test(c.title)) || data.courses[0];
  const bioNow = classSnapshot(bio);
  const person = (uid, name, hoursAgo, fields) => ({ uid, name, updatedAt: now - hoursAgo * HOUR, ...fields });
  const me = 'demo-me';
  const seed = [
    {
      board: { code: 'DEMA2345', kind: 'gpa', name: 'Lunch table', classTitle: '', owner: me, createdAt: now - 30 * 24 * HOUR },
      entries: [
        person('f1', 'Maya', 2, { weighted: 4.3333, unweighted: 3.8333, prevWeighted: 4.1667, prevUnweighted: 3.6667, count: 6 }),
        person('f2', 'Jordan', 26, { weighted: 4.1667, unweighted: 3.6667, prevWeighted: 4.3333, prevUnweighted: 3.8333, count: 6 }),
        person('f3', 'Priya', 5, { weighted: 3.8333, unweighted: 3.5, prevWeighted: null, prevUnweighted: null, count: 6 }),
        person('f4', 'Leo', 9, { weighted: 3.5, unweighted: 3.1667, prevWeighted: 3.3333, prevUnweighted: 3.0, count: 6 }),
        person('f5', 'Tessa', 74, { weighted: 3.0, unweighted: 3.0, prevWeighted: 3.1667, prevUnweighted: 3.1667, count: 6 }),
        person(me, 'Sam', 0, { ...gpa, prevWeighted: round(gpa.weighted - 1 / 6, 4), prevUnweighted: round(gpa.unweighted - 1 / 6, 4) }),
      ],
    },
    {
      board: { code: 'DEMB2345', kind: 'class', name: `${bio.title} crew`, classTitle: bio.title, owner: 'f1', createdAt: now - 12 * 24 * HOUR },
      entries: [
        person('f1', 'Maya', 2, { percent: 91.4, prevPercent: 90.2, rounds: false }),
        person('f2', 'Jordan', 26, { percent: 88.03, prevPercent: 89.1, rounds: false }),
        person('f3', 'Priya', 5, { percent: 84.6, prevPercent: null, rounds: false }),
        person('f4', 'Leo', 9, { percent: 79.3, prevPercent: 77.9, rounds: false }),
        person(me, 'Sam', 0, { ...bioNow, prevPercent: bioNow.percent == null ? null : round(bioNow.percent + 1.1) }),
      ],
    },
  ];
  seed.forEach((s) => s.entries.forEach((e) => { if (e.uid === me) e.updatedAt = data.syncedAt; }));
  let memory = { name: 'Sam', boards: [{ code: 'DEMA2345', kind: 'gpa', courseId: null, joined: true }, { code: 'DEMB2345', kind: 'class', courseId: bio.id, joined: true }] };
  return boardService({
    backend: memoryBackend(me, seed),
    saved: { read: () => memory, write: (v) => { memory = v; } },
    getData,
    getSettings,
  });
}
