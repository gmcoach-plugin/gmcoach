import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, loadScienceLibrary, precheckSharedEvidence, collectActionLibraryIds, researchCallsFor } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect, checkPlanDraft } from '../plugin/cycle-session-templates.mjs';
import { buildPubMedCategoryQuery } from '../plugin/training-research.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';
import * as override from '../plugin/user-override.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const fixture = JSON.parse(read('./fixtures/build-cycle-704.json'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const BENCH_PREV = 424958774411265, BENCH_OTHER = 389960067055617;

function preflight(plan) {
  return plan.exercises.map(exercise => {
    if (exercise.loadType !== 'smart-rm') return exercise;
    const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(plan.primaryGoal ?? '') ?? 'Gain Muscle';
    return { ...exercise, smartRmPresetName: presetName, smartRmPresetId: getReferenceClientRmPresetByName(presetName).id, sets: exercise.sets.map(set => ({ ...set, rmLevel: validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel })) };
  });
}
function memoryStore() {
  const map = new Map(); let n = 0;
  return { save: async input => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(input)); return { cycleDraftRef: id, expiresAt: 'later' }; }, peek: async ref => structuredClone(map.get(ref)) };
}
// Catalog where one title has two variants (as on the real account: several variants share a title).
function ambiguousCatalog() {
  const catalog = structuredClone(fixture.catalog);
  catalog.find(row => row.id === 235).actionLibraryVariants.push({ id: BENCH_OTHER, title: 'Incline Barbell Bench Press' });
  return catalog;
}
const deps = (extra = {}) => ({ resolveExercise: createCatalogResolver(fixture.catalog), library: loadScienceLibrary(), preflight, ...extra });

test('706/P0a: precheck reports the real gate reason (title_mismatch) with the expected PubMed metadata', () => {
  // Log 1.0.705: e2 = PMID 19204579 with a shortened title ("ACSM position stand…") → title_mismatch in EVERY category.
  const source = { id: 'e2', researchSourceId: 'pubmed:19204579', researchBatchIds: ['c21c913c-5669-420f-9613-f2e13f28f9f0'], coveredCategories: ['frequency', 'exercise_selection'],
    title: 'ACSM position stand. Progression models in resistance training for healthy adults.', url: 'https://pubmed.ncbi.nlm.nih.gov/19204579/', publicationDate: '2009', supports: 's', finding: 'f', population: 'p', limitations: 'l' };
  const expected = { title: 'American College of Sports Medicine position stand. Progression models in resistance training for healthy adults.', publicationDate: '2009', url: 'https://pubmed.ncbi.nlm.nih.gov/19204579/' };
  const verifyCategory = (row) => row.title === expected.title ? true : { valid: false, reasons: [{ batchId: row.researchBatchIds[0], reason: 'title_mismatch' }], expected };
  const issues = precheckSharedEvidence([source], { verifyCategory });
  assert.deepEqual(issues.map(issue => issue.category), ['frequency', 'exercise_selection'], 'every category, not only exercise:* ones');
  for (const issue of issues) { assert.deepEqual(issue.reasons, ['title_mismatch']); assert.deepEqual(issue.expected, expected); assert.match(issue.problem, /skopiuj title/); }
  assert.deepEqual(precheckSharedEvidence([{ ...source, title: expected.title }], { verifyCategory }), [], 'with the exact title the same source passes');
  // Boolean verifiers (old contract) still work; the gate itself is unchanged (no title auto-rewrite).
  assert.equal(precheckSharedEvidence([source], { verifyCategory: () => false })[0].code, 'evidence_not_in_fresh_batch');
  assert.match(server, /reasons\.push\(\{ batchId, reason: verdict\?\.reason \?\? 'unknown' \}\)/);
  assert.match(server, /trainingResearch\.getBatch\(row\.batchId\)/);
  assert.match(server, /title: source\.title, year: source\.publicationDate, url: source\.url, category \}, source\);\n            if \(verdict\?\.valid === true\) return true;/);
});

