import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, loadScienceLibrary, addMissingSections, blockDoseRegressions } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect, checkPlanDraft, dropSetLoadCheck, effectivePercent1RM } from '../plugin/cycle-session-templates.mjs';
import { expandSharedCycleDecisionEvidence, expandWildcardDecisionTargets, fillMissingDecisionValues } from '../plugin/science-decision-groups.mjs';
import { deriveExpectedEvidenceBindings, normalizeEvidenceCoverage, validateEvidenceExcerptAnchors } from '../plugin/training-evidence.mjs';
import { normalizeSupersetBlocks } from '../plugin/superset-serialization.mjs';
import { normalizeCyclePreferenceReviews, requiredCyclePreferenceFields } from '../plugin/preference-compliance.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel, resolvePercent1RMSet } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const fixture = JSON.parse(read('./fixtures/build-cycle-704.json'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const DIGEST = 'a'.repeat(64);
const RECOVERY = `status=declined;contextDigest=${DIGEST}`;
const RECOVERY_TITLE = /stretch|dynamic|circles|rotation/i;
const BODYWEIGHT_TITLE = /^bodyweight |plank|oblique crunch/i;

function kindCatalog() {
  return structuredClone(fixture.catalog).map(record => ({ ...record, kind: RECOVERY_TITLE.test(record.title) ? 'recovery' : BODYWEIGHT_TITLE.test(record.title) ? 'bodyweight' : 'strength' }));
}
const DROP_ROWS = percent => [
  { reps: 12, rir: 2, restSec: 90, mode: 3 }, { reps: 12, rir: 2, restSec: 90, mode: 3 }, { reps: 12, rir: 2, restSec: 90, mode: 3 },
  { reps: 12, rir: 1, restSec: 0, mode: 3 },
  { reps: 12, rir: 1, restSec: 90, mode: 1, technique: 'dropSet', ...(percent === undefined ? {} : { percent1RM: percent, percentReason: 'Drop set po ostatniej serii, jak w poprzednim planie.' }) }
];
// Log 1.0.708 shape: continuation without warm-up/stretching, without template rationale, drop sets whose preceding sets
// carry NO explicit %1RM (automatic reps + RIR); one drop set at an explicit 50 %, one without its own load.
function continuationInput() {
  const input = structuredClone(fixture.input);
  input.blocks.find(block => block.blockId === 'P').weeks = [5, 6];
  for (const template of input.templates) {
    delete template.rationale;
    template.exercises = template.exercises.filter(row => !row.section || row.section === 'main').map(row => { const { loadType: _l, ...rest } = row; return rest; });
    for (const row of template.exercises) if (/Bulgarian/.test(row.exercise)) { delete row.durationSec; row.reps = 10; row.rir = 2; }
  }
  const ga = input.templates.find(t => t.templateId === 'GA').exercises.find(row => row.entryId === 114);
  delete ga.sets; delete ga.reps; delete ga.rir; delete ga.restSec; ga.rows = DROP_ROWS();
  const gb = input.templates.find(t => t.templateId === 'GB').exercises.find(row => row.entryId === 317);
  delete gb.sets; delete gb.reps; delete gb.rir; delete gb.restSec; gb.rows = DROP_ROWS(50);
  return input;
}
// Previous plan: the DELOAD week (W6, listed FIRST, short warm-up, one 25 s stretch without sides) and the working week W5
// (45 s warm-up, 2 × 30 s stretching per side). The server must copy the working week.
function previousPrograms(catalog, { deloadName = true } = {}) {
  const resolve = createCatalogResolver(catalog);
  const program = (template, week, deload) => ({ code: `W${week}${template.templateId}`, name: `ABC GM1 W${week} ${template.templateId}${deload && deloadName ? ' DELOAD' : ''}`, exercises: template.exercises.map(row => {
    const hit = resolve(row.exercise);
    const timed = Number.isSafeInteger(row.durationSec) || Number.isSafeInteger(row.rows?.[0]?.durationSec);
    const section = row.section ?? 'main';
    let amount = row.durationSec ?? row.reps ?? row.rows?.[0]?.reps ?? 10;
    let count = row.sets ?? row.rows?.length ?? 1;
    let sides = row.unilateral === 'paired-symmetric' ? [1, 2] : [undefined];
    if (section === 'stretching') { count = deload ? 1 : 2; amount = deload ? 25 : 30; if (deload) sides = [undefined]; }
    if (section === 'warmup' && deload) amount = 30;
    if (section === 'main' && deload) count = Math.max(1, Math.round(count / 2));
    return { groupId: hit.id, actionLibraryId: hit.actionLibraryId, name: hit.title, sets: Array.from({ length: count }, (_, i) => sides.map(side => ({ set: i + 1, unit: timed ? 'seconds' : 'reps', rawWorkValue: amount, restSeconds: row.restSec ?? 30, ...(side ? { side } : {}) }))).flat() };
  }) });
  const templates = fixture.input.templates.filter(t => ['GA', 'DA', 'GB'].includes(t.templateId));
  return [...templates.map(t => program(t, 6, true)), ...templates.map(t => program(t, 5, false))];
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
// Preview stub: real template expansion, the validator's drop-set rule (resolved %1RM of the previous set, explicit or
// auto reps + RIR), non-empty session rationale, science coverage, then cycle preference reviews.
function gatePreview(goal, catalog) {
  const kinds = new Map(catalog.flatMap(record => record.actionLibraryVariants.map(v => [v.id, record.kind])));
  const calls = [];
  const preview = async args => {
    calls.push(structuredClone(args));
    const { args: expanded, issues } = expandCycleTemplatesCollect(args);
    if (issues.length) throw Object.assign(new Error('[plan_input_invalid] ' + JSON.stringify(issues.slice(0, 3))), { guardCode: 'plan_input_invalid' });
    for (const session of expanded.sessions) {
      if (typeof session.plan.rationale !== 'string' || !session.plan.rationale.trim()) throw Object.assign(new Error('Uzasadnienie planu jest wymagane ' + session.sessionId), { guardCode: 'plan_input_invalid' });
      for (const exercise of session.plan.exercises) {
        const kind = kinds.get(exercise.actionLibraryId);
        if (kind !== 'strength' && ['smart-rm', 'customize-manual'].includes(exercise.loadType)) throw Object.assign(new Error('[plan_input_invalid] kind ' + exercise.title), { guardCode: 'plan_input_invalid' });
        if (exercise.loadType !== 'smart-rm') continue;
        const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle';
        const resolved = exercise.sets.map(set => resolvePercent1RMSet({ reps: set.reps, rirTarget: set.rirTarget, percent1RM: set.percent1RM, percentReason: set.percentReason ?? (set.dropSet ? 'drop set' : undefined), requireReason: true, presetName, presetDefaultLevel: validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel }).percent1RM);
        exercise.sets.forEach((set, i) => { if (set.dropSet && !(resolved[i] < resolved[i - 1])) throw Object.assign(new Error(`${exercise.title}: obciążenie drop setu musi być niższe niż poprzedniej serii`), { guardCode: 'plan_input_invalid' }); });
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
const req = (result, skeleton) => result.required.map(line => {
  const [category, target, status, value] = line.split('|');
  const kind = target.split('@')[0];
  const row = skeleton.find(r => r.category === category && r.status === status && r.targets[0].target === kind);
  return { category, target: kind, status, value: value.startsWith('required') ? 'required' : value, ...(value.startsWith('required:') ? { exampleValue: value.slice(9) } : {}), targets: row?.targets };
});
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
  loadPreviousPrograms: async () => ({ programs: previousPrograms(catalog) }), recoveryBinding: async () => RECOVERY,
  preferenceFields: async () => requiredCyclePreferenceFields({ exercisePreferences: 'Bez martwego ciągu klasycznego.' }), ...extra });

test('709/scenario: drop sets with auto %1RM before them, deload in the previous plan, no rationale → preview in ≤3 calls', async t => {
  const catalog = kindCatalog();
  const gate = gatePreview(fixture.input.goal, catalog);
  const store = memoryStore();
  const d = deps(catalog, gate, store);
  let calls = 0;
  const first = await runBuildCycle(continuationInput(), d); calls++;
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d);
  assert.equal(first.status, 'needs_science', JSON.stringify(first.issues?.slice(0, 4)));
  assert.equal(first.issueCount ?? 0, 0);
  assert.equal(first.autoFixCounts.rationale_generated, 4, 'rationale written by the server for every template');
  assert.equal(first.autoFixCounts.dropSet_load_set, 1, 'only the drop set without its own load is set');
  const dropFix = first.autoFixesNew.find(fix => fix.code === 'dropSet_load_set');
  assert.deepEqual([dropFix.templateId, dropFix.previousPercent1RM, dropFix.percent1RM], ['GA', 66, 55]);
  assert.deepEqual(first.requiredPreferenceReviews, [{ field: 'exercisePreferences' }], 'preference reviews up front');
  const sources = first.autoFixesNew.filter(fix => fix.code === 'sections_added');
  assert.ok(sources.length >= 3);
  for (const fix of sources.filter(fix => fix.templateId !== 'DB')) { assert.match(fix.warmup + fix.stretching, /previous_plan:W5/); assert.doesNotMatch(fix.warmup + fix.stretching, /W6|deload/); }
  const stored = await store.peek(first.cycleDraftRef);
  const gaStretch = stored.templates.find(t => t.templateId === 'GA').exercises.filter(e => e.section === 'stretching');
  assert.ok(gaStretch.length && gaStretch.every(e => e.sets === 2 && e.durationSec === 30 && e.unilateral === 'paired-symmetric'), JSON.stringify(gaStretch));
  assert.ok(stored.templates.find(t => t.templateId === 'GA').exercises.filter(e => e.section === 'warmup').every(e => e.durationSec === 45));
  assert.ok(bytes(first) < 24_500, /* 717: + steps and one ready nextCall skeleton */ 'first ' + bytes(first)); // 710: + sourceFormat (sharedEvidence fields up front); 712: + holidays, balanceFix, prog outside the 16 balance slots
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, ...scienceFromRequired(req(full, full.scienceSkeleton.skeleton)), preferenceReviews: [{ field: 'exercisePreferences', decision: 'reviewed-compatible', rationale: 'Plan nie zawiera klasycznego martwego ciągu.' }] }, d); calls++;
  assert.equal(second.status, 'preview', second.error?.slice(0, 1500) ?? JSON.stringify(second.issues ?? second.missing));
  assert.ok(bytes(second) < 14_000, /* 745: changed isolation rows in every block */ 'preview ' + bytes(second));
  assert.ok(calls <= 3);
  t.diagnostic('bytes first=' + bytes(first) + ' preview=' + bytes(second) + ' calls=' + calls);
  const sent = gate.calls.at(-1);
  const ga = sent.sessionTemplates.find(t => t.templateId === 'GA').plan.exercises.find(e => e.entryId === 114);
  // 745: a later exercise for the same muscle in the session (after the bench press) starts one level lower
  assert.deepEqual(ga.sets.map(set => set.percent1RM), [62, 62, 62, 62, 55]);
  const gb = sent.sessionTemplates.find(t => t.templateId === 'GB').plan.exercises.find(e => e.entryId === 317);
  assert.equal(gb.sets.at(-1).percent1RM, 50, 'explicit drop set kept');
  assert.ok(sent.sessionTemplates.every(t => t.plan.rationale.length > 20));
});

