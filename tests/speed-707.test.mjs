import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, loadScienceLibrary, mergeBuildPatch, coachingQuality, balanceSuggestions, deloadPrecheck, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect } from '../plugin/cycle-session-templates.mjs';
import { expandSharedCycleDecisionEvidence, expandWildcardDecisionTargets, fillMissingDecisionValues } from '../plugin/science-decision-groups.mjs';
import { deriveExpectedEvidenceBindings, normalizeEvidenceCoverage, validateEvidenceExcerptAnchors } from '../plugin/training-evidence.mjs';
import { normalizeSupersetBlocks } from '../plugin/superset-serialization.mjs';
import { normalizeCyclePreferenceReviews } from '../plugin/preference-compliance.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';
import * as override from '../plugin/user-override.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const fixture = JSON.parse(read('./fixtures/build-cycle-704.json'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const DIGEST = 'a'.repeat(64);
const RECOVERY = `status=declined;contextDigest=${DIGEST}`;

function preflight(plan) {
  return plan.exercises.map(exercise => {
    if (exercise.loadType !== 'smart-rm') return exercise;
    const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(plan.primaryGoal ?? '') ?? 'Gain Muscle';
    return { ...exercise, smartRmPresetName: presetName, smartRmPresetId: getReferenceClientRmPresetByName(presetName).id, sets: exercise.sets.map(set => ({ ...set, rmLevel: validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel })) };
  });
}
function memoryStore() {
  const map = new Map(), aliases = new Map(); let n = 0;
  return {
    save: async input => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(input)); return { cycleDraftRef: id, expiresAt: 'later' }; },
    peek: async ref => structuredClone(map.get(map.has(ref) ? ref : aliases.get(ref))),
    alias: async (from, to) => { aliases.set(from, to); }
  };
}
// Previous plan: every template's first main exercise has a second catalog variant with the same title.
const MAIN_FIRST = { GA: 'Incline Barbell Bench Press', DA: 'Barbell Squat', GB: 'Incline Dual-Handle Chest Press', DB: 'Belt Squat' };
function ambiguousCatalog() {
  const catalog = structuredClone(fixture.catalog);
  const previous = new Set();
  let extra = 900000000000001;
  for (const title of Object.values(MAIN_FIRST)) {
    const row = catalog.find(record => record.title === title);
    previous.add(row.actionLibraryVariants[0].id);
    row.actionLibraryVariants.push({ id: extra++, title });
  }
  return { catalog, previous };
}
// Preview stub: the real template expansion + science expansion/coverage per session, with a resolved (declined)
// recovery context, and the cycle preference-review normalizer (requiredPreferenceReviews until reviews are given).
const quote = category => `Research evaluated ${category} in adults.`;
function gatePreview(goal, { requireReviews = false } = {}) {
  const calls = [];
  const preview = async args => {
    calls.push(structuredClone(args));
    const { args: expanded, issues } = expandCycleTemplatesCollect(args);
    if (issues.length) throw Object.assign(new Error('[plan_input_invalid] ' + JSON.stringify(issues.slice(0, 3))), { guardCode: 'plan_input_invalid' });
    const sessions = expandSharedCycleDecisionEvidence(expanded.sessions.map(session => ({ ...session, plan: { ...session.plan, evidence: structuredClone(args.sharedEvidence), decisionEvidence: [] } })), args.sharedDecisionEvidence);
    const recovery = { status: 'declined', contextDigest: DIGEST };
    for (const session of sessions) {
      const exercises = preflight({ ...session.plan, primaryGoal: goal });
      const supersets = normalizeSupersetBlocks(session.plan.supersetBlocks, exercises);
      const bindings = deriveExpectedEvidenceBindings(exercises, session.plan.warmup, session.plan.postWorkoutStretching, supersets, recovery);
      const decisions = fillMissingDecisionValues(expandWildcardDecisionTargets(session.plan.decisionEvidence, bindings), bindings);
      const normalized = normalizeEvidenceCoverage(session.plan.evidence, decisions, exercises, session.plan.warmup, session.plan.postWorkoutStretching, supersets, recovery);
      validateEvidenceExcerptAnchors(normalized, session.plan.evidence.map(source => ({ ...source, pubmed: { abstract: (source.coveredCategories ?? []).map(quote).join(' ') } })));
    }
    if (requireReviews) {
      const reviews = normalizeCyclePreferenceReviews(args.cyclePreferenceReviews);
      if (!reviews.some(row => row.field === 'exercisePreferences')) return { cycleDraftRef: 'b'.repeat(32), cycleDraftRefExpiresAt: 'later', requiredPreferenceReviews: [{ field: 'exercisePreferences', scopeDigest: 'c'.repeat(64) }], writeReady: false };
    }
    return { cyclePreviewId: 'f'.repeat(48), expiresAt: 'later', cycleDraftRef: 'd'.repeat(32) };
  };
  return { preview, calls };
}
function fillSkeleton(skeleton, { recoveryValue } = {}) {
  const applied = [...new Set(skeleton.filter(row => row.status === 'applied').map(row => row.category))].sort();
  const groups = Array.from({ length: Math.ceil(applied.length / 5) }, (_, i) => applied.slice(i * 5, i * 5 + 5));
  const sourceOf = category => 'e' + (groups.findIndex(group => group.includes(category)) + 1);
  const sharedEvidence = groups.map((categories, i) => ({ id: 'e' + (i + 1), researchSourceId: 'pubmed:' + (900001 + i), title: 'Synthetic source ' + (i + 1), url: `https://pubmed.ncbi.nlm.nih.gov/${900001 + i}/`, publicationDate: '2024', supports: categories.join(', '), coveredCategories: categories, finding: 'Synthetic finding.', population: 'Trained adults.', limitations: 'Synthetic fixture.' }));
  const sharedDecisionEvidence = skeleton.map(row => row.status === 'applied'
    ? { category: row.category, status: 'applied', targets: row.targets, ...(row.value === 'REVIEW' ? { value: 'Synthetic reviewed ' + row.category } : {}), ...(row.category === 'recovery_context' && recoveryValue ? { value: recoveryValue } : {}), relationship: 'indirect', evidenceIds: [sourceOf(row.category)], supportingExcerpts: [{ evidenceId: sourceOf(row.category), excerpt: quote(row.category) }], sourceAssessments: [{ evidenceId: sourceOf(row.category), direction: 'qualifies', interventionMatch: 'partial', outcomeMatch: 'partial', populationMatch: 'direct', limitations: 'Synthetic.', rationale: 'Synthetic review.', ...(row.category === 'recovery_context' && recoveryValue ? { reviewedValue: recoveryValue } : {}) }], reasoning: 'Synthetic review of ' + row.category + '.' }
    : { category: row.category, status: row.status, targets: row.targets, ...(row.value === 'REVIEW' ? { value: row.status } : {}), relationship: row.relationship, evidenceIds: row.evidenceIds, supportingExcerpts: row.supportingExcerpts, sourceAssessments: row.sourceAssessments, reasoning: 'Not used in this plan.' });
  return { sharedEvidence, sharedDecisionEvidence };
}
// The real failing shape of test 1.0.706: deload week 6 in the same block as working week 5.
function sharedDeloadInput() {
  const input = structuredClone(fixture.input);
  input.blocks.find(block => block.blockId === 'P').weeks = [5, 6];
  return input;
}
const weekPlans = (args, week) => {
  const expanded = expandCycleTemplatesCollect(args).args;
  const start = Date.parse(args.startDate + 'T00:00:00Z');
  const plans = new Map(expanded.sessions.map(session => [session.sessionId, session.plan]));
  return expanded.occurrences.filter(row => Math.floor((Date.parse(row.date + 'T00:00:00Z') - start) / 604800000) + 1 === week).map(row => ({ templateId: row.sessionId.split('.')[0], plan: plans.get(row.sessionId) }));
};

