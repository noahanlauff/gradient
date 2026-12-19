// Gradient grade maths. Pure functions, no DOM, so they can be tested on their own.
//
// A course looks like:
//   { id, title, weighted, reported, categories: [{ id, title, weight, reported }],
//     assignments: [{ id, title, categoryId, earned, max, exception, gradedAt, due,
//                     factor, hidden, dropped }] }
// exception: 0 none, 1 excused, 2 incomplete, 3 missing (Schoology's numbering).
// "reported" is the number Schoology itself shows, used to calibrate ours.

export const DAY = 86400000;

export const DEFAULT_SETTINGS = {
  apBoost: 1,
  honorsBoost: 0.5,
  plusMinus: false,
  rounding: 'auto', // 'auto' follows each class, 'always', 'never'
  levels: {}, // courseId -> 'regular' | 'honors' | 'ap'
  excluded: {}, // courseId -> true when left out of the GPA
};

const round = (n, places = 6) => {
  const k = 10 ** places;
  return Math.round(n * k) / k;
};

export function detectLevel(title = '') {
  if (/\bAP\b|\bAdvanced Placement\b/.test(title)) return 'ap';
  if (/\bhonors?\b|\bhon\b/i.test(title)) return 'honors';
  if (/\(H\)|\sH(?=\s*(-|:|$))/.test(title)) return 'honors';
  return 'regular';
}

// ---- What-if edits -------------------------------------------------------
// edits: { changed: { [assignmentId]: { earned?, max?, excluded? } },
//          added: [{ id, title, categoryId, earned, max, gradedAt }] }

export function hasEdits(edits) {
  if (!edits) return false;
  return Object.keys(edits.changed || {}).length > 0 || (edits.added || []).length > 0;
}

export function applyEdits(course, edits) {
  const changed = (edits && edits.changed) || {};
  const list = course.assignments.map((a) => {
    const e = changed[a.id];
    if (!e) return a;
    const out = { ...a, edited: true };
    if ('earned' in e) {
      out.earned = e.earned;
      // Typing a score over a missing or excused row turns it into a normal grade.
      out.exception = 0;
      // A what-if score makes a hidden or dropped row count, unless switched off.
      out.hidden = false;
      out.dropped = false;
    }
    if ('max' in e) out.max = e.max;
    if ('excluded' in e) {
      out.excludedByUser = e.excluded;
      if (e.excluded === false) {
        out.hidden = false;
        out.dropped = false;
      }
    }
    return out;
  });
  for (const n of (edits && edits.added) || []) {
    list.push({ exception: 0, factor: 1, due: null, ...n, edited: true, added: true });
  }
  return list;
}

// ---- One course ----------------------------------------------------------

export function isCounted(a) {
  if (a.excludedByUser || a.hidden || a.dropped) return false;
  if (a.exception === 1) return false; // excused
  if (a.exception === 3) return a.max != null; // missing counts as zero
  return a.earned != null;
}

function sums(course, list) {
  const cats = new Map(course.categories.map((c) => [String(c.id), { earned: 0, max: 0, count: 0 }]));
  let earned = 0;
  let max = 0;
  let count = 0;
  for (const a of list) {
    if (!isCounted(a)) continue;
    const f = a.factor == null ? 1 : Number(a.factor);
    const e = (a.exception === 3 && a.earned == null ? 0 : Number(a.earned)) * f;
    const m = Number(a.max || 0) * f;
    const key = String(a.categoryId);
    if (!cats.has(key)) cats.set(key, { earned: 0, max: 0, count: 0 });
    const c = cats.get(key);
    c.earned += e;
    c.max += m;
    c.count += 1;
    earned += e;
    max += m;
    count += 1;
  }
  return { cats, earned, max, count };
}

const pct = (s) => (s && s.max > 0 ? (s.earned / s.max) * 100 : null);

function isWeighted(course) {
  return !!course.weighted && course.categories.some((c) => Number(c.weight) > 0);
}

// Raw result from our own arithmetic, before lining it up with Schoology's numbers.
function rawGrade(course, list) {
  const s = sums(course, list);
  const categories = course.categories.map((c) => {
    const k = s.cats.get(String(c.id));
    return { id: c.id, title: c.title, weight: c.weight ?? null, percent: pct(k), earned: k.earned, max: k.max, count: k.count };
  });
  return { s, categories };
}

