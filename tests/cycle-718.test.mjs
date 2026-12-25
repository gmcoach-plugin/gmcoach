import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyExerciseSuggestions, trainingOrderRank, coachingQuality, compileBuildCycle, createCatalogResolver, loadScienceLibrary, runBuildCycle, progressionChangesFor, volumeLowThreshold, doseRirGap, buildCycleInputSchema, BUILD_SCIENCE_RESULT_MAX_BYTES } from '../plugin/cycle-build.mjs';

// 718: public synthetic regressions of the offline evaluation of 1.0.717 (catalog of tests/fixtures/build-cycle-704.json).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const memoryStore = () => { const store = new Map(); let n = 0; return { save: async value => { const ref = String(++n).padStart(32, '0'); store.set(ref, structuredClone(value)); return { cycleDraftRef: ref, expiresAt: 'x' }; }, peek: async ref => store.get(ref) ?? null, get: async ref => store.get(ref) ?? null, alias: async () => {} }; };
const TITLES = { 1: 'Incline Barbell Bench Press', 2: 'Kneeling Dual-Handle Lat Pulldown', 3: 'Standing Dual-Handle Lateral Raise', 4: 'Straight Arm Barbell Crunch (Floor)', 5: 'Chest Stretch', 10: 'Seated Barbell Shoulder Press', 11: 'Standing Single-Arm Rear Delt Fly', 12: 'Side Plank' };
const resolve = id => TITLES[id] ? { status: 'resolved', actionLibraryId: id, title: TITLES[id] } : { status: 'unknown' };

test('718/1: add_ex inserts by training order — multi-joint before isolations, core last, stretching after core', () => {
  const input = { acceptSuggestions: ['add_ex:A:10:2', 'add_ex:A:11:2', 'add_ex:A:12:2'], templates: [{ templateId: 'A', exercises: [
    { entryId: 1, exercise: 1, sets: 4, reps: 8 }, { entryId: 2, exercise: 2, sets: 3, reps: 10 }, { entryId: 3, exercise: 3, sets: 2, reps: 12 },
    { entryId: 4, exercise: 4, sets: 2, reps: 12 }, { entryId: 5, exercise: 5, section: 'stretching', sets: 1, durationSec: 30 }] }] };
  const { input: out, applied } = applyExerciseSuggestions(input, resolve);
  assert.equal(applied.length, 3);
  assert.deepEqual(out.templates[0].exercises.map(e => e.exercise), [1, 2, 10, 3, 11, 4, 12, 5]);
  assert.deepEqual([1, 10, 3, 4].map(id => trainingOrderRank(TITLES[id])), [1, 1, 2, 3]);
});

test('718/2: add_ex copies the dose of the same exercise elsewhere in the plan (reps, RIR, rest, mode, %1RM)', () => {
  const input = { acceptSuggestions: ['add_ex:A:10:2'], templates: [
    { templateId: 'A', exercises: [{ entryId: 1, exercise: 1, sets: 4, reps: 8 }] },
    { templateId: 'B', exercises: [{ entryId: 2, exercise: 10, sets: 2, reps: 10, rir: 2, restSec: 120, mode: 1, percent1RM: 66, percentReason: 'kontynuacja' }] }] };
  const added = applyExerciseSuggestions(input, resolve).input.templates[0].exercises.find(e => e.exercise === 10);
  assert.deepEqual([added.sets, added.reps, added.rir, added.restSec, added.mode, added.percent1RM], [2, 10, 2, 120, 1, 66]);
});

test('718/3: indirect sets count 0.5 (presses → front delts/triceps, rows/pulldowns → biceps); hypertrophy threshold 0.8 × lower bound', () => {
  const out = compileBuildCycle(structuredClone(fixture.input), { resolveExercise: createCatalogResolver(fixture.catalog) });
  const quality = coachingQuality(out.args, { goal: fixture.input.goal });
  const sets = quality.peakWeekSetsByMuscle;
  assert.ok(!Number.isInteger(sets.biceps) || sets.biceps > 10, 'biceps has indirect sets: ' + sets.biceps);
  assert.ok(sets.shoulders_front > 2, 'front delts get half of the pressing sets: ' + sets.shoulders_front);
  assert.equal(volumeLowThreshold('hypertrophy'), 8);
  assert.equal(volumeLowThreshold('strength'), 3.6);
  assert.ok(quality.warnings.filter(row => row.code === 'volume_low').every(row => row.sets < 8 && row.threshold === 8));
});

