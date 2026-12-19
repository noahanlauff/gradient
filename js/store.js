// What Gradient knows right now: the grades, the settings, and any what-if edits.
// Grades and settings are kept in this browser. What-if edits live in memory only,
// so a refresh always brings back the real numbers.

import { DEFAULT_SETTINGS, detectLevel, applyEdits, gradeOf, calibration, hasEdits, gpaOf, historyOf, isCounted } from './engine.js';
import { demoData } from './demo.js';

const KEYS = { data: 'gradient.data.v1', settings: 'gradient.settings.v1', mode: 'gradient.mode.v1' };

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch (e) {
    return null;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { /* private mode or full: carry on without saving */ }
};
const drop = (key) => {
  try {
    localStorage.removeItem(key);
  } catch (e) { /* nothing to do */ }
};

function loadSettings() {
  const s = read(KEYS.settings) || {};
  return { ...DEFAULT_SETTINGS, ...s, levels: { ...(s.levels || {}) }, excluded: { ...(s.excluded || {}) } };
}

export const state = { data: null, settings: loadSettings(), edits: {} };

export const saveSettings = () => write(KEYS.settings, state.settings);

// ---- Loading grades ------------------------------------------------------

const str = (v, max = 200) => String(v ?? '').slice(0, max);
const numOrNull = (v) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));

// Grades arrive from outside (the Schoology reader), so everything is checked and
// trimmed before the app uses it.
export function sanitize(d) {
  if (!d || d.v !== 1 || !Array.isArray(d.courses)) throw new Error('not Gradient data');
  return {
    v: 1,
    source: d.source === 'demo' ? 'demo' : 'schoology',
    host: d.host ? str(d.host, 80) : null,
    syncedAt: numOrNull(d.syncedAt) || Date.now(),
    student: { name: str(d.student && d.student.name, 60) },
    courses: d.courses.slice(0, 40).map((c) => ({
      id: str(c.id, 40),
      title: str(c.title),
      section: str(c.section),
      period: str(c.period, 60),
      weighted: !!c.weighted,
      reported: numOrNull(c.reported),
      categories: (Array.isArray(c.categories) ? c.categories : []).slice(0, 40).map((k) => ({
        id: str(k.id, 40),
        title: str(k.title),
        weight: numOrNull(k.weight),
        reported: numOrNull(k.reported),
      })),
      assignments: (Array.isArray(c.assignments) ? c.assignments : []).slice(0, 1000).map((a) => ({
        id: str(a.id, 40),
        title: str(a.title),
        categoryId: str(a.categoryId, 40),
        earned: numOrNull(a.earned),
        max: numOrNull(a.max),
        exception: [0, 1, 2, 3].includes(a.exception) ? a.exception : 0,
        gradedAt: numOrNull(a.gradedAt),
        due: numOrNull(a.due),
        factor: numOrNull(a.factor) ?? 1,
        hidden: !!a.hidden,
        dropped: !!a.dropped,
      })),
    })),
    other: (Array.isArray(d.other) ? d.other : []).slice(0, 40).map((o) => ({ id: str(o.id, 40), title: str(o.title) })),
  };
}

export async function decodeImport(packed) {
  const kind = packed.slice(0, 2);
  const b64 = packed.slice(2).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  let bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (kind === 'g.') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } else if (kind !== 'j.') {
    throw new Error('unknown format');
  }
  return sanitize(JSON.parse(new TextDecoder().decode(bytes)));
}

export function boot() {
  let mode = null;
  try {
    mode = localStorage.getItem(KEYS.mode);
  } catch (e) { /* storage blocked */ }
  if (mode === 'demo') {
    state.data = demoData();
    return;
  }
  try {
    const saved = read(KEYS.data);
    if (saved) state.data = sanitize(saved);
  } catch (e) {
    state.data = null;
  }
}

export function startDemo() {
  try {
    localStorage.setItem(KEYS.mode, 'demo');
  } catch (e) { /* fine */ }
  state.data = demoData();
  state.edits = {};
}

export function setRealData(data) {
  state.data = data;
  state.edits = {};
  write(KEYS.data, data);
  try {
    localStorage.setItem(KEYS.mode, 'real');
  } catch (e) { /* fine */ }
}

// The same grades were read again later: only the time of the sync moves on.
export function touch(syncedAt) {
  state.data.syncedAt = syncedAt;
  write(KEYS.data, state.data);
}

export const sameGrades = (a, b) => JSON.stringify([a.courses, a.other, a.student]) === JSON.stringify([b.courses, b.other, b.student]);

