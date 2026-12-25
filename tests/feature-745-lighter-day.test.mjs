// 745: a lighter version of ONE planned workout. Every exercise, plan and person here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lighterGate, lightenPlan } from '../plugin/lighter-day.mjs';
import { isLighterName, lighterCopyName, parseTemplateName } from '../plugin/cycle-template-names.mjs';
import { withServer, saveInterview, action, template, day } from './fixtures/followup-744-server.mjs';

const set = (extra = {}) => ({ unit: 'reps', reps: 10, rirTarget: 2, percent1RM: 70, percentReason: 'x', mode: 1, restSeconds: 90, ...extra });
const row = (id, sets, extra = {}) => ({ id, entryId: id, actionLibraryId: 1000 + id, title: 'Ćwiczenie ' + id, section: 'main', loadType: 'smart-rm', sets, ...extra });

test('745 lighter gate: no answer = a question; red flags, fever and an ongoing infection stop the workout', () => {
  assert.equal(lighterGate({}).status, 'needs_answer');
  for (const name of ['chest_pain', 'fainting', 'breathlessness', 'fever', 'still_ill']) { const out = lighterGate({ symptoms: [name] }); assert.equal(out.status, 'stop'); assert.match(out.message, /lekarz/i); }
  assert.equal(lighterGate({ symptoms: ['none', 'fever'] }).status, 'stop'); assert.equal(lighterGate({ symptoms: ['new_pain'] }).reason, 'new_pain');
  assert.equal(lighterGate({ symptoms: ['none'] }), null); assert.match(lighterGate({ symptoms: ['fever'], language: 'en' }).message, /doctor/);
});

test('745 lighter plan: every exercise stays, fewer sets, more reserve, a lower allowed percent; the input is untouched', () => {
  const plan = { exercises: [row(1, [set(), set(), set(), set()]), row(2, [set(), set(), set()]), row(9, [set({ rirTarget: 4 })], { section: 'warmup' })] }, before = structuredClone(plan);
  const light = lightenPlan(plan, { level: 'light' }).plan, very = lightenPlan(plan, { level: 'very_light' }).plan;
  assert.deepEqual(plan, before); assert.deepEqual(light.exercises.map(item => item.sets.length), [3, 2, 1]); assert.deepEqual(very.exercises.map(item => item.sets.length), [2, 2, 1]);
  assert.ok(light.exercises[0].sets.every(item => item.rirTarget === 3 && item.percent1RM < 70 && item.percent1RM >= 50 && /Lżejszy dzień/.test(item.percentReason)));
  assert.ok(very.exercises[0].sets[0].percent1RM < light.exercises[0].sets[0].percent1RM); assert.deepEqual(light.exercises[2], before.exercises[2]); assert.equal(light.isDeload, undefined);
});

test('745 lighter plan: drop sets go, their short rest too; both sides, supersets, kg and a deload keep their rules', () => {
  const drop = lightenPlan({ exercises: [row(1, [set(), set(), set({ restSeconds: 0 }), set({ dropSet: true, percent1RM: 55 })])] }).plan.exercises[0].sets;
  assert.equal(drop.length, 2); assert.ok(drop.every(item => !item.dropSet && item.restSeconds === 90));
  const sides = lightenPlan({ exercises: [row(1, [1, 2, 1, 2, 1, 2].map(side => set({ side })))] }).plan.exercises[0].sets; assert.deepEqual(sides.map(item => item.side), [1, 2, 1, 2]);
  const block = lightenPlan({ supersetBlocks: [{ rounds: 4, members: [{ exerciseId: 1 }, { exerciseId: 2 }] }], exercises: [row(1, Array.from({ length: 4 }, () => set({ restSeconds: 0 }))), row(2, Array.from({ length: 4 }, () => set()))] }).plan;
  assert.deepEqual([block.supersetBlocks[0].rounds, ...block.exercises.map(item => item.sets.length)], [3, 3, 3]); assert.ok(block.exercises[0].sets.every(item => item.restSeconds === 0));
  const kg = lightenPlan({ exercises: [row(1, [1, 2, 3].map(() => ({ unit: 'reps', reps: 8, rirTarget: 2, weight: 40, weightUnit: 'kg', mode: 1, restSeconds: 90 })), { loadType: 'customize-manual' })] }).plan.exercises[0].sets; assert.deepEqual(kg.map(item => item.weight), [38, 38]);
  const deload = lightenPlan({ isDeload: true, exercises: [row(1, [set(), set(), set()])] }).plan.exercises[0].sets; assert.deepEqual([deload.length, deload[0].percent1RM], [2, 70]);
  const cardio = lightenPlan({ exercises: [row(1, [{ unit: 'sec', durationSeconds: 1200, intensity: 5, mode: 1, restSeconds: 0 }], { loadType: 'cardio' })] }).plan.exercises[0].sets; assert.equal(cardio[0].durationSeconds, 900);
});

