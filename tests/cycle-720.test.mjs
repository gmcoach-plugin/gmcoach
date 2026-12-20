import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogResolver, addMissingSections, compileBuildCycle, normalizeSharedSources, balanceSuggestions } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect, effectivePercent1RM } from '../plugin/cycle-session-templates.mjs';

// 720 (synthetic, no live data): the same plan in different input SHAPES — names that are ambiguous in the catalog, variant
// IDs, with and without a previous working program, with and without a profile ladder — gets the same continuation:
// sections and ramp-up sets from the previous plan, omitted RIR/rest/time inherited (or by role), never rir_missing or
// reps_or_durationSec_required, %1RM never lower between working blocks, day-specific catalog warm-ups without duplicates.
const rec = (id, title, kind, variants) => ({ id, title, kind, actionLibraryVariants: variants.map(v => ({ id: v, title })) });
const CATALOG = [
  rec(1, 'Incline Barbell Bench Press', 'strength', [101, 102]),
  rec(2, 'Seated Barbell Row', 'strength', [201, 202]),
  rec(3, 'Standing Dual-Handle Lateral Raise', 'strength', [301]),
  rec(4, 'Side Plank', 'bodyweight', [401]),
  rec(5, 'Barbell Squat', 'strength', [501, 502]),
  rec(6, 'Standing Leg Curl', 'strength', [601]),
  rec(7, 'Kneeling Dual-Handle Lat Pulldown', 'strength', [701]),
  rec(90, 'Dynamic Shoulder Circles', 'recovery', [901]),
  rec(91, 'Dynamic Standing Hip Circles', 'recovery', [911]),
  rec(92, 'Dynamic Hamstring Swing', 'recovery', [921]),
  rec(93, 'Thoracic Rotation', 'recovery', [931]),
  rec(94, 'Abdominal Muscles Stretch', 'recovery', [941]),
  rec(95, 'Abdominal Muscles Stretch', 'recovery', [951]),
  rec(96, 'Chest Stretch', 'recovery', [961]),
  rec(97, 'Hamstring Stretch', 'recovery', [971]),
  rec(98, 'Glutes Stretch', 'recovery', [981])
];
const set = (unit, value, rest, display = '') => ({ unit, rawWorkValue: String(value), restSeconds: rest, side: 0, displayLoad: display });
const ex = (actionLibraryId, name, count, s) => ({ actionLibraryId, name, sets: Array.from({ length: count }, (_, i) => ({ ...s, set: i + 1 })) });
const PREVIOUS = [
  { code: 'prevU', name: 'HYP W5 U', rank: 0, exercises: [ex(901, 'Dynamic Shoulder Circles', 1, set('seconds', 45, 10)), ex(101, 'Incline Barbell Bench Press', 2, set('reps', 8, 60, '20 kg')),
    ex(101, 'Incline Barbell Bench Press', 4, set('reps', 8, 150, 'Gain Muscle · 66% 1RM · 60 kg')), ex(201, 'Seated Barbell Row', 4, set('reps', 10, 120, 'Gain Muscle · 66% 1RM · 40 kg')),
    ex(301, 'Standing Dual-Handle Lateral Raise', 3, set('reps', 12, 75, 'Gain Muscle · 66% 1RM · 8 kg')), ex(401, 'Side Plank', 3, set('seconds', 45, 30)), ex(961, 'Chest Stretch', 1, set('seconds', 30, 1))] },
  { code: 'prevL', name: 'HYP W5 L', rank: 0, exercises: [ex(921, 'Dynamic Hamstring Swing', 1, set('seconds', 45, 10)), ex(501, 'Barbell Squat', 2, set('reps', 8, 60, '30 kg')),
    ex(501, 'Barbell Squat', 4, set('reps', 8, 150, 'Gain Muscle · 66% 1RM · 70 kg')), ex(601, 'Standing Leg Curl', 3, set('reps', 12, 90, 'Gain Muscle · 66% 1RM · 20 kg')), ex(971, 'Hamstring Stretch', 1, set('seconds', 30, 1))] }
];
const NAMES = { U: ['Incline Barbell Bench Press', 'Seated Barbell Row', 'Standing Dual-Handle Lateral Raise', 'Side Plank'], L: ['Barbell Squat', 'Standing Leg Curl', 'Side Plank'] };
const IDS = { 'Incline Barbell Bench Press': 101, 'Seated Barbell Row': 201, 'Standing Dual-Handle Lateral Raise': 301, 'Side Plank': 401, 'Barbell Squat': 501, 'Standing Leg Curl': 601 };
function input({ ids = false, accept = ['prog:B2', 'prog:B3'] } = {}) {
  const templates = Object.entries(NAMES).map(([templateId, list], i) => ({ templateId, dayOffset: i * 2, title: templateId, exercises: list.map(name => ({ exercise: ids ? IDS[name] : name, sets: name === 'Side Plank' ? 3 : 4, ...(/Bench|Squat/.test(name) ? { reps: 8 } : {}) })) }));
  return { startDate: '2027-01-04', totalWeeks: 6, goal: 'Hipertrofia', maxSessionMinutes: 90, deload: { week: 6, setsFactor: 0.5 }, templates,
    blocks: [{ blockId: 'B1', weeks: [1, 2] }, { blockId: 'B2', weeks: [3, 4] }, { blockId: 'B3', weeks: [5, 6] }], acceptSuggestions: accept };
}
async function build({ ids = false, previous = true, ladder = null, accept } = {}) {
  const resolveExercise = createCatalogResolver(structuredClone(CATALOG));
  const sectioned = await addMissingSections(input({ ids, accept }), { resolveExercise, loadPreviousPrograms: async () => ({ programs: previous ? structuredClone(PREVIOUS) : [] }) });
  const ctx = { resolveExercise, ...(ladder ? { timedLadder: ladder } : {}) };
  if (sectioned.sectionBaselines?.length) ctx.previousMain = new Map(sectioned.sectionBaselines.map(row => [row.templateId, row]));
  if (sectioned.previousIds?.size) ctx.previousIds = sectioned.previousIds;
  const compiled = compileBuildCycle(sectioned.input, ctx);
  const sessions = compiled.args ? expandCycleTemplatesCollect(compiled.args).args.sessions : [];
  return { sectioned, compiled, sessions };
}
const exOf = (sessions, sessionId, title, section = 'main') => sessions.find(s => s.sessionId === sessionId)?.plan.exercises.find(e => e.title === title && (e.section ?? 'main') === section);
const shapes = { 'names (ambiguous)': {}, 'variant IDs': { ids: true } };

