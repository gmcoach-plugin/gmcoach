import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, compactPreviewTables, blockTransitionPrecheck, prescriptionLevers, rampUpEntries } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect } from '../plugin/cycle-session-templates.mjs';
import { projectPreparedCyclePlan, compareWeeklyPrescriptions, prescriptionProgressionLevers } from '../plugin/training-cycle-prescription.mjs';
import { resolvePercent1RMSet } from '../plugin/program-payload.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';

// 716: public synthetic regressions (catalog of tests/fixtures/build-cycle-704.json, no account data).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const omit = { warmupOmittedReason: 'prośba użytkownika', stretchingOmittedReason: 'prośba użytkownika' };
const pct = { percent1RM: 66, percentReason: 'kontynuacja poprzedniego planu' };
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

// The preview gate path: a normalized session plan → its frozen projection (prescriptionSummary) → compareWeeklyPrescriptions →
// prescriptionProgressionLevers (the same calls as the block-transition gate of speediance_preview_training_cycle).
function normalized(exercises) {
  return { exercises: exercises.map((e, i) => ({ id: 11 + i, entryId: e.entryId ?? 11 + i, actionLibraryId: e.actionLibraryId ?? 21 + i, loadType: 'smart-rm', smartRmPresetName: e.preset ?? 'Gain Muscle',
    smartRmPresetId: getReferenceClientRmPresetByName(e.preset ?? 'Gain Muscle').id, section: 'main',
    sets: e.sets.map(set => { const r = resolvePercent1RMSet({ reps: set.reps, rirTarget: set.rirTarget, percent1RM: set.percent1RM, percentReason: 'x', presetName: e.preset ?? 'Gain Muscle' }); return { unit: 'reps', reps: set.reps, rirTarget: set.rirTarget, mode: set.mode ?? 1, rest: set.restSeconds ?? 90, rmLevel: r.rmLevel, percent1RM: set.percent1RM, percentResolved: r }; }) })) };
}
function gateLevers(beforeExercises, afterExercises) {
  const rows = list => [{ date: 'd', occurrenceId: 'o', exercisePrescriptions: projectPreparedCyclePlan(normalized(list)).exercisePrescriptions }];
  return compareWeeklyPrescriptions(rows(beforeExercises), rows(afterExercises)).exercises.map(row => [...prescriptionProgressionLevers(row)].sort());
}
const one = (percent1RM, reps, rirTarget = 2, extra = {}) => ({ ...extra, sets: [1, 2, 3].map(() => ({ reps, rirTarget, percent1RM, mode: extra.mode })) });

test('716/1: gate — %1RM up with fewer, realistic reps (same preset/mode) is the load lever; unknown direction elsewhere', () => {
  assert.deepEqual(gateLevers([one(66, 10)], [one(70, 9)]), [['load']]);
  assert.deepEqual(gateLevers([one(66, 10)], [one(70, 10)]), [[]], '%1RM alone (same reps) is still no lever');
  assert.deepEqual(gateLevers([one(66, 10)], [one(73, 9)]), [[]], '9 reps + RIR 2 at 73% is above reps to failure (10)');
  // 745: both presets read their % from one table of the same 1RM, so Gain Muscle → Strength is known; the other presets stay unknown
  assert.deepEqual(gateLevers([one(66, 8)], [one(70, 7, 2, { preset: 'Strength' })]), [['load']], 'Gain Muscle → Strength: heavier, fewer reps');
  assert.deepEqual(gateLevers([one(66, 8)], [one(66, 7, 2, { preset: 'Strength' })]), [[]], 'the same % in another preset is no progress');
  assert.deepEqual(gateLevers([one(62, 14, 2, { preset: 'Stamina' })], [one(66, 12)]), [[]], 'another preset: direction unknown');
  assert.deepEqual(gateLevers([one(66, 10)], [one(70, 9, 2, { mode: 2 })]), [['mode']], 'another mode: only the mode lever');
  assert.deepEqual(gateLevers([one(70, 9)], [one(66, 10)]), [['reps']], 'a lower %1RM is never the load lever');
});

function input({ blocks, exercises } = {}) {
  return { startDate: '2026-12-21', totalWeeks: 6, goal: 'Hipertrofia', deload: { week: 6, setsFactor: 0.5, rir: 4 },
    templates: [{ templateId: 'GA', dayOffset: 0, title: 'Góra', ...omit, exercises: exercises ?? [
      { exercise: 'Incline Barbell Bench Press', entryId: 111, sets: 4, reps: 10, rir: 2, restSec: 150, ...pct },
      { exercise: 'Seated Barbell Row', entryId: 112, sets: 4, reps: 10, rir: 2, restSec: 120, ...pct },
      { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 113, sets: 3, reps: 12, rir: 1, restSec: 90, ...pct }] }],
    blocks: blocks ?? [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [] }, { blockId: 'B3', weeks: [5, 6], changes: [] }] };
}