function combine(course, categories) {
  if (isWeighted(course)) {
    let top = 0;
    let bottom = 0;
    for (const c of categories) {
      const w = Number(c.weight) || 0;
      if (w > 0 && c.percent != null) {
        top += w * c.percent;
        bottom += w;
      }
    }
    return bottom > 0 ? top / bottom : null;
  }
  let earned = 0;
  let max = 0;
  for (const c of categories) {
    max += c.max;
    earned += c.percent != null ? (c.percent / 100) * c.max : c.earned; // extra credit only
  }
  return max > 0 ? (earned / max) * 100 : null;
}

// Schoology sometimes counts things we cannot see (a hidden test, an assignment worth
// double). calibration() measures the gap on the real grades so what-if results move
// from Schoology's own number rather than from ours.
export function calibration(course) {
  const { categories } = rawGrade(course, course.assignments);
  const cat = {};
  const adjusted = categories.map((c) => {
    const rep = course.categories.find((x) => String(x.id) === String(c.id))?.reported;
    const off = rep != null && c.percent != null ? rep - c.percent : 0;
    cat[String(c.id)] = Math.abs(off) < 0.006 ? 0 : off;
    return { ...c, percent: c.percent == null ? null : c.percent + cat[String(c.id)] };
  });
  const computed = combine(course, adjusted);
  let courseOffset = 0;
  let rounds = false;
  if (course.reported != null && computed != null) {
    const gap = course.reported - computed;
    if (Math.abs(gap) > 0.5001) courseOffset = gap;
    else if (Number.isInteger(course.reported) && Math.abs(gap) > 0.004) rounds = true;
  }
  return { cat, course: courseOffset, rounds };
}

export function gradeOf(course, list = course.assignments, cal = calibration(course)) {
  const { s, categories } = rawGrade(course, list);
  const adjusted = categories.map((c) => ({
    ...c,
    percent: c.percent == null ? null : round(c.percent + (cal.cat[String(c.id)] || 0)),
  }));
  let percent = combine(course, adjusted);
  if (percent != null) percent = round(percent + cal.course);
  return { percent, categories: adjusted, earned: s.earned, max: s.max, count: s.count, weighted: isWeighted(course), rounds: cal.rounds };
}

// How much one assignment moves the course grade: the grade with it minus the grade without.
export function impactOf(course, list, id, cal = calibration(course)) {
  const target = list.find((a) => a.id === id);
  if (!target || !isCounted(target)) return null;
  const withIt = gradeOf(course, list, cal).percent;
  const without = gradeOf(course, list.filter((a) => a.id !== id), cal).percent;
  if (withIt == null || without == null) return null;
  return round(withIt - without, 4);
}

export function impacts(course, list, cal = calibration(course)) {
  const out = {};
  for (const a of list) out[a.id] = impactOf(course, list, a.id, cal);
  return out;
}

// ---- Grade over time -------------------------------------------------------
// Schoology keeps the date each grade was last entered, not a history, so this replays
// the assignments in that order. One point per day that had grading.

const startOfDay = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function historyOf(course, list = course.assignments, cal = calibration(course)) {
  const counted = list.filter(isCounted).map((a, i) => ({ a, i, t: a.gradedAt ?? a.due ?? null }));
  const known = counted.filter((x) => x.t != null).map((x) => x.t);
  const earliest = known.length ? Math.min(...known) : Date.now();
  for (const x of counted) if (x.t == null) x.t = earliest;
  counted.sort((x, y) => x.t - y.t || x.i - y.i);

  const points = [];
  const soFar = [];
  let previous = null;
  for (const x of counted) {
    soFar.push(x.a);
    const percent = gradeOf(course, soFar, cal).percent;
    if (percent == null) continue;
    const day = startOfDay(x.t);
    let point = points[points.length - 1];
    if (!point || point.t !== day) {
      point = { t: day, percent, items: [] };
      points.push(point);
    }
    point.percent = percent;
    point.items.push({
      id: x.a.id,
      title: x.a.title,
      earned: x.a.exception === 3 && x.a.earned == null ? 0 : x.a.earned,
      max: x.a.max,
      missing: x.a.exception === 3,
      edited: !!x.a.edited,
      delta: previous == null ? null : round(percent - previous, 4),
    });
    previous = percent;
  }
  return points;
}

// The most recent day of grading: how far the grade moved that day, and what moved it most.
export function latestChange(points) {
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const before = points[points.length - 2];
  const biggest = [...last.items].sort((a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0))[0];
  return { t: last.t, delta: round(last.percent - before.percent, 4), title: biggest ? biggest.title : '', count: last.items.length };
}

// The grade as it stood just before a moment in time. null if nothing was graded by then.
export function percentBefore(points, t) {
  let out = null;
  for (const p of points) {
    if (p.t >= t) break;
    out = p.percent;
  }
  return out;
}

