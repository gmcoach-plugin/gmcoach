import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, compactPreviewTables, blockTransitionPrecheck, buildCycleGuidance, movementPattern, prescriptionLevers } from '../plugin/cycle-build.mjs';
import { checkPlanDraft } from '../plugin/cycle-session-templates.mjs';
import { createResearchBatchProjectionReader, MAX_CANONICAL_BATCH_SOURCES } from '../plugin/research-batch-projection.mjs';
import { findResearchInRetainedBatches } from '../plugin/research-navigation.mjs';

// 713: public synthetic regressions (catalog of tests/fixtures/build-cycle-704.json, no account data).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const omit = { warmupOmittedReason: 'prośba użytkownika', stretchingOmittedReason: 'prośba użytkownika' };
const pct = { percent1RM: 66, percentReason: 'kontynuacja poprzedniego planu' };
function input({ blocks, extra = [] } = {}) {
  return {
    startDate: '2026-12-21', totalWeeks: 6, goal: 'Hipertrofia', deload: { week: 6, setsFactor: 0.5, rir: 4 },
    templates: [{ templateId: 'GA', dayOffset: 0, title: 'Góra', ...omit, exercises: [
      { exercise: 'Incline Barbell Bench Press', entryId: 111, sets: 4, reps: 8, rir: 2, restSec: 150, ...pct },
      { exercise: 'Seated Barbell Row', entryId: 112, sets: 4, reps: 10, rir: 2, restSec: 120, ...pct },
      { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 113, sets: 3, reps: 12, rir: 1, restSec: 90, ...pct },
      ...extra
    ] }],
    blocks: blocks ?? [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [] }, { blockId: 'B3', weeks: [5, 6], changes: [] }]
  };
}
const fixOf = (fixes, code) => (fixes ?? []).filter(fix => fix.code === code);
const rowsOf = (tables, sessionId) => tables.find(row => row.sessionId === sessionId).rows;