test('707/scenario: 4 templates from the previous plan → preview with full gate in 3 build_cycle calls', async () => {
  const { catalog, previous } = ambiguousCatalog();
  const gate = gatePreview(fixture.input.goal, { requireReviews: true });
  const reads = [];
  const store = memoryStore();
  const d = { resolveExercise: createCatalogResolver(catalog), library: loadScienceLibrary(), preflight, draftStore: store, preview: gate.preview,
    loadPreviousVariants: async args => { reads.push(args); return { ids: new Set(previous), codes: ['W5GA', 'W5DA', 'W5GB', 'W5DB'] }; },
    recoveryBinding: async () => RECOVERY };
  const first = await runBuildCycle({ ...sharedDeloadInput(), verbose: true }, d); // 708: full skeleton rows and autoFixes only with verbose
  assert.equal(first.status, 'needs_science', JSON.stringify(first.issues?.slice(0, 3)));
  assert.equal(reads.length, 1, 'previous cycle read once, by the server');
  const picked = first.autoFixes.filter(fix => fix.code === 'variant_from_previous_plan');
  assert.deepEqual([...new Set(picked.map(fix => fix.where?.templateId ?? fix.templateId))].sort(), ['DA', 'DB', 'GA', 'GB'], 'every template, not only the ones read by prepare_plan_inputs');
  assert.ok(first.autoFixes.some(fix => fix.code === 'previous_plan_variants_read' && fix.programCodes === 4));
  assert.ok(first.autoFixes.some(fix => fix.code === 'deload_block_split' && fix.fromBlock === 'P' && fix.week === 6));
  const recoveryRow = first.scienceSkeleton.skeleton.find(row => row.category === 'recovery_context');
  assert.ok(recoveryRow.valueFilledByServer && recoveryRow.value === undefined && recoveryRow.valuePreview[0] === RECOVERY);
  // Call 2: science (recovery value written wrongly by the model is replaced by the declined binding).
  const science = fillSkeleton(first.scienceSkeleton.skeleton, { recoveryValue: 'status=unavailable;contextDigest=' + 'e'.repeat(64) });
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, ...science }, d);
  assert.equal(second.status, 'needs_preference_reviews', second.error?.slice(0, 800));
  assert.ok(second.autoFixesNew.some(fix => fix.code === 'recovery_context_declined_bound'));
  assert.equal(second.previewResult.cycleDraftRef, undefined, 'one canonical cycleDraftRef (top of the result)');
  assert.ok(bytes(second) < 8_000, 'intermediate ' + bytes(second));
  // Call 3: reviews copied with scopeDigest (the shape that failed in 1.0.706) are normalized.
  const third = await runBuildCycle({ cycleDraftRef: second.cycleDraftRef, preferenceReviews: [{ scopeDigest: 'c'.repeat(64), field: 'exercisePreferences', decision: 'reviewed-compatible', rationale: 'Zgodne z preferencjami.' }] }, d);
  assert.equal(third.status, 'preview', third.error?.slice(0, 800));
  assert.ok(bytes(third) < 14_000, /* 745: changed isolation rows in every block */ 'preview ' + bytes(third));
  assert.equal(gate.calls.length, 2);
  const sent = gate.calls.at(-1);
  assert.deepEqual(sent.cyclePreferenceReviews, [{ field: 'exercisePreferences', decision: 'reviewed-compatible', rationale: 'Zgodne z preferencjami.' }]);
  assert.equal(sent.preferenceReviews, undefined);
  // Variants of the previous plan in every template; deload week 6 reduced against week 5 with reps never higher.
  for (const template of sent.sessionTemplates) assert.ok(template.plan.exercises.filter(row => row.section === 'main').every(row => !String(row.actionLibraryId).startsWith('9000000')), template.templateId);
  assert.deepEqual(deloadPrecheck(sent), []);
  const w5 = weekPlans(sent, 5), w6 = weekPlans(sent, 6);
  for (const { templateId, plan } of w6) {
    const base = w5.find(row => row.templateId === templateId).plan;
    for (const exercise of plan.exercises.filter(row => row.section === 'main')) {
      const old = base.exercises.find(row => row.entryId === exercise.entryId);
      assert.ok(exercise.sets.length <= old.sets.length);
      exercise.sets.forEach((set, i) => { if (set.unit === 'reps') assert.ok(set.reps <= old.sets[i].reps && set.rirTarget >= old.sets[i].rirTarget, `${templateId}:${exercise.entryId}`); });
    }
  }
  // previewTables: first session per template full, later blocks only changed rows; full with verbose.
  assert.ok(third.previewTables.some(row => row.vs && Array.isArray(row.changed)));
  // the preview's own draft ref is an accepted alias of the build draft
  const viaAlias = await runBuildCycle({ cycleDraftRef: 'd'.repeat(32), verbose: true }, d);
  assert.equal(viaAlias.status, 'preview');
  assert.ok(viaAlias.previewTables.every(row => Array.isArray(row.rows)));
});

