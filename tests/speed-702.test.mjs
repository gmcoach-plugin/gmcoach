import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expandCycleSessionTemplates, expandCycleTemplatesCollect, checkPlanDraft } from '../plugin/cycle-session-templates.mjs';
import { NON_OVERRIDABLE_GUARDS, classifyGuardError } from '../plugin/user-override.mjs';

const server = readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
const evidenceSource = readFileSync(new URL('../plugin/training-evidence.mjs', import.meta.url), 'utf8');
const set = (extra = {}) => ({ unit: 'reps', reps: 10, rirTarget: 2, mode: 1, restSeconds: 90, ...extra });
const plan = id => ({ name: `S${id}`, exercises: [{ id, actionLibraryId: 100 + id, smartRmPresetName: 'Gain Muscle', sets: [set(), set(), set()] }] });
const cycle = (extra = {}) => ({ startDate: '2026-12-07', totalWeeks: 6, organization: {},
  sessionTemplates: [{ templateId: 'A', dayOffset: 0, plan: plan(1) }, { templateId: 'B', dayOffset: 3, plan: plan(2) }],
  blocks: [{ blockId: 'b1', weeks: [1, 2], changes: [] }, { blockId: 'b2', weeks: [3, 4], changes: [{ sets: 4, reps: 8, rir: 1 }] }, { blockId: 'dl', weeks: [5, 6], changes: [{ templateId: 'A', sets: 2, restSec: 120 }] }], ...extra });

test('702/1: sessionTemplates+blocks rozwijają się do sesji per blok i occurrences per tydzień', () => {
  const { args, expansion } = expandCycleSessionTemplates(cycle());
  assert.equal(args.sessions.length, 6);
  assert.equal(args.occurrences.length, 12);
  assert.equal(expansion.sessions, 6);
  assert.ok(!('sessionTemplates' in args) && !('blocks' in args));
  const b2 = args.sessions.find(s => s.sessionId === 'A.b2').plan.exercises[0];
  assert.equal(b2.sets.length, 4);
  assert.ok(b2.sets.every(s => s.reps === 8 && s.rirTarget === 1));
  const dlA = args.sessions.find(s => s.sessionId === 'A.dl').plan.exercises[0], dlB = args.sessions.find(s => s.sessionId === 'B.dl').plan.exercises[0];
  assert.equal(dlA.sets.length, 2); assert.equal(dlA.sets[0].restSeconds, 120);
  assert.equal(dlB.sets.length, 3, 'zmiana z templateId nie dotyka innego szablonu');
  assert.deepEqual(args.occurrences.slice(0, 2).map(o => [o.date, o.sessionId]), [['2026-12-07', 'A.b1'], ['2026-12-10', 'B.b1']]);
  assert.equal(args.occurrences.at(-1).date, '2027-01-14');
  // template not mutated
  assert.equal(cycle().sessionTemplates[0].plan.exercises[0].sets.length, 3);
});

test('702/1: occurrences z templateId+blockId mapują się na sessionId; nieznana para ma kod', () => {
  const { args } = expandCycleSessionTemplates(cycle({ occurrences: [{ occurrenceId: 'x', date: '2026-12-07', templateId: 'A', blockId: 'b1' }] }));
  assert.equal(args.occurrences[0].sessionId, 'A.b1');
  assert.deepEqual(args.sessions.map(s => s.sessionId), ['A.b1']);
  assert.throws(() => expandCycleSessionTemplates(cycle({ occurrences: [{ occurrenceId: 'x', date: '2026-12-07', templateId: 'A', blockId: 'zz' }] })), e => e.guardDetails.inputIssues.some(i => i.problem === 'template_block_pair_unknown'));
});

