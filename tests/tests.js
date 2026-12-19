import * as E from '../js/engine.js';
import * as B from '../js/boards.js';

const results = [];
const near = (a, b, tol = 0.006) => a != null && b != null && Math.abs(a - b) <= tol;
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: String(err.message || err) });
  }
}
function eq(actual, expected, label = '') {
  const same = typeof expected === 'number' ? near(actual, expected) : actual === expected;
  if (!same) throw new Error(`${label} expected ${expected}, got ${actual}`);
}

const D = E.DAY;
const T0 = new Date(2026, 8, 1).getTime();
const a = (id, categoryId, earned, max, day = 0, extra = {}) => ({
  id, title: id, categoryId, earned, max, exception: 0, factor: 1, gradedAt: T0 + day * D, due: null, ...extra,
});

const points = {
  id: 'p', title: 'History', weighted: false, reported: null,
  categories: [{ id: 'all', title: 'All work', weight: null, reported: null }],
  assignments: [a('a1', 'all', 8, 10, 0), a('a2', 'all', 15, 20, 3), a('a3', 'all', 45, 50, 9)],
};

const weighted = {
  id: 'w', title: 'AP Biology', weighted: true, reported: null,
  categories: [
    { id: 'hw', title: 'Homework', weight: 10, reported: null },
    { id: 'quiz', title: 'Quizzes', weight: 10, reported: null },
    { id: 'lab', title: 'Labs', weight: 30, reported: null },
    { id: 'test', title: 'Tests', weight: 50, reported: null },
  ],
  assignments: [
    a('h1', 'hw', 10, 10, 0), a('h2', 'hw', 5, 10, 2),
    a('q1', 'quiz', 8, 10, 4),
    a('t1', 'test', 60, 100, 10),
  ],
};

test('total points: earned over possible', () => {
  eq(E.gradeOf(points).percent, (68 / 80) * 100);
});

test('weighted: categories with no grades drop out of the weights', () => {
  // hw 75, quiz 80, test 60, labs empty. (10*75 + 10*80 + 50*60) / 70
  eq(E.gradeOf(weighted).percent, (750 + 800 + 3000) / 70);
});

test('missing counts as zero, excused does not count', () => {
  const c = { ...points, assignments: [...points.assignments, a('m', 'all', null, 10, 5, { exception: 3 }), a('x', 'all', null, 30, 6, { exception: 1 })] };
  eq(E.gradeOf(c).percent, (68 / 90) * 100);
});

test('ungraded, hidden and dropped rows do not count', () => {
  const c = { ...points, assignments: [...points.assignments, a('u', 'all', null, 10), a('h', 'all', 0, 50, 1, { hidden: true }), a('d', 'all', 1, 50, 1, { dropped: true })] };
  eq(E.gradeOf(c).percent, 85);
});

test('extra credit adds points without adding to the total', () => {
  const c = { ...points, assignments: [...points.assignments, a('ec', 'all', 4, null, 12)] };
  eq(E.gradeOf(c).percent, (72 / 80) * 100);
});

test('factor scales an assignment, factor 0 removes it', () => {
  const c = { ...points, assignments: [a('a1', 'all', 8, 10, 0), a('a2', 'all', 10, 20, 1, { factor: 2 }), a('a3', 'all', 0, 50, 2, { factor: 0 })] };
  eq(E.gradeOf(c).percent, (28 / 50) * 100);
});

test('calibration: real grade equals what Schoology reports', () => {
  const c = { ...weighted, categories: weighted.categories.map((k) => (k.id === 'test' ? { ...k, reported: 65 } : k)) };
  // tests reported 65 instead of our 60: (750 + 800 + 50*65) / 70
  eq(E.gradeOf(c).percent, (750 + 800 + 3250) / 70);
  eq(E.gradeOf(c).categories.find((k) => k.id === 'test').percent, 65);
});

test('calibration: a what-if moves from the reported number by our computed change', () => {
  const c = { ...weighted, categories: weighted.categories.map((k) => (k.id === 'test' ? { ...k, reported: 65 } : k)) };
  const list = E.applyEdits(c, { changed: { t1: { earned: 80 } } });
  eq(E.gradeOf(c, list).categories.find((k) => k.id === 'test').percent, 85);
});

test('calibration: single-category points class follows the reported percent', () => {
  const c = { ...points, reported: 86, categories: [{ ...points.categories[0], reported: 86.4 }] };
  const g = E.gradeOf(c);
  eq(g.percent, 86.4);
  eq(g.rounds, true);
});