test('706/P0a: compact continuation lists unchanged issues (they were hidden in 1.0.705)', async () => {
  const store = memoryStore();
  const verifyCategory = () => ({ valid: false, reasons: [{ batchId: 'x', reason: 'title_mismatch' }], expected: { title: 'T', publicationDate: '2009', url: 'u' } });
  const precheckEvidence = (sources, decisions) => precheckSharedEvidence(sources, { decisions, verifyCategory });
  const input = structuredClone(fixture.input);
  input.sharedEvidence = [{ id: 'e1', researchSourceId: 'pubmed:19204579', researchBatchIds: ['c21c913c-5669-420f-9613-f2e13f28f9f0'], coveredCategories: ['frequency', 'intensity_load'], title: 'ACSM', url: 'https://pubmed.ncbi.nlm.nih.gov/19204579/', publicationDate: '2009', supports: 's', finding: 'f', population: 'p', limitations: 'l' }];
  const first = await runBuildCycle(input, deps({ draftStore: store, precheckEvidence }));
  assert.equal(first.status, 'needs_fixes');
  const patch = structuredClone(input.sharedEvidence); patch[0].coveredCategories.push('exercise_dose');
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, sharedEvidence: patch }, deps({ draftStore: store, precheckEvidence }));
  assert.equal(second.issueCount, 3);
  assert.deepEqual(second.issues.map(issue => issue.category), ['exercise_dose']);
  assert.deepEqual(second.issuesUnchangedBrief, ['evidence_not_in_fresh_batch:e1:frequency:title_mismatch', 'evidence_not_in_fresh_batch:e1:intensity_load:title_mismatch']);
  assert.ok(second.researchCalls?.length, 'failing categories come with ready search calls');
});

test('706/P0b: needs_science returns valid ready search calls for every applied category; library sources need a fresh batch', async () => {
  const d0 = deps({ draftStore: memoryStore() });
  const first = await runBuildCycle(structuredClone(fixture.input), d0);
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d0);
  assert.equal(first.status, 'needs_science');
  const applied = [...new Set(full.scienceSkeleton.skeleton.filter(row => row.status === 'applied').map(row => row.category))].sort();
  const queried = first.researchCalls.flatMap(call => call.arguments.queries.map(query => query.category)).sort();
  assert.deepEqual(queried, applied);
  for (const call of first.researchCalls) {
    assert.equal(call.tool, 'gm_coach_search_training_research');
    assert.ok(call.arguments.queries.length <= 16);
    for (const query of call.arguments.queries) assert.doesNotThrow(() => buildPubMedCategoryQuery(query.category, query.query), query.category);
  }
  assert.ok(full.scienceSkeleton.librarySources.every(source => source.usableAfterFreshBatch === true));
  assert.match(first.nextAction, /researchCalls/);
  assert.doesNotMatch(first.nextAction, /najpierw z librarySources/);
  assert.equal(researchCallsFor(Array.from({ length: 20 }, (_, i) => ['warmup', 'frequency', 'set_load', 'weekly_volume', 'exercise_dose'][i % 5])).length, 1);
});

