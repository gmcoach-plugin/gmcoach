import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, loadScienceLibrary, mergeBuildPatch, precheckSharedEvidence, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { getConfirmedExerciseName } from '../plugin/exercise-library.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';
import { expandCycleTemplatesCollect } from '../plugin/cycle-session-templates.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const fixture = JSON.parse(read('./fixtures/build-cycle-704.json'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const WARMUP_VARIANT = 428365809057793; // Cross Leg Dynamic Thoracic Rotation: variant ID != group ID 423504428269569
const MAIN_VARIANT = 424950134145025; // Seated Barbell Row: variant ID != group ID 3040

// Catalog shaped like currentExerciseCatalog: exercisesById keyed by GROUP id (entryId ?? id), Custom category partial.
const catalog = { exercises: fixture.catalog, catalogStatus: 'partial', incompleteCategories: [{ category: 'Custom', reason: 'empty_category_response' }],
  exercisesById: new Map(fixture.catalog.map(row => [row.entryId ?? row.id, row.title])), diagnosticRecordsById: new Map() };

function preflight(plan) {
  return plan.exercises.map(exercise => {
    if (exercise.loadType !== 'smart-rm') return exercise;
    const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(plan.primaryGoal ?? '') ?? 'Gain Muscle';
    return { ...exercise, smartRmPresetName: presetName, smartRmPresetId: getReferenceClientRmPresetByName(presetName).id, sets: exercise.sets.map(set => ({ ...set, rmLevel: validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel })) };
  });
}
// Preview stub with the real catalog-name confirmation used by validatePlanForProfile (getConfirmedExerciseName on exercise.id).
function catalogPreview() {
  const calls = [];
  const preview = async args => {
    calls.push(args);
    const { args: expanded, issues } = expandCycleTemplatesCollect(args);
    if (issues.length) throw new Error('[plan_input_invalid] ' + JSON.stringify(issues.slice(0, 3)));
    for (const session of expanded.sessions) for (const [index, exercise] of session.plan.exercises.entries()) {
      let name;
      try { name = getConfirmedExerciseName(catalog, exercise.id); } catch (error) { throw new Error(`[plan_input_invalid] Ćwiczenie ${index + 1}: ${error.message}`); }
      assert.equal(name, exercise.title, 'tytuł z katalogu');
      const record = fixture.catalog.find(row => row.id === exercise.id);
      assert.ok(record.actionLibraryVariants.some(variant => variant.id === exercise.actionLibraryId), 'wariant należy do grupy');
    }
    return { cyclePreviewId: 'a'.repeat(48), expiresAt: 'later' };
  };
  return { preview, calls };
}
function memoryStore() {
  const map = new Map(); let n = 0;
  return { save: async input => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(input)); return { cycleDraftRef: id, expiresAt: 'later' }; }, peek: async ref => structuredClone(map.get(ref)) };
}
function fill(skeleton) {
  const applied = [...new Set(skeleton.filter(row => row.status === 'applied').map(row => row.category))].sort();
  const sharedEvidence = [{ id: 'e1', researchSourceId: 'pubmed:900001', title: 'Synthetic', url: 'https://pubmed.ncbi.nlm.nih.gov/900001/', publicationDate: '2024', supports: 'all', coveredCategories: applied, finding: 'f', population: 'p', limitations: 'l' }];
  const sharedDecisionEvidence = skeleton.map(row => ({ category: row.category, status: row.status, targets: row.targets, ...(row.value === 'REVIEW' ? { value: 'Reviewed ' + row.category } : {}), reasoning: 'r' }));
  return { sharedEvidence, sharedDecisionEvidence };
}
function variantInput() {
  const input = structuredClone(fixture.input);
  input.templates[0].exercises[0].exercise = WARMUP_VARIANT;
  input.templates[0].exercises.find(row => row.exercise === 'Seated Barbell Row').exercise = MAIN_VARIANT;
  return input;
}