test('calibration: no rounding flag when the reported grade is exact', () => {
  const c = { ...points, reported: 85, categories: [{ ...points.categories[0], reported: 85 }] };
  eq(E.gradeOf(c).rounds, false);
});

test('edits: change a score, change the points, add an assignment', () => {
  const edits = { changed: { a1: { earned: 10 }, a2: { max: 15 } }, added: [{ id: 'n1', title: 'Final', categoryId: 'all', earned: 90, max: 100, gradedAt: T0 + 20 * D }] };
  const list = E.applyEdits(points, edits);
  eq(E.gradeOf(points, list).percent, ((10 + 15 + 45 + 90) / (10 + 15 + 50 + 100)) * 100);
  eq(list.filter((x) => x.edited).length, 3);
  eq(points.assignments[0].earned, 8, 'original untouched');
});

test('edits: typing a score over a missing row makes it a normal grade', () => {
  const c = { ...points, assignments: [...points.assignments, a('m', 'all', null, 10, 5, { exception: 3 })] };
  const list = E.applyEdits(c, { changed: { m: { earned: 9 } } });
  eq(E.gradeOf(c, list).percent, (77 / 90) * 100);
});

test('edits: clearing a score or switching a row off removes it', () => {
  eq(E.gradeOf(points, E.applyEdits(points, { changed: { a3: { earned: null } } })).percent, (23 / 30) * 100);
  eq(E.gradeOf(points, E.applyEdits(points, { changed: { a3: { excluded: true } } })).percent, (23 / 30) * 100);
});

test('hasEdits', () => {
  eq(E.hasEdits(undefined), false);
  eq(E.hasEdits({ changed: {}, added: [] }), false);
  eq(E.hasEdits({ changed: { a: { earned: 1 } } }), true);
});

test('impact: grade with the assignment minus grade without', () => {
  eq(E.impactOf(points, points.assignments, 'a3'), 85 - (23 / 30) * 100);
  eq(E.impactOf(points, [...points.assignments, a('u', 'all', null, 10)], 'u'), null);
});

test('history: one point per day, in grading order, with each change', () => {
  const h = E.historyOf(points);
  eq(h.length, 3);
  eq(h[0].percent, 80);
  eq(h[1].percent, (23 / 30) * 100);
  eq(h[2].percent, 85);
  eq(h[0].items[0].delta, null);
  eq(h[2].items[0].delta, 85 - (23 / 30) * 100);
});

test('history: two grades on one day share a point', () => {
  const c = { ...points, assignments: [a('a1', 'all', 8, 10, 0), a('a2', 'all', 2, 10, 0), a('a3', 'all', 10, 10, 4)] };
  const h = E.historyOf(c);
  eq(h.length, 2);
  eq(h[0].items.length, 2);
  eq(h[0].percent, 50);
  eq(h[0].items[1].delta, -30);
});

test('summary: up, down, flat and too-early cases', () => {
  const mk = (...p) => p.map(([day, percent]) => ({ t: T0 + day * D, percent, items: [{ id: 'x', delta: 0 }] }));
  const up = E.summarize(mk([0, 70], [10, 71], [30, 73.1]));
  eq(up.kind, 'up');
  eq(up.delta, 3.1);
  eq(up.days, 21, 'window');
  // Day 18 is the last grade on or before the 21-day mark, so it is the starting point.
  eq(E.summarize(mk([0, 80], [18, 78], [40, 75])).kind, 'down');
  eq(E.summarize(mk([0, 80], [18, 78], [40, 75])).from, 78);
  // A class younger than the window is measured from its first day.
  eq(E.summarize(mk([0, 80], [5, 78], [12, 75])).days, 12, 'short history');
  eq(E.summarize(mk([0, 80], [5, 78], [12, 75])).from, 80);
  eq(E.summarize(mk([0, 80], [30, 80.1])).kind, 'flat');
  eq(E.summarize(mk([0, 80])).kind, 'single');
  eq(E.summarize([]).kind, 'empty');
});

test('summary text names no assignment and reads plainly', () => {
  const s = E.summarize([{ t: T0, percent: 70, items: [] }, { t: T0 + 21 * D, percent: 72.1, items: [{ id: 'x', delta: 2.1 }] }]);
  eq(E.summaryText(s), 'Your grade is up 2.1% over the last 3 weeks, from 70.0% to 72.1%.');
});

test('letters: plus and minus cutoffs, with and without rounding', () => {
  eq(E.letterOf(89.5), 'B+');
  eq(E.letterOf(89.5, E.DEFAULT_SETTINGS, true), 'A-');
  eq(E.letterOf(89.5, { ...E.DEFAULT_SETTINGS, rounding: 'never' }, true), 'B+');
  eq(E.letterOf(72.1), 'C-');
  eq(E.letterOf(59.99), 'F');
  eq(E.letterOf(null), null);
});