test('713/1: a block that only raises Smart RM %1RM has no lever of the preview gate (precheck = same comparison)', () => {
  const blocks = [{ blockId: 'B1', weeks: [1, 2], changes: [] },
    { blockId: 'B2', weeks: [3, 4], changes: [111, 112, 113].map(exercise => ({ exercise, percent1RM: 70, percentReason: 'progresja' })) },
    { blockId: 'B3', weeks: [5, 6], changes: [111, 112, 113].map(exercise => ({ exercise, percent1RM: 70, percentReason: 'progresja' })) }];
  const compiled = compileBuildCycle(input({ blocks }), { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  const found = blockTransitionPrecheck(compiled.args);
  assert.deepEqual(found.map(row => [row.code, row.blockId, row.vs]), [['block_progression_none', 'B2', 'B1'], ['block_progression_none', 'B3', 'B2']]);
  assert.match(found[0].hint, /prog:B2/);
  assert.doesNotMatch(found[0].hint, /prepare_training_cycle_draft|draftId|blockProgressionOverrides/);
});

test('713/1b: accepted prog:B2/prog:B3 raise %1RM AND a counted lever (RIR, then reps within the preset, else +1 set)', () => {
  const compiled = compileBuildCycle({ ...input(), acceptSuggestions: ['prog:B2', 'prog:B3'] }, { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  assert.deepEqual(fixOf(compiled.autoFixes, 'suggestion_accepted').map(fix => [fix.suggestion, fix.changes]), [['prog:B2', 3], ['prog:B3', 3]]);
  assert.deepEqual(blockTransitionPrecheck(compiled.args), []);
  const tables = compactPreviewTables(compiled.args, { verbose: true });
  const bench = id => rowsOf(tables, id).find(row => row.includes('Incline Barbell Bench Press'));
  assert.match(bench('GA.B1'), /4×8\|RIR 2 66%1RM/);
  assert.match(bench('GA.B2'), /4×8\|RIR 1 70%1RM/);
  // 714: one lever per step — at RIR 1 %1RM stays and reps rise (was 4×9 at 73%).
  assert.match(bench('GA.B3'), /4×9\|RIR 1 70%1RM/);
  // the pulldown starts at RIR 1 and 12 reps (Gain Muscle maximum): +1 set, never 13 reps (would switch the preset)
  const pull = id => rowsOf(tables, id).find(row => row.includes('Lat Pulldown'));
  // 714: +1 set is the step's lever, %1RM stays (12 reps at RIR 1: 70% would be unrealistic, 13 > 11 to failure).
  assert.match(pull('GA.B2'), /4×12\|RIR 1 66%1RM/);
  // 715: B3 no longer flat — levers used up (RIR 1, 12 reps, extra set) → one %1RM level up with 2 reps fewer (70% ×10 RIR 1).
  assert.match(pull('GA.B3'), /4×10\|RIR 1 70%1RM/);
});

test('713/1c: lever helper = the gate rule; a preview error read through build_cycle names only build_cycle remedies', () => {
  const ex = (sets, reps, rir) => ({ actionLibraryId: 1, entryId: 1, section: 'main', loadType: 'smart-rm', sets: Array.from({ length: sets }, () => ({ unit: 'reps', reps, rirTarget: rir, restSeconds: 90, mode: 1 })) });
  assert.deepEqual([...prescriptionLevers(ex(4, 8, 2), ex(4, 8, 2))], []);
  assert.deepEqual([...prescriptionLevers(ex(4, 8, 2), ex(4, 8, 1))], ['rir']);
  assert.deepEqual([...prescriptionLevers(ex(4, 8, 2), ex(4, 9, 2))], ['reps']);
  assert.deepEqual([...prescriptionLevers(ex(4, 8, 2), ex(5, 8, 2))], ['sets', 'set-scheme']);
  const gate = 'Block transition requires comparable positive executable prescription changes (x). Uznawane dźwignie: reps. Jeśli dawka celowo się nie zmienia i użytkownik to zaakceptował, wywołaj ponownie speediance_prepare_training_cycle_draft z tym samym draftId i polem blockProgressionOverrides, np. {}';
  const out = buildCycleGuidance(gate);
  assert.doesNotMatch(out, /speediance_prepare_training_cycle_draft|draftId|blockProgressionOverrides/);
  assert.match(out, /^Block transition requires.*Uznawane dźwignie: reps\. W gm_coach_build_cycle: przyjmij prog:<blok>/);
  assert.equal(buildCycleGuidance('inny błąd'), 'inny błąd');
});

test('713/2: a canonical batch of the largest search size (16 queries × 5) is readable; one more source stays invalid', () => {
  assert.equal(MAX_CANONICAL_BATCH_SOURCES, 80);
  const source = i => ({ id: 'pubmed:' + (1000 + i), pmid: String(1000 + i), title: 'Title ' + i, year: 2024, publicationDate: null, journal: null, url: `https://pubmed.ncbi.nlm.nih.gov/${1000 + i}/`, abstract: 'Abstract text number ' + i + '.', hasAbstract: true, publicationTypes: [], matchedCategories: ['weekly_volume'] });
  const batch = { batchId: 'b46', expiresAt: Date.now() + 60_000, sources: Array.from({ length: 46 }, (_, i) => source(i)) };
  const read = createResearchBatchProjectionReader({ getBatch: id => id === batch.batchId ? batch : null });
  assert.equal(read({ batchId: 'b46', mode: 'abstract', sourceId: 'pubmed:1045' }).text, 'Abstract text number 45.');
  batch.sources = Array.from({ length: 80 }, (_, i) => source(i));
  assert.equal(read({ batchId: 'b46', mode: 'abstract', sourceId: 'pubmed:1079' }).ok, true);
  assert.equal(findResearchInRetainedBatches({ getBatch: () => batch, batchIds: ['b46'], topic: 'exercise', terms: 'number 79' }).results?.length ?? 1, 1);
  batch.sources = Array.from({ length: 81 }, (_, i) => source(i));
  assert.equal(read({ batchId: 'b46', mode: 'abstract', sourceId: 'pubmed:1000' }).error.code, 'INVALID_CANONICAL_BATCH');
  batch.sources = Array.from({ length: 46 }, (_, i) => source(i)); batch.sources[3] = { ...batch.sources[3], url: 'https://example.org/' };
  assert.equal(read({ batchId: 'b46', mode: 'abstract', sourceId: 'pubmed:1000' }).error.code, 'INVALID_CANONICAL_BATCH', 'record checks unchanged');
});

test('713/3: "Tricep Rope/Bar" names the attachment — the movement words decide the muscle', () => {
  const of = title => movementPattern(title).pattern;
  assert.equal(of('Kneeling Tricep Rope Hammer Curl'), 'biceps');
  assert.equal(of('Kneeling Tricep Rope Crunch'), 'core');
  assert.equal(of('Tricep Rope Face Pull'), 'rear_delt');
  assert.equal(of('Tricep Rope Pushdown'), 'triceps');
  assert.equal(of('Triceps Bar Push Down'), 'triceps');
  assert.equal(of('Tricep Rope Overhead Extension'), 'triceps', 'no movement word in the rest: the full name decides');
  assert.equal(of('Standing Barbell Triceps Push Down'), 'triceps');
  assert.equal(of('Standing Barbell Biceps Curl'), 'biceps');
});

test('713/4: tables carry the time_budget estimate per session and kg where known', () => {
  const kg = { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 114, loadType: 'customize-manual', rows: [{ reps: 10, rir: 2, weight: 30, weightUnit: 'kg', restSec: 60 }] };
  const raw = input();
  raw.templates[0].exercises.push(kg);
  const compiled = compileBuildCycle({ ...raw, acceptSuggestions: ['prog:B2', 'prog:B3'] }, { resolveExercise });
  const minutes = new Map(checkPlanDraft(compiled.args, { maxSessionMinutes: 1 }).issues.filter(issue => issue.code === 'time_budget').map(issue => [issue.sessionId, issue.estimatedWorkMinutes]));
  const previousMain = [{ templateId: 'GA', main: [{ actionLibraryId: compiled.args.sessionTemplates[0].plan.exercises.find(e => e.entryId === 111).actionLibraryId, load: '40 kg' }] }];
  const full = compactPreviewTables(compiled.args, { verbose: true, previousMain });
  for (const session of full) assert.equal(session.min, minutes.get(session.sessionId), session.sessionId);
  assert.match(rowsOf(full, 'GA.B1').find(row => row.includes('Incline Barbell Bench Press')), /\|=40kg$/); // 715: "=Xkg" = kg of the previous plan (shorter label)
  assert.ok(rowsOf(full, 'GA.B1').some(row => /Lat Pulldown.*\|30kg$/.test(row)), JSON.stringify(rowsOf(full, 'GA.B1')));
  const compact = compactPreviewTables(compiled.args);
  assert.ok(compact.every(session => Number.isSafeInteger(session.min)));
});