export function hasSavedReal() {
  return !!read(KEYS.data);
}

export function forget() {
  drop(KEYS.data);
  drop(KEYS.mode);
  state.data = null;
  state.edits = {};
}

// ---- Reading the current picture ------------------------------------------

const calCache = new WeakMap();
const historyCache = new WeakMap();

export const calOf = (course) => {
  if (!calCache.has(course)) calCache.set(course, calibration(course));
  return calCache.get(course);
};

export const realHistory = (course) => {
  if (!historyCache.has(course)) historyCache.set(course, historyOf(course, course.assignments, calOf(course)));
  return historyCache.get(course);
};

export const courseById = (id) => (state.data ? state.data.courses.find((c) => c.id === id) : null);

export const levelOf = (course) => state.settings.levels[course.id] || detectLevel(course.title);

export function view(course) {
  const cal = calOf(course);
  const edits = state.edits[course.id];
  const edited = hasEdits(edits);
  const real = gradeOf(course, course.assignments, cal);
  const list = edited ? applyEdits(course, edits) : course.assignments;
  const now = edited ? gradeOf(course, list, cal) : real;
  return { course, cal, edits, edited, real, now, list };
}

export function gradedCourses() {
  return state.data.courses.map((course) => ({ course, v: view(course) })).filter((x) => x.v.real.percent != null || x.v.now.percent != null);
}

export function gpaView() {
  const rows = gradedCourses().filter((x) => !state.settings.excluded[x.course.id]);
  const entries = (which) => rows.map((x) => ({ percent: x.v[which].percent, level: levelOf(x.course), rounds: x.v.real.rounds }));
  return {
    real: gpaOf(entries('real'), state.settings),
    now: gpaOf(entries('now'), state.settings),
    edited: rows.some((x) => x.v.edited),
    count: rows.length,
  };
}

export const anyEdits = () => Object.values(state.edits).some(hasEdits);

// ---- What-if edits ---------------------------------------------------------

const bucket = (courseId) => (state.edits[courseId] ||= { changed: {}, added: [] });
const prune = (courseId) => {
  if (state.edits[courseId] && !hasEdits(state.edits[courseId])) delete state.edits[courseId];
};

// field is 'earned' or 'max'; value is a number, or null for an empty box.
export function setField(courseId, id, field, value) {
  const course = courseById(courseId);
  const b = bucket(courseId);
  const added = b.added.find((a) => a.id === id);
  if (added) {
    added[field] = value;
    return;
  }
  const original = course.assignments.find((a) => a.id === id);
  if (!original) return prune(courseId);
  // A missing row shows an empty score box, so empty means "unchanged" for it.
  const before = field === 'earned' ? (original.exception === 3 ? null : original.earned) : original.max;
  const e = { ...(b.changed[id] || {}) };
  if (value === before) delete e[field];
  else e[field] = value;
  if (Object.keys(e).length) b.changed[id] = e;
  else delete b.changed[id];
  prune(courseId);
}

export function setCounted(courseId, id, on) {
  const course = courseById(courseId);
  const b = bucket(courseId);
  const added = b.added.find((a) => a.id === id);
  if (added) {
    added.excludedByUser = !on;
    return;
  }
  const original = course.assignments.find((a) => a.id === id);
  if (!original) return prune(courseId);
  const e = { ...(b.changed[id] || {}) };
  const scored = 'earned' in e;
  // With a what-if score typed in, the row counts unless switched off.
  const countedByDefault = scored ? e.earned != null : isCounted(original);
  if (on === countedByDefault) delete e.excluded;
  else e.excluded = !on;
  if (Object.keys(e).length) b.changed[id] = e;
  else delete b.changed[id];
  prune(courseId);
}

let counter = 0;
export function addAssignment(courseId, categoryId) {
  const id = `new-${Date.now().toString(36)}-${counter++}`;
  bucket(courseId).added.unshift({ id, title: '', categoryId, earned: null, max: null, gradedAt: Date.now() });
  return id;
}

export function updateAdded(courseId, id, patch) {
  const added = bucket(courseId).added.find((a) => a.id === id);
  if (added) Object.assign(added, patch);
}

export function removeAdded(courseId, id) {
  const b = state.edits[courseId];
  if (!b) return;
  b.added = b.added.filter((a) => a.id !== id);
  prune(courseId);
}

export function undoEdit(courseId, id) {
  const b = state.edits[courseId];
  if (!b) return;
  delete b.changed[id];
  prune(courseId);
}

export const resetCourse = (courseId) => {
  delete state.edits[courseId];
};
export const resetAll = () => {
  state.edits = {};
};