test('705/a: warmup + main given by variant ID; second call with cycleDraftRef only reaches preview with group IDs', async () => {
  const gate = catalogPreview();
  const deps = () => ({ resolveExercise: createCatalogResolver(fixture.catalog), library: loadScienceLibrary(), draftStore: store, preflight, preview: gate.preview });
  const store = memoryStore();
  const first = await runBuildCycle(variantInput(), deps());
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, deps());
  assert.equal(first.status, 'needs_science', JSON.stringify(first.issues ?? first.error)?.slice(0, 500));
  // Every compiling call gets a fresh resolver (handler loads the catalog for any non-prefetch call).
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, ...fill(full.scienceSkeleton.skeleton) }, deps());
  assert.equal(second.status, 'preview', second.error?.slice(0, 800));
  const warm = gate.calls[0].sessionTemplates[0].plan.exercises.find(row => row.actionLibraryId === WARMUP_VARIANT);
  assert.equal(warm.id, 423504428269569);
  assert.equal(warm.title, 'Cross Leg Dynamic Thoracic Rotation');
  const row = gate.calls[0].sessionTemplates[0].plan.exercises.find(item => item.actionLibraryId === MAIN_VARIANT);
  assert.deepEqual([row.id, row.title], [3040, 'Seated Barbell Row']);
});