test('707/1: exercise_ambiguous only without any basis — one compact issue per query (recommendation + count)', async () => {
  const { catalog } = ambiguousCatalog();
  const out = compileBuildCycle(structuredClone(fixture.input), { resolveExercise: createCatalogResolver(catalog) });
  const ambiguous = out.issues.filter(issue => issue.code === 'exercise_ambiguous');
  assert.equal(ambiguous.length, 4, 'grouped per query');
  const bench = ambiguous.find(issue => issue.query === 'Incline Barbell Bench Press');
  assert.deepEqual(bench.where, ['GA:103', 'GA:111']);
  assert.equal(bench.candidateCount, 2);
  assert.ok(bench.recommended.actionLibraryId && bench.candidates === undefined);
  const verbose = compileBuildCycle(structuredClone(fixture.input), { resolveExercise: createCatalogResolver(catalog), verbose: true });
  assert.equal(verbose.issues.find(issue => issue.query === 'Incline Barbell Bench Press').candidates.length, 2);
  const first = await runBuildCycle(structuredClone(fixture.input), { resolveExercise: createCatalogResolver(catalog), library: loadScienceLibrary(), preflight, draftStore: memoryStore(), loadPreviousVariants: async () => ({ ids: new Set(), codes: [] }) });
  assert.equal(first.status, 'needs_fixes');
  assert.ok(bytes(first) < 12_000, 'first needs_fixes ' + bytes(first));
  assert.match(server, /const loadPreviousVariants = async \(\{ startDate, profile: wanted \}\)/);
  assert.match(server, /'gm_coach_get_saved_plan_baselines', \{ profile, program_codes, output_view: 'identity' \}/);
  assert.match(server, /noteBuildCycleVariants\(profile,programs\)/);
});