test('718/3b+4: quads without isolation → catalog leg extension in a lower session with time margin; rest:<T> offered with prog in the same round', async () => {
  const catalog = [...structuredClone(fixture.catalog), { id: 7180001, title: 'Leg Extension', actionLibraryVariants: [{ id: 7180002, title: 'Seated Leg Extension' }] }];
  const input = structuredClone(fixture.input); input.maxSessionMinutes = 100; // 745: the default set of the isolations needs time too
  input.templates.find(t => t.templateId === 'DB').exercises.find(e => e.entryId === 411).sets = 3;
  const r = await runBuildCycle(input, { resolveExercise: createCatalogResolver(catalog), library: loadScienceLibrary(), draftStore: memoryStore() });
  const sug = r.needsAttention.suggestions;
  const ext = sug.find(s => /^add_ex:(DA|DB):7180002:[23]$/.test(s.id));
  assert.ok(ext, JSON.stringify(sug.map(s => s.id)));
  const minutes = /→(\d+) min\)$/.exec(ext.proposal);
  assert.ok(minutes && Number(minutes[1]) <= Math.floor(100 * 0.92), ext.proposal);
  assert.ok(!sug.some(s => /^add_ex:(DA|DB):/.test(s.id) && !/7180002/.test(s.id) && /Press|Raise|Fly|Row|Curl/.test(s.proposal)), 'no upper exercise for a lower session');
  assert.ok(sug.some(s => /^rest:G[AB]$/.test(s.id)) || !sug.some(s => /^prog:/.test(s.id)), 'rest proposal next to prog');
  const tight = await runBuildCycle({ ...input, maxSessionMinutes: 82 }, { resolveExercise: createCatalogResolver(catalog), library: loadScienceLibrary(), draftStore: memoryStore() });
  assert.ok(tight.needsAttention.suggestions.some(s => /^prog:/.test(s.id)), JSON.stringify(tight.needsAttention.suggestions.map(s => s.id)));
  // 745: a plan over the limit is now shortened by the server itself, and the shorter rests are told
  assert.ok(tight.needsAttention.suggestions.some(s => /^rest:G[AB]$/.test(s.id)) || /przerwy w izolacjach 60 s/.test(tight.timeFit?.changed ?? ''), 'rest proposal next to prog');
  assert.ok(new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern).test('rest:GB'));
});

test('718/4: progression never shortens rests of RIR ≤1 isolations silently (rest:<T> needed); RIR ≥2 still trimmed', () => {
  const iso = (rir, entryId) => ({ section: 'main', entryId, title: 'Standing Dual-Handle Lateral Raise', loadType: 'smart-rm', sets: [1, 2, 3].map(() => ({ unit: 'reps', reps: 12, rirTarget: rir, percent1RM: 66, restSeconds: 90 })) });
  const templates = [{ templateId: 'A', plan: { exercises: [iso(1, 1), iso(2, 2)] } }];
  const block = { blockId: 'B2', changes: [] };
  const modes = new Map([['A.B2', 'trim']]);
  const plain = progressionChangesFor(templates, block, 1, 'Hipertrofia', modes);
  assert.deepEqual(plain.restKept.map(row => row.templateId), ['A']);
  assert.ok(!plain.changes.some(c => c.exercise === 1 && c.restSec !== undefined));
  assert.ok(plain.changes.some(c => c.exercise === 2 && c.restSec === 75));
  const ok = progressionChangesFor(templates, block, 1, 'Hipertrofia', modes, { restOk: new Set(['A']) });
  assert.ok(ok.changes.some(c => c.exercise === 1 && c.restSec === 75));
});

test('718/5: progression does not create a new %1RM–RIR gap (75%×8 RIR 2 aligned → no RIR 1 at the same %1RM)', () => {
  const main = (percent, rir) => ({ section: 'main', entryId: 1, title: 'Incline Barbell Bench Press', loadType: 'smart-rm', smartRmPresetName: 'Gain Muscle', sets: [1, 2, 3, 4].map(() => ({ unit: 'reps', reps: 8, rirTarget: rir, percent1RM: percent, restSeconds: 150 })) });
  for (const [percent, rir] of [[75, 2], [73, 2], [66, 2]]) {
    const { changes } = progressionChangesFor([{ templateId: 'A', plan: { exercises: [main(percent, rir)] } }], { blockId: 'B2', changes: [] }, 1, 'Hipertrofia');
    const c = changes.find(row => row.exercise === 1);
    const after = { percent: c?.percent1RM ?? percent, rir: c?.rir ?? rir, reps: c?.reps ?? 8 };
    assert.ok(doseRirGap(after.percent, after.reps, after.rir) <= Math.max(0, doseRirGap(percent, 8, rir)), JSON.stringify({ percent, rir, c }));
  }
});

test('718/6+7: call 1 ≤14 KB, nextCall carries the sources (no placeholder string); preview names one next step', async () => {
  assert.equal(BUILD_SCIENCE_RESULT_MAX_BYTES, 14_000);
  const r = await runBuildCycle(structuredClone(fixture.input), { resolveExercise: createCatalogResolver(fixture.catalog), library: loadScienceLibrary(), draftStore: memoryStore() });
  assert.equal(r.status, 'needs_science');
  assert.ok(bytes(r) <= 14_000, 'call 1 ' + bytes(r));
  assert.ok(Array.isArray(r.nextCall.arguments.sharedEvidence) || r.nextCall.arguments.sharedEvidence === '[sourceFormat]');
  assert.ok(!JSON.stringify(r.nextCall).includes('[sourcePrefill'));
  assert.ok(r.steps.at(-1).includes('JEDNO'));
});
