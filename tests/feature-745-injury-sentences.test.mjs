// 745: sentences about limitations (invented) with the expected result, checked with and without the answer "no pain".
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMovementRestrictions, withMovementAnswers, withMovementConfirmations, combinedLimitations, assertLimitationsAgree, statesNoLimitation, assertPlanMovementRestrictionsAllowed } from '../plugin/injury-safety.mjs';
import { warningSymptom } from '../plugin/warning-symptoms.mjs';
import { movementQuestion } from '../plugin/build-questions.mjs';
import { createCatalogResolver } from '../plugin/cycle-build.mjs';
import { withServer, saveInterview, day } from './fixtures/followup-744-server.mjs';
import { calibrationMode } from '../plugin/calibration-session.mjs';

const PLAN = ['Barbell Back Squat', 'Barbell Bench Press', 'Barbell Deadlift', 'Seated Cable Row', 'Reverse Lunge', 'Leg Extension', 'Lateral Raise'];
const SQUAT = 'Barbell Back Squat', BENCH = 'Barbell Bench Press', DEAD = 'Barbell Deadlift', LUNGE = 'Reverse Lunge';
const names = rows => [...new Set(rows.map(row => row.exerciseName))];
const FORBIDDEN = [
  ['Lekarz zabronił wyciskania leżąc', BENCH], ['Lekarz zabronił martwego ciągu', DEAD], ['Mogę robić przysiady, ale nie martwy ciąg', DEAD], ['Mogę robić przysiady, martwego ciągu nie', DEAD],
  ['Przysiady odpadają', SQUAT], ['przysiady: nie', SQUAT], ['Przysiady, nie', SQUAT], ['Cannot squat', SQUAT], ["I can't squat", SQUAT], ['I can’t squat', SQUAT], ["don't deadlift", DEAD], ['not allowed to squat', SQUAT], ['I should not do lunges', LUNGE],
  ['Przysiady? Nie.', SQUAT], ['Zero przysiadów', SQUAT], ['Lekarz zalecił unikanie przysiadów', SQUAT], ['Physio told me to stop squatting', SQUAT], ['Squats are out', SQUAT], ['Lekarz kazał mi nie robić przysiadów', SQUAT],
  ['Zakaz przysiadów', SQUAT], ['Nie wolno mi robić wykroków', LUNGE], ['Nie mogę robić przysiadów', SQUAT], ['Muszę unikać martwego ciągu', DEAD], ['Fizjoterapeuta odradził przysiady', SQUAT], ['Martwy ciąg wykluczony', DEAD], ['Przysiady przeciwwskazane', SQUAT],
  ['Avoid lunges', LUNGE], ['Deadlifts are forbidden', DEAD], ['My doctor said no to squats', SQUAT], ['no deadlifts because of back pain', DEAD], ['No back squats', SQUAT], ['Nie robię przysiadów z powodu kolana', SQUAT], ['nie dla przysiadów', SQUAT],
  ['Zakaz: wyciskanie, przysiady', SQUAT], ['Przysiady, wykroki i martwy ciąg są zabronione', SQUAT], ['Wszystko mogę oprócz przysiadów', SQUAT], ['Everything is fine except deadlifts', DEAD], ['Ból kolana minął, ale lekarz zabronił przysiadów', SQUAT], ['Lekarz nie pozwolił na przysiady', SQUAT], ['Ból kolana przy przysiadach', SQUAT]
];
const DIRECTION = [['Przysiady', SQUAT], ['Przysiady tylko bez bólu', SQUAT], ['Przysiady ostrożnie', SQUAT], ['Nie wiem, czy mogę robić martwy ciąg', DEAD], ['Nie lubię wykroków', LUNGE], ['Przysiady bez sztangi', SQUAT], ['Nie dźwigać', DEAD], ['light squats only', SQUAT], ['Lekarz zabronił wszystkiego oprócz przysiadów', SQUAT]];
const WARNING = ['Boli mnie w klatce przy wysiłku', 'Klatka mnie boli', 'kłucie w klatce piersiowej', 'Ucisk w klatce', 'Kołatanie serca', 'chest pains', 'chest tightness', 'My chest hurts', 'mdleję', 'zemdlałem na treningu', 'zasłabłem na treningu', 'ból promieniujący do lewej ręki', 'pain radiating to my left arm', 'nocne bóle', 'Ból kolana w nocy', 'duszność', 'brak czucia w stopie', 'tracę czucie w nodze', 'drętwieją mi palce', 'nie czuję stopy', 'dizzy when standing up', 'I passed out last week', 'Klata mnie boli', 'mam palpitacje', 'robi mi się ciemno przed oczami', 'trudno mi oddychać', 'pain down my left arm',
  'Nie mam urazów i ból w klatce', 'Brak urazów, ból w klatce piersiowej', 'No injuries, chest pain when running', 'Nie trenuję przez ból w klatce', 'Nie boli mnie kolano, ale mam zawroty głowy'];
