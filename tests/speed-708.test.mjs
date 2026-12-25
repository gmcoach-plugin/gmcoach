import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, loadScienceLibrary, coachingQuality, balanceSuggestions, catalogLoadType, addMissingSections, markScienceCoverage, deriveDecisionValue } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect } from '../plugin/cycle-session-templates.mjs';
import { expandSharedCycleDecisionEvidence, expandWildcardDecisionTargets, fillMissingDecisionValues } from '../plugin/science-decision-groups.mjs';
import { deriveExpectedEvidenceBindings, normalizeEvidenceCoverage, validateEvidenceExcerptAnchors } from '../plugin/training-evidence.mjs';
import { normalizeSupersetBlocks } from '../plugin/superset-serialization.mjs';
import { normalizeCyclePreferenceReviews } from '../plugin/preference-compliance.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel, inferDefaultLoadType } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const fixture = JSON.parse(read('./fixtures/build-cycle-704.json'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const DIGEST = 'a'.repeat(64);
const RECOVERY = `status=declined;contextDigest=${DIGEST}`;
const RECOVERY_TITLE = /stretch|dynamic|circles|rotation/i;
const BODYWEIGHT_TITLE = /^bodyweight |plank|oblique crunch/i;

// Realistic catalog: movement kinds as the account catalog reports them (category tab → kind).
function kindCatalog() {
  return structuredClone(fixture.catalog).map(record => ({ ...record, kind: RECOVERY_TITLE.test(record.title) ? 'recovery' : BODYWEIGHT_TITLE.test(record.title) ? 'bodyweight' : 'strength' }));
}
// Continuation input: 4 templates × ~10 main exercises, 6 weeks, NO warm-up/stretching and no loadType on bodyweight work.
function continuationInput() {
  const input = structuredClone(fixture.input);
  input.blocks.find(block => block.blockId === 'P').weeks = [5, 6];
  for (const template of input.templates) {
    template.rationale = 'Kontynuacja poprzedniego cyklu: ta sama sesja ' + template.templateId + ' z progresją dawki.';
    template.exercises = template.exercises.filter(row => !row.section || row.section === 'main').map(row => { const { loadType: _l, ...rest } = row; return rest; });
    // 1.0.707 shape: Bodyweight Bulgarian Split Squat on reps, no loadType (the server must not default it to Smart RM).
    for (const row of template.exercises) if (/Bulgarian/.test(row.exercise)) { delete row.durationSec; row.reps = 10; row.rir = 2; }
  }
  return input;
}
// Previous plan (saved programs, full baseline view): warm-up and stretching are the leading/trailing recovery exercises.
function previousPrograms(catalog, templateIds = ['GA', 'DA', 'GB']) {
  const resolve = createCatalogResolver(catalog);
  return templateIds.map(id => {
    const template = fixture.input.templates.find(row => row.templateId === id);
    return { code: 'W5' + id, name: 'Sesja ' + id, exercises: template.exercises.map(row => {
      const hit = resolve(row.exercise);
      const timed = Number.isSafeInteger(row.durationSec) || Number.isSafeInteger(row.rows?.[0]?.durationSec);
      const amount = row.durationSec ?? row.reps ?? row.rows?.[0]?.reps ?? 10;
      const count = row.sets ?? row.rows?.length ?? 1;
      const sides = row.unilateral === 'paired-symmetric' ? [1, 2] : [undefined];
      return { groupId: hit.id, actionLibraryId: hit.actionLibraryId, name: hit.title, sets: Array.from({ length: count }, (_, i) => sides.map(side => ({ set: i + 1, unit: timed ? 'seconds' : 'reps', rawWorkValue: amount, restSeconds: row.restSec ?? 30, ...(side ? { side } : {}) }))).flat() };
    }) };
  });
}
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
const quote = category => `Research evaluated ${category} in adults.`;
// Preview stub: real template expansion, science expansion + coverage (value required for every decision), load-type rule
// of the validator (non-strength kind → no resistance; bodyweight rep sets need rirTarget), then preference reviews.
function gatePreview(goal, catalog) {
  const kinds = new Map(catalog.flatMap(record => record.actionLibraryVariants.map(v => [v.id, record.kind])));
  const calls = [];
  const preview = async args => {
    calls.push(structuredClone(args));
    const { args: expanded, issues } = expandCycleTemplatesCollect(args);
    if (issues.length) throw Object.assign(new Error('[plan_input_invalid] ' + JSON.stringify(issues.slice(0, 3))), { guardCode: 'plan_input_invalid' });
    for (const template of args.sessionTemplates) for (const exercise of template.plan.exercises) {
      const kind = kinds.get(exercise.actionLibraryId);
      if (kind !== 'strength' && ['smart-rm', 'customize-manual', 'fixed-kg', 'profile-auto'].includes(exercise.loadType)) throw Object.assign(new Error(`[plan_input_invalid] ${exercise.title}: rodzaj ruchu ${kind}; nie można dodać oporu przez ${exercise.loadType}`), { guardCode: 'plan_input_invalid' });
      for (const set of exercise.sets) {
        if (exercise.loadType === 'bodyweight' && set.unit === 'reps' && !Number.isSafeInteger(set.rirTarget)) throw Object.assign(new Error('[GM_COACH_INVALID_SET_DOSE] rirTarget ' + exercise.title), { guardCode: 'plan_input_invalid' });
        if (exercise.loadType !== 'customize-manual' && set.weight !== undefined) throw Object.assign(new Error('weight only for customize-manual'), { guardCode: 'plan_input_invalid' });
      }
    }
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
    const reviews = normalizeCyclePreferenceReviews(args.cyclePreferenceReviews);
    if (!reviews.some(row => row.field === 'exercisePreferences')) return { cycleDraftRef: 'b'.repeat(32), cycleDraftRefExpiresAt: 'later', requiredPreferenceReviews: [{ field: 'exercisePreferences', scopeDigest: 'c'.repeat(64) }], writeReady: false };
    return { cyclePreviewId: 'f'.repeat(48), expiresAt: 'later', cycleDraftRef: 'd'.repeat(32) };
  };
  return { preview, calls };
}
// required lines "category|target|status|value[|problem]" → objects; targets copied from the skeleton row of the first result.
const req = (result, skeleton) => result.required.map(line => {
  const [category, target, status, value, problem] = line.split('|');
  const kind = target.split('@')[0];
  const row = skeleton.find(r => r.category === category && r.status === status && r.targets[0].target === kind);
  return { category, target: kind, status, value: value.startsWith('required') ? 'required' : value, ...(value.startsWith('required:') ? { exampleValue: value.slice(9) } : {}), ...(problem ? { problem } : {}), targets: row?.targets };
});
// The model fills ONLY what `required` asks for: value only where value === 'required'.
function scienceFromRequired(required) {
  const applied = [...new Set(required.filter(row => row.status === 'applied').map(row => row.category))].sort();
  const groups = Array.from({ length: Math.ceil(applied.length / 5) }, (_, i) => applied.slice(i * 5, i * 5 + 5));
  const sourceOf = category => 'e' + (groups.findIndex(group => group.includes(category)) + 1);
  const sharedEvidence = groups.map((categories, i) => ({ id: 'e' + (i + 1), researchSourceId: 'pubmed:' + (900001 + i), title: 'Synthetic source ' + (i + 1), url: `https://pubmed.ncbi.nlm.nih.gov/${900001 + i}/`, publicationDate: '2024', supports: categories.join(', '), coveredCategories: categories, finding: 'Synthetic finding.', population: 'Trained adults.', limitations: 'Synthetic fixture.' }));
  const sharedDecisionEvidence = required.map(row => ({ category: row.category, status: row.status, targets: row.targets ?? [{ sessionId: '*', target: row.target }], ...(row.value === 'required' ? { value: row.exampleValue.slice(0, 300) } : {}),
    ...(row.status === 'applied'
      ? { relationship: 'indirect', evidenceIds: [sourceOf(row.category)], supportingExcerpts: [{ evidenceId: sourceOf(row.category), excerpt: quote(row.category) }], sourceAssessments: [{ evidenceId: sourceOf(row.category), direction: 'qualifies', interventionMatch: 'partial', outcomeMatch: 'partial', populationMatch: 'direct', limitations: 'Synthetic.', rationale: 'Synthetic review.' }], reasoning: 'Synthetic review of ' + row.category + '.' }
      : { relationship: 'not_applicable', evidenceIds: [], supportingExcerpts: [], sourceAssessments: [], reasoning: 'Not used in this plan.' }) }));
  return { sharedEvidence, sharedDecisionEvidence };
}
const deps = (catalog, gate, store, extra = {}) => ({ resolveExercise: createCatalogResolver(catalog), library: loadScienceLibrary(), preflight, draftStore: store, preview: gate.preview,
  loadPreviousPrograms: async () => ({ programs: previousPrograms(catalog) }), recoveryBinding: async () => RECOVERY, ...extra });

