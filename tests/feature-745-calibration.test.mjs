// 745: calibration session for exercises without a known 1RM. Every exercise, plan and person here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { calibrationTargets, calibrationMode, calibrationPlan, estimateOneRepMax, mergeAnchors, calibrationOffer, declineCalibration, setsOf } from '../plugin/calibration-session.mjs';
import { withServer, saveInterview, template, action, day } from './fixtures/followup-744-server.mjs';

const lift = (n, title, muscleGroup, extra = {}) => ({ status: 'resolved', id: 900 + n, actionLibraryId: 1900 + n, title, groupTitle: title, muscleGroup, requiredAccessoryIds: [101], cableSetup: { isUseDevice: 1 }, ...extra });
const ROWS = [lift(1, 'Barbell Bench Press', 'Pecs'), lift(3, 'Barbell Floor Press', 'Pecs'), lift(4, 'Seated Cable Row', 'Lats'), lift(7, 'Barbell Shoulder Press', 'Front Delts'), lift(8, 'Barbell Biceps Curl', 'Biceps'), lift(9, 'Push-Up', 'Pecs', { requiredAccessoryIds: [], cableSetup: { isUseDevice: 0 } })];

test('745 calibration: only key lifts without a 1RM, one per movement; small and bodyweight exercises are not tested', () => {
  assert.deepEqual(calibrationTargets(ROWS, []).targets.map(row => row.id), [901, 904, 907]);
  assert.deepEqual(calibrationTargets(ROWS, [{ actionLibraryId: 1901, value: 80 }, { groupId: 904, value: 60 }]).targets.map(row => row.id), [907, 903].sort((a, b) => a - b));
  assert.ok(!calibrationTargets(ROWS, []).missing.includes('Push-Up')); assert.equal(calibrationTargets(ROWS, [], { limit: 1 }).targets.length, 1);
});
test('745 calibration: gentler for a beginner or an injury, none with symptoms; never fewer than 2 reps in reserve', () => {
  assert.equal(calibrationMode({ experienceLevel: 'intermediate', injuryLimitations: 'Brak urazów ani ograniczeń' }).mode, 'standard');
  for (const data of [{ experienceLevel: 'beginner' }, {}, { experienceLevel: 'advanced', injuryLimitations: 'Ból kolana przy przysiadzie' }, { experienceLevel: 'advanced', ageYears: 70 }]) assert.equal(calibrationMode(data).mode, 'gentle');
  assert.equal(calibrationMode({ experienceLevel: 'advanced' }, { symptoms: ['new_pain'] }).mode, 'none');
  for (const mode of ['standard', 'gentle']) { const plan = calibrationPlan(ROWS.slice(0, 2), { mode }); assert.ok(plan.exercises.every(row => row.loadType === 'smart-rm' && row.sets.every(set => set.rirTarget >= 2 && set.reps >= 5) && row.sets.at(-1).reps <= 8)); assert.equal(plan.exercises[0].sets.length, mode === 'gentle' ? 2 : 3); }
});
test('745 calibration: the 1RM needs the reserve said by the user; a light set gives no estimate', () => {
  assert.equal(estimateOneRepMax({ sets: [{ kg: 40, reps: 8 }] }).status, 'needs_reserve'); assert.equal(estimateOneRepMax({ sets: [], reserve: 2 }).status, 'no_data'); assert.equal(estimateOneRepMax({ sets: [{ kg: 20, reps: 12 }], reserve: 5 }).status, 'too_light');
  const out = estimateOneRepMax({ sets: [{ kg: 40, reps: 10 }, { kg: 60, reps: 8 }], reserve: 2 }); assert.equal(out.status, 'estimated'); assert.ok(out.oneRepMaxKg > 75 && out.oneRepMaxKg < 85, String(out.oneRepMaxKg));
  assert.deepEqual(setsOf({ sets: [{ unit: 'reps', reps: 8, weightMax: 30, weightUnit: 'kg', side: 1 }, { unit: 'reps', reps: 8, weightMax: 26, weightUnit: 'kg', side: 2 }] }), [{ kg: 26, reps: 8 }]);
});
test('745 calibration: one rep to failure is the 1RM; 2 and 3 reps meet the shared curve without a jump', () => {
  const rm = (reps, reserve = 0) => estimateOneRepMax({ sets: [{ kg: 100, reps }], reserve }).oneRepMaxKg; assert.deepEqual([1, 2, 3, 4].map(reps => rm(reps)), [100, 103, 106, 111]); assert.equal(rm(1, 2), 106);
  for (let reps = 2; reps <= 15; reps++) assert.ok(rm(reps) > rm(reps - 1), String(reps));
});
test('745 calibration: "nothing hurts" is no injury; the same words next to an illness or an injury are not enough', () => {
  const mode = injuryLimitations => calibrationMode({ experienceLevel: 'advanced', ageYears: 30, injuryLimitations }).mode;
  for (const text of ['Nic mnie nie boli', 'Nic mnie nie boli, brak urazów.', 'Nic mi nie dolega (deklaracja użytkownika)', 'Nothing hurts']) assert.equal(mode(text), 'standard', text);
  for (const text of ['Nic mnie nie boli poza kolanem', 'Nic mnie nie boli, cukrzyca', 'Zawał rok temu, nic mnie nie boli', 'Nic mnie nie boli, ale mam kontuzję barku', 'Ból kolana']) assert.equal(mode(text), 'gentle', text);
  assert.equal(mode('Ból w klatce piersiowej'), 'none'); // a warning symptom: no test at all
});
test('745 calibration: an estimate never replaces a 1RM the user reported, unless he wants it', () => {
  const old = [{ groupId: 901, actionLibraryId: 1901, exerciseName: 'A', oneRepMax: 100, anchorKind: 'reported-oneRepMax' }, { groupId: 5, exerciseName: 'B', oneRepMax: 50 }], fresh = [{ groupId: 901, actionLibraryId: 1901, exerciseName: 'A', oneRepMax: 80, anchorKind: 'estimated-e1RM' }];
  assert.deepEqual(mergeAnchors(old, fresh), { anchors: old, kept: ['A'] }); assert.deepEqual(mergeAnchors(old, fresh, { replaceReported: true }).anchors.map(row => row.oneRepMax), [50, 80]);
});
test('745 calibration: the plan preview offers it once a key lift has no 1RM; a refusal ends the offer for that profile', () => {
  const templates = [{ plan: { exercises: [{ actionLibraryId: 1901, loadType: 'smart-rm' }, { actionLibraryId: 1904, loadType: 'smart-rm' }] } }], options = { resolve: id => ROWS.find(row => row.actionLibraryId === id), profile: 'offer-test' };
  assert.deepEqual(calibrationOffer(templates, { ...options, oneRepMaxOf: row => row.actionLibraryId === 1901 ? 80 : undefined }).exercise_ids, [1904]); assert.equal(calibrationOffer(templates, { ...options, oneRepMaxOf: () => 80 }), null);
  declineCalibration('offer-test'); assert.equal(calibrationOffer(templates, { ...options, oneRepMaxOf: () => undefined }), null); assert.ok(calibrationOffer(templates, { ...options, profile: 'other', oneRepMaxOf: () => undefined }));
});