// The big picture for the top of a class page, with no single assignment named.
export function summarize(points, windowDays = 21) {
  if (!points.length) return { kind: 'empty' };
  const last = points[points.length - 1];
  if (points.length === 1) return { kind: 'single', to: last.percent, toT: last.t };
  const cutoff = last.t - windowDays * DAY;
  // The grade as it stood at the start of the window: the last point on or before it.
  // A class younger than the window is compared with its first day instead.
  let baseIndex = 0;
  let olderThanWindow = false;
  for (let i = 0; i < points.length - 1; i++) {
    if (points[i].t <= cutoff) {
      baseIndex = i;
      olderThanWindow = true;
    }
  }
  const base = points[baseIndex];
  const fromT = olderThanWindow ? cutoff : base.t;
  const delta = round(last.percent - base.percent, 4);
  const days = Math.max(1, Math.round((last.t - fromT) / DAY));
  let graded = 0;
  for (const p of points.slice(baseIndex + 1)) graded += p.items.length;
  const kind = Math.abs(delta) < 0.25 ? 'flat' : delta > 0 ? 'up' : 'down';
  return { kind, delta, from: base.percent, to: last.percent, fromT, toT: last.t, days, graded };
}

export function spanWords(days) {
  if (days < 2) return 'day';
  if (days < 10) return `${days} days`;
  const weeks = Math.round(days / 7);
  if (weeks < 9) return weeks === 1 ? 'week' : `${weeks} weeks`;
  const months = Math.round(days / 30);
  return months === 1 ? 'month' : `${months} months`;
}

export function summaryText(s) {
  const one = (n) => (Math.round(Math.abs(n) * 10) / 10).toFixed(1);
  if (s.kind === 'empty') return 'Nothing has been graded in this class yet.';
  if (s.kind === 'single') return 'Only one day of grades so far, so there is no trend to show yet.';
  const over = `the last ${spanWords(s.days)}`;
  if (s.kind === 'flat') return `Your grade has held steady around ${one(s.to)}% over ${over}.`;
  if (s.kind === 'up') return `Your grade is up ${one(s.delta)}% over ${over}, from ${one(s.from)}% to ${one(s.to)}%.`;
  return `Your grade has dropped ${one(s.delta)}% over ${over}, from ${one(s.from)}% to ${one(s.to)}%.`;
}

// ---- Letters and GPA -------------------------------------------------------

const PLUS_MINUS = [
  [97, 'A+'], [93, 'A'], [90, 'A-'], [87, 'B+'], [83, 'B'], [80, 'B-'],
  [77, 'C+'], [73, 'C'], [70, 'C-'], [67, 'D+'], [63, 'D'], [60, 'D-'],
];

export function shouldRound(settings, classRounds) {
  if (settings.rounding === 'always') return true;
  if (settings.rounding === 'never') return false;
  return !!classRounds;
}

// The letter as a report card would print it, plus or minus included.
export function letterOf(percent, settings = DEFAULT_SETTINGS, classRounds = false) {
  if (percent == null) return null;
  const p = shouldRound(settings, classRounds) ? Math.round(percent) : round(percent, 3);
  for (const [min, letter] of PLUS_MINUS) if (p >= min) return letter;
  return 'F';
}

export function pointsOf(letter, settings = DEFAULT_SETTINGS) {
  if (!letter) return null;
  const base = { A: 4, B: 3, C: 2, D: 1, F: 0 }[letter[0]];
  if (!settings.plusMinus || base === 0) return base;
  if (letter === 'A+') return 4;
  if (letter.endsWith('+')) return round(base + 0.3, 2);
  if (letter.endsWith('-')) return round(base - 0.3, 2);
  return base;
}

// entries: [{ percent, level, rounds }]. The AP and Honors boost applies to C or better.
export function gpaOf(entries, settings = DEFAULT_SETTINGS) {
  let unweighted = 0;
  let weighted = 0;
  let count = 0;
  for (const e of entries) {
    if (e.percent == null) continue;
    const letter = letterOf(e.percent, settings, e.rounds);
    const points = pointsOf(letter, settings);
    const boost = e.level === 'ap' ? Number(settings.apBoost) : e.level === 'honors' ? Number(settings.honorsBoost) : 0;
    unweighted += points;
    weighted += points + ('ABC'.includes(letter[0]) ? boost : 0);
    count += 1;
  }
  if (!count) return { weighted: null, unweighted: null, count: 0 };
  return { weighted: round(weighted / count, 4), unweighted: round(unweighted / count, 4), count };
}