test('GPA: by default C-, C and C+ all count as 2.0', () => {
  for (const l of ['C-', 'C', 'C+']) eq(E.pointsOf(l), 2);
  const on = { ...E.DEFAULT_SETTINGS, plusMinus: true };
  eq(E.pointsOf('C-', on), 1.7);
  eq(E.pointsOf('B+', on), 3.3);
  eq(E.pointsOf('A+', on), 4);
});

test('GPA: AP +1 and Honors +0.5, only for C or better', () => {
  const g = E.gpaOf([
    { percent: 95, level: 'ap' }, // A: 4, weighted 5
    { percent: 85, level: 'honors' }, // B: 3, weighted 3.5
    { percent: 75, level: 'regular' }, // C: 2
    { percent: 65, level: 'ap' }, // D: 1, no boost
    { percent: null, level: 'ap' }, // no grade, ignored
  ]);
  eq(g.unweighted, 10 / 4);
  eq(g.weighted, 11.5 / 4);
  eq(g.count, 4);
  eq(E.gpaOf([]).weighted, null);
});

test('level detection from the class name', () => {
  eq(E.detectLevel('AP Biology - 3120'), 'ap');
  eq(E.detectLevel('Chemistry Honors - 3200'), 'honors');
  eq(E.detectLevel('Pre-Calculus H - 2400'), 'honors');
  eq(E.detectLevel('Amer Lit/Writ - 1130'), 'regular');
  eq(E.detectLevel('Team Soccer - 8625'), 'regular');
  eq(E.detectLevel('Apparel Design'), 'regular');
});

// ---- Leaderboards ----

const later = [];
function testAsync(name, fn) {
  later.push(fn().then(() => results.push({ name, ok: true }), (err) => results.push({ name, ok: false, error: String(err.message || err) })));
}

const boardData = () => ({
  syncedAt: T0,
  courses: [
    { id: 'c1', title: 'AP Biology', weighted: false, reported: null, categories: [{ id: 'all', title: 'All', weight: null, reported: null }], assignments: [a('x1', 'all', 92, 100)] },
    { id: 'c2', title: 'Chemistry Honors', weighted: false, reported: null, categories: [{ id: 'all', title: 'All', weight: null, reported: null }], assignments: [a('x2', 'all', 81, 100)] },
    { id: 'c3', title: 'Amer Lit/Writ', weighted: false, reported: null, categories: [{ id: 'all', title: 'All', weight: null, reported: null }], assignments: [a('x3', 'all', 78.4, 100)] },
  ],
});

test('board GPA uses the same rules for everyone', () => {
  const custom = { ...E.DEFAULT_SETTINGS, apBoost: 3, honorsBoost: 2, plusMinus: true, levels: {}, excluded: {} };
  const g = B.gpaSnapshot(boardData(), custom);
  eq(g.unweighted, 3); // A, B, C
  eq(g.weighted, 3.5); // 5 + 3.5 + 2
  eq(g.count, 3);
  eq(B.gpaSnapshot(boardData(), { ...custom, excluded: { c3: true } }).count, 2);
});

test('class board letter keeps its plus or minus', () => {
  const s = B.classSnapshot(boardData().courses[2]);
  eq(s.percent, 78.4);
  eq(B.boardLetter(s), 'C+');
  eq(B.boardLetter(B.classSnapshot(boardData().courses[0])), 'A-');
});

test('a change is remembered until the number moves again', () => {
  const first = B.nextEntry(null, { uid: 'u', name: 'Sam', updatedAt: 1, percent: 80 });
  eq(first.dirty, true);
  eq(first.entry.prevPercent, null);
  const same = B.nextEntry(first.entry, { uid: 'u', name: 'Sam', updatedAt: 1, percent: 80 });
  eq(same.dirty, false);
  const moved = B.nextEntry(first.entry, { uid: 'u', name: 'Sam', updatedAt: 2, percent: 82.5 });
  eq(moved.entry.prevPercent, 80);
  eq(B.changeOf(moved.entry, 'percent'), 2.5);
  const resynced = B.nextEntry(moved.entry, { uid: 'u', name: 'Sam', updatedAt: 3, percent: 82.5 });
  eq(resynced.entry.prevPercent, 80, 'kept');
  const down = B.nextEntry(resynced.entry, { uid: 'u', name: 'Sam', updatedAt: 4, percent: 79 });
  eq(B.changeOf(down.entry, 'percent'), -3.5);
});

