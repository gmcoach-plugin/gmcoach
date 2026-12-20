import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { assertNoUnserializedTechniqueInstructions } from '../plugin/training-evidence.mjs';
import { classifyGuardError, describeGuard, guardErrorPayload, NON_OVERRIDABLE_GUARDS } from '../plugin/user-override.mjs';

const serverSource = readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
function extract(name) {
  const start = serverSource.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return serverSource.slice(start, serverSource.indexOf('\n}\n', start) + 2);
}
function validator() {
  const ctx = { cycleJsonClone: value => JSON.parse(JSON.stringify(value)), cycleExactKeys: () => {}, assertCycleSessionPlanKeys: () => {}, cycleSessionPlanPropertyKeys: [],
    deriveTrainingCyclePrescription: () => ({}), validateCycleOrganization: () => {}, cycleHash: () => 'h' };
  vm.runInNewContext(`${extract('validateCyclePreviewInput')}\nthis.f = validateCyclePreviewInput;`, ctx);
  return ctx.f;
}
const plan = { name: 'x', exercises: [] };

test('701: podgląd cyklu wskazuje sessionId bez definicji (przypadek z logu 1.0.700) z kodem plan_input_invalid', () => {
  const validate = validator();
  const input = { startDate: '2026-12-21', totalWeeks: 2, sessions: [{ sessionId: 'T1GA', plan }],
    occurrences: [{ occurrenceId: 'w1-ga', date: '2026-12-21', sessionId: 'T1GA' }, { occurrenceId: 'w1-da', date: '2026-12-22', sessionId: 'T1DA' }, { occurrenceId: 'w2 ga', date: '2026-12-28', sessionId: 'T1GA' }] };
  assert.throws(() => validate(input), error => {
    assert.equal(error.guardCode, 'plan_input_invalid');
    assert.equal(error.inputIssueCode, 'cycle_occurrence_invalid');
    assert.match(error.message, /^Invalid occurrence or unreferenced session\./);
    assert.match(error.message, /T1DA/);
    assert.match(error.message, /"w2 ga"/);
    assert.deepEqual([...error.guardDetails.missingSessionIds], ['T1DA']);
    assert.deepEqual([...error.guardDetails.definedSessionIds], ['T1GA']);
    assert.equal(error.guardDetails.inputIssueCount, 2);
    assert.equal(classifyGuardError(error), 'plan_input_invalid');
    return true;
  });
});

test('701: nieużyta sesja, zduplikowany sessionId, limity i deload mają kody', () => {
  const validate = validator();
  const occ = [{ occurrenceId: 'a', date: '2026-12-21', sessionId: 'A' }];
  assert.throws(() => validate({ sessions: [{ sessionId: 'A', plan }, { sessionId: 'B', plan }], occurrences: [...occ, { occurrenceId: 'b', date: '2026-12-22', sessionId: 'A' }] }),
    e => e.inputIssueCode === 'cycle_session_unreferenced' && /Every cycle session must occur/.test(e.message) && /: B\./.test(e.message));
  assert.throws(() => validate({ sessions: [{ sessionId: 'A', plan }, { sessionId: 'A', plan }], occurrences: [...occ, ...occ] }),
    e => e.inputIssueCode === 'cycle_session_id_invalid' && /powtórzony/.test(e.message));
  assert.throws(() => validate({ sessions: [], occurrences: occ }), e => e.inputIssueCode === 'cycle_limits_invalid' && /sessions=0/.test(e.message));
  assert.throws(() => validate({ sessions: [{ sessionId: 'A', plan }, { sessionId: 'B', plan }], occurrences: occ }), e => e.inputIssueCode === 'cycle_limits_invalid' && /Cycle definitions exceed/.test(e.message));
  assert.throws(() => validate({ totalWeeks: 2, deload: { week: 1, baselineWeek: 1 }, sessions: [{ sessionId: 'A', plan }], occurrences: occ }), e => e.inputIssueCode === 'cycle_deload_invalid');
  const ok = validate({ totalWeeks: 2, sessions: [{ sessionId: 'A', plan }], occurrences: occ });
  assert.equal(ok.sessions.length, 1);
  for (const code of ['cycle_occurrence_invalid', 'cycle_session_unreferenced', 'cycle_session_id_invalid', 'cycle_limits_invalid', 'cycle_deload_invalid']) assert.match(NON_OVERRIDABLE_GUARDS.plan_input_invalid, new RegExp(code));
});