test('716/1b: a block whose main lifts get ONLY the load lever passes the build_cycle precheck and the gate alike', () => {
  const load = (percent1RM, reps) => [111, 112].map(exercise => ({ exercise, percent1RM, reps, percentReason: 'progresja obciążenia' }));
  const blocks = [{ blockId: 'B1', weeks: [1, 2], changes: [] },
    { blockId: 'B2', weeks: [3, 4], changes: [...load(70, 9), { exercise: 113, percent1RM: 70, reps: 10, percentReason: 'progresja obciążenia' }] },
    { blockId: 'B3', weeks: [5, 6], changes: [...load(73, 8), { exercise: 113, percent1RM: 73, reps: 9, percentReason: 'progresja obciążenia' }] }];
  const compiled = compileBuildCycle(input({ blocks }), { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  assert.deepEqual(blockTransitionPrecheck(compiled.args), [], 'precheck: no block_progression_none');
  const { args, issues } = expandCycleTemplatesCollect(compiled.args);
  assert.deepEqual(issues, []);
  const main = id => args.sessions.find(s => s.sessionId === id).plan.exercises.filter(e => e.section === 'main');
  for (const [from, to] of [['GA.B1', 'GA.B2'], ['GA.B2', 'GA.B3']]) {
    const before = main(from), after = main(to);
    assert.deepEqual(after.map((e, i) => [...prescriptionLevers(before[i], e)]), [['load'], ['load'], ['load']], 'build_cycle helper ' + to);
    const asGate = list => list.map(e => ({ entryId: e.entryId, actionLibraryId: e.actionLibraryId, preset: e.smartRmPresetName, sets: e.sets.map(s => ({ ...s })) }));
    assert.deepEqual(gateLevers(asGate(before), asGate(after)), [['load'], ['load'], ['load']], 'preview gate ' + to);
  }
  // the old rule still holds: %1RM up with the same reps is not counted (713/1)
  const flat = compileBuildCycle(input({ blocks: [blocks[0], { ...blocks[1], changes: [111, 112, 113].map(exercise => ({ exercise, percent1RM: 70, percentReason: 'progresja' })) }, blocks[2]] }), { resolveExercise });
  assert.deepEqual(blockTransitionPrecheck(flat.args).map(row => row.blockId), ['B2']);
});

// 6 weeks × 4 sessions × 8 exercises (3 blocks + generated deload), prog:B2/prog:B3 accepted.
const L = (exercise, reps = 10) => ({ exercise, sets: 3, reps, rir: 2, restSec: 90 });
const S = (exercise, sec) => ({ exercise, sets: 3, durationSec: sec, restSec: 30 });
const T = (templateId, dayOffset, exercises) => ({ templateId, dayOffset, title: templateId, ...omit, exercises });
function bigPlan() {
  return { startDate: '2026-12-21', totalWeeks: 6, goal: 'Hipertrofia', maxSessionMinutes: 120, deload: { week: 6, setsFactor: 0.5, rir: 4 },
    templates: [
      T('GA', 0, [L('Incline Barbell Bench Press', 8), L('Seated Barbell Row'), L('Kneeling Dual-Handle Lat Pulldown'), L('Kneeling Dual-Handle Low-to-High Chest Fly', 12), L('Standing Dual-Handle Lateral Raise', 12), L('Standing Barbell Biceps Curl', 12), L('Standing Barbell Triceps Push Down', 12), S('Side Plank', 40)]),
      T('DA', 1, [L('Barbell Squat', 8), L('Barbell Romanian Deadlift'), L('Standing Leg Curl', 12), L('Dual-Handle Calf Raise', 12), L('Barbell Hip Thrust'), L('Belt Squat'), S('Bodyweight Bulgarian Split Squat', 45), S('Bodyweight Plank', 45)]),
      T('GB', 3, [L('Incline Dual-Handle Chest Press', 8), L('Floor Seated Dual-Handle Row'), L('Seated Barbell Shoulder Press', 8), L('Incline Dual-Handle Low-to-High Chest Fly', 12), L('Standing Single-Arm Rear Delt Fly', 12), L('Kneeling Tricep Rope Hammer Curl', 12), L('Kneeling Tricep Rope Crunch', 12), S('Plank with Hip Drop', 40)]),
      T('DB', 4, [L('Dual-Handle Romanian Deadlift'), L('Belt Squat', 8), L('Standing Barbell Calf Raise', 12), L('Standing Leg Curl', 12), L('Barbell Hip Thrust', 8), L('Alternating Oblique Crunch', 15), S('Side Plank', 45), S('Bodyweight Plank', 50)])],
    blocks: [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [] }, { blockId: 'B3', weeks: [5, 6], changes: [] }],
    acceptSuggestions: ['prog:B2', 'prog:B3'],
    // 739: this test measures lossless compaction of DOSE progression; default rotation (737) changes every row on purpose and is tested in fix-737 R1.
    exerciseRotation: { all: 'kept', reason: 'test tabel' } };
}
function deps() {
  const store = new Map(); let n = 0;
  const draftStore = { save: async value => { const ref = (++n).toString(16).padStart(32, '0'); store.set(ref, value); return { cycleDraftRef: ref, expiresAt: 'x' }; }, peek: async ref => store.get(ref) ?? null, get: async ref => store.get(ref) ?? null, alias: async () => {} };
  return { resolveExercise: createCatalogResolver(structuredClone(fixture.catalog)), draftStore, overrideAuthorizes: code => code === 'science_gate', preview: async () => ({ cyclePreviewId: 'p'.repeat(32), expiresAt: 'x' }) };
}

test('716/2: preview result of 6 wk × 4 sessions × 8 exercises fits under 14 KB (745: isolations change in every block) with every table and its min (lossless rows)', async () => {
  const result = await runBuildCycle(bigPlan(), deps());
  assert.equal(result.status, 'preview', JSON.stringify(result.issues?.slice(0, 3)));
  assert.ok(bytes(result) < 14_000, 'preview ' + bytes(result));
  assert.equal(result.truncated, undefined);
  assert.equal(result.previewTablesOmitted, undefined);
  assert.equal(result.previewTables.length, 16);
  assert.ok(result.previewTables.every(row => Number.isSafeInteger(row.min) && row.min > 0), 'every table has min');
  assert.ok(result.previewTables.every(row => Array.isArray(row.rows) || Array.isArray(row.changed)), 'rows are never dropped');
  assert.match(result.previewTablesNote, /bez kg = Smart RM/);
  assert.match(result.previewTablesNote, /puste lub brakujące końcowe pole = jak w vs/);
  // lossless: each compact changed row + its vs row gives exactly the full row (Smart RM marker aside)
  const compiled = compileBuildCycle(bigPlan(), { resolveExercise });
  const full = new Map(compactPreviewTables(compiled.args, { verbose: true }).map(row => [row.sessionId, row.rows.map(r => r.replace(/\|Smart RM$/, ''))]));
  for (const row of result.previewTables.filter(r => r.vs)) {
    const was = full.get(row.vs), now = full.get(row.sessionId);
    const rebuilt = row.changed.map(compact => { const parts = compact.split('|'); const base = was.find(r => r.split('|')[1] === parts[1] && r.split('|')[0] === parts[0]); if (!base) return compact; const b = base.split('|'); return b.map((v, i) => parts[i] === undefined || parts[i] === '' ? v : parts[i]).join('|'); });
    assert.deepEqual(rebuilt, now.filter((r, i) => r !== was[i]), row.sessionId);
  }
  // same-template fixes listed once (templateIds), counts unchanged
  const rationale = result.autoFixesNew.filter(fix => fix.code === 'rationale_generated');
  assert.equal(rationale.length, 1);
  assert.deepEqual(rationale[0].templateIds, ['GA', 'DA', 'GB', 'DB']);
  assert.equal(result.autoFixCounts.rationale_generated, 4);
});

test('716/3: ramp-up sets named by title and work sets given by actionLibraryId (or vice versa) are the same exercise', () => {
  const id = resolveExercise('Incline Barbell Bench Press').actionLibraryId;
  assert.ok(Number.isSafeInteger(id));
  const list = ramp => [
    { exercise: ramp, sets: 2, reps: 8, weight: 23, weightUnit: 'kg', loadType: 'customize-manual', restSec: 60 },
    { exercise: ramp === id ? 'Incline Barbell Bench Press' : id, sets: 4, reps: 8, rir: 2, restSec: 150, ...pct },
    { exercise: 'Seated Barbell Row', sets: 3, reps: 10, rir: 2, restSec: 120, ...pct }];
  for (const ramp of ['Incline Barbell Bench Press', id, 'incline barbell bench press']) {
    assert.deepEqual(rampUpEntries(list(ramp), resolveExercise), [0], String(ramp));
    const compiled = compileBuildCycle(input({ exercises: list(ramp) }), { resolveExercise });
    assert.deepEqual(compiled.issues.map(issue => issue.code), [], String(ramp));
    assert.equal(compiled.args.sessionTemplates[0].plan.exercises[0].section, 'warmup');
  }
  // without a resolver the literal rule of 715 stays; a different exercise is never a ramp-up
  assert.deepEqual(rampUpEntries(list(id)), []);
  assert.deepEqual(rampUpEntries([{ exercise: 'Seated Barbell Row', sets: 2, reps: 8, weight: 20 }, { exercise: id, sets: 3, reps: 8, rir: 2 }], resolveExercise), []);
});

test('716/2b: over the limit the tables are never dropped and keep min — autoFixes and quality texts shrink first', async () => {
  const plan = bigPlan();
  plan.templates.push({ ...structuredClone(plan.templates[0]), templateId: 'GC', dayOffset: 5 }, { ...structuredClone(plan.templates[1]), templateId: 'DC', dayOffset: 6 });
  const result = await runBuildCycle(plan, deps());
  assert.equal(result.status, 'preview', JSON.stringify(result.issues?.slice(0, 3)));
  assert.ok(bytes(result) < 12_000, 'preview ' + bytes(result));
  assert.equal(result.previewTablesOmitted, undefined);
  assert.equal(result.previewTables.length, 24);
  assert.ok(result.previewTables.every(row => Number.isSafeInteger(row.min) && row.min > 0), 'every table has min');
  assert.ok((result.coachingQuality?.warnings ?? []).every(row => typeof row === 'object' && typeof row.code === 'string'), 'warnings stay objects');
});