test('708/scenario: continuation of 4 templates without warm-up → preview with full gate in ≤3 build_cycle calls', async () => {
  const catalog = kindCatalog();
  const gate = gatePreview(fixture.input.goal, catalog);
  const store = memoryStore();
  const reads = [];
  const d = deps(catalog, gate, store, { loadPreviousPrograms: async args => { reads.push(args); return { programs: previousPrograms(catalog) }; } });
  let calls = 0;
  const first = await runBuildCycle(continuationInput(), d); calls++;
  assert.equal(first.status, 'needs_science', JSON.stringify(first.issues?.slice(0, 4)));
  assert.equal(reads.length, 1, 'previous plan read once by the server');
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d);
  assert.equal(first.autoFixCounts.sections_added, 4, 'every template got warm-up and stretching');
  const added = first.autoFixesNew.find(fix => fix.code === 'sections_added');
  assert.match(JSON.stringify(first.autoFixesNew.filter(fix => fix.code === 'sections_added')), /previous_plan:W5GA/);
  assert.ok(added);
  assert.ok(first.autoFixCounts.load_type_from_catalog >= 1, 'Bodyweight Bulgarian Split Squat: loadType from the catalog');
  assert.ok(Array.isArray(req(full, full.scienceSkeleton.skeleton)) && req(full, full.scienceSkeleton.skeleton).length > 5);
  for (const row of req(full, full.scienceSkeleton.skeleton)) assert.ok(row.target && row.status && ['server', 'required'].includes(row.value), JSON.stringify(row));
  assert.ok(req(full, full.scienceSkeleton.skeleton).every(row => row.value === 'server' || typeof row.exampleValue === 'string'));
  assert.ok(bytes(first) < 24_500, /* 717: + steps and one ready nextCall skeleton */ 'first (full skeleton + library, once) ' + bytes(first)); // 711: + continuation_flat warning and its prog:A1 proposal; 712: + holidays, balanceFix, prog outside the 16 balance slots
  // Stored draft keeps the added sections (no second autoFix round).
  const stored = await store.peek(first.cycleDraftRef);
  assert.ok(stored.templates.every(t => t.exercises.some(e => e.section === 'warmup') && t.exercises.some(e => e.section === 'stretching')));
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, ...scienceFromRequired(req(full, full.scienceSkeleton.skeleton)) }, d); calls++;
  assert.equal(second.status, 'needs_preference_reviews', second.error?.slice(0, 1200) ?? JSON.stringify(second.missing));
  assert.ok(bytes(second) < 8_000, 'intermediate ' + bytes(second));
  assert.equal(second.autoFixes, undefined, 'compact: counts only');
  assert.ok(!second.autoFixesNew?.some(fix => fix.code === 'sections_added'), 'only new autoFixes are listed');
  const third = await runBuildCycle({ cycleDraftRef: second.cycleDraftRef, preferenceReviews: [{ field: 'exercisePreferences', decision: 'reviewed-compatible', rationale: 'Zgodne.' }] }, d); calls++;
  assert.equal(third.status, 'preview', third.error?.slice(0, 1200));
  assert.ok(bytes(third) < 14_000, /* 745: changed isolation rows in every block */ 'preview ' + bytes(third));
  assert.ok(calls <= 3);
  const sent = gate.calls.at(-1);
  for (const template of sent.sessionTemplates) {
    const warm = template.plan.exercises.filter(e => e.section !== 'main');
    assert.ok(warm.length >= 2 && warm.every(e => e.loadType === 'bodyweight' && e.sets.every(set => set.weight === undefined)), template.templateId);
    assert.equal(template.plan.warmup.status, 'included');
    assert.equal(template.plan.postWorkoutStretching.status, 'included');
  }
  const bss = sent.sessionTemplates.find(t => t.templateId === 'DA').plan.exercises.find(e => /Bulgarian/.test(e.title));
  assert.equal(bss.loadType, 'bodyweight');
  assert.ok(bss.sets.every(set => Number.isSafeInteger(set.rirTarget)));
});

