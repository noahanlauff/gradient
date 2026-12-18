// Made-up grades for the demo. Dates are counted back from today so it always looks current.
// Nothing here comes from a real student.

const DAY = 86400000;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLASSES = [
  {
    title: 'AP Biology', section: 'Okafor p4', weighted: true, seed: 11, from: 0.93, to: 0.72, dip: 0.55,
    cats: [
      { title: 'Homework', weight: 10, max: [5, 10], names: ['Reading notes 4.1', 'Cell structure worksheet', 'Photosynthesis practice', 'Enzyme problem set', 'Reading notes 6.2', 'Mitosis diagram', 'Genetics practice', 'Punnett squares', 'DNA replication notes', 'Protein synthesis worksheet'] },
      { title: 'Quizzes', weight: 10, max: [15, 20], names: ['Quiz: Macromolecules', 'Quiz: Membranes', 'Quiz: Cellular respiration', 'Quiz: Cell cycle', 'Quiz: Heredity'] },
      { title: 'Labs', weight: 30, max: [25, 40], names: ['Lab: Diffusion and osmosis', 'Lab: Enzyme rates', 'Lab: Leaf pigments', 'Lab: Onion root tips'] },
      { title: 'Tests', weight: 50, max: [50, 60], names: ['Unit 1 Test', 'Unit 2 Test', 'Unit 3 Test', 'Unit 4 Test'] },
    ],
  },
  {
    title: 'AP US History', section: 'Ramirez p5', weighted: false, seed: 23, from: 0.86, to: 0.99, dip: 0.2,
    cats: [
      { title: 'All work', weight: null, max: [10, 10, 10, 20, 26, 50], names: ['Colonial regions chart', 'Reading questions ch. 3', 'DBQ practice: Revolution', 'Constitution worksheet', 'Unit 2 multiple choice', 'Federalist debate notes', 'Reading questions ch. 9', 'Jackson era short answer', 'Unit 4 LEQ', 'Reform movements activity', 'Manifest Destiny map', 'Unit 4 multiple choice', 'Civil War causes outline', 'Primary source analysis', 'Reconstruction timeline', 'Gilded Age cartoon analysis', 'Unit 6 short answer', 'Progressive Era one-pager'] },
    ],
  },
  {
    title: 'AP Calculus AB', section: 'Nguyen p1', weighted: true, seed: 37, from: 0.7, to: 0.98, dip: 0.1,
    cats: [
      { title: 'Assignments', weight: 15, max: [10, 12], names: ['Limits worksheet', 'Continuity practice', 'Derivative rules set', 'Chain rule practice', 'Implicit differentiation', 'Related rates set', 'Optimization problems', 'Mean value theorem'] },
      { title: 'Quick quizzes', weight: 15, max: [10, 15], names: ['Quick quiz: Limits', 'Quick quiz: Derivatives', 'Quick quiz: Chain rule', 'Quick quiz: Related rates'] },
      { title: 'Assessments', weight: 70, max: [48, 60], names: ['Unit 1 Assessment', 'Unit 2 Assessment', 'Midterm', 'Unit 4 Assessment'] },
    ],
  },
  {
    title: 'American Literature', section: 'Bennett p2', weighted: false, seed: 41, from: 0.9, to: 0.9, dip: 0.2,
    cats: [
      { title: 'Homework and classwork', weight: null, max: [7, 10], names: ['Annotations: The Crucible act 1', 'Note-taking organizer', 'Annotations: act 3', 'Vocabulary set 2', 'Poetry response sheet', 'Gatsby reading check ch. 1-3', 'Gatsby reading check ch. 4-6'] },
      { title: 'Writing', weight: null, max: [30, 50], names: ['Personal narrative', 'Rhetorical analysis paragraph', 'Gatsby argument essay'] },
      { title: 'Tests and quizzes', weight: null, max: [20, 25], names: ['Crucible test', 'Vocabulary quiz 1', 'Vocabulary quiz 2', 'Poetry terms quiz'] },
      { title: 'Projects', weight: null, max: [40, 50], names: ['Speech: This I Believe', 'Group podcast episode'] },
    ],
  },
  {
    title: 'French 3 Honors', section: 'Moreau p3', weighted: true, seed: 53, from: 0.95, to: 1.0, dip: 0.05,
    cats: [
      { title: 'Listening', weight: 20, max: [10, 18], names: ['Écoute: au marché', 'Écoute: les vacances', 'Écoute: interview', 'Écoute: la météo'] },
      { title: 'Reading', weight: 20, max: [10, 15], names: ['Lecture: Le Petit Prince 1', 'Lecture: article de journal', 'Lecture: Le Petit Prince 2', 'Lecture: poème'] },
      { title: 'Writing', weight: 20, max: [15, 20], names: ['Écrit: ma routine', 'Écrit: une lettre', 'Écrit: critique de film'] },
      { title: 'Speaking', weight: 20, max: [12, 25], names: ['Oral: présentation', 'Oral: dialogue au café', 'Oral: débat'] },
      { title: 'Homework', weight: 20, max: [2, 5], names: ['Devoirs: passé composé', 'Devoirs: imparfait', 'Devoirs: vocabulaire 3', 'Devoirs: pronoms', 'Devoirs: subjonctif 1', 'Devoirs: vocabulaire 4', 'Devoirs: subjonctif 2'] },
    ],
  },
  {
    title: 'Physics', section: 'Castillo p6', weighted: true, seed: 67, from: 0.97, to: 0.99, dip: 0.03,
    cats: [
      { title: 'Practice', weight: 20, max: [8, 10], names: ['Kinematics practice', 'Vectors worksheet', 'Projectile problems', 'Forces practice', 'Friction problems', 'Energy worksheet', 'Momentum practice'] },
      { title: 'Labs', weight: 30, max: [20, 30], names: ['Lab: Cart on a ramp', 'Lab: Projectile launcher', 'Lab: Atwood machine', 'Lab: Collisions'] },
      { title: 'Tests', weight: 50, max: [40, 50], names: ['Kinematics test', 'Forces test', 'Energy test'] },
    ],
  },
];