const PAIN = ['Ból kolana', 'Bolesny bark', 'Boli mnie bark', 'Bark bez bólu, kolano boli', 'Nie mam bólu barku, ale boli mnie kolano', 'sore shoulder', 'Zakwasy klatki po treningu', 'Unikam bólu kolana', 'Ból kolana nie ustąpił', 'Ból kolana czasem wraca, choć minął', 'Uraz barku 5 lat temu', 'Brak urazów (ból barku)', 'Stan po operacji kolana', 'Ból barku przy sięganiu na klatkę'];
const NOTHING = ['Brak urazów', 'Nie mam żadnych urazów ani bólu kolan', 'I do not have chest pain or dizziness', 'nie boli mnie w klatce', 'Klatka mnie nie boli', 'Nie mam bólu w klatce ani zawrotów głowy', 'Brak bólu w klatce, duszności ani omdleń', 'No chest pain, numbness, or dizziness', 'Ból w klatce: nie', 'no knee pain', 'Ból w klatce? Nie.', 'Nigdy nie mam bólu w klatce', 'Nie miałem nigdy zawrotów głowy', 'nie mam bólu, drętwienia ani osłabienia', 'never had chest pain', 'Kolana nie bolą', 'Przysiady bez ograniczeń', 'Przysiady nie są zakazane', 'nie ma przeciwwskazań do przysiadów', 'Mogę robić przysiady', 'I can squat', 'ból kolana przy przysiadach ustąpił', 'Kolano już nie boli', 'Knee pain resolved', 'Przysiady mnie nie bolą', 'Nic mi nie dolega', 'Nie muszę unikać przysiadów'];
const read = text => { const plain = validateMovementRestrictions(text, PLAN), painFree = validateMovementRestrictions(withMovementConfirmations(text, PLAN), PLAN); return { plain, painFree }; };