for (const [name, shape] of Object.entries(shapes)) {
  test(`720 ${name}: previous plan → sections, ramp-up, rest, time; no rir/duration demanded`, async () => {
    const { sectioned, compiled } = await build(shape);
    const codes = compiled.issues.map(issue => issue.code + ':' + (issue.problem ?? ''));
    assert.ok(!codes.some(code => /^rir_missing|reps_or_durationSec_required/.test(code)), codes.join(','));
    assert.equal(compiled.issues.length, 0, JSON.stringify(compiled.issues.slice(0, 3)));
    assert.ok(sectioned.autoFixes.filter(fix => fix.code === 'sections_added').every(fix => /previous_plan/.test(fix.warmup) && /previous_plan/.test(fix.stretching)));
    assert.equal(sectioned.autoFixes.filter(fix => fix.code === 'ramp_up_from_previous_plan').length, 2);
    const t = Object.fromEntries(compiled.args.sessionTemplates.map(row => [row.templateId, row.plan.exercises]));
    const bench = t.U.find(e => e.title === 'Incline Barbell Bench Press' && e.section === 'main');
    assert.ok(bench.sets.every(s => s.restSeconds >= 150 && s.rirTarget === 2 && s.percent1RM === 66), JSON.stringify(bench.sets[0]));
    const ramp = t.U.find(e => e.title === 'Incline Barbell Bench Press' && e.section === 'warmup');
    assert.ok(ramp.sets.length >= 2 && ramp.sets.every((s, i) => s.weight < 60 && (i === 0 || s.weight > ramp.sets[i - 1].weight)), JSON.stringify(ramp.sets));
    assert.ok(t.U.indexOf(ramp) > t.U.findIndex(e => e.section === 'warmup' && e.title === 'Dynamic Shoulder Circles'), 'general warm-up before ramp-up');
    const plank = t.U.find(e => e.title === 'Side Plank');
    assert.equal(plank.sets[0].durationSeconds, 45);
    assert.equal(t.L.find(e => e.title === 'Standing Leg Curl').sets[0].restSeconds, 90);
    assert.ok(compiled.autoFixes.some(fix => fix.code === 'dose_filled' && fix.fromPrevious?.includes('restSec')));
  });
}

test('720 no previous programs: defaults by role (grouped), day-specific warm-ups, no duplicate stretch titles', async () => {
  const { sectioned, compiled } = await build({ ids: true, previous: false });
  assert.equal(compiled.issues.length, 0, JSON.stringify(compiled.issues.slice(0, 3)));
  const role = compiled.autoFixes.filter(fix => fix.code === 'dose_filled').flatMap(fix => fix.byRole ?? []);
  for (const field of ['rir', 'restSec', 'durationSec']) assert.ok(role.includes(field), field + ' ' + role.join(','));
  const t = Object.fromEntries(compiled.args.sessionTemplates.map(row => [row.templateId, row.plan.exercises]));
  assert.ok(t.U.find(e => e.title === 'Incline Barbell Bench Press').sets.every(s => s.rirTarget === 2 && s.restSeconds === 120 || s.restSeconds === 150));
  assert.ok(t.U.find(e => e.title === 'Standing Dual-Handle Lateral Raise').sets.every(s => s.rirTarget === 1 && s.restSeconds === 75));
  const titles = list => list.filter(e => e.section !== 'main').map(e => e.title);
  for (const list of Object.values(t)) assert.equal(new Set(titles(list)).size, titles(list).length, titles(list).join(','));
  assert.ok(titles(t.L).some(x => /hip|hamstring|glute/i.test(x)), titles(t.L).join(','));
  assert.ok(titles(t.U).some(x => /shoulder|thoracic|chest/i.test(x)), titles(t.U).join(','));
  assert.notDeepEqual(titles(t.U), titles(t.L));
  assert.ok(sectioned.autoFixes.every(fix => fix.code !== 'ramp_up_from_previous_plan'));
});