function buildClass(def, index, now) {
  const rand = rng(def.seed);
  const span = 108; // days of school so far
  const start = now - span * DAY;
  const categories = def.cats.map((c, i) => ({ id: `d${index}c${i}`, title: c.title, weight: c.weight, reported: null }));

  // Spread every assignment across the term, each category at its own pace.
  const planned = [];
  def.cats.forEach((c, ci) => {
    c.names.forEach((name, k) => {
      const at = (k + 0.35 + rand() * 0.5) / c.names.length;
      planned.push({ name, ci, at, max: c.max[Math.floor(rand() * c.max.length)] });
    });
  });
  planned.sort((a, b) => a.at - b.at);

  const assignments = planned.map((p, i) => {
    const skill = def.from + (def.to - def.from) * p.at;
    const roll = rand();
    const bad = roll < def.dip * 0.22;
    let score = skill + (rand() - 0.5) * 0.2 - (bad ? 0.22 + rand() * 0.15 : 0);
    score = Math.max(0.3, Math.min(1, score));
    const due = start + p.at * span * DAY;
    const gradedAt = Math.min(now - DAY * 0.2, due + (1 + rand() * 4) * DAY);
    const a = {
      id: `d${index}a${i}`,
      title: p.name,
      categoryId: categories[p.ci].id,
      earned: Math.round(score * p.max * 2) / 2,
      max: p.max,
      exception: 0,
      gradedAt,
      due,
      factor: 1,
      hidden: false,
      dropped: false,
    };
    if (p.at > 0.94) {
      // Not graded yet: something to plan around.
      a.earned = null;
      a.gradedAt = null;
      a.due = now + (2 + rand() * 9) * DAY;
    } else if (roll > 0.985 - def.dip * 0.05 && p.max <= 12) {
      a.earned = null;
      a.exception = 3; // missing
    }
    return a;
  });
  return { id: `demo-${index}`, title: def.title, section: def.section, period: 'Semester 1', weighted: def.weighted, reported: null, categories, assignments };
}

export function demoData(now = Date.now()) {
  return {
    v: 1,
    source: 'demo',
    host: null,
    syncedAt: now,
    student: { name: 'Sam' },
    courses: CLASSES.map((def, i) => buildClass(def, i, now)),
    other: [{ id: 'demo-o1', title: 'Counseling: Class of 2028' }, { id: 'demo-o2', title: 'Library Hub' }],
  };
}