test('707/2: block changes accept entryId, ref, actionLibraryId and a unique title; no exercise_not_in_template', () => {
  const resolveExercise = createCatalogResolver(fixture.catalog);
  const input = structuredClone(fixture.input);
  const row = fixture.catalog.find(record => record.title === 'Seated Barbell Row').actionLibraryVariants[0].id;
  input.blocks.find(block => block.blockId === 'A1').changes = [
    { exercise: row, reps: 9 },
    { exercise: 'Kneeling Dual-Handle Lat Pulldown', reps: 11 },
    { templateId: 'DA', exercise: '211', rir: 1 },
    { exercise: 'Standing Leg Curl', rir: 2 }
  ];
  const out = compileBuildCycle(input, { resolveExercise });
  assert.deepEqual(out.issues, []);
  const changes = out.args.blocks.find(block => block.blockId === 'A1').changes;
  assert.ok(changes.some(change => change.templateId === 'GA' && change.exercise === 112 && change.reps === 9));
  assert.deepEqual(changes.filter(change => change.reps === 11).map(change => change.templateId + ':' + change.exercise).sort(), ['GA:113', 'GB:314']);
  assert.ok(changes.some(change => change.templateId === 'DA' && change.exercise === 211));
  assert.deepEqual(changes.filter(change => change.rir === 2).map(change => change.templateId + ':' + change.exercise).sort(), ['DA:214', 'DB:414']);
  assert.equal(expandCycleTemplatesCollect(out.args).issues.length, 0);
  const bad = structuredClone(fixture.input);
  bad.blocks[0].changes = [{ exercise: 'No Such Exercise', reps: 8 }];
  assert.equal(compileBuildCycle(bad, { resolveExercise }).issues[0].problem, 'exercise_ref_unknown');
});

