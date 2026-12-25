// 745 (trials on invented people, two accounts on one computer): profile of a review and of a draft, pain and forbidden movements
// before the science stage, reduction/recomposition/no goal, "stretch", one unit read per write, refusals about one detail.
// Every person, plan and account here is invented; the API is synthetic (tests/fixtures/followup-744-server.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withServer, saveInterview as saveFixture, day } from './fixtures/followup-744-server.mjs';
import { validateMovementRestrictions, validatePlanMovementRestrictions, assertPlanMovementRestrictionsAllowed, withMovementConfirmations } from '../plugin/injury-safety.mjs';
import { movementQuestion, goalQuestion, confirmedInjuryText, movementExclusions } from '../plugin/build-questions.mjs';
import { adaptToLimitations } from '../plugin/pain-plan.mjs';
import { createCatalogResolver, normalizeResistanceModeNames, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { inferSmartRmPresetName, resolveGoalBoundSmartRmPresetName, goalInterpretation } from '../plugin/goal-preset-routing.mjs';
import { auditTrainingInterview, nutritionContextEvidenceRequirement, classifyCoachingContextText } from '../plugin/coaching-profile.mjs';
import { withOperationReads, readOncePerOperation } from '../plugin/operation-read-scope.mjs';
import { createCycleDraftRefStore } from '../plugin/cycle-repair.mjs';

const saveInterview = (call, extra = {}) => saveFixture(call, { bodyweightPreference: 'no', sessionsPerWeek: 1, ...extra });
const monday = () => day(14 - ((new Date().getDay() + 6) % 7));
const main = (exercise, extra = {}) => ({ exercise, section: 'main', sets: 3, reps: 10, rir: 2, restSec: 90, ...extra });
const cycle = (extra = {}) => ({ startDate: monday(), totalWeeks: 4, deload: { week: 4, setsFactor: 0.6, rir: 4 }, goal: 'Budowa masy mięśniowej', warmupOmittedReason: 'Użytkownik nie chce rozgrzewki.', stretchingOmittedReason: 'Użytkownik nie chce rozciągania.', exerciseRotation: { all: 'kept' }, acceptSuggestions: ['prog:b2'],
  templates: [{ templateId: 'A', dayOffset: 0, title: 'Góra A', exercises: [main('Barbell Bench Press'), main('Seated Cable Row')] }], blocks: [{ blockId: 'b1', weeks: [1, 2], progression: 'Kontrola' }, { blockId: 'b2', weeks: [3, 4], progression: 'Obciążenie' }], ...extra });
/** Follows nextCall the way a careful assistant does: only what the server prepared, never userConfirmed:true for a question about pain. */
async function toPreview(call, first, limit = 5) {
  const steps = [await call('gm_coach_build_cycle', first)];
  while (steps.at(-1).value.status !== 'preview' && steps.at(-1).value.nextCall && steps.length < limit) {
    const args = structuredClone(steps.at(-1).value.nextCall.arguments); delete args.decisionFields;
    for (const key of ['sharedEvidence', 'sharedDecisionEvidence']) if (typeof args[key] === 'string') delete args[key];
    if (Array.isArray(args.preferenceReviews)) args.preferenceReviews = args.preferenceReviews.map(row => ({ ...row, rationale: 'Ruchy planu porównane z zapisaną preferencją.' }));
    steps.push(await call('gm_coach_build_cycle', { ...(first.profile ? { profile: first.profile } : {}), ...args }));
  }
  return { steps, last: steps.at(-1).value };
}
const names = rows => (rows ?? []).map(row => row.exerciseName);
const count = (log, route) => log.split('\n').filter(line => line.includes(' ' + route)).length;

// ---------- 1, 7, 12 ----------
test('745/1,7,12: two accounts — review takes the profile of its preview, a draft opens only for its own profile, the write reads the unit once', { timeout: 300_000 }, async () => {
  await withServer({ science: true }, async ({ call, requests }) => {
    for (const profile of ['ola', 'marek']) { const saved = await saveInterview((tool, args) => call(tool, { ...args, profile })); assert.equal(saved.failed, false, saved.text); }
    const { steps, last } = await toPreview(call, { profile: 'ola', ...cycle() });
    assert.equal(last.status, 'preview', JSON.stringify(last).slice(0, 1500));
    assert.equal(steps[0].value.nextCall.arguments.profile, 'ola', 'the next call names the profile');

    for (const tool of ['gm_coach_build_cycle', 'speediance_preview_training_cycle']) {
      const foreign = await call(tool, { profile: 'marek', cycleDraftRef: last.cycleDraftRef, ...(tool === 'gm_coach_build_cycle' ? { fullTables: true } : {}) });
      assert.equal(foreign.failed, true, tool); assert.doesNotMatch(foreign.text, /Bench Press|Cable Row/, tool);
    }
    assert.match((await call('gm_coach_build_cycle', { profile: 'marek', cycleDraftRef: last.cycleDraftRef, fullTables: true })).text, /innego profilu/);
    assert.match((await call('gm_coach_build_cycle', { profile: undefined, cycleDraftRef: last.cycleDraftRef, fullTables: true })).text, /Podaj jawnie argument profile/);
    assert.equal((await call('gm_coach_build_cycle', { profile: 'ola', cycleDraftRef: last.cycleDraftRef, fullTables: true })).failed, false);

    const drafted = steps.map(step => step.value.nextCall?.arguments).find(args => Array.isArray(args?.sharedDecisionEvidence) && args.sharedDecisionEvidence.length);
    const decisionEvidence = Object.entries(last.reviewBindingValues).map(([category, value]) => { const { targets: _t, ...row } = drafted.sharedDecisionEvidence.find(item => item.category === category && item.evidenceIds?.length); return { ...row, status: 'applied', value, sourceAssessments: row.sourceAssessments.map(item => ({ ...item, reviewedValue: value })), target: 'plan' }; });
    const args = { cyclePreviewId: last.cyclePreviewId, rationale: 'Ocena próbna.', evidence: drafted.sharedEvidence, decisionEvidence };
    const wrong = await call('gm_coach_review_training_cycle', { profile: 'marek', ...args, prepareStyleReview: true });
    assert.equal(wrong.failed, true); assert.match(wrong.text, /należy do profilu "ola"/);
    const prepared = await call('gm_coach_review_training_cycle', { profile: undefined, ...args, prepareStyleReview: true });
    assert.equal(prepared.failed, false, prepared.text.slice(0, 600));
    const next = prepared.value.nextCall.arguments; Object.assign(next.styleCompatibilityReview, { decision: 'reviewed-compatible', rationale: 'Układ zgodny ze stylem.' });
    const review = await call('gm_coach_review_training_cycle', { profile: 'ola', ...next });
    assert.equal(review.failed, false, review.text.slice(0, 600));

    assert.equal((await call('speediance_execute_training_cycle', { profile: 'marek', cyclePreviewId: last.cyclePreviewId, confirm: true })).failed, true, 'another profile never writes this preview');
    const before = count(await requests(), '/app/userinfo/info');
    const write = () => call('speediance_execute_training_cycle', { profile: 'ola', cyclePreviewId: last.cyclePreviewId, confirm: true }); let saved = await write(); while (saved.value?.executionStatus === 'in-progress') saved = await write(); // 745: a long write answers before the host gives up
    assert.equal(saved.failed, false, saved.text.slice(0, 800));
    const log = await requests();
    assert.equal(count(log, '/app/userinfo/info') - before, 1, 'one unit read in the whole write');
    assert.ok(log.split('\n').findLastIndex(line => line.includes('/app/v5/trainingCalendar/monthNew')) > log.split('\n').findLastIndex(line => line.startsWith('POST /app/templateReservation')), 'the calendar is read back after the last write');
  }, { accounts: ['ola', 'marek'] });
});

test('745/7: the draft store compares the draft with the profile of the call, not with the one it stores', async () => {
  const store = createCycleDraftRefStore(), binding = async profile => ({ profile: profile ?? 'marek', fingerprint: 'x' });
  const { cycleDraftRef } = store.save({ profile: 'ola', sessions: [] }, await binding('ola'));
  await assert.rejects(async () => store.merge({ cycleDraftRef }, binding), /innego profilu/);
  await assert.rejects(async () => store.merge({ cycleDraftRef, profile: 'marek' }, binding), /innego profilu/);
  assert.equal((await store.merge({ cycleDraftRef, profile: 'ola' }, binding)).profile, 'ola');
});

test('745/12: shared reads live for one listed tool call only; failures, other keys and old answers are read again', async () => {
  let reads = 0, clock = 0; const load = async () => ({ unit: ++reads });
  await readOncePerOperation('userinfo', 'a', load); await readOncePerOperation('userinfo', 'a', load); assert.equal(reads, 2, 'no scope, no sharing');
  await withOperationReads('speediance_execute_training_cycle', async () => {
    const [first, second] = await Promise.all([readOncePerOperation('userinfo', 'a', load), readOncePerOperation('userinfo', 'a', load)]);
    assert.deepEqual([first, second], [{ unit: 3 }, { unit: 3 }]); first.unit = 99; assert.equal((await readOncePerOperation('userinfo', 'a', load)).unit, 3, 'callers get copies');
    assert.equal((await readOncePerOperation('userinfo', 'other account', load)).unit, 4);
    await readOncePerOperation('history', 'a', load); await readOncePerOperation('history', 'a', load); assert.equal(reads, 6, 'a write never shares history or calendar reads');
    clock = 5 * 60_000 + 1; assert.equal((await readOncePerOperation('userinfo', 'a', load)).unit, 7, 'a long write reads the unit again');
    let failures = 0; const fail = async () => { failures++; throw new Error('x'); };
    await assert.rejects(readOncePerOperation('userinfo', 'f', fail)); await assert.rejects(readOncePerOperation('userinfo', 'f', fail)); assert.equal(failures, 2);
  }, { now: () => clock });
  await withOperationReads('speediance_update_saved_program', async () => { const at = reads; await readOncePerOperation('userinfo', 'a', load); await readOncePerOperation('userinfo', 'a', load); assert.equal(reads, at + 2); });
});

test('745/12: the progress report reads every completed session once', { timeout: 120_000 }, async () => {
  const session = [901, 904].map((id, i) => ({ actionLibraryGroupId: id, actionLibraryId: id + 1000, actionLibraryName: ['Barbell Bench Press', 'Seated Cable Row'][i], completionMethod: 1, countType: 2, finishedReps: [{ finishedCount: 10, targetCount: 10, time: 30, trainingInfoDetail: { weights: Array(10).fill(50) } }] }));
  const ids = [501, 502, 503];
  await withServer({ calendar: ids.map((trainingId, i) => ({ date: day(-3 - 4 * i), type: 3, isFinish: 1, code: 'c', title: 'Sesja', trainingId })), sessions: Object.fromEntries(ids.map(id => [id, session])) }, async ({ call, requests }) => {
    await saveInterview(call);
    const report = await call('gm_coach_get_progress_report', { consent_to_read_history: true, exercise_ids: [901, 904] });
    assert.equal(report.failed, false, report.text.slice(0, 600));
    const log = await requests();
    for (const id of ids) assert.equal(count(log, '/app/trainingInfo/cttTrainingInfoDetail/' + id), 1, String(id));
  });
});

// ---------- 2 ----------
const KNEE = 'Ból prawego kolana; unikać przysiadów i wykroków';
test('745/2: a forbidden movement stays forbidden, the rest of the plan does not', () => {
  const plan = ['Kneeling Thoracic Rotation', 'Barbell Bench Press', 'Barbell Hip Thrust', 'Barbell Romanian Deadlift', 'Hamstring Stretch'];
  for (const text of [KNEE, 'Kolano: unikać przysiadów i wykroków. Bez bólu na co dzień.', 'Ból prawego kolana przy przysiadach. Bark: nie dotyczy']) assert.equal(validateMovementRestrictions(text, plan).status, 'allowed', text);
  const squat = validateMovementRestrictions(KNEE, [...plan, 'Belt Squat', 'Bulgarian Split Squat', 'Leg Press']);
  assert.equal(squat.status, 'blocked'); assert.deepEqual([...new Set(names(squat.blocks))], ['Belt Squat', 'Bulgarian Split Squat']); assert.deepEqual(names(squat.needsConfirmation), ['Leg Press'], 'another knee exercise is asked about');
  assert.deepEqual(names(validateMovementRestrictions('Unikać martwych ciągów', plan).blocks), ['Barbell Romanian Deadlift']);
});

test('745/2: whole words — "kolano" does not name "Kneeling"; a sore region asks only about what may load it', () => {
  const result = validateMovementRestrictions('Bolesne prawe kolano', ['Kneeling Thoracic Rotation', 'Barbell Bench Press', 'Seated Barbell Row', 'Leg Extension']);
  assert.deepEqual(result.blocks, []); assert.equal(result.status, 'review-required'); assert.deepEqual(names(result.needsConfirmation), ['Kneeling Thoracic Rotation', 'Leg Extension']);
  assert.deepEqual(names(validateMovementRestrictions('Nie obciążać barku', ['Shoulder Press', 'Leg Press']).blocks), ['Shoulder Press'], 'a prohibition still blocks by name');
});

test('745/2: a confirmation opens exactly the named exercises, never a forbidden movement or a warning symptom', () => {
  const confirmed = withMovementConfirmations('Bolesne prawe kolano', ['Leg Extension']);
  assert.equal(validateMovementRestrictions(confirmed, ['Leg Extension', 'Barbell Bench Press']).status, 'allowed');
  assert.equal(validateMovementRestrictions(confirmed, ['Leg Press']).status, 'review-required');
  assert.equal(validateMovementRestrictions(withMovementConfirmations(KNEE, ['Belt Squat']), ['Belt Squat']).status, 'blocked');
  for (const text of ['Ból w klatce piersiowej', 'Drętwienie ręki przy wyciskaniu', 'Bolesne kolano; zawroty głowy']) {
    const flag = validateMovementRestrictions(withMovementConfirmations(text, ['Leg Extension']), ['Leg Extension']);
    assert.equal(flag.canProceed, false, text); assert.ok(flag.redFlag, text); assert.deepEqual(flag.needsConfirmation, []);
  }
  const many = Array.from({ length: 40 }, (_, i) => `Invented Exercise With A Long Name ${i}`), short = withMovementConfirmations('Bolesne kolano', many);
  assert.ok(short.length <= 1000); assert.equal(validateMovementRestrictions(short, many).status, 'allowed'); assert.equal(validateMovementRestrictions(short, ['Leg Press']).status, 'review-required');
  assert.throws(() => assertPlanMovementRestrictionsAllowed('Bolesne kolano', { exercises: [{ title: 'Barbell Back Squat' }] }), /Barbell Back Squat.*Bez bólu potwierdzone przez użytkownika.*Nigdy nie potwierdzaj za użytkownika/s);
  assert.equal(validatePlanMovementRestrictions(confirmed, { exercises: [{ entryId: 1, title: 'Leg Extension' }], warmup: { status: 'included', items: [{ activity: 'Serie wstępne: Leg Extension', executionRef: 1 }] } }).status, 'allowed', 'a ramp-up is asked about once');
});

const record = (n, title, muscle, accessories) => ({ id: 900 + n, title, kind: 'strength', category: 'strength', mainMuscleGroupName: muscle, equipmentMetadataAvailable: true, requiredAccessoryIds: accessories, dataStatType: 1, dataStatTypeStatus: 'available', catalogUnilateral: false, cableSetup: { isUseDevice: 1, outPositionShow: 1 }, actionLibraryVariants: [{ id: 1900 + n, title }] });
test('745/2: before science a prohibition gives a replacement, pain one question; userConfirmed counts only with the digest of the same text', () => {
  const resolve = createCatalogResolver([record(1, 'Barbell Romanian Deadlift', 'Hamstrings', [101]), record(2, 'Seated Leg Curl', 'Hamstrings', [101]), record(3, 'Barbell Stiff-Leg Deadlift', 'Hamstrings', [101]), record(4, 'Barbell Bench Press', 'Pecs', [101])]);
  const templates = [{ templateId: 'A', exercises: [main('Barbell Bench Press'), main('Barbell Romanian Deadlift')] }], ask = (injuryLimitations, input = {}) => movementQuestion({ input, templates, args: null, profileData: { injuryLimitations }, resolve });
  assert.equal(ask('Unikać martwego ciągu'), null, 'no refusal and no question');
  const changed = adaptToLimitations({ templates }, { text: 'Unikać martwego ciągu', resolve }); assert.deepEqual(changed.report.changes.map(row => [row.entryId, row.from, row.to]), [[102, 'Barbell Romanian Deadlift', 'Seated Leg Curl']]);
  assert.equal(changed.input.templates[0].exercises[1].exercise, 1902); assert.equal(changed.input.templates[0].exercises[1].sets, 3);
  const open = ask('Bolesne plecy'); assert.equal(open.status, 'needs_answer'); assert.equal(open.nextCall, undefined, 'nothing to follow without the user');
  const yes = open.question.options.find(row => row.value === 'pain_free').call.arguments;
  assert.equal(ask('Bolesne plecy', yes), null);
  assert.ok(ask('Bolesne plecy po upadku', yes), 'a changed description asks again');
  assert.equal(confirmedInjuryText({ movementReview: { userConfirmed: true, exercises: ['Leg Press'] } }, { injuryLimitations: 'Bolesne kolano' }), 'Bolesne kolano');
  assert.equal(ask('Ból w klatce piersiowej').status, 'stop');
  assert.equal(movementExclusions(KNEE)[0].blocks({ title: 'Jump Lunge' }), true, 'the rotation never brings the movement back');
});

test('745/2: build_cycle settles pain before research; the confirmed plan reaches the preview', { timeout: 180_000 }, async () => {
  await withServer({ science: true }, async ({ call, requests }) => {
    const press = [{ templateId: 'A', dayOffset: 0, title: 'Góra A', exercises: [main('Barbell Shoulder Press'), main('Seated Cable Row')] }];
    await saveInterview(call, { injuryLimitations: 'Bez wyciskania nad głowę' });
    const blocked = await call('gm_coach_build_cycle', cycle({ templates: press }));
    assert.notEqual(blocked.value.status, 'needs_fixes', blocked.text.slice(0, 800)); assert.match(JSON.stringify(blocked.value.painPlan), /Barbell Shoulder Press.*zakaz/);
    await saveInterview(call, { injuryLimitations: 'Bolesny bark' });
    const asked = await toPreview(call, cycle(), 3);
    assert.deepEqual(asked.steps.map(step => step.value.status), ['needs_answer'], 'no prepared call answers for the user');
    const answer = asked.last.question.options.find(row => row.value === 'pain_free').call.arguments, { last } = await toPreview(call, answer);
    assert.equal(last.status, 'preview', JSON.stringify(last).slice(0, 1200));
  });
});

// ---------- 3 ----------
test('745/3: reduction and recomposition give a moderate plan, a stated priority or preset wins, mixed goals are still asked about', () => {
  for (const goal of ['Redukcja', 'Rekompozycja', 'fat loss', 'chcę schudnąć', 'redukcja bez utraty masy mięśniowej']) { assert.equal(inferSmartRmPresetName(goal), 'Gain Muscle', goal); assert.match(goalInterpretation(goal), /utrzymać siłę i mięśnie/); }
  assert.equal(inferSmartRmPresetName('Redukcja z utrzymaniem siły'), 'Strength'); assert.equal(resolveGoalBoundSmartRmPresetName('Redukcja', 'Strength'), 'Strength');
  for (const goal of ['nie chcę redukcji', 'redukcja bólu pleców', 'przytyć', 'Siła i hipertrofia']) assert.equal(inferSmartRmPresetName(goal), null, goal);
  const args = { sessionTemplates: [{ plan: { exercises: [{ loadType: 'smart-rm' }] } }] };
  for (const goal of [undefined, 'przytyć']) { const asked = goalQuestion({ goal, args }); assert.deepEqual(asked.missing, ['goal']); assert.equal(asked.question.options.length, 4); for (const { value } of asked.question.options) assert.equal(goalQuestion({ goal: value, args }), null, value); }
});

test('745/3: build_cycle never loops on the goal and no needs_* answer has an empty "missing"', { timeout: 240_000 }, async () => {
  await withServer({ science: true }, async ({ call }) => {
    await saveInterview(call, { primaryGoal: 'Redukcja tkanki tłuszczowej' });
    for (const goal of ['Redukcja', undefined]) {
      const { steps, last } = await toPreview(call, cycle({ goal }));
      assert.equal(last.status, 'preview', String(goal) + JSON.stringify(last).slice(0, 800)); assert.match(last.goalInterpretation, /bilans kalorii/); assert.doesNotMatch(JSON.stringify(last.needsAttention ?? {}), /add_set:/);
      for (const { value } of steps) if (/^needs_/.test(value.status)) assert.ok(value.missing?.length, value.status);
    }
    const asked = await call('gm_coach_build_cycle', cycle({ goal: 'Siła i hipertrofia' }));
    assert.equal(asked.value.status, 'needs_answer'); assert.deepEqual(asked.value.missing, ['goal']); assert.equal(asked.value.nextCall, undefined);
    const { last } = await toPreview(call, { ...asked.value.answerCall.arguments, goal: 'Siła' }); assert.equal(last.status, 'preview', JSON.stringify(last).slice(0, 800));
  });
});

// ---------- 4 ----------
test('745/4: the skill names the section the server knows and "stretch" is accepted', async () => {
  const skill = await readFile(new URL('../plugin/skills/corrective-training/SKILL.md', import.meta.url), 'utf8');
  assert.match(skill, /section: stretching/); assert.doesNotMatch(skill, /section: stretch`/);
  const out = normalizeResistanceModeNames({ templates: [{ templateId: 'A', exercises: [{ exercise: 'Chest Stretch', section: 'stretch' }, { exercise: 'Row', section: 'main' }] }] });
  assert.deepEqual(out.templates[0].exercises.map(row => row.section), ['stretching', 'main']);
  assert.ok(buildCycleInputSchema.properties.templates.items.properties.exercises.items.properties.section.enum.includes('stretch'));
});

// ---------- 14 ----------
test('745/14: a refusal or "nie wiem" about one detail keeps the rest of the answer', () => {
  const injury = injuryLimitations => auditTrainingInterview({ injuryLimitations }).sections.find(row => row.id === 'injuries_limitations').status;
  assert.equal(injury('Ból prawego kolana przy przysiadach. Bark: nie dotyczy'), 'complete'); assert.equal(injury('Nie dotyczy'), 'declined'); assert.equal(injury('Wolę nie podawać'), 'declined'); assert.equal(injury('Nie wiem, czy coś mam'), 'missing');
  const energy = nutritionContext => nutritionContextEvidenceRequirement({ nutritionContext, weightTrend: 'spada' }).status;
  assert.equal(energy('Ok. 1700 kcal, deficyt; nie wiem, ile białka'), 'known'); assert.equal(energy('1700 kcal i nie wiem ile białka, deficyt'), 'known');
  for (const text of ['Nie wiem, ile kalorii, deficyt', 'Ok. 1700 kcal, deficyt, nie jestem pewien', '1700 kcal, deficyt, ale nie chcę podawać szczegółów']) assert.equal(energy(text), 'unknown', text);
  assert.equal(classifyCoachingContextText('Śpię 7 godzin; drzemki: nie dotyczy'), 'reported'); assert.equal(classifyCoachingContextText('nie dotyczy'), 'declined');
});