test('ranking shares a place on ties and puts empty last', () => {
  const r = B.ranked([{ uid: 'a', name: 'A', weighted: 3.5 }, { uid: 'b', name: 'B', weighted: 4 }, { uid: 'c', name: 'C', weighted: 3.5 }, { uid: 'd', name: 'D', weighted: null }], 'weighted');
  eq(r.map((x) => x.entry.uid).join(''), 'bacd');
  eq(r.map((x) => String(x.place)).join(','), '1,2,2,null');
  eq(B.ordinal(1) + B.ordinal(2) + B.ordinal(3) + B.ordinal(11) + B.ordinal(22), '1st2nd3rd11th22nd');
});

test('entries from other people are cleaned', () => {
  const e = B.cleanEntry({ uid: 'x', name: '  <img src=x>  Bob\n', weighted: 99, unweighted: 3.2, prevWeighted: 'high', updatedAt: 5 }, 'gpa');
  eq(e.name, 'img src=x Bob');
  eq(e.weighted, null);
  eq(e.unweighted, 3.2);
  eq(e.prevWeighted, null);
  eq(B.cleanEntry({ name: 'no id' }, 'gpa'), null);
  eq(B.cleanBoard({ code: 'short', kind: 'gpa' }), null);
  eq(B.tidyCode('abcd-2345 '), 'ABCD2345');
  eq(B.validCode(B.makeCode()), true);
});

test('the latest grade update names the day and the biggest mover', () => {
  const hist = E.historyOf(points);
  const last = E.latestChange(hist);
  eq(last.t, hist[hist.length - 1].t);
  eq(last.delta, hist[2].percent - hist[1].percent);
  eq(last.title, 'a3');
  eq(last.count, 1);
  eq(E.latestChange(hist.slice(0, 1)), null);
  eq(E.percentBefore(hist, T0 + 5 * D), hist[1].percent);
  eq(E.percentBefore(hist, T0), null);
});

test('a week starts on Monday at midnight in California', () => {
  const w = B.weekOf(Date.UTC(2026, 11, 18, 20, 0, 0)); // Friday noon, Pacific
  eq(w.id, '2026-12-14');
  eq(w.start, Date.UTC(2026, 11, 14, 8, 0, 0));
  eq(B.weekOf(w.start).id, '2026-12-14');
  eq(B.weekOf(w.start - 1).id, '2026-12-07');
  // The Sunday the clocks go forward still belongs to the week that began on Monday the 2nd.
  const spring = B.weekOf(Date.UTC(2026, 2, 8, 20, 0, 0));
  eq(spring.id, '2026-03-02');
  eq(spring.start, Date.UTC(2026, 2, 2, 8, 0, 0));
});

test('the weekly score is the change since Monday', () => {
  const monday = B.weekOf(T0 + 20 * D).start;
  const course = (id, title, list) => ({ id, title, weighted: false, reported: null, categories: [{ id: 'all', title: 'All', weight: null, reported: null }], assignments: list });
  const at = (id, earned, t) => ({ id, title: id, categoryId: 'all', earned, max: 100, exception: 0, factor: 1, gradedAt: t, due: null });
  const data = {
    syncedAt: monday + 3 * D,
    courses: [
      course('k1', 'Chemistry', [at('p1', 80, monday - 5 * D), at('p2', 100, monday + D)]), // 80 -> 90
      course('k2', 'World History', [at('q1', 95, monday - 2 * D)]), // 95, untouched
      course('k3', 'Art', [at('r1', 70, monday + 2 * D)]), // new this week, nothing to compare with
    ],
  };
  const g = B.gpaSnapshot(data, E.DEFAULT_SETTINGS);
  eq(g.week, B.weekOf(monday).id);
  eq(g.unweighted, 10 / 3); // A, A, C
  eq(g.weekUnweighted, 3.5); // B and A on Monday
  eq(g.weekMove, 5); // (+10 and 0) / 2
  const c = B.classSnapshot(data.courses[0], data.syncedAt);
  eq(c.percent, 90);
  eq(c.weekPercent, 80);
  eq(B.weekChange({ ...c, week: g.week }, 'percent', g.week), 10);
  eq(B.weekChange({ ...c, week: g.week }, 'percent', '2026-01-05'), null, 'another week');
  eq(B.classSnapshot(data.courses[2], data.syncedAt).weekPercent, null);
});