test('709/1: drop set — the validator rule (resolved %1RM), values in the message, autoFix only without an explicit load', () => {
  const resolveExercise = createCatalogResolver(kindCatalog());
  // previous: 12 reps, RIR 1 → level 13 → 66 % (auto); 55 and 50 are lower → OK (1.0.708 rejected both)
  assert.deepEqual(effectivePercent1RM({ unit: 'reps', reps: 12, rirTarget: 1 }, 'Gain Muscle'), { percent1RM: 66, source: 'auto' });
  assert.equal(dropSetLoadCheck({ unit: 'reps', reps: 12, rirTarget: 1, percent1RM: 50 }, { unit: 'reps', reps: 12, rirTarget: 1 }, { loadType: 'smart-rm', presetName: 'Gain Muscle' }).lower, true);
  // a drop row with only reps/RIR resolves to the same 66 % → not lower → server sets 55 (≤ previous − 10 pp)
  const input = continuationInput();
  const compiled = compileBuildCycle(input, { resolveExercise });
  assert.ok(!compiled.issues.some(issue => issue.problem === 'dropSet_load_not_lower'), JSON.stringify(compiled.issues.slice(0, 3)));
  assert.ok(!checkPlanDraft(compiled.args).issues.some(issue => issue.problem === 'dropSet_load_not_lower'), 'expanded sessions agree');
  // explicit drop load that is not lower: the user's choice stays, the issue gives both values and the highest allowed drop
  const explicit = continuationInput();
  explicit.templates.find(t => t.templateId === 'GB').exercises.find(row => row.entryId === 317).rows[4].percent1RM = 70;
  const issue = compileBuildCycle(explicit, { resolveExercise }).issues.find(row => row.problem === 'dropSet_load_not_lower');
  assert.deepEqual([issue.previousPercent1RM, issue.previousPercentSource, issue.dropPercent1RM, issue.dropPercentSource, issue.maxDropPercent1RM], [66, 'auto', 70, 'explicit', 65]);
  assert.match(issue.hint, /66%1RM/); assert.match(issue.hint, /najwyżej 65%1RM/);
  // previous set already at the preset minimum: no autoFix possible, the message says so
  const floor = continuationInput();
  const row = floor.templates.find(t => t.templateId === 'GA').exercises.find(r => r.entryId === 114);
  row.rows[3] = { ...row.rows[3], percent1RM: 50, percentReason: 'Lekko.' };
  const atMin = compileBuildCycle(floor, { resolveExercise }).issues.find(r => r.problem === 'dropSet_load_not_lower');
  assert.equal(atMin.maxDropPercent1RM, null); assert.match(atMin.hint, /minimum presetu \(50%\)/);
  // Customize: a drop row without kg gets ~25 % less, down to the device step
  const custom = continuationInput();
  const c = custom.templates.find(t => t.templateId === 'GA').exercises.find(r => r.entryId === 114);
  c.rows = [{ reps: 12, rir: 2, restSec: 0, mode: 1, weight: 20, weightUnit: 'kg' }, { reps: 12, rir: 1, restSec: 90, mode: 1, technique: 'dropSet' }];
  const customOut = compileBuildCycle(custom, { resolveExercise });
  assert.deepEqual(customOut.args.sessionTemplates.find(t => t.templateId === 'GA').plan.exercises.find(e => e.entryId === 114).sets.map(set => set.weight), [20, 15]);
});