test('708/1: one load-type rule with the validator; previous plan first, catalog defaults otherwise', async () => {
  const catalog = kindCatalog();
  assert.equal(catalogLoadType('recovery'), 'bodyweight');
  assert.equal(catalogLoadType('bodyweight'), 'bodyweight');
  assert.equal(catalogLoadType('strength'), undefined);
  // the same rule as the validator's default inference for these kinds
  for (const kind of ['recovery', 'bodyweight', 'mat']) assert.equal(inferDefaultLoadType([{ unit: 'reps', reps: 10 }], 'x', kind), catalogLoadType(kind));
  const resolveExercise = createCatalogResolver(catalog);
  // warm-up recovery move with reps and a weight (what 1.0.707 asked for) → bodyweight, weight dropped, RIR 4
  const input = continuationInput();
  input.templates[0].exercises.unshift({ exercise: 'Dynamic Shoulder Circles', section: 'warmup', sets: 1, reps: 10, weight: 5, weightUnit: 'kg', restSec: 10 });
  input.templates[0].exercises.push({ exercise: 'Chest Stretch', section: 'stretching', sets: 1, durationSec: 30, restSec: 10 });
  const out = compileBuildCycle(input, { resolveExercise });
  const warm = out.args.sessionTemplates[0].plan.exercises.find(e => e.section === 'warmup');
  assert.equal(warm.loadType, 'bodyweight');
  assert.deepEqual(warm.sets.map(set => [set.weight, set.rirTarget]), [[undefined, 4]]);
  assert.ok(out.autoFixes.some(fix => fix.code === 'weight_dropped_bodyweight'));
  assert.ok(out.autoFixes.some(fix => fix.code === 'bodyweight_rir_default'));
  // an explicit resisted loadType on a non-strength move is reported at compile time, not after the preview
  const explicit = continuationInput();
  explicit.templates[0].exercises.unshift({ exercise: 'Dynamic Shoulder Circles', section: 'warmup', loadType: 'customize-manual', sets: 1, reps: 10, weight: 5, weightUnit: 'kg' });
  assert.ok(compileBuildCycle(explicit, { resolveExercise }).issues.some(issue => issue.code === 'load_type_conflicts_catalog'));
  // DB has no previous program → catalog defaults (recovery moves; stretches for stretching)
  const { input: filled, autoFixes } = await addMissingSections(continuationInput(), { resolveExercise, loadPreviousPrograms: async () => ({ programs: previousPrograms(catalog) }) });
  const db = autoFixes.find(fix => fix.templateId === 'DB');
  assert.match(db.warmup, /catalog_default/);
  assert.match(db.stretching, /catalog_default/);
  const dbStretch = filled.templates.find(t => t.templateId === 'DB').exercises.filter(e => e.section === 'stretching');
  assert.ok(dbStretch.length && dbStretch.every(e => /stretch/i.test(resolveExercise(e.exercise).title)));
  // explicit omission reason (user preference) is respected
  const omitted = continuationInput();
  for (const t of omitted.templates) { t.warmupOmittedReason = 'Użytkownik rozgrzewa się sam.'; t.stretchingOmittedReason = 'Użytkownik nie chce rozciągania.'; }
  assert.equal((await addMissingSections(omitted, { resolveExercise })).autoFixes.length, 0);
  // previous plan with paired stretching rows keeps the side structure
  const ga = filled.templates.find(t => t.templateId === 'GA').exercises.filter(e => e.section === 'stretching');
  assert.ok(ga.some(e => e.unilateral === 'paired-symmetric' && e.sets === 1));
  assert.ok(server.includes('loadPreviousPrograms'), 'server wires loadPreviousPrograms');
  assert.ok(server.includes("output_view: 'full'") || read('../plugin/previous-cycle-programs.mjs').includes("output_view: 'full'"), 'full baseline view for sections (710: previous-cycle-programs.mjs)');
});