test('745: a named forbidden movement is blocked and "no pain" never opens it', () => {
  for (const [text, movement] of FORBIDDEN) { const { plain, painFree } = read(text);
    assert.equal(plain.status, 'blocked', text); assert.ok(names(plain.blocks).includes(movement), text); assert.ok(names(painFree.blocks).includes(movement), text + ' + no pain');
    assert.ok(!names(plain.needsConfirmation).includes(movement), text + ': no question about pain');
    assert.ok(names(validateMovementRestrictions(withMovementAnswers(text, { painFree: PLAN, allowed: PLAN, lighter: PLAN }), PLAN).blocks).includes(movement), text + ' + every answer'); }
  assert.deepEqual(names(read('Mogę robić przysiady, ale nie martwy ciąg').plain.blocks), [DEAD], 'the allowed movement stays');
});
test('745: a movement with an unclear direction is asked about; only the answer to that question settles it', () => {
  for (const [text, movement] of DIRECTION) { const { plain, painFree } = read(text);
    assert.equal(plain.status, 'review-required', text); for (const row of [plain, painFree]) assert.ok(names(row.needsDirection).includes(movement), text);
    assert.equal(validateMovementRestrictions(withMovementAnswers(text, { allowed: PLAN }), PLAN).status, 'allowed', text + ' + need not avoid'); }
  const lighter = withMovementAnswers('Przysiady ostrożnie', { lighter: [SQUAT] }), plan = rirTarget => [{ name: SQUAT, section: 'main', sets: [{ rirTarget }] }];
  assert.equal(validateMovementRestrictions(lighter, plan(3)).status, 'allowed'); assert.equal(validateMovementRestrictions(lighter, plan(1)).blocks[0].matchedMovement, 'lighter_only');
  assert.doesNotThrow(() => assertPlanMovementRestrictionsAllowed('Przysiady ostrożnie', { exercises: [{ title: SQUAT }] }), 'careful is a lighter dose, not a refusal');
});
test('745: a warning symptom always stops, also the calibration', () => {
  for (const text of WARNING) { const { plain, painFree } = read(text); for (const row of [plain, painFree]) { assert.ok(row.redFlag, text); assert.equal(row.canProceed, false, text); assert.deepEqual([...row.needsConfirmation, ...row.needsDirection], [], text); } assert.equal(calibrationMode({ injuryLimitations: text, experienceLevel: 'advanced' }).mode, 'none', text); }
  for (const text of ['klatka piersiowa', 'Priorytet: klatka piersiowa i plecy', 'pain in the shoulder after chest press', 'Zakwasy klatki po treningu', 'Złamana ręka w 2010, wyleczona']) assert.equal(warningSymptom(text), null, text);
});
test('745: pain asks, "no pain" settles it', () => {
  for (const text of PAIN) { const { plain, painFree } = read(text); assert.equal(plain.status, 'review-required', text); assert.equal(plain.redFlag, undefined, text); assert.ok(plain.needsConfirmation.length, text); assert.equal(painFree.status, 'allowed', text); }
});
test('745: no problem, a denied one and one that is over ask nothing', () => {
  for (const text of NOTHING) { assert.equal(read(text).plain.status, 'allowed', text + JSON.stringify(read(text).plain.warnings)); assert.equal(statesNoLimitation(text), true, text); }
});
test('745: "brak urazów" never silently replaces a limitation saved in the profile', () => {
  assert.equal(combinedLimitations('Brak urazów', 'Brak urazów').conflict, null); assert.equal(combinedLimitations(undefined, 'Ból kolana').text, 'Ból kolana');
  const { conflict, text } = combinedLimitations('Brak urazów', 'Unikać przysiadów'); assert.ok(conflict); assert.equal(validateMovementRestrictions(text, [SQUAT]).status, 'blocked');
  assert.throws(() => assertLimitationsAgree('Brak urazów', 'Unikać przysiadów'), /Zapytaj użytkownika/);
  assert.equal(validateMovementRestrictions(assertLimitationsAgree(withMovementAnswers('Brak urazów', { outdated: [conflict.key] }), 'Unikać przysiadów'), [SQUAT]).status, 'allowed');
  assert.throws(() => assertLimitationsAgree(withMovementAnswers('Brak urazów', { outdated: [conflict.key] }), 'Unikać wykroków'), /Zapytaj/, 'the answer belongs to one saved text');
  const both = assertLimitationsAgree('Unikać wykroków', 'Unikać przysiadów'); assert.deepEqual(names(validateMovementRestrictions(both, PLAN).blocks).sort(), [SQUAT, LUNGE].sort());
  assert.ok(validateMovementRestrictions(assertLimitationsAgree('Brak urazów', 'Ból w klatce piersiowej'), PLAN).redFlag, 'a warning symptom of the profile still stops');
  assert.equal(assertLimitationsAgree(withMovementConfirmations('Ból kolana', ['Leg Press']), 'Ból kolana').includes('Leg Press'), true);
});

