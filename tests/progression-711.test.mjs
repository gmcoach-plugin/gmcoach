import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, coachingQuality, progressionReview, groupPercentReasonIssues, fillSourceMetadata, precheckSharedEvidence, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { resolvePercent1RMSet } from '../plugin/program-payload.mjs';
import { createScalableCycleDispatch } from '../plugin/scalable-cycle-dispatch.mjs';
import { classifyGuardError, NON_OVERRIDABLE_GUARDS } from '../plugin/user-override.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';

// 711: public synthetic regressions (catalog of tests/fixtures/build-cycle-704.json, no account data).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const INCLINE = resolveExercise('Incline Barbell Bench Press').actionLibraryId;
function input({ percent, b2Changes = [], b2Text = 'Intensyfikacja: RIR 1.' } = {}) {
  return {
    startDate: '2026-12-21', totalWeeks: 5, goal: 'Hipertrofia', deload: { week: 5, setsFactor: 0.5, rir: 4 },
    templates: [{ templateId: 'GA', dayOffset: 0, title: 'Góra', warmupOmittedReason: 'prośba użytkownika', stretchingOmittedReason: 'prośba użytkownika', exercises: [
      { exercise: 'Incline Barbell Bench Press', entryId: 111, sets: 4, reps: 10, rir: 2, restSec: 150, ...(percent ? { percent1RM: percent, preset: 'Gain Muscle' } : {}) },
      { exercise: 'Seated Barbell Row', entryId: 112, sets: 4, reps: 10, rir: 2, restSec: 120 },
      { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 113, sets: 3, reps: 12, rir: 2, restSec: 90 }
    ] }],
    blocks: [{ blockId: 'B1', weeks: [1, 2], progression: 'Akumulacja.', changes: [] }, { blockId: 'B2', weeks: [3, 4], progression: b2Text, changes: [{ exercise: 112, restSec: 120 }, ...b2Changes] }]
  };
}
function preflight(plan) {
  return plan.exercises.map(exercise => {
    if (exercise.loadType !== 'smart-rm') return exercise;
    const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(plan.primaryGoal ?? '') ?? 'Gain Muscle';
    return { ...exercise, smartRmPresetName: presetName, smartRmPresetId: getReferenceClientRmPresetByName(presetName).id, sets: exercise.sets.map(set => ({ ...set, rmLevel: validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel })) };
  });
}
const flatOf = quality => quality.warnings.find(row => row.code === 'progression_flat');

test('711/1: flat main lifts are reported (also when the block text claims progress); prog:<block> adds the step, explicit doses stay', async () => {
  const compiled = compileBuildCycle(input(), { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  const quality = coachingQuality(compiled.args, { goal: 'Hipertrofia', inputBlocks: input().blocks });
  assert.deepEqual(flatOf(quality).blocks, ['B2']);
  assert.match(flatOf(quality).claimed[0], /^B2: .*RIR 1/);
  const result = await runBuildCycle(input(), { resolveExercise });
  // 745: B2 repeated B1 exactly, which the preview refuses, so the server sets its progress itself and says so instead of only proposing it
  assert.deepEqual((result.autoFixesNew ?? result.autoFixes).find(fix => fix.code === 'progress_set_by_server')?.blocks, ['B2']);
  assert.ok(!result.needsAttention?.suggestions.some(row => row.id === 'prog:B2'));
  assert.ok(buildCycleInputSchema.properties.acceptSuggestions.items.pattern && new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern).test('prog:B2'));
  // accepted: B2 RIR 1 for every loaded main exercise without its own dose change; the explicit B2 choice (113 rir 3) stays
  const accepted = compileBuildCycle({ ...input({ b2Changes: [{ exercise: 113, rir: 3 }] }), acceptSuggestions: ['prog:B2'] }, { resolveExercise });
  const b2 = accepted.args.blocks.find(row => row.blockId === 'B2').changes;
  assert.deepEqual(b2.filter(change => change.rir !== undefined).map(change => [change.exercise, change.rir]).sort(), [[111, 1], [112, 1], [113, 3]]);
  assert.ok(!flatOf(coachingQuality(accepted.args, { goal: 'Hipertrofia', inputBlocks: input().blocks })));
  // explicit %1RM progresses on the preset levels (+2–5 pp), with its own percentReason
  const pct = compileBuildCycle({ ...input({ percent: 66 }), acceptSuggestions: ['prog:B2'] }, { resolveExercise, previousMain: new Map([['GA', { name: 'Plan W5', main: [{ actionLibraryId: INCLINE, sets: 4, reps: 10, percent1RM: 66 }] }]]) });
  const change = pct.args.blocks.find(row => row.blockId === 'B2').changes.find(row => row.exercise === 111 && row.percent1RM);
  assert.deepEqual([change.percent1RM, /progresja/.test(change.percentReason)], [70, true]);
  // continuation: first block = last working dose of the previous plan without a stated reason → continuation_flat
  const review = progressionReview(compiled.args, { inputBlocks: input().blocks, previousMain: [{ templateId: 'GA', name: 'Plan W5', main: [{ actionLibraryId: INCLINE, sets: 4, reps: 10 }] }] });
  assert.equal(review.continuation.blockId, 'B1');
  const held = progressionReview(compiled.args, { inputBlocks: [{ blockId: 'B1', progression: 'Utrzymanie dawki z poprzedniego planu (adaptacja).' }], previousMain: [{ templateId: 'GA', main: [{ actionLibraryId: INCLINE, sets: 4, reps: 10 }] }] });
  assert.equal(held.continuation, null);
});

test('711/2: %1RM equal to the previous plan gets a continuation percentReason (accepted by the validator); the rest is one grouped issue', () => {
  const previousMain = new Map([['GA', { name: 'Plan W5', code: 'c1', main: [{ actionLibraryId: INCLINE, sets: 4, reps: 10, percent1RM: 66 }] }]]);
  const raw = input({ percent: 66 });
  raw.templates[0].exercises[1] = { ...raw.templates[0].exercises[1], percent1RM: 62, preset: 'Gain Muscle' };
  const compiled = compileBuildCycle(raw, { resolveExercise, previousMain });
  const incline = compiled.args.sessionTemplates[0].plan.exercises.find(e => e.entryId === 111);
  assert.ok(incline.sets.every(set => set.percentReason === 'kontynuacja dawki z poprzedniego planu Plan W5'));
  assert.doesNotThrow(() => resolvePercent1RMSet({ reps: 10, rirTarget: 2, percent1RM: 66, percentReason: incline.sets[0].percentReason, requireReason: true, presetName: 'Gain Muscle' }));
  assert.ok(compiled.autoFixes.some(fix => fix.code === 'percent_reason_filled' && fix.sets === 4));
  const missing = compiled.issues.filter(issue => issue.code === 'percent_reason_missing');
  assert.equal(missing.length, 4, 'row 112 at 62% is not a continuation');
  const grouped = groupPercentReasonIssues([{ code: 'x' }, ...missing]);
  assert.deepEqual(grouped.map(issue => issue.code), ['x', 'percent_reason_missing']);
  assert.equal(grouped[1].count, 4);
});

test('711/3: full tables from the draft (fullTables) and a readable ENOENT with a code for a cyclePreviewId passed as draftId', async () => {
  const map = new Map(); let n = 0;
  const draftStore = { save: async value => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(value)); return { cycleDraftRef: id, expiresAt: 'later' }; }, peek: async ref => structuredClone(map.get(ref)) };
  const first = await runBuildCycle(input(), { resolveExercise, draftStore });
  const tables = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, fullTables: true }, { resolveExercise, draftStore });
  assert.equal(tables.status, 'tables');
  assert.deepEqual(tables.previewTables.map(row => row.sessionId), ['GA.B1', 'GA.B2', 'GA.deload']);
  assert.ok(tables.previewTables.every(row => Array.isArray(row.rows)));
  const noop = async () => ({});
  const store = { pages: async () => { throw Object.assign(new Error("ENOENT: no such file or directory, lstat 'C:\\secret\\cycle-drafts\\x'"), { code: 'ENOENT' }); } };
  const dispatch = createScalableCycleDispatch({ storeFor: async () => store, identity: async () => ({ profile: 'p', fingerprint: 'f' }), validateInput: noop, validateHeader: noop, validatePart: noop, prepare: noop, review: noop, execute: noop });
  const error = await dispatch('speediance_read_training_cycle_pages', { draftId: 'a'.repeat(48), indexes: [0] }).then(() => null, e => e);
  assert.ok(error && !/secret|lstat|ENOENT/.test(error.message), error?.message);
  assert.equal(classifyGuardError(error), 'cycle_draft_not_found');
  assert.match(NON_OVERRIDABLE_GUARDS.cycle_draft_not_found, /fullTables/);
});