const base = { planName: 'Plan', rationale: 'Plan.', warmup: { status: 'omitted_user_preference', items: [] }, postWorkoutStretching: { status: 'omitted_user_preference', items: [] } };
const set = (extra = {}) => ({ unit: 'reps', reps: 8, mode: 1, rest: 90, ...extra });

test('701: intensity_techniques — applied z kanoniczną wartością set-rows przechodzi, sprzeczne decyzje nadal blokują z kodem', () => {
  const exercises = [{ id: 10, title: 'Press', sets: [set(), set({ rest: 20 }), set()] }];
  const canonical = 'set-rows:10:rest-pause-cluster@2-3';
  assert.doesNotThrow(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises, decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: canonical, status: 'applied', reasoning: 'Rest-pause zapisany jako osobne serie.' }] }));
  for (const decision of [{ value: canonical, status: 'not_used' }, { value: 'not_used', status: 'not_used' }, { value: 'set-rows:10:rest-pause-cluster@1-2', status: 'applied' }]) {
    assert.throws(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises, decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', ...decision }] }), error => {
      assert.equal(error.guardCode, 'technique_not_serializable');
      assert.match(error.message, /nie zgadza się z seriami planu/);
      assert.deepEqual(error.guardDetails.detectedSetRows, ['10:rest-pause-cluster@2-3']);
      assert.deepEqual(error.guardDetails.required, { value: canonical, status: 'applied' });
      assert.equal(guardErrorPayload(error.guardCode).overridable, false);
      assert.match(describeGuard(error.guardCode), /nie do pominięcia/);
      return true;
    });
  }
  assert.throws(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises: [{ id: 10, title: 'Press', sets: [set(), set()] }], decisionEvidence: [] }),
    e => e.guardCode === 'technique_not_serializable' && /brak decyzji/.test(e.message) && e.guardDetails.detectedSetRows.length === 0 && /value:"not_used"/.test(e.message));
  assert.throws(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises: [{ id: 10, title: 'Press', sets: [set(), set()] }], decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: canonical, status: 'applied' }] }),
    e => e.guardCode === 'technique_not_serializable' && /musi mieć wartość i status not_used/.test(e.message));
  assert.doesNotThrow(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises: [{ id: 10, title: 'Press', sets: [set(), set()] }],
    decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: 'not_used', status: 'not_used' }] }));
});

test('701: dropSet:true z niższym kg jest drop-setem z wierszy serii; tekstowa technika bez wierszy nadal blokowana', () => {
  const exercises = [{ id: 11, title: 'Press drop set', sets: [set({ weightKg: 30, rest: 0 }), set({ weightKg: 24, dropSet: true })] }];
  assert.doesNotThrow(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises, decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: 'set-rows:11:drop-set@1-2', status: 'applied' }] }));
  assert.throws(() => assertNoUnserializedTechniqueInstructions({ ...base, exercises, decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: 'not_used', status: 'not_used' }] }), e => e.guardCode === 'technique_not_serializable');
  // Rest-pause opisany tylko tekstem (zwykłe serie z długą przerwą) pozostaje niezapisywalny.
  assert.throws(() => assertNoUnserializedTechniqueInstructions({ ...base, planName: 'Plan rest-pause', exercises: [{ id: 12, title: 'Press', sets: [set(), set()] }], decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: 'not_used', status: 'not_used' }] }), /rest-pause/);
  // Rest-pause odzwierciedlony w wierszach serii może być nazwany w tytule.
  assert.doesNotThrow(() => assertNoUnserializedTechniqueInstructions({ ...base, planName: 'Plan rest-pause', exercises: [{ id: 12, title: 'Press', sets: [set({ rest: 20 }), set()] }], decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: 'set-rows:12:rest-pause-cluster@1-2', status: 'applied' }] }));
  // Myo-reps nie mają odwzorowania w wierszach — dalej blokowane w tytule.
  assert.throws(() => assertNoUnserializedTechniqueInstructions({ ...base, planName: 'Plan myo-reps', exercises: [{ id: 12, title: 'Press', sets: [set({ rest: 20 }), set()] }], decisionEvidence: [{ category: 'intensity_techniques', target: 'plan', value: 'set-rows:12:rest-pause-cluster@1-2', status: 'applied' }] }), /myo-reps/);
});