test('the week board ranks by change, splits ties, and leaves out anyone not synced', () => {
  const wk = '2026-12-14';
  const e = (uid, now, was, move, week = wk) => ({ uid, name: uid, weighted: now, weekWeighted: was, weekMove: move, week });
  const r = B.rankedWeek([e('a', 4.0, 4.0, 0.2), e('b', 3.5, 3.3333, -1), e('c', 4.2, 4.2, 1.5), e('d', 3.0, 3.5, 0), e('z', 4.5, 3.0, 9, '2026-12-07')], 'weighted', wk);
  eq(r.map((x) => x.entry.uid).join(''), 'bcadz');
  eq(r.map((x) => String(x.place)).join(','), '1,2,3,4,null');
  eq(r[0].value, 1 / 6);
  eq(r[3].value, -0.5);
});

testAsync('two people on a GPA board and a class board', async () => {
  const shared = B.memoryBackend('ignored');
  let time = T0 + 30 * D;
  const person = (uid, data) => {
    let memory = null;
    return B.boardService({ backend: { ...shared, uid: async () => uid }, saved: { read: () => memory, write: (v) => { memory = v; } }, getData: () => data, getSettings: () => E.DEFAULT_SETTINGS, clock: () => time });
  };
  const mine = boardData();
  const theirs = boardData();
  theirs.courses[0].assignments = [a('y1', 'all', 99, 100)];
  theirs.courses[1].assignments = [a('y2', 'all', 95, 100)];
  const me = person('me', mine);
  const friend = person('friend', theirs);
  me.setName('Sam');
  friend.setName('Maya');

  const code = await me.create({ kind: 'gpa', name: 'Lunch table' });
  eq((await friend.find(code)).name, 'Lunch table');
  await friend.join(code);
  let res = await me.open(code);
  eq(res.entries.length, 2);
  eq(res.owner, true);
  eq(B.ranked(res.entries, 'weighted')[0].entry.name, 'Maya');

  // My place, and since when: it keeps its date until the place changes.
  const joined = time;
  eq(res.standing['semester:unweighted'].place, 2);
  eq(res.standing['semester:unweighted'].since, joined);
  time += 2 * D;
  res = await me.open(code);
  eq(res.standing['semester:unweighted'].since, joined, 'held');
  eq(me.mine().boards[0].standing['semester:unweighted'].place, 2);

  // My grade improves and I sync again: the board shows the new GPA and the change.
  mine.courses[2].assignments = [a('x3', 'all', 95, 100)];
  mine.syncedAt = T0 + D;
  await me.pushAll();
  res = await friend.open(code);
  const sam = res.entries.find((e) => e.name === 'Sam');
  eq(sam.unweighted, 3 + 2 / 3, 'new');
  eq(B.changeOf(sam, 'unweighted'), 2 / 3, 'change');
  eq(res.owner, false);
  res = await me.open(code);
  eq(res.standing['semester:unweighted'].place, 1, 'first now');
  eq(res.standing['semester:unweighted'].since, time, 'new place, new date');

  const classCode = await me.create({ kind: 'class', name: 'Bio', courseId: 'c1' });
  await friend.join(classCode, 'c1');
  res = await me.open(classCode);
  eq(res.board.classTitle, 'AP Biology');
  eq(B.ranked(res.entries, 'percent').map((r) => r.entry.percent).join(','), '99,92');

  await friend.leave(classCode);
  eq((await me.open(classCode)).entries.length, 1);

  // Removing someone sticks: they see they were removed, and cannot add themselves back.
  const third = person('third', boardData());
  third.setName('Leo');
  await third.join(code);
  eq((await me.open(code)).entries.length, 3);
  await me.kick(code, 'third');
  const gone = await third.open(code);
  eq(gone.removed, true);
  eq(third.mine().boards.length, 0);
  let refused = false;
  try { await third.join(code); } catch (e) { refused = true; }
  eq(refused, true);
  eq((await me.open(code)).entries.length, 2);

  await me.destroy(code);
  eq(await friend.open(code), null);
});

testAsync('the bookmark and the extension read Schoology with the same code', async () => {
  const part = async (path) => {
    const text = await (await fetch(path, { cache: 'no-store' })).text();
    const m = text.match(/\/\/ >>> reader[\s\S]*\/\/ <<< reader/);
    if (!m) throw new Error(`no reader found in ${path}`);
    return m[0];
  };
  const a = await part('../sync.js');
  const b = await part('../extension/reader.js');
  eq(a.length > 5000, true, 'has the reader');
  eq(a === b, true, 'copies match');
});

await Promise.all(later);
window.__results = results;
const failed = results.filter((r) => !r.ok);
document.getElementById('out').textContent =
  `${results.length - failed.length} of ${results.length} passed\n\n` +
  results.map((r) => `${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : '\n       ' + r.error}`).join('\n');