test('707/2: patches MERGE sharedEvidence/sharedDecisionEvidence/preferenceReviews; replace:true replaces', () => {
  const base = { sharedEvidence: [{ id: 'e1', t: 1 }, { id: 'e2', t: 1 }], sharedDecisionEvidence: [
    { category: 'frequency', status: 'applied', targets: [{ sessionId: '*', target: 'plan' }], v: 1 },
    { category: 'recovery_context', status: 'applied', targets: [{ sessionId: '*', target: 'plan' }], v: 1 },
    { category: 'exercise_dose', status: 'applied', targets: [{ sessionId: '*', target: 'exercise:*' }], v: 1 }] };
  const merged = mergeBuildPatch(base, { sharedEvidence: [{ id: 'e2', t: 2 }, { id: 'e3', t: 1 }], sharedDecisionEvidence: [{ category: 'recovery_context', status: 'applied', targets: [{ sessionId: '*', target: 'plan' }], v: 2 }, { category: 'frequency', remove: true }] });
  assert.deepEqual(merged.sharedEvidence, [{ id: 'e1', t: 1 }, { id: 'e2', t: 2 }, { id: 'e3', t: 1 }]);
  assert.deepEqual(merged.sharedDecisionEvidence.map(row => row.category + row.v), ['recovery_context2', 'exercise_dose1']);
  const replaced = mergeBuildPatch(base, { replace: true, sharedDecisionEvidence: [{ category: 'frequency', v: 9 }] });
  assert.deepEqual(replaced.sharedDecisionEvidence, [{ category: 'frequency', v: 9 }]);
  assert.equal(replaced.replace, undefined);
  const schema = buildCycleInputSchema.properties;
  assert.equal(schema.replace.type, 'boolean');
  assert.ok(schema.acceptSuggestions);
  // both preference review shapes normalize to one cycle-level review per field
  const out = compileBuildCycle({ ...structuredClone(fixture.input), cyclePreferenceReviews: [{ field: 'absPreference', decision: 'reviewed-compatible', rationale: 'a' }], preferenceReviews: [{ scopeDigest: 'c'.repeat(64), field: 'absPreference', decision: 'reviewed-compatible', rationale: 'b', userConfirmed: true }] }, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.deepEqual(normalizeCyclePreferenceReviews(out.args.cyclePreferenceReviews), [{ field: 'absPreference', decision: 'reviewed-compatible', rationale: 'b', userConfirmed: true }]);
  assert.equal(out.args.preferenceReviews, undefined);
  assert.match(server, /buildCycleDraftAliases\.has\(ref\)/);
});

test('707/3: deload sharing a block is split server-side; explicit user deload conflicts are needs_fixes before preview', async () => {
  const resolveExercise = createCatalogResolver(fixture.catalog);
  const split = compileBuildCycle(sharedDeloadInput(), { resolveExercise });
  assert.deepEqual(split.issues, []);
  assert.deepEqual(split.args.blocks.find(block => block.blockId === 'P').weeks, [5]);
  const deload = split.args.blocks.find(block => block.blockId === 'P-deload');
  assert.deepEqual(deload.weeks, [6]);
  assert.deepEqual(deloadPrecheck(split.args), []);
  // generate:false = the user keeps the shared block → reported before the preview, not split
  const kept = sharedDeloadInput(); kept.deload.generate = false;
  const keptOut = compileBuildCycle(kept, { resolveExercise });
  assert.ok(keptOut.issues.some(issue => issue.code === 'deload_policy' && issue.problem === 'deload_week_shares_block'));
  // explicit user deload with reps above the baseline week: not overwritten, reported as deload_policy
  const explicit = structuredClone(fixture.input);
  explicit.blocks.push({ blockId: 'B4', weeks: [6], changes: [{ templateId: 'GA', exercise: 111, sets: 2 }, { templateId: 'GA', exercise: 112, reps: 12 }] });
  const out = compileBuildCycle(explicit, { resolveExercise });
  const issue = out.issues.find(row => row.code === 'deload_policy');
  assert.equal(issue.problem, 'deload_increases_work');
  assert.ok(issue.increased.some(row => row.problem === 'reps_higher' && row.exercise === 112));
  // 745: only the lower reps of the isolations of week 5 are added before them
  assert.deepEqual(out.args.blocks.find(block => block.blockId === 'B4').changes.slice(-2), [{ templateId: 'GA', exercise: 111, sets: 2 }, { templateId: 'GA', exercise: 112, reps: 12 }]);
  const result = await runBuildCycle(explicit, { resolveExercise, library: loadScienceLibrary(), preflight, draftStore: memoryStore(), preview: async () => { throw new Error('preview must not run'); } });
  assert.equal(result.status, 'needs_fixes');
  // the user may explicitly override deload_policy (recorded)
  const state = { override: override.parseUserOverride({ authorized: true, reason: 'Chcę taki deload.', codes: ['deload_policy'] }), overridden: [] };
  const allowed = override.userOverrideContext.run(state, () => compileBuildCycle(structuredClone(explicit), { resolveExercise, overrideAuthorizes: override.overrideAuthorizes, recordOverride: override.recordOverride }));
  assert.ok(!allowed.issues.some(row => row.code === 'deload_policy'));
  assert.equal(state.overridden[0].code, 'deload_policy');
  // the default generated deload copies the baseline week (reps of week 5, not the template) before reducing
  const lowered = structuredClone(fixture.input);
  lowered.blocks.find(block => block.blockId === 'P').changes.push({ templateId: 'GA', exercise: 112, reps: 7 });
  const gen = compileBuildCycle(lowered, { resolveExercise });
  assert.deepEqual(gen.issues, []);
  assert.deepEqual(deloadPrecheck(gen.args), []);
  assert.ok(weekPlans(gen.args, 6).find(row => row.templateId === 'GA').plan.exercises.find(row => row.entryId === 112).sets.every(set => set.reps === 7));
});

test('707/5: balance warnings → needs_attention with +1-set proposals accepted by one field; never applied silently', async () => {
  const resolveExercise = createCatalogResolver(fixture.catalog);
  const input = structuredClone(fixture.input);
  // 718: rows/pulldowns count 0.5 for biceps (14.5 sets ≥ mean) — the underdosed priority is now the side delts (6 sets).
  input.priorities = ['shoulders_side'];
  const out = compileBuildCycle(input, { resolveExercise });
  const quality = coachingQuality(out.args, { goal: input.goal, priorities: input.priorities });
  assert.ok(quality.warnings.some(row => row.code === 'priority_underdosed' && row.muscle === 'shoulders_side'));
  const suggestions = balanceSuggestions(out.args, quality);
  const biceps = suggestions.find(row => row.code === 'priority_underdosed');
  assert.match(biceps.id, /^add_set:GA:115$/);
  const store = memoryStore();
  const first = await runBuildCycle(input, { resolveExercise, library: loadScienceLibrary(), preflight, draftStore: store });
  assert.equal(first.status, 'needs_science', 'not blocking');
  assert.equal(first.needsAttention.status, 'needs_attention');
  assert.match(first.needsAttention.instruction, /acceptSuggestions/);
  const before = (await store.peek(first.cycleDraftRef)).templates[0].exercises.find(row => row.entryId === 115).sets;
  assert.equal(before, 3, 'nothing changed without the user');
  const accepted = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, acceptSuggestions: [biceps.id] }, { resolveExercise, library: loadScienceLibrary(), preflight, draftStore: store });
  assert.ok(accepted.autoFixesNew.some(fix => fix.code === 'suggestion_accepted' && fix.suggestion === biceps.id && fix.sets === 4));
  assert.ok(!(accepted.needsAttention?.suggestions ?? []).some(row => row.id === biceps.id));
  // explicit block set counts of that exercise follow (+1), deload stays reduced
  const blockInput = structuredClone(input); blockInput.acceptSuggestions = [biceps.id];
  const compiled = compileBuildCycle(blockInput, { resolveExercise });
  assert.equal(compiled.args.blocks.find(block => block.blockId === 'I1').changes.find(change => change.templateId === 'GA' && change.exercise === 115).sets, 5); // 718: the explicit block count of 115 is in I1
  assert.deepEqual(deloadPrecheck(compiled.args), []);
});