test('701: podgląd cyklu przyjmuje programPreviewId z udanego podglądu sesji tego samego profilu i konta, potem pełna walidacja', async () => {
  const ctx = { programPreviewSessionPlans: new Map(), CYCLE_PREVIEW_SESSION_CACHE_MAX: 2, CYCLE_PREVIEW_SESSION_CACHE_TTL_MS: 48 * 60 * 60_000,
    cycleSessionPlanPropertyKeys: ['name', 'exercises'], resolveProfile: async () => 'p1', readProfileConfig: async () => ({ config: {}, password: '' }), fp: 'F1' };
  ctx.profileConfigFingerprint = () => ctx.fp;
  vm.runInNewContext(`${extract('rememberProgramPreviewSessionPlan')}\nasync ${extract('resolveCycleSessionPreviewRefs')}\nthis.remember = rememberProgramPreviewSessionPlan; this.resolve = resolveCycleSessionPreviewRefs;`, ctx);
  const id = 'a'.repeat(48);
  ctx.remember(id, 'p1', 'F1', { name: 'A', exercises: [{ id: 1 }], profile: 'p1', intakeAnswers: {}, scheduleDate: '2026-12-21' });
  const raw = { sessions: [{ sessionId: 'A' }], occurrences: [] };
  assert.equal(await ctx.resolve({ sessions: [{ sessionId: 'A', plan: { name: 'x' } }] }).then(r => r.sessions[0].plan.name), 'x');
  const resolved = await ctx.resolve({ ...raw, sessions: [{ sessionId: 'A', programPreviewId: id }, { sessionId: 'B', plan: { name: 'B' } }] });
  assert.deepEqual(JSON.parse(JSON.stringify(resolved.sessions)), [{ sessionId: 'A', plan: { name: 'A', exercises: [{ id: 1 }] } }, { sessionId: 'B', plan: { name: 'B' } }]);
  const rejects = (args, problem) => assert.rejects(ctx.resolve(args), e => e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'cycle_session_preview_ref_invalid' && e.guardDetails.inputIssues[0].problem === problem);
  await rejects({ sessions: [{ sessionId: 'A', programPreviewId: 'b'.repeat(48) }] }, 'unknown_or_expired');
  await rejects({ sessions: [{ sessionId: 'A', programPreviewId: id, plan: { name: 'x' } }] }, 'plan_and_programPreviewId');
  ctx.fp = 'F2';
  await rejects({ sessions: [{ sessionId: 'A', programPreviewId: id }] }, 'other_profile_or_account');
  const preview = serverSource.slice(serverSource.indexOf("case 'speediance_preview_program': {"));
  assert.match(preview.slice(0, 20000), /if \(writeReady && args\[existingTemplatePreview\] !== true && plan\.quickTestSession !== true && typeof rememberProgramPreviewSessionPlan === 'function'\) rememberProgramPreviewSessionPlan\(id, profile, fingerprint, args\);/);
  assert.match(serverSource, /const input = validateCyclePreviewInput\(typeof resolveCycleSessionPreviewRefs === 'function' \? await resolveCycleSessionPreviewRefs\(args\) : args\);/);
});