test('708/2: needs_science lists required at once; value and target checked in the same step as missing', async () => {
  const catalog = kindCatalog();
  const gate = gatePreview(fixture.input.goal, catalog);
  const store = memoryStore();
  const d = deps(catalog, gate, store);
  const first = await runBuildCycle(continuationInput(), d);
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d);
  const reviewRows = req(full, full.scienceSkeleton.skeleton).filter(row => row.value === 'required');
  const serverRows = req(full, full.scienceSkeleton.skeleton).filter(row => row.value === 'server');
  assert.ok(serverRows.some(row => ['frequency', 'weekly_volume', 'rest_intervals'].includes(row.category)) || !req(full, full.scienceSkeleton.skeleton).some(row => ['frequency', 'weekly_volume', 'rest_intervals'].includes(row.category)));
  // decisions WITHOUT the required value → not missing:[] (the 1.0.707 false positive)
  const science = scienceFromRequired(req(full, full.scienceSkeleton.skeleton));
  const noValue = science.sharedDecisionEvidence.map(row => { const { value: _v, ...rest } = row; return rest; });
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, sharedEvidence: science.sharedEvidence, sharedDecisionEvidence: noValue }, d);
  if (reviewRows.length) {
    assert.equal(second.status, 'needs_science');
    assert.ok(second.missing.length >= reviewRows.length);
    assert.ok(req(second, full.scienceSkeleton.skeleton).some(row => row.problem === 'value_required'));
  }
  assert.equal(gate.calls.length, reviewRows.length ? 0 : 1);
  // wrong target kind (plan instead of exercise:*) is reported as target_*
  const skeleton = [{ category: 'timed_exercise', status: 'applied', targets: [{ sessionId: '*', target: 'exercise:*' }] }];
  assert.deepEqual(markScienceCoverage(skeleton, [{ category: 'timed_exercise', status: 'applied', targets: [{ sessionId: '*', target: 'plan' }] }]), ['timed_exercise:applied']);
  assert.equal(skeleton[0].problem, 'target_exercise:*');
  assert.deepEqual(markScienceCoverage(skeleton, [{ category: 'timed_exercise', status: 'applied', targets: [{ sessionId: '*', target: 'pattern:plank' }] }]), []);
  // server-derived values are deterministic text ≤300 characters
  const compiled = compileBuildCycle(continuationInput(), { resolveExercise: createCatalogResolver(catalog) });
  for (const category of ['frequency', 'weekly_volume', 'rest_intervals', 'exercise_order', 'intensity_load', 'recovery_deload', 'progression_rotation', 'resistance_modes', 'timed_exercise']) {
    const value = deriveDecisionValue(category, compiled.args, continuationInput());
    assert.ok(typeof value === 'string' && value.length > 0 && value.length <= 300, category);
    assert.equal(value, deriveDecisionValue(category, compiled.args, continuationInput()));
  }
  assert.equal(deriveDecisionValue('nutrition_context', compiled.args), null, 'not derivable from the plan');
});