const T = template(1, 'Plan próbny A', [action(1), action(4)]), reserved = offset => ({ date: day(offset), type: 3, isFinish: 0, code: T.code, title: T.name });
const WORLD = { science: true, templates: [T], calendar: [reserved(0), reserved(7), reserved(14)] };
export async function review(call, tool, ref) {
  let seen = await call(tool, { action: 'preview', ref, science_confirmed: true });
  if (seen.value.status === 'needs_preference_reviews') seen = await call(tool, { action: 'preview', ref, science_confirmed: true, preference_reviews: seen.value.requiredPreferenceReviews.map(item => ({ field: item.field, decision: 'reviewed-compatible', rationale: 'Te same ruchy, mniejsza dawka.', ...(item.userAnswerRequired ? { userConfirmed: true } : {}) })) });
  assert.equal(seen.value.status, 'preview', seen.text); return seen;
}
const TOOL = 'gm_coach_lighter_day';

test('745 lighter day server: a copy for one date after preview and consent; the shared plan and its other dates stay', { timeout: 120_000 }, () => withServer(WORLD, async ({ call, readState }) => {
  await saveInterview(call);
  assert.equal((await call(TOOL, { action: 'prepare', symptoms: ['none'] })).value.status, 'needs_answer');
  assert.equal((await call(TOOL, { action: 'prepare', reason: 'poor_sleep' })).value.question.field, 'symptoms');
  assert.equal((await call(TOOL, { action: 'prepare', reason: 'fatigue', symptoms: ['chest_pain'] })).value.status, 'stop');
  assert.equal((await call(TOOL, { action: 'prepare', reason: 'fatigue', symptoms: ['none'], date: day(3) })).value.status, 'not_found');
  const ready = await call(TOOL, { action: 'prepare', reason: 'poor_sleep', symptoms: ['none'] }); assert.equal(ready.value.status, 'prepared', ready.text);
  assert.match(ready.value.scope, new RegExp(day(7))); const { ref } = ready.value;
  assert.equal((await call(TOOL, { action: 'preview', ref })).failed, true, 'the science draft has to be read first');
  assert.equal((await call('gm_coach_calibration_session', { action: 'preview', ref, science_confirmed: true })).failed, true, 'a ref of another tool');
  await review(call, TOOL, ref);
  assert.equal((await call(TOOL, { action: 'save', ref })).failed, true, 'no consent');
  let state = await readState(); assert.deepEqual([state.templates, state.calendar], [WORLD.templates, WORLD.calendar], 'nothing is written before consent');
  const saved = await call(TOOL, { action: 'save', ref, confirm: true }); assert.equal(saved.value.saved, true, saved.text);
  state = await readState(); const copy = state.templates.find(item => item.code !== T.code);
  assert.deepEqual(state.templates.find(item => item.code === T.code), T); assert.match(copy.name, new RegExp(day(0) + '$'));
  assert.deepEqual(copy.actionLibraryList.map(item => [item.groupId, String(item.setsAndReps).split(',').length]), [[901, 2], [904, 2]]);
  assert.deepEqual(state.calendar.map(item => [item.date, item.code]).sort(), [[day(0), copy.code], [day(7), T.code], [day(14), T.code]].sort());
}));