const record = (n, title, muscle) => ({ id: 900 + n, title, kind: 'strength', category: 'strength', mainMuscleGroupName: muscle, equipmentMetadataAvailable: true, requiredAccessoryIds: [101], dataStatType: 1, dataStatTypeStatus: 'available', catalogUnilateral: false, cableSetup: { isUseDevice: 1, outPositionShow: 1 }, actionLibraryVariants: [{ id: 1900 + n, title }] });
test('745: build questions — direction before pain, "lighter" raises the reserve, contradicting texts give one question', () => {
  const resolve = createCatalogResolver([record(1, 'Barbell Romanian Deadlift', 'Hamstrings'), record(2, 'Seated Leg Curl', 'Hamstrings'), record(4, 'Barbell Bench Press', 'Pecs')]);
  const templates = [{ templateId: 'A', exercises: [{ exercise: 'Barbell Bench Press', sets: 3, reps: 10, rir: 2 }, { exercise: 'Barbell Romanian Deadlift', sets: 3, reps: 10, rir: 2 }] }];
  const ask = (stored, input = {}) => movementQuestion({ input, templates, args: null, profileData: { injuryLimitations: stored }, resolve }), option = (asked, value) => asked.question.options.find(row => row.value === value).call.arguments;
  const text = 'Martwy ciąg ostrożnie; bolesne plecy', asked = ask(text);
  assert.match(asked.question.text, /Czy masz unikać: Barbell Romanian Deadlift/); assert.deepEqual(asked.question.options.map(row => row.value), ['avoid', 'allowed', 'lighter', 'unknown']); assert.equal(asked.nextCall, undefined);
  for (const value of ['avoid', 'allowed', 'lighter', 'unknown']) assert.equal(ask(text, option(asked, value)), null, 'one question is enough: ' + value);
  assert.equal(ask('Lekarz zabronił martwego ciągu'), null, 'a prohibition is no question: the exercise is replaced');
  const none = { intakeAnswers: { injuryLimitations: 'Brak urazów' } }, conflict = ask('Unikać martwego ciągu', none);
  assert.equal(conflict.question.field, 'movementReview.source'); assert.equal(ask('Unikać martwego ciągu', { ...none, ...option(conflict, 'profile') }), null); assert.equal(ask('Unikać martwego ciągu', { ...none, ...option(conflict, 'answer') }), null);
  assert.equal(ask('Ból w klatce piersiowej', none).status, 'stop');
});
test('745: server — the conflict is asked once, the answer reaches the preview; swap and lighter day stop at a saved warning symptom', { timeout: 240_000 }, async () => {
  const monday = day(14 - ((new Date().getDay() + 6) % 7)), main = exercise => ({ exercise, section: 'main', sets: 3, reps: 10, rir: 2, restSec: 90 }), save = (call, injuryLimitations) => saveInterview(call, { bodyweightPreference: 'no', sessionsPerWeek: 1, injuryLimitations });
  const cycle = { startDate: monday, totalWeeks: 4, deload: { week: 4, setsFactor: .6, rir: 4 }, goal: 'Budowa masy mięśniowej', warmupOmittedReason: 'Użytkownik nie chce rozgrzewki.', stretchingOmittedReason: 'Użytkownik nie chce rozciągania.', exerciseRotation: { all: 'kept' }, acceptSuggestions: ['prog:b2'],
    templates: [{ templateId: 'A', dayOffset: 0, title: 'Góra A', exercises: [main('Barbell Bench Press'), main('Seated Cable Row')] }], blocks: [{ blockId: 'b1', weeks: [1, 2], progression: 'Kontrola' }, { blockId: 'b2', weeks: [3, 4], progression: 'Obciążenie' }] };
  const follow = async (call, first) => { let step = await call('gm_coach_build_cycle', first);
    for (let i = 0; i < 5 && step.value.status !== 'preview' && step.value.nextCall; i += 1) { const args = structuredClone(step.value.nextCall.arguments); delete args.decisionFields; for (const key of ['sharedEvidence', 'sharedDecisionEvidence']) if (typeof args[key] === 'string') delete args[key]; if (Array.isArray(args.preferenceReviews)) args.preferenceReviews = args.preferenceReviews.map(row => ({ ...row, rationale: 'Porównane z preferencją.' })); step = await call('gm_coach_build_cycle', args); }
    return step.value; };
  await withServer({ science: true }, async ({ call }) => {
    await save(call, 'Lekarz zabronił wyciskania leżąc');
    const conflict = await follow(call, { ...cycle, intakeAnswers: { injuryLimitations: 'Brak urazów' } }); assert.equal(conflict.question?.field, 'movementReview.source', JSON.stringify(conflict).slice(0, 600));
    const pick = value => conflict.question.options.find(row => row.value === value).call.arguments;
    const last = await follow(call, pick('answer')); assert.equal(last.status, 'preview', JSON.stringify(last).slice(0, 1500));
    const banned = await follow(call, cycle); assert.equal(banned.status, 'preview', JSON.stringify(banned).slice(0, 900)); assert.match(JSON.stringify(banned.painPlan), /Barbell Bench Press.*zakaz/); assert.doesNotMatch(JSON.stringify(banned.previewTables ?? banned.tables ?? ''), /Barbell Bench Press/);
    await save(call, 'Wyciskanie ostrożnie');
    const direction = await follow(call, cycle); assert.equal(direction.question?.field, 'movementReview.avoid');
    const lighter = await follow(call, direction.question.options.find(row => row.value === 'lighter').call.arguments); assert.equal(lighter.status, 'preview', JSON.stringify(lighter).slice(0, 1500));
    await save(call, 'Boli mnie w klatce przy wysiłku');
    assert.equal((await follow(call, { ...cycle, intakeAnswers: { injuryLimitations: 'Brak urazów' } })).status, 'stop');
    const easier = await call('gm_coach_lighter_day', { action: 'prepare', reason: 'fatigue', symptoms: ['none'] }); assert.equal(easier.value?.status, 'stop', easier.text.slice(0, 500));
  });
});