const T = template(1, 'Plan próbny A', [action(1), action(4)]), TOOL = 'gm_coach_calibration_session';
test('745 calibration server: propose → prepare → preview → consent → save; result → consent → local 1RM', { timeout: 120_000 }, () => withServer({ science: true, templates: [T], calendar: [{ date: day(1), type: 3, isFinish: 0, code: T.code, title: T.name }] }, async ({ call, readState, accountDir }) => {
  await saveInterview(call);
  const offer = await call(TOOL, { action: 'propose', program_code: T.code }); assert.equal(offer.value.status, 'proposal', offer.text); assert.deepEqual(offer.value.exercises.map(row => row.actionLibraryId), [1901, 1904]);
  const base = { action: 'prepare', exercise_ids: [1901, 1904], symptoms: ['none'] };
  assert.equal((await call(TOOL, { ...base, symptoms: undefined })).value.status, 'needs_answer'); assert.equal((await call(TOOL, { ...base, symptoms: ['fever'] })).value.status, 'stop'); assert.equal((await call(TOOL, { ...base, date: day(1) })).value.status, 'date_taken');
  const ready = await call(TOOL, { ...base, date: day(2) }); assert.equal(ready.value.status, 'prepared', ready.text); const { ref } = ready.value;
  let seen = await call(TOOL, { action: 'preview', ref, science_confirmed: true });
  if (seen.value.status === 'needs_preference_reviews') seen = await call(TOOL, { action: 'preview', ref, science_confirmed: true, preference_reviews: seen.value.requiredPreferenceReviews.map(item => ({ field: item.field, decision: 'reviewed-compatible', rationale: 'Krótka sesja ze znanych ćwiczeń.', ...(item.userAnswerRequired ? { userConfirmed: true } : {}) })) });
  assert.equal(seen.value.status, 'preview', seen.text); assert.equal((await readState()).templates.length, 1); assert.equal((await call(TOOL, { action: 'save', ref })).failed, true, 'no consent');
  const saved = await call(TOOL, { action: 'save', ref, confirm: true }); assert.equal(saved.value.saved, true, saved.text);
  const state = await readState(), made = state.templates.find(item => item.code !== T.code); assert.match(made.name, /^Kalibracja/); assert.deepEqual(state.calendar.map(row => [row.date, row.code]), [[day(1), T.code], [day(2), made.code]]);
  const file = path.join(accountDir('athlete'), 'coaching-profile.json'), before = await readFile(file, 'utf8').catch(() => null);
  assert.equal((await call(TOOL, { action: 'result', results: [{ actionLibraryId: 1901, kg: 60, reps: 8 }] })).value.status, 'needs_answer');
  const result = await call(TOOL, { action: 'result', results: [{ actionLibraryId: 1901, kg: 60, reps: 8, reserve: 2 }] }); assert.equal(result.value.status, 'estimated', result.text);
  assert.equal((await call(TOOL, { action: 'save_result', ref: result.value.ref })).failed, true, 'no consent'); if (before !== null) assert.equal(await readFile(file, 'utf8'), before);
  assert.equal((await call(TOOL, { action: 'save_result', ref: result.value.ref, confirm: true })).value.saved, true);
  const profile = await call('gm_coach_get_training_profile', {}); assert.match(profile.text, /estimated-e1RM/);
  assert.deepEqual((await call(TOOL, { action: 'propose', program_code: T.code })).value.exercises.map(row => row.actionLibraryId), [1904]);
}));
test('745 calibration server: the finished session is read only with consent and by the right profile', { timeout: 120_000 }, () => withServer({ templates: [T], calendar: [{ date: day(-1), type: 3, isFinish: 1, code: T.code, title: T.name, trainingId: 555 }], sessions: { 555: [{ actionLibraryGroupId: 901, actionLibraryId: 1901, actionLibraryName: 'x', completionMethod: 1, countType: 2, finishedReps: [40, 50, 60].map(kg => ({ finishedCount: 8, targetCount: 8, time: 30, trainingInfoDetail: { weights: Array(8).fill(kg) } })) }] } }, async ({ call, requests }) => {
  assert.match((await call(TOOL, { action: 'decline', profile: undefined })).text, /profile/); assert.equal((await call(TOOL, { action: 'decline', profile: 'second' })).value.profile, 'second');
  assert.equal((await call(TOOL, { action: 'result', date: day(-1) })).failed, true); assert.doesNotMatch(await requests(), /trainingInfo/);
  const out = await call(TOOL, { action: 'result', date: day(-1), consent_to_read_history: true, results: [{ actionLibraryId: 1901, reserve: 2 }] }); assert.equal(out.value.status, 'estimated', out.text); assert.equal(out.value.results[0].from.kg, 60);
}, { accounts: ['athlete', 'second'] }));
test('745 calibration server: the preview of a new plan carries the offer; after a refusal the next preview does not', { timeout: 120_000 }, () => withServer({ science: true, templates: [], calendar: [] }, async ({ call, readState }) => {
  await saveInterview(call);
  const templateOf = (templateId, dayOffset) => ({ templateId, title: 'Góra ' + templateId, dayOffset, exercises: [{ exercise: 1901, sets: 3, reps: 8, rir: 2, restSec: 120 }, { exercise: 1904, sets: 3, reps: 10, rir: 2, restSec: 90 }] });
  const first = await call('gm_coach_build_cycle', { startDate: day(7), totalWeeks: 1, goal: 'Budowa masy mięśniowej', deload: { strategy: 'readiness-triggered', rationale: 'Jeden tydzień.', adjustmentCriteria: 'Lżej, gdy brakuje powtórzeń.' }, templates: [templateOf('A', 0), templateOf('B', 3)], blocks: [{ blockId: 'B1', weeks: [1], templateIds: ['A', 'B'] }], warmupOmittedReason: 'bez rozgrzewki', stretchingOmittedReason: 'bez rozciągania' });
  assert.equal(first.value.status, 'needs_science', first.text);
  const next = { ...first.value.nextCall.arguments, userOverride: { authorized: true, reason: 'Bez badań w tym planie.', codes: ['science_gate'] }, preferenceReviews: first.value.requiredPreferenceReviews.map(row => ({ field: row.field, decision: 'reviewed-compatible', rationale: 'Zgodne z planem.', ...(row.userAnswerRequired ? { userConfirmed: true } : {}) })) };
  const offered = await call('gm_coach_build_cycle', next); assert.equal(offered.value.status, 'preview', offered.text); assert.deepEqual(offered.value.calibrationOffer.exercise_ids, [1901, 1904]);
  await call(TOOL, { action: 'decline' }); const again = await call('gm_coach_build_cycle', next); assert.equal(again.value.status, 'preview', again.text); assert.equal(again.value.calibrationOffer, undefined); assert.deepEqual((await readState()).templates, []);
}));