test('708/3: compact results — autoFix counts, quality/needsAttention only when changed; sizes on the realistic fixture', async () => {
  const catalog = kindCatalog();
  const gate = gatePreview(fixture.input.goal, catalog);
  const store = memoryStore();
  const d = deps(catalog, gate, store);
  const input = continuationInput();
  input.priorities = ['biceps'];
  const first = await runBuildCycle(input, d);
  assert.ok(first.autoFixCounts && first.autoFixes === undefined);
  assert.ok(first.coachingQuality && first.needsAttention);
  const again = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef }, d);
  assert.equal(again.coachingQuality, undefined);
  assert.equal(typeof again.coachingQualityUnchanged, 'string');
  assert.equal(again.needsAttention, undefined);
  assert.equal(typeof again.needsAttentionUnchanged, 'string');
  assert.equal(again.autoFixesNew, undefined, 'nothing new since the previous call');
  assert.ok(bytes(again) < 8_000, 'intermediate ' + bytes(again));
  const verbose = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d);
  assert.ok(Array.isArray(verbose.autoFixes) && verbose.coachingQuality);
});

test('708/4: after acceptSuggestions all remaining proposals come at once; weak balance stays as info', async () => {
  const catalog = kindCatalog();
  const resolveExercise = createCatalogResolver(catalog);
  const input = continuationInput();
  input.priorities = ['biceps', 'rear_delt'];
  const store = memoryStore();
  const d = { resolveExercise, library: loadScienceLibrary(), preflight, draftStore: store, loadPreviousPrograms: async () => ({ programs: previousPrograms(catalog) }) };
  const first = await runBuildCycle(input, d);
  const all = first.needsAttention.suggestions;
  assert.ok(all.length >= 1);
  // accepting every proposal of the first result leaves no further proposal round
  const accepted = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, acceptSuggestions: all.map(row => row.id) }, { ...d });
  const left = accepted.needsAttention?.suggestions ?? (accepted.needsAttentionUnchanged ? all.filter(() => false) : []);
  // 713: klasyfikacja Tricep Rope — after the balance proposals the progression proposal prog:P may remain (separate kind).
  assert.deepEqual(left.filter(row => !row.id.startsWith('prog:')), [], 'no second round of balance proposals');
  // the first result already contains what one-at-a-time rounds would have produced
  const compiled = compileBuildCycle({ ...input, acceptSuggestions: all.map(row => row.id) }, { resolveExercise });
  const quality = coachingQuality(compiled.args, { goal: input.goal, priorities: input.priorities });
  assert.deepEqual(balanceSuggestions(compiled.args, quality, all.map(row => row.id)), []);
  if (quality.warnings.some(row => ['push_pull_balance', 'priority_underdosed', 'volume_low'].includes(row.code))) assert.match(first.needsAttention.info ?? '', /nadal/);
});