test('745 lighter day server: with two accounts the profile is required and reaches only that account', { timeout: 120_000 }, () => withServer(WORLD, async ({ call }) => {
  const args = { action: 'prepare', reason: 'fatigue', symptoms: ['none'], date: day(3) };
  assert.match((await call(TOOL, { ...args, profile: undefined })).text, /profile/); assert.equal((await call(TOOL, { ...args, profile: 'second' })).value.profile, 'second');
}, { accounts: ['athlete', 'second'] }));

for (const [label, isFinish] of [['a second plan', 0], ['a finished workout', 1]]) test('745 lighter day server: ' + label + ' on the same day stays untouched and the copy takes only its own date', { timeout: 120_000 }, () => { const T2 = template(2, 'Plan próbny B', [action(4)]), other = { date: day(0), type: 3, isFinish, code: T2.code, title: T2.name }; return withServer({ ...WORLD, templates: [T, T2], calendar: [reserved(0), other, reserved(7)] }, async ({ call, readState }) => {
  await saveInterview(call); const ready = await call(TOOL, { action: 'prepare', reason: 'fatigue', symptoms: ['none'], program_code: T.code }); assert.equal(ready.value.status, 'prepared', ready.text);
  await review(call, TOOL, ready.value.ref); const saved = await call(TOOL, { action: 'save', ref: ready.value.ref, confirm: true }); assert.equal(saved.value.saved, true, saved.text);
  const state = await readState(), copy = state.templates.find(row => ![T.code, T2.code].includes(row.code)); assert.match(copy.name, /^Plan próbny A lżej · /); assert.deepEqual(state.templates.find(row => row.code === T2.code), T2);
  assert.deepEqual(state.calendar.map(row => row.date + ' ' + row.code + ' ' + row.isFinish).sort(), [day(0) + ' ' + copy.code + ' 0', day(0) + ' plan-2 ' + isFinish, day(7) + ' plan-1 0'].sort());
  const again = await call(TOOL, { action: 'prepare', reason: 'fatigue', symptoms: ['none'], program_code: copy.code }); assert.equal(again.value.status, 'already_lighter', again.text); assert.equal(again.value.ref, undefined);
}); });
test('745 lighter day server: the same plan twice on one day is refused before any write, also when it appears after the preview', { timeout: 120_000 }, () => withServer(WORLD, async ({ call, readState, edit }) => {
  await saveInterview(call); const args = { action: 'prepare', reason: 'fatigue', symptoms: ['none'] }, ready = await call(TOOL, args); await review(call, TOOL, ready.value.ref);
  await edit(state => { state.calendar.push(reserved(0)); }); const saved = await call(TOOL, { action: 'save', ref: ready.value.ref, confirm: true }); assert.equal(saved.failed, true, saved.text); assert.match(saved.text, /2 razy/);
  assert.equal((await call(TOOL, args)).failed, true); assert.deepEqual((await readState()).templates, [T]);
}));
test('745 lighter names: short enough, still readable as the cycle, recognised as lighter; an exercise swap for one day is not', () => {
  const deload = 'HIP K3F7 · Całe ciało A · T13-14 · Deload', copy = lighterCopyName(deload, '2030-01-07'); assert.ok(copy.length <= 50, copy); assert.equal(parseTemplateName(copy)?.cycleTag, 'K3F7'); assert.equal(lighterCopyName(copy, '2030-01-07'), copy);
  for (const name of [copy, deload, lighterCopyName('Plan A', '2030-01-07', 'en')]) assert.equal(isLighterName(name), true, name); for (const name of ['Plan A · 2030-01-07', 'Plan A', null]) assert.equal(isLighterName(name), false);
});