test('709/2: warm-up/stretching come from the WORKING week of the previous plan, also when the deload is not named', async () => {
  const catalog = kindCatalog();
  const resolveExercise = createCatalogResolver(catalog);
  for (const deloadName of [true, false]) {
    const { input, autoFixes } = await addMissingSections(continuationInput(), { resolveExercise, loadPreviousPrograms: async () => ({ programs: previousPrograms(catalog, { deloadName }) }) });
    const ga = autoFixes.find(fix => fix.templateId === 'GA');
    assert.match(ga.stretching, /previous_plan:W5GA$/, JSON.stringify(ga));
    const stretch = input.templates.find(t => t.templateId === 'GA').exercises.filter(e => e.section === 'stretching');
    assert.ok(stretch.every(e => e.sets === 2 && e.durationSec === 30 && e.unilateral === 'paired-symmetric'));
  }
  // only a deload program available: still used (marked), better than nothing from the previous plan
  const onlyDeload = previousPrograms(catalog).filter(program => /W6/.test(program.code));
  const { autoFixes } = await addMissingSections(continuationInput(), { resolveExercise, loadPreviousPrograms: async () => ({ programs: onlyDeload }) });
  assert.match(autoFixes.find(fix => fix.templateId === 'GA').stretching, /W6GA:deload/);
});