test('702/1+4: błędy szablonów i zmian zbierane naraz z kodami i nextAction', () => {
  const bad = cycle({ blocks: [{ blockId: 'b1', weeks: [1, 2, 2 + 1], changes: [{ exercise: 99, reps: 5 }, { percent1RM: 63 }, { foo: 1 }, { technique: 'dropSet' }] }, { blockId: 'b1', weeks: [3] }] });
  assert.throws(() => expandCycleSessionTemplates(bad), error => {
    assert.equal(error.guardCode, 'plan_input_invalid');
    assert.equal(classifyGuardError(error), 'plan_input_invalid');
    const problems = error.guardDetails.inputIssues.map(i => `${i.code}:${i.problem}`);
    for (const p of ['cycle_block_change_invalid:exercise_not_in_template', 'cycle_block_change_invalid:percent1RM_off_curve', 'cycle_block_change_invalid:unknown_fields', 'cycle_block_change_invalid:dropSet_requires_setIndexes', 'cycle_template_invalid:duplicate_blockId', 'cycle_template_invalid:weeks_without_block']) assert.ok(problems.includes(p), p);
    assert.match(error.guardDetails.nextAction, /naraz/);
    return true;
  });
  assert.match(NON_OVERRIDABLE_GUARDS.plan_input_invalid, /cycle_template_invalid/);
  assert.match(NON_OVERRIDABLE_GUARDS.plan_input_invalid, /cycle_block_change_invalid/);
  assert.equal(expandCycleTemplatesCollect({ sessions: [] }).expansion, null, 'bez trybu szablonów wejście bez zmian');
});