test('711/4: sources given by PMID get their metadata from fresh batches; the first result without batches promises the pre-fill', async () => {
  const batches = [{ batchId: '11111111-1111-4111-8111-111111111111', sources: [{ pmid: '123', title: 'T', year: 2020, url: 'https://pubmed.ncbi.nlm.nih.gov/123/', matchedCategories: ['exercise_dose'] }] }, { batchId: '22222222-2222-4222-8222-222222222222', sources: [{ pmid: '123', title: 'T', year: 2020, url: 'https://pubmed.ncbi.nlm.nih.gov/123/', matchedCategories: ['warmup'] }] }];
  const out = fillSourceMetadata([{ id: 'e1', researchSourceId: 'pubmed:123', coveredCategories: ['exercise_dose'], supports: 's' }], batches);
  assert.deepEqual([out.sources[0].title, out.sources[0].publicationDate, out.sources[0].url, out.sources[0].researchBatchIds], ['T', '2020', 'https://pubmed.ncbi.nlm.nih.gov/123/', ['11111111-1111-4111-8111-111111111111']]);
  assert.deepEqual(out.ids, ['e1']);
  const first = await runBuildCycle(input(), { resolveExercise, preflight });
  assert.ok(first.researchCalls?.length && /sourcePrefill/.test(first.sourcePrefillNext ?? ''), first.status);
});

test('711/5: every quote outside 5–25 words is reported at once before the gate', () => {
  const sources = [{ id: 'e1', researchSourceId: 'pubmed:1', researchBatchIds: ['11111111-1111-4111-8111-111111111111'], title: 'T', publicationDate: '2020', url: 'https://pubmed.ncbi.nlm.nih.gov/1/', coveredCategories: ['warmup'], supports: 's', finding: 'f', population: 'p', limitations: 'l' }];
  const decisions = [{ category: 'warmup', evidenceIds: ['e1'], supportingExcerpts: [{ evidenceId: 'e1', excerpt: 'four words only here' }] }, { category: 'exercise_dose', evidenceIds: ['e1'], supportingExcerpts: [{ evidenceId: 'e1', excerpt: 'too short' }, { evidenceId: 'e1', excerpt: 'this excerpt has enough words in it' }] }];
  const issues = precheckSharedEvidence(sources, { decisions }).filter(issue => issue.code === 'excerpt_length_invalid');
  assert.deepEqual(issues.map(issue => [issue.decisionIndex, issue.excerpt, issue.words]), [[0, 1, 4], [1, 1, 2]]);
  assert.match(issues[0].problem, /5–25 słów/);
});