test('709/3: everything required in the FIRST result — needs_fixes also lists science and preference reviews', async t => {
  const catalog = kindCatalog();
  const gate = gatePreview(fixture.input.goal, catalog);
  const store = memoryStore();
  const d = deps(catalog, gate, store, { preferenceFields: async () => requiredCyclePreferenceFields({ bodyweightPreference: 'ask', exercisePreferences: 'Bez martwego ciągu.' }) });
  const input = continuationInput();
  input.templates.find(t => t.templateId === 'GB').exercises.find(row => row.entryId === 317).rows[4].percent1RM = 70;
  const first = await runBuildCycle(input, d);
  assert.equal(first.status, 'needs_fixes');
  assert.ok(Array.isArray(first.required) && first.required.length > 5, 'science required lines in needs_fixes');
  assert.ok(first.missing.length > 0 && first.researchCalls?.length >= 1);
  assert.deepEqual(first.requiredPreferenceReviews, [{ field: 'bodyweightPreference', userAnswerRequired: true }, { field: 'exercisePreferences' }]);
  assert.ok(bytes(first) < 24_000, 'first ' + bytes(first));
  // pure rule: same fields as the preview assessment, nothing for yes/empty
  assert.deepEqual(requiredCyclePreferenceFields({ absPreference: 'yes', obliquesPreference: 'no', supersetPreferences: '  ' }), [{ field: 'obliquesPreference' }]);
  // one correction call with everything → preview (2 calls)
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, templates: [{ templateId: 'GB', exercises: continuationInput().templates.find(t => t.templateId === 'GB').exercises }], ...scienceFromRequired(req(first, first.scienceSkeleton.skeleton)),
    preferenceReviews: [{ field: 'exercisePreferences', decision: 'reviewed-compatible', rationale: 'Zgodne.' }, { field: 'bodyweightPreference', decision: 'reviewed-compatible', rationale: 'Użytkownik potwierdził.', userConfirmed: true }] }, d);
  assert.equal(second.status, 'preview', second.error?.slice(0, 1200) ?? JSON.stringify(second.issues ?? second.missing));
  // a compact intermediate result stays under 8 KB
  const again = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef }, d);
  assert.ok(bytes(again) < 8_000, 'intermediate ' + bytes(again));
  t.diagnostic('bytes needs_fixes first=' + bytes(first) + ' intermediate=' + bytes(again) + ' preview=' + bytes(second));
  assert.ok(server.includes("'gm_coach_find_research_in_batches','gm_coach_build_cycle'].includes"), 'build_cycle results are sent as compact JSON');
  assert.ok(server.includes('preferenceFields') && server.includes('requiredCyclePreferenceFields('), 'server wires preference fields');
});