for (const previous of [true, false]) {
  test(`720 ${previous ? 'continuation' : 'new plan'}: %1RM of a loaded main exercise never lower than in the previous working block`, async () => {
    const { sessions } = await build({ ids: true, previous });
    assert.ok(sessions.length >= 6);
    let compared = 0;
    for (const t of ['U', 'L']) for (const title of ['Incline Barbell Bench Press', 'Seated Barbell Row', 'Barbell Squat', 'Standing Leg Curl', 'Standing Dual-Handle Lateral Raise']) {
      const pct = b => { const e = exOf(sessions, `${t}.${b}`, title); if (!e) return undefined; const s0 = e.sets[0]; return Number.isFinite(s0.percent1RM) ? s0.percent1RM : effectivePercent1RM(s0, e.smartRmPresetName ?? 'Gain Muscle')?.percent1RM; };
      const [p1, p2, p3] = ['B1', 'B2', 'B3'].map(pct);
      if (p1 === undefined) continue;
      if (Number.isFinite(p1) && Number.isFinite(p2)) { compared++; assert.ok(p2 >= p1, `${t} ${title} ${p1}→${p2}`); }
      if (Number.isFinite(p2) && Number.isFinite(p3)) assert.ok(p3 >= p2, `${t} ${title} ${p2}→${p3}`);
    }
    assert.ok(compared >= 4, 'compared ' + compared);
  });
}

test('720 profile ladder 30→40→45: core timed work follows the ladder even when it starts at the first rung', async () => {
  const ladder = Object.assign([30, 40, 45], { core: true });
  const { sessions } = await build({ previous: false, ladder });
  assert.deepEqual(['B1', 'B2', 'B3'].map(b => exOf(sessions, 'U.' + b, 'Side Plank').sets[0].durationSeconds), [30, 40, 45]);
});

test('720 sources: ids outside e1–e12 renumbered (references rewritten), non-confirming batch dropped, >12 → unused dropped', () => {
  const src = (id, pmid, batches, cats) => ({ id, researchSourceId: 'pubmed:' + pmid, researchBatchIds: batches, coveredCategories: cats });
  const batches = [{ batchId: 'A', sources: [{ pmid: '1', matchedCategories: ['warmup'] }, { pmid: '13', matchedCategories: ['set_resistance_mode'] }] }, { batchId: 'B', sources: [{ pmid: '1', matchedCategories: ['frequency'] }] }];
  const sources = [src('e1', 1, ['A', 'B'], ['warmup']), ...Array.from({ length: 10 }, (_, i) => src('e' + (i + 2), 100 + i, ['A'], ['x'])), src('e13', 13, ['A'], ['set_resistance_mode'])];
  const decisions = [{ category: 'set_resistance_mode', evidenceIds: ['e13'], supportingExcerpts: [{ evidenceId: 'e13', excerpt: 'x' }], sourceAssessments: [{ evidenceId: 'e13' }] }];
  const out = normalizeSharedSources(sources, decisions, batches);
  assert.deepEqual(out.sources[0].researchBatchIds, ['A']);
  const renamed = out.sources.at(-1).id;
  assert.match(renamed, /^e(?:[1-9]|1[0-2])$/);
  assert.equal(out.decisions[0].evidenceIds[0], renamed);
  assert.equal(out.decisions[0].sourceAssessments[0].evidenceId, renamed);
  assert.deepEqual(out.fixes.map(fix => fix.code), ['batch_id_dropped', 'evidence_ids_renumbered']);
  const many = normalizeSharedSources([...sources, src('e14', 14, ['A'], ['x'])], decisions, batches);
  assert.equal(many.sources.length, 12);
  assert.ok(many.sources.some(row => row.researchSourceId === 'pubmed:13'), 'cited source kept');
  assert.ok(many.fixes.some(fix => fix.code === 'sources_unused_dropped'));
});

test('720 pull_push_ratio (1,3–1,5) → +1-set proposals for pulling exercises', async () => {
  const { compiled } = await build({ ids: true });
  const out = balanceSuggestions(compiled.args, { warnings: [{ code: 'pull_push_ratio', push: 14, pull: 10 }] });
  assert.ok(out.length && out.every(row => row.code === 'pull_push_ratio' && /Row|Pulldown|Curl|Rear/.test(row.title)), JSON.stringify(out));
});