test('701: gm_coach_suggest_load tryb zbiorczy (exercises[]), błąd jednej pozycji nie przerywa reszty, poziomy %1RM w wyniku', async () => {
  const channelLoad = await import('../plugin/history-channel-load.mjs');
  const { allowedPercents } = await import('../plugin/percent-1rm.mjs');
  const start = serverSource.indexOf("case 'gm_coach_suggest_load': {");
  const end = serverSource.indexOf("case 'gm_coach_get_exercise_history':", start);
  const ctx = { ...channelLoad, allowedPercents, resolveProfile: async () => 'synthetic', buildLabattReferenceSuggestion: () => { throw new Error('unexpected'); } };
  const dispatchCase = vm.runInNewContext(`(async (name, args) => { switch (name) { ${serverSource.slice(start, end)} } })`, ctx);
  ctx.dispatch = dispatchCase;
  const row = { exerciseId: 10, exerciseName: 'Barbell Squat', movementPattern: 'squat', sessionId: 7, observedAt: '2026-11-01T10:00:00Z', set: 2, unit: 'kg', equipment: 'barbell', reps: 8, left: 20, right: 20 };
  const item = { exercise_id: 10, load_method: 'history-channel-total', unit: 'kg', set_reps: [8], channel_target: { equipment: 'barbell' }, channel_history: [row] };
  const single = await dispatchCase('gm_coach_suggest_load', item);
  const batch = await dispatchCase('gm_coach_suggest_load', { exercises: [item, { load_method: 'history-channel-total' }, item] });
  assert.equal(batch.batch, true); assert.equal(batch.count, 3); assert.equal(batch.errorCount, 1);
  assert.deepEqual([...batch.results.map(r => r.index)], [0, 1, 2]);
  assert.equal(batch.results[0].suggestedLoad, single.suggestedLoad);
  assert.match(batch.results[1].error, /exercise_id/);
  assert.deepEqual([...batch.allowedPercent1RMByPreset.Stamina], allowedPercents('Stamina'));
  assert.ok(batch.allowedPercent1RMByPreset['Gain Muscle'].includes(70) && batch.allowedPercent1RMByPreset['Gain Muscle'].includes(73) && !batch.allowedPercent1RMByPreset['Gain Muscle'].includes(72));
  await assert.rejects(dispatchCase('gm_coach_suggest_load', { exercises: [item], exercise_id: 10 }), /usuń: exercise_id/);
  await assert.rejects(dispatchCase('gm_coach_suggest_load', {}), /exercise_id .* albo exercises/);
  // Odczyt bez konta nie czeka na blokadę mutacji profilu; odczyt statystyk Speediance nadal ją bierze.
  const caseSource = serverSource.slice(start, end);
  assert.match(caseSource, /return refreshSpeedianceData \? withProfileMutationLock\(profile, runSuggestLoad\) : runSuggestLoad\(\);/);
  assert.match(caseSource, /allowedPercent1RMByPreset/);
});

test('701: %1RM spoza krzywej podaje najbliższy dozwolony poziom w presecie, bez cichego zaokrąglenia', async () => {
  const { resolvePercent1RMSet } = await import('../plugin/percent-1rm.mjs');
  assert.throws(() => resolvePercent1RMSet({ reps: 10, percent1RM: 72, presetName: 'Gain Muscle' }), /nie ma poziomu RM w krzywej; dozwolone: .*Najbliższe dozwolone w presecie Gain Muscle: 73 /);
  assert.throws(() => resolvePercent1RMSet({ reps: 10, percent1RM: 60, presetName: 'Gain Muscle' }), /Najbliższe dozwolone w presecie Gain Muscle: 58 albo 62 /);
  assert.equal(resolvePercent1RMSet({ reps: 10, percent1RM: 73, presetName: 'Gain Muscle', percentReason: 'test' }).percent1RM, 73);
});