test('709/5: dose regression between working blocks (changes are relative to the template) → needsAttention', async () => {
  const catalog = kindCatalog();
  const input = continuationInput();
  input.blocks.find(block => block.blockId === 'A2').changes.push({ templateId: 'DB', exercise: 417, durationSec: 50 });
  const compiled = compileBuildCycle(input, { resolveExercise: createCatalogResolver(catalog) });
  const found = blockDoseRegressions(compiled.args);
  const plank = found.find(row => row.templateId === 'DB' && row.exercise === 417);
  assert.deepEqual([plank.from, plank.to, plank.change], ['A2', 'I1', 's 50→45']);
  // fewer reps at a higher automatic %1RM (intensity block) is not a regression
  assert.ok(!found.some(row => row.templateId === 'GA' && row.exercise === 111), JSON.stringify(found));
  // the deload week is never compared
  assert.ok(!found.some(row => /deload/.test(row.to)));
  const gate = gatePreview(fixture.input.goal, catalog);
  const first = await runBuildCycle(input, deps(catalog, gate, memoryStore()));
  assert.ok(first.needsAttention.regressions.some(line => line.startsWith('DB:417') && /A2→I1: s 50→45/.test(line)), JSON.stringify(first.needsAttention));
  assert.match(first.needsAttention.regressionNote, /względem szablonu/);
});

test('709/6: new test file registered', () => {
  assert.ok(read('../plugin/scripts/plugin-files.txt').split(/\r?\n/).includes('tests/speed-709.test.mjs'));
});