test('702/1: serwer rozwija szablony przed pełną walidacją i nie omija jej', () => {
  const start = server.indexOf("case 'speediance_preview_training_cycle': {");
  const body = server.slice(start, start + 5000);
  assert.ok(body.indexOf('expandCycleSessionTemplates') < body.indexOf('validateCyclePreviewInput('));
  assert.match(body, /prepareTrainingCycle\(input, profile/);
  assert.match(server, /{ sessionTemplates: sessionTemplatesSchema, blocks: templateBlocksSchema }/);
});

test('702/2: preferenceReviews na poziomie cyklu jest aliasem cyclePreferenceReviews', () => {
  const start = server.indexOf("case 'speediance_preview_training_cycle': {");
  assert.match(server.slice(start, start + 1700), /cyclePreferenceReviews: \[\.\.\.\(restArgs\.cyclePreferenceReviews/);
});

test('702/3: exercise_selection bez actionLibraryId uzupełniany tylko jednoznacznie', async () => {
  const { exerciseSelectionAutofill } = await import(`data:text/javascript,${encodeURIComponent(evidenceSource.slice(evidenceSource.indexOf('function exerciseSelectionAutofill'), evidenceSource.indexOf('function exerciseSelectionDiff')) + 'export { exerciseSelectionAutofill };')}`);
  const wanted = JSON.stringify({ catalogId: 1, entryId: 1, title: 'Press', actionLibraryId: 101, section: 'main' });
  assert.equal(exerciseSelectionAutofill(JSON.stringify({ catalogId: 1, entryId: 1, title: 'Press', section: 'main' }), wanted), true);
  assert.equal(exerciseSelectionAutofill(JSON.stringify({ catalogId: 1, entryId: 1, title: 'Press', actionLibraryId: 102, section: 'main' }), wanted), false, 'inna wartość = mismatch jak dziś');
  assert.equal(exerciseSelectionAutofill(JSON.stringify({ catalogId: 2, entryId: 1, title: 'Press', section: 'main' }), wanted), false, 'inne klucze muszą się zgadzać');
  assert.equal(exerciseSelectionAutofill('nie json', wanted), false);
});

test('702/9: gm_coach_check_plan_draft zwraca wszystkie problemy naraz', () => {
  const draft = cycle();
  draft.sessionTemplates[0].plan.exercises[0].actionLibraryId = undefined;
  draft.sessionTemplates[1].plan.exercises[0].sets[1] = set({ percent1RM: 63, dropSet: true, restSeconds: 60 });
  const result = checkPlanDraft({ ...draft, maxSessionMinutes: 5 });
  const codes = new Set(result.issues.map(i => i.code));
  for (const c of ['action_library_id_missing', 'percent1RM_off_curve', 'technique_not_serializable', 'time_budget']) assert.ok(codes.has(c), c);
  assert.equal(result.ok, false); assert.equal(result.scientificApproval, false);
  const missing = checkPlanDraft({ plan: plan(1) });
  assert.equal(missing.ok, true);
  assert.match(server, /name: 'gm_coach_check_plan_draft'/);
  assert.match(server, /TOOL_READ_ONLY_LOCAL = new Set\(\["gm_coach_check_plan_draft"/);
});

test('702/4: brakujące sesje w occurrences mają nextAction z listą', () => {
  assert.match(server, /Podaj plan, programPreviewId albo sessionTemplates dla wszystkich sesji/);
});

import { compactToolResult, compactBaselines, planAssumptionsFrom, COMPACT_RESULT_TOOLS } from '../plugin/compact-results.mjs';

test('702/B: decyzje celujące w blok "*.blockId" rozwijają się na sesje bloku; nieznany blok ma kod', () => {
  const decision = { category: 'exercise_selection', value: 'v', targets: [{ sessionId: '*.b2', target: 'exercise:1' }, { sessionId: 'A.b1', target: 'exercise:1' }] };
  const { args } = expandCycleSessionTemplates(cycle({ sharedDecisionEvidence: [decision] }));
  assert.deepEqual(args.sharedDecisionEvidence[0].targets.map(t => t.sessionId), ['A.b2', 'B.b2', 'A.b1']);
  assert.throws(() => expandCycleSessionTemplates(cycle({ sharedDecisionEvidence: [{ ...decision, targets: [{ sessionId: '*.zz', target: 'plan' }, { sessionId: 'A.b1', target: 'plan' }] }] })),
    e => e.guardDetails.inputIssues.some(i => i.problem === 'wildcard_block_unknown'));
});

test('702/B: mismatch w cyklu zwraca expectedDecisionsAllSessions bez auto-akceptacji', () => {
  const start = server.indexOf("case 'speediance_preview_training_cycle': {");
  const body = server.slice(start, start + 4500);
  assert.match(body, /expectedDecisionsAllSessions: collectCycleExpectedDecisions\(input\)/);
  const fn = server.slice(server.indexOf('function collectCycleExpectedDecisions('), server.indexOf('function publicTrainingCycle('));
  assert.match(fn, /deriveExpectedEvidenceBindings/);
  assert.match(fn, /serwer nie akceptuje ich automatycznie/);
  assert.doesNotMatch(fn, /decisionEvidence\s*=/, 'nie przepisuje decyzji');
});

test('702/A: podgląd cyklu bez ocen preferencji zwraca jedną listę dla całego cyklu', () => {
  const start = server.indexOf("case 'speediance_preview_training_cycle': {");
  const body = server.slice(start, start + 4000);
  assert.ok(body.indexOf('prepareCyclePreferenceReviews(input, profile)') < body.indexOf('prepareTrainingCycle(input, profile'));
  const fn = server.slice(server.indexOf('async function prepareCyclePreferenceReviews('), server.indexOf('function collectCycleExpectedDecisions('));
  for (const p of [/scopeDigest: cycleHash\(requiredPreferenceReviews\)/, /writeReady: false/, /approvalIssued: false/, /unresolved-review-required/]) assert.match(fn, p);
  assert.doesNotMatch(fn, /cyclePreviews\.set/, 'bez previewId');
});

test('702/5: kompaktowe wyniki domyślnie, detail:"full" w schemacie i na warstwie odpowiedzi', () => {
  for (const name of ['gm_coach_prepare_plan_inputs', 'speediance_preview_program', 'speediance_preview_training_cycle', 'speediance_search_exercises', 'gm_coach_get_saved_plan_baselines']) assert.ok(COMPACT_RESULT_TOOLS.has(name), name);
  const preview = { previewId: 'p'.repeat(48), approvalExpiresAt: 'x', payload: { big: 'x'.repeat(5000) }, preferenceCompliance: { status: 'resolved', checks: [1, 2] }, decisionEvidence: [1, 2, 3], evidence: [{ id: 'e1', title: 'T', url: 'u', finding: 'long' }] };
  const compact = compactToolResult('speediance_preview_program', preview);
  assert.equal(compact.previewId, preview.previewId);
  assert.equal(compact.payload, undefined);
  assert.deepEqual(compact.preferenceCompliance, { status: 'resolved', checkCount: 2 });
  assert.deepEqual(compact.decisionEvidence, { count: 3 });
  assert.deepEqual(compact.evidence, [{ id: 'e1', title: 'T', url: 'u' }]);
  assert.equal(compact.detail, 'compact');
  assert.ok(compact.omittedForCompactness.some(o => o.key === 'payload'));
  const search = compactToolResult('speediance_search_exercises', { exercises: [{ id: 1, actionLibraryId: 2, title: 'Row', description: 'd'.repeat(500), variants: [{ actionLibraryId: 3, title: 'V', blob: { a: 1 } }] }] });
  assert.deepEqual(search.exercises[0], { id: 1, actionLibraryId: 2, title: 'Row', variants: [{ actionLibraryId: 3, title: 'V' }] });
  assert.equal(compactToolResult('speediance_get_today', { a: 1 }).a, 1);
  const base = compactBaselines({ programs: [{ code: 'c', name: 'n', baseDigest: 'd', exercises: [{ groupId: 1, actionLibraryId: 2, name: 'x', sets: [{ reps: 10 }, { reps: 8 }, { reps: 6 }] }] }] });
  assert.deepEqual(base.programs[0].exercises[0], { groupId: 1, actionLibraryId: 2, name: 'x', setCount: 3, firstSet: { reps: 10 }, lastSet: { reps: 6 } });
  assert.match(server, /fullDetail = compactable && rawToolArgs\.detail === 'full'/);
  assert.match(server, /tool\.inputSchema\.properties\.detail = detailProperty/);
});

test('702/7: wspólne evidence cyklu i 30-dniowy cache wyszukiwań (klucz = zapytanie, bez danych osobowych)', () => {
  assert.match(server, /searchCacheTtlMs: 30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(server, /sharedEvidence: \{ type: 'array', maxItems: 12/);
  const start = server.indexOf("case 'speediance_preview_training_cycle': {");
  const body = server.slice(start, start + 2500);
  assert.match(body, /!Object\.hasOwn\(session\.plan, 'evidence'\)/, 'nie nadpisuje evidence sesji');
  assert.ok(body.indexOf('sharedEvidence') < body.indexOf('validateCyclePreviewInput('), 'każda sesja nadal przechodzi pełną walidację');
});

test('702/8+11: prepare_plan_inputs zwraca kandydatów wariantów, dozwolone %1RM i zapamiętane założenia', () => {
  assert.match(server, /planned_exercises:\{type:'array',maxItems:20/);
  assert.match(server, /variantCandidates, allowedPercent1RM/);
  const saved = planAssumptionsFrom({ profile: 'x', profileData: { primaryGoal: 'masa', sessionsPerWeek: 3, sessionMinutes: 45, exercisePreferences: 'lubi wiosłowanie', ageYears: 40 } });
  assert.equal(saved.status, 'saved');
  assert.deepEqual(Object.keys(saved.assumptions), ['primaryGoal', 'sessionsPerWeek', 'sessionMinutes', 'exercisePreferences']);
  assert.match(saved.confirmation, /jednym kliknięciem/);
  assert.equal(planAssumptionsFrom({}).status, 'none-saved');
  assert.deepEqual(planAssumptionsFrom({ profileData: { primaryGoal: 'siła' } }).missing, ['sessionsPerWeek', 'sessionMinutes']);
});