test('706/P1: ambiguous title resolves to the previous-plan variant, or to the variant given by ID in the same input', () => {
  const resolveExercise = createCatalogResolver(ambiguousCatalog());
  const input = structuredClone(fixture.input);
  const plain = compileBuildCycle(input, { resolveExercise });
  assert.ok(plain.issues.some(issue => issue.code === 'exercise_ambiguous' && issue.query === 'Incline Barbell Bench Press'), 'no basis → still ambiguous');
  const previousPlan = { programs: [{ exercises: [{ name: 'Incline Barbell Bench Press', actionLibraryId: BENCH_PREV }] }], variantCandidates: [{ candidates: [{ actionLibraryId: BENCH_OTHER }] }] };
  const preferredActionIds = collectActionLibraryIds(previousPlan);
  assert.deepEqual([...preferredActionIds], [BENCH_PREV], 'variantCandidates are not a previous plan');
  const fromPlan = compileBuildCycle(input, { resolveExercise, preferredActionIds });
  assert.ok(!fromPlan.issues.some(issue => issue.code === 'exercise_ambiguous'));
  const bench = fromPlan.args.sessionTemplates[0].plan.exercises.filter(row => row.id === 235);
  assert.ok(bench.length && bench.every(row => row.actionLibraryId === BENCH_PREV));
  assert.ok(fromPlan.autoFixes.some(fix => fix.code === 'variant_from_previous_plan' && fix.actionLibraryId === BENCH_PREV));
  const sameInput = structuredClone(input);
  sameInput.templates[0].exercises.find(row => row.entryId === 111).exercise = BENCH_OTHER;
  const out = compileBuildCycle(sameInput, { resolveExercise });
  assert.ok(!out.issues.some(issue => issue.code === 'exercise_ambiguous'));
  assert.equal(out.args.sessionTemplates[0].plan.exercises.find(row => row.entryId === 103).actionLibraryId, BENCH_OTHER);
  assert.match(server, /buildCyclePreferredVariants\.set\(planInputs\.profile, \{ ids: collectActionLibraryIds\(planInputs\)/);
});

test('706/P1: reps in blocks.changes outside the preset get a fitting preset (+trainingGoal); a user-pinned preset is not overwritten', () => {
  const input = structuredClone(fixture.input);
  input.blocks.find(block => block.blockId === 'I1').changes.push({ templateId: 'GA', exercise: 113, reps: 6 });
  const out = compileBuildCycle(input, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.deepEqual(out.issues, []);
  const fix = out.autoFixes.find(row => row.code === 'preset_for_reps' && row.blockId === 'I1' && row.exercise === 113);
  assert.deepEqual([fix.from, fix.to], ['Gain Muscle', 'Strength']);
  const check = checkPlanDraft(out.args, { primaryGoal: input.goal });
  assert.ok(!check.issues.some(issue => issue.code === 'preset_rep_range'), JSON.stringify(check.issues.slice(0, 2)));
  const session = expandCycleTemplatesCollect(out.args).args.sessions.find(row => row.sessionId === 'GA.I1');
  const lat = session.plan.exercises.find(row => row.entryId === 113);
  assert.deepEqual([lat.smartRmPresetName, lat.trainingGoal], ['Strength', 'strength']);
  const other = expandCycleTemplatesCollect(out.args).args.sessions.find(row => row.sessionId === 'GA.A1').plan.exercises.find(row => row.entryId === 113);
  assert.equal(other.smartRmPresetName, undefined, 'other blocks keep the template preset');
  const pinned = structuredClone(input);
  pinned.templates[0].exercises.find(row => row.entryId === 113).preset = 'Gain Muscle';
  const kept = compileBuildCycle(pinned, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.ok(!kept.autoFixes.some(row => row.code === 'preset_for_reps' && row.blockId === 'I1' && row.exercise === 113), 'user absolute: pinned preset stays');
  assert.ok(checkPlanDraft(kept.args, { primaryGoal: input.goal }).issues.some(issue => issue.code === 'preset_rep_range' && issue.exercise === 113), 'conflict is reported instead');
});

test('706/P1: empty user deload block gets the default reduction; setsFactor in a change is expanded; explicit changes are kept', () => {
  const resolveExercise = createCatalogResolver(fixture.catalog);
  const input = structuredClone(fixture.input);
  input.blocks.push({ blockId: 'B4', weeks: [6], changes: [] });
  const filled = compileBuildCycle(input, { resolveExercise });
  const b4 = filled.args.blocks.find(block => block.blockId === 'B4');
  assert.ok(b4.changes.length > 0 && filled.autoFixes.some(fix => fix.code === 'deload_block_filled'));
  assert.ok(!filled.args.blocks.some(block => block.blockId === 'deload'));
  const factor = structuredClone(fixture.input);
  factor.blocks.push({ blockId: 'B4', weeks: [6], changes: [{ setsFactor: 0.5, rir: 4 }] });
  const expanded = compileBuildCycle(factor, { resolveExercise });
  assert.deepEqual(expanded.issues, []);
  const changes = expanded.args.blocks.find(block => block.blockId === 'B4').changes;
  // 745: isolations progressed before this deload, so their lower reps are added to it (first; the user's changes stay)
  const followed = change => change.reps !== undefined && change.sets === undefined && change.exercise !== undefined;
  assert.ok(changes.every(change => change.setsFactor === undefined && (followed(change) || Number.isSafeInteger(change.sets))));
  assert.equal(changes.find(change => change.templateId === 'GA' && change.exercise === 111).sets, 2);
  assert.equal(expandCycleTemplatesCollect(expanded.args).issues.length, 0);
  const explicit = structuredClone(fixture.input);
  explicit.blocks.push({ blockId: 'B4', weeks: [6], changes: [{ templateId: 'GA', exercise: 111, sets: 3 }] });
  assert.deepEqual(compileBuildCycle(explicit, { resolveExercise }).args.blocks.find(block => block.blockId === 'B4').changes.filter(change => !followed(change)), [{ templateId: 'GA', exercise: 111, sets: 3 }]);
});

test('706/P2: continuation results stay under 8 KB; skeleton/library only on change; verbose returns everything', async () => {
  const store = memoryStore();
  const first = await runBuildCycle(structuredClone(fixture.input), deps({ draftStore: store }));
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, deps({ draftStore: store }));
  assert.ok(full.scienceSkeleton.librarySources);
  const decisions = full.scienceSkeleton.skeleton.slice(0, 5).map(row => ({ category: row.category, status: row.status, targets: row.targets, reasoning: 'r' }));
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, sharedDecisionEvidence: decisions }, deps({ draftStore: store }));
  assert.equal(second.status, 'needs_science');
  assert.ok(bytes(second) < 8_000, 'size ' + bytes(second));
  assert.equal(second.scienceSkeleton.unchanged, true, 'provided flags do not resend the skeleton');
  const failing = await runBuildCycle({ cycleDraftRef: second.cycleDraftRef, templates: [{ templateId: 'GA', rationale: '' }] }, deps({ draftStore: store }));
  assert.ok(bytes(failing) < 8_000, 'needs_fixes size ' + bytes(failing));
  const verbose = await runBuildCycle({ cycleDraftRef: second.cycleDraftRef, verbose: true }, deps({ draftStore: store }));
  assert.ok(Array.isArray(verbose.scienceSkeleton.skeleton) && verbose.scienceSkeleton.librarySources);
});

test('706/override: user is sovereign only by explicit named codes; gross coaching quality yields to coaching_quality', async () => {
  assert.throws(() => override.parseUserOverride({ authorized: true, reason: 'pomiń', codes: ['*'] }), /niedozwolone/);
  assert.ok(override.USER_OVERRIDE_TOOLS.has('gm_coach_build_cycle'));
  assert.ok(Object.hasOwn(override.OVERRIDABLE_GUARDS, 'coaching_quality'));
  assert.ok(Object.hasOwn(override.NON_OVERRIDABLE_GUARDS, 'speediance_api_rejected'));
  const input = structuredClone(fixture.input);
  input.deload = { week: 6, generate: false };
  input.blocks.push({ blockId: 'B4', weeks: [6], changes: fixture.input.templates.map(t => ({ templateId: t.templateId, sets: 6 })) });
  const blocked = await runBuildCycle(input, deps({ draftStore: memoryStore() }));
  assert.equal(blocked.status, 'needs_fixes');
  assert.equal(blocked.coachingQuality.gross, true);
  // 707: the explicit non-reducing deload is also reported before the preview (deload_policy), not only in preview.
  assert.ok(blocked.issues.some(issue => issue.code === 'deload_policy'));
  const recorded = [];
  const parsed = override.parseUserOverride({ authorized: true, reason: 'Tak, chcę deload z tą samą objętością, pomiń tę blokadę.', codes: ['coaching_quality', 'deload_policy'] });
  const state = { override: parsed, overridden: [] };
  const allowed = await override.userOverrideContext.run(state, () => runBuildCycle(structuredClone(input), deps({ draftStore: memoryStore(), overrideAuthorizes: override.overrideAuthorizes, recordOverride: (code, message) => { recorded.push(code); override.recordOverride(code, message); } })));
  assert.equal(allowed.status, 'needs_science');
  assert.equal(allowed.coachingQuality.grossOverriddenByUser, true);
  assert.ok(allowed.coachingQuality.warnings.some(row => row.acceptedByUser === true));
  assert.deepEqual(recorded.sort(), ['coaching_quality', 'deload_policy']);
  assert.equal(state.overridden.find(row => row.code === 'coaching_quality')?.reason ?? state.overridden[0].reason, 'Tak, chcę deload z tą samą objętością, pomiń tę blokadę.');
  const other = override.parseUserOverride({ authorized: true, reason: 'pomiń budżet czasu', codes: ['time_budget'] });
  const still = await override.userOverrideContext.run({ override: other, overridden: [] }, () => runBuildCycle(structuredClone(input), deps({ draftStore: memoryStore(), overrideAuthorizes: override.overrideAuthorizes, recordOverride: override.recordOverride })));
  assert.equal(still.status, 'needs_fixes', 'an override for another code does not lift this block');
  assert.match(server, /overrideAuthorizes: typeof overrideAuthorizes === 'function' \? overrideAuthorizes : undefined/);
});

test('706/override: science_gate named by the user skips science in build_cycle and the cycle preview/review/execute', async () => {
  const preview = async () => ({ cyclePreviewId: 'b'.repeat(48), expiresAt: 'later' });
  const plain = await runBuildCycle(structuredClone(fixture.input), deps({ draftStore: memoryStore(), preview, overrideAuthorizes: override.overrideAuthorizes }));
  assert.equal(plain.status, 'needs_science', 'no override → science stays mandatory');
  const parsed = override.parseUserOverride({ authorized: true, reason: 'Pomiń bramkę naukową dla tego cyklu, wiem że nie będzie oceny badań.', codes: ['science_gate'] });
  const skipped = await override.userOverrideContext.run({ override: parsed, overridden: [] }, () => runBuildCycle(structuredClone(fixture.input), deps({ draftStore: memoryStore(), preview, overrideAuthorizes: override.overrideAuthorizes })));
  assert.equal(skipped.status, 'preview');
  assert.equal(skipped.scienceGateSkippedByUser, true);
  assert.equal(skipped.scientificApproval, false);
  assert.equal(skipped.researchCalls, undefined);
  const other = override.parseUserOverride({ authorized: true, reason: 'pomiń czas', codes: ['time_budget'] });
  const notSkipped = await override.userOverrideContext.run({ override: other, overridden: [] }, () => runBuildCycle(structuredClone(fixture.input), deps({ draftStore: memoryStore(), preview, overrideAuthorizes: override.overrideAuthorizes })));
  assert.equal(notSkipped.status, 'needs_science');
  // Cycle preview: every session declines science like a single plan; draft and results disclose the skip.
  assert.match(server, /function declineCycleScienceByUserOverride\(cycleArgs\) {\n  if \(typeof overrideAuthorizes !== 'function' \|\| !overrideAuthorizes\('science_gate'\)/);
  assert.match(server, /cycleArgs !== \(cycleArgs = declineCycleScienceByUserOverride\(cycleArgs\)\)/);
  assert.match(server, /plan: \{ \.\.\.plan, scienceGate: 'user_declined', evidence: \[\], decisionEvidence: \[\] \}/);
  assert.match(server, /scienceGateSkippedByUser: true, researchReviewStatus: 'not_reviewed_user_requested'/);
  // Review accepts no sources only for such a draft; execute skips coverage only when both draft and review declined.
  assert.match(server, /normalizeTrainingEvidence\(reviewInput\.rationale, scienceDeclinedByUser \? \[\] : reviewInput\.evidence, \{ allowEmpty: scienceDeclinedByUser \}\)/);
  assert.match(server, /draft\.review\.scienceDeclinedByUser === true && draft\.scienceDeclinedByUser === true \? \[\] : normalizeCycleEvidenceCoverage/);
  assert.match(server, /if \(args\.confirm !== true\) throw new Error\('Cycle execution requires explicit user approval/);
});