test('705/b: no silent fallback — missing catalog → catalog_unavailable, unknown → exercise_unknown, never preview', async () => {
  const gate = catalogPreview();
  const store = memoryStore();
  const first = await runBuildCycle(variantInput(), { resolveExercise: createCatalogResolver(fixture.catalog), draftStore: store, preflight, preview: gate.preview });
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, { resolveExercise: createCatalogResolver(fixture.catalog), draftStore: store, preflight, preview: gate.preview });
  const noCatalog = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, ...fill(full.scienceSkeleton.skeleton) }, { draftStore: store, preflight, preview: gate.preview });
  assert.equal(noCatalog.status, 'needs_fixes');
  assert.ok(noCatalog.issueGroups.some(group => group.code === 'catalog_unavailable'));
  const unknownInput = variantInput();
  unknownInput.templates[0].exercises[0].exercise = 999999999999;
  const unknown = compileBuildCycle(unknownInput, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.ok(unknown.issues.some(issue => issue.code === 'exercise_unknown' && issue.query === 999999999999));
  const groupAsVariant = compileBuildCycle({ ...unknownInput, templates: [{ ...unknownInput.templates[0], exercises: [{ exercise: 423504428269569, section: 'warmup', durationSec: 30 }] }] }, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.ok(groupAsVariant.issues.some(issue => issue.code === 'exercise_unknown'), 'ID grupy nie jest ID wariantu');
  assert.equal(gate.calls.length, 0);
  assert.ok(!read('../plugin/cycle-build.mjs').includes('String(raw.exercise)'), 'brak fallbacku title=String(ID)');
  assert.match(server, /\/\/ 705: every compiling call[^\n]*\n\s+if \(buildArgs\.prefetch !== true\) \{/);
});

test('705/c: variant ID in a partial catalog is named as a variant, not masked by "Custom"', () => {
  assert.equal(getConfirmedExerciseName(catalog, 423504428269569), 'Cross Leg Dynamic Thoracic Rotation');
  assert.throws(() => getConfirmedExerciseName(catalog, WARMUP_VARIANT), error => /ID wariantu \(actionLibraryId\).*ID grupy 423504428269569/.test(error.message) && !/Custom/.test(error.message));
  assert.throws(() => getConfirmedExerciseName(catalog, 5), /katalog jest niekompletny \(Custom\)/, 'nieznane ID w częściowym katalogu nadal zablokowane');
});

test('705/d: every sharedEvidence problem at once, fresh-batch confirmation per category', () => {
  const good = { id: 'e1', researchSourceId: 'pubmed:1', researchBatchIds: ['0f8fad5b-d9cb-469f-a165-70867728950e'], supports: 's', coveredCategories: ['weekly_volume', 'rest_intervals'], title: 't', publicationDate: '2024', finding: 'f', population: 'p', limitations: 'l', url: 'https://pubmed.ncbi.nlm.nih.gov/1/' };
  assert.deepEqual(precheckSharedEvidence([good]), []);
  const issues = precheckSharedEvidence([{ ...good, id: 'evidence1', researchBatchIds: [], supports: '' }, { ...good, id: 'e2', researchSourceId: 'x' }], { decisions: [{ category: 'frequency', evidenceIds: ['e9'] }] });
  for (const field of ['id', 'researchBatchIds', 'supports']) assert.ok(issues.some(issue => issue.source === 1 && issue.field === field), field);
  assert.ok(issues.some(issue => issue.source === 2 && issue.field === 'researchSourceId'));
  assert.ok(issues.some(issue => issue.code === 'shared_decision_invalid'));
  const fresh = precheckSharedEvidence([good], { verifyCategory: (_source, category) => category === 'weekly_volume' });
  assert.deepEqual(fresh.map(issue => [issue.code, issue.category]), [['evidence_not_in_fresh_batch', 'rest_intervals']]);
});

test('705/e: compile-time rejection of unsupported fields, missing rationale and percentReason', async () => {
  const input = variantInput();
  input.recoveryContext = { status: 'declined' };
  input.maxSessionMinutes = 90;
  delete input.templates[1].rationale;
  const main = input.templates[0].exercises.find(row => row.exercise === MAIN_VARIANT);
  main.percent1RM = 60;
  const compiled = compileBuildCycle(input, { resolveExercise: createCatalogResolver(fixture.catalog) });
  const codes = compiled.issues.map(issue => issue.code);
  assert.ok(codes.includes('build_field_unsupported'));
  // 709: a missing session rationale is generated from the plan (autoFix), no longer a compile issue.
  assert.ok(!codes.includes('rationale_missing') && compiled.autoFixes.some(fix => fix.code === 'rationale_generated'));
  assert.ok(compiled.args.sessionTemplates[1].plan.rationale.length > 20);
  assert.ok(codes.includes('percent_reason_missing'), JSON.stringify(compiled.issues.filter(issue => /percent/.test(issue.code))));
  assert.equal(compiled.args.maxSessionMinutes, undefined, 'maxSessionMinutes nie trafia do podglądu');
  assert.equal(compiled.args.recoveryContext, undefined);
  main.percentReason = 'seria wprowadzająca';
  const fixed = compileBuildCycle(input, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.ok(!fixed.issues.some(issue => issue.code === 'percent_reason_missing'));
  assert.ok(!('recoveryContext' in buildCycleInputSchema.properties));
  assert.ok(buildCycleInputSchema.properties.templates.items.properties.exercises.items.properties.percentReason);
});

test('705/f: continuation results are compact (<8 KB) and template patches merge per templateId', async () => {
  const store = memoryStore();
  const deps = { resolveExercise: createCatalogResolver(fixture.catalog), library: loadScienceLibrary(), draftStore: store, preflight, preview: async () => { throw new Error('unused'); } };
  const first = await runBuildCycle(variantInput(), deps);
  const again = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, goal: fixture.input.goal }, deps);
  assert.equal(again.status, 'needs_science');
  assert.equal(again.scienceSkeleton.unchanged, true);
  assert.ok(bytes(again) < 8_000, 'size ' + bytes(again));
  const verbose = await runBuildCycle({ cycleDraftRef: again.cycleDraftRef, verbose: true }, deps);
  assert.ok(Array.isArray(verbose.scienceSkeleton.skeleton));
  const merged = mergeBuildPatch({ templates: [{ templateId: 'A', exercises: [{ exercise: 1 }], title: 'x' }] }, { templates: [{ templateId: 'A', rationale: 'r', title: null }] });
  assert.deepEqual(merged.templates, [{ templateId: 'A', exercises: [{ exercise: 1 }], rationale: 'r' }]);
  const patched = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, templates: [{ templateId: 'GA', rationale: 'Nowe uzasadnienie.' }] }, deps);
  assert.ok(!patched.issues?.some(issue => /warmup_missing|stretching_missing/.test(issue.code)), 'sama zmiana rationale nie kasuje ćwiczeń');
});

test.skip('705/g: files registered', () => {
  const files = read('../plugin/scripts/plugin-files.txt').split(/\r?\n/);
  for (const file of ['tests/speed-705.test.mjs', 'cycle-build.mjs']) { assert.ok(files.includes(file), file); assert.ok(existsSync(new URL('../plugin/' + file, import.meta.url)), file); }
});