test('707/4+6: sizes and the recovery_context binding', async () => {
  const resolveExercise = createCatalogResolver(fixture.catalog);
  const store = memoryStore();
  const d = { resolveExercise, library: loadScienceLibrary(), preflight, draftStore: store, recoveryBinding: async () => RECOVERY };
  const broken = structuredClone(fixture.input);
  for (const template of broken.templates) { template.rationale = ''; template.exercises = template.exercises.filter(row => !row.section || row.section === 'main'); }
  const first = await runBuildCycle(broken, d);
  assert.equal(first.status, 'needs_fixes');
  assert.ok(bytes(first) < 12_000, 'first needs_fixes ' + bytes(first));
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, templates: [{ templateId: 'GA', rationale: 'r' }] }, d);
  assert.ok(bytes(second) < 8_000, 'continuation ' + bytes(second));
  // recovery decision without value gets the exact server binding, also in reviewedValue
  const out = compileBuildCycle({ ...structuredClone(fixture.input), sharedDecisionEvidence: [{ category: 'recovery_context', status: 'applied', targets: [{ sessionId: '*', target: 'plan' }], sourceAssessments: [{ evidenceId: 'e1' }] }] }, { resolveExercise, recoveryValue: RECOVERY });
  const decision = out.args.sharedDecisionEvidence[0];
  assert.equal(decision.value, RECOVERY);
  assert.equal(decision.sourceAssessments[0].reviewedValue, RECOVERY);
  assert.match(server, /recoveryContextDecisionBinding\(recoveryContexts\.resolve\(\{ profile, accountFingerprint: profileConfigFingerprint\(identity\.config, identity\.password\), declaration: normalizeRecoveryContextDeclaration\(undefined\) \}\)\)\.value/);
});

test('707: files registered', () => {
  const files = read('../plugin/scripts/plugin-files.txt').split(/\r?\n/);
  assert.ok(files.includes('tests/speed-707.test.mjs'));
  assert.ok(existsSync(new URL('./speed-707.test.mjs', import.meta.url)));
});
