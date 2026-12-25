// 745: summary of one week. Every exercise, plan and person here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWeekSummary, weekRange } from '../plugin/week-summary.mjs';
import { addDays } from '../plugin/missed-workout.mjs';
import { withServer, template, action, day } from './fixtures/followup-744-server.mjs';

const week = { from: '2030-01-07', to: '2030-01-13' };
const done = (id, kg, reps = [10, 10, 10]) => ({ actionLibraryId: id, groupId: id, name: 'E' + id, sets: reps.map(count => ({ unit: 'reps', reps: count, weightMax: kg, weightUnit: 'kg' })) });
const traitsOf = item => ({ 1: { muscle: 'pecs', family: 'chest_press', title: 'Wyciskanie' }, 2: { muscle: 'lats', family: 'horizontal_pull', title: 'Wiosłowanie' } })[item.actionLibraryId] ?? null;
const cal = (date, kind = 'completed') => ({ date, kind, code: 'c', name: 'Plan ' + date.slice(-2) }), run = extra => buildWeekSummary({ week, today: '2030-01-13', historyFrom: '2029-12-17', traitsOf, ...extra });

test('745 week: Monday to Sunday', () => { assert.deepEqual(weekRange('2030-01-09'), week); assert.deepEqual(weekRange('2030-01-13'), week); assert.deepEqual(weekRange('2030-01-14', 'previous'), week); });
test('745 week: planned and done, sets per muscle, balance, progress, records and exactly one advice', () => {
  const out = run({ calendar: [cal('2030-01-07'), cal('2030-01-09')], sessions: [{ date: '2030-01-02', kind: 'program', exercises: [done(1, 50), done(2, 60)] }, { date: '2030-01-07', kind: 'program', exercises: [done(1, 55), done(2, 60)] }, { date: '2030-01-09', kind: 'program', exercises: [done(2, 60)] }] });
  assert.deepEqual([out.workouts.planned, out.workouts.doneFromPlan, out.workouts.outsidePlan], [2, 2, 0]); assert.deepEqual(out.setsPerMuscle, { plecy: 6, klatka: 3 }); assert.deepEqual(out.balance, { pushSets: 3, pullSets: 6 });
  assert.deepEqual(out.records.map(row => row.exercise), ['Wyciskanie']); assert.match(out.recordsScope, /2029-12-17/); assert.equal(out.progress.up.length, 1); assert.equal(typeof out.advice.text, 'string'); assert.ok(out.missingData.some(text => /żywieniu/.test(text)));
});
test('745 week: a missed workout comes first; nothing read is named and never judged', () => {
  assert.equal(run({ calendar: [cal('2030-01-07', 'custom-reservation')] }).advice.code, 'missed_workout'); assert.equal(run({}).advice.code, 'start');
  const blind = run({ calendar: [cal('2030-01-07')], sessions: [{ date: '2030-01-07', kind: 'program', exercises: null }] }); assert.deepEqual([blind.advice.code, blind.setsPerMuscle, blind.progress, blind.records], ['no_data', null, null, []]); assert.ok(blind.missingData.length >= 2);
  const calendarOnly = run({ calendar: [cal('2030-01-07')], sessionsKnown: false }); assert.equal(calendarOnly.workouts.doneFromPlan, 1); assert.match(calendarOnly.missingData[0], /niedostępny/);
  const first = run({ calendar: [cal('2030-01-07')], sessions: [{ date: '2030-01-07', kind: 'program', exercises: [done(1, 50)] }] }); assert.deepEqual(first.records, [], 'a first workout is not a record');
  assert.equal(run({ calendar: [cal('2030-01-13', 'custom-reservation')] }).advice.code, 'finish_week');
});
test('745 week: only a finished week is judged for balance', () => {
  const sessions = [{ date: '2030-01-07', kind: 'program', exercises: [done(1, 50, Array(12).fill(10))] }]; assert.equal(run({ calendar: [cal('2030-01-07')], sessions }).advice.code, 'more_pull');
  assert.equal(run({ calendar: [cal('2030-01-07'), cal('2030-01-13', 'custom-reservation')], sessions }).advice.code, 'finish_week');
});

test('745 week: a deload or a lighter day is named, never a loss of form, and no reference for the next week', () => {
  const at = (date, name, kg) => ({ date, kind: 'program', name, exercises: [done(1, kg), done(2, kg)] }), before = at('2029-12-31', 'HIP K3F7 · Góra A · T1-2', 60);
  for (const name of ['HIP K3F7 · Góra A · Deload', 'HIP K3F7 · Góra A · T1-2 lżej · 2030-01-07']) {
    const out = run({ calendar: [{ ...cal('2030-01-07'), name }], sessions: [before, at('2030-01-07', name, 52)] }); assert.deepEqual([out.progress, out.advice.code, out.workouts.doneFromPlan], [null, 'light_week', 1]); assert.match(out.lighterNote, /zgodnie z planem/); assert.equal(out.setsPerMuscle.klatka, 3);
    const untitled = run({ calendar: [{ ...cal('2030-01-07'), name }], sessions: [before, at('2030-01-07', null, 52)] }); assert.equal(untitled.advice.code, 'light_week');
    const mixed = run({ calendar: [], sessions: [before, at('2030-01-07', name, 52), at('2030-01-09', 'Plan B', 60)] }); assert.deepEqual([mixed.progress.down, mixed.advice.code], [[], 'keep']); assert.match(mixed.lighterNote, /: 1;/);
    const next = run({ sessions: [before, at('2030-01-03', name, 52), at('2030-01-07', 'HIP K3F7 · Góra A · T5-6', 60)] }); assert.deepEqual([next.progress.up, next.records], [[], []], 'compared with the last normal workout');
  }
  assert.equal(run({ sessions: [before, at('2030-01-07', 'Plan B', 52)] }).advice.code, 'recover');
});

const T = template(1, 'Plan próbny A', [action(1), action(4)]), TOOL = 'gm_coach_week_summary', last = weekRange(day(0), 'previous');
const session = kg => [1, 4].map(n => ({ actionLibraryGroupId: 900 + n, actionLibraryId: 1900 + n, actionLibraryName: 'x', completionMethod: 1, countType: 2, finishedReps: [10, 10, 10].map(count => ({ finishedCount: count, targetCount: 10, time: 30, trainingInfoDetail: { weights: Array(count).fill(kg) } })) }));
const at = (date, trainingId) => ({ date, type: 3, isFinish: 1, code: T.code, title: T.name, trainingId });
test('745 week server: consent first, every session read once, nothing written, two accounts need a profile', { timeout: 120_000 }, () => withServer({ templates: [T], calendar: [at(addDays(last.from, -7), 551), at(last.from, 552), at(addDays(last.from, 2), 553)], sessions: { 551: session(40), 552: session(45), 553: session(45) } }, async ({ call, requests }) => {
  assert.equal((await call(TOOL, {})).failed, true); assert.match((await call(TOOL, { consent_to_read_history: true, profile: undefined })).text, /profile/);
  const out = await call(TOOL, { consent_to_read_history: true, week: 'previous' }); assert.equal(out.failed, false, out.text);
  assert.equal(out.value.workouts.doneFromPlan, 2, out.text); assert.deepEqual(Object.values(out.value.setsPerMuscle), [6, 6]); assert.equal(out.value.records.length, 2); assert.equal(out.value.nutrition, null);
  const lines = (await requests()).split('\n'); for (const id of [551, 552, 553]) assert.equal(lines.filter(line => line.includes('/cttTrainingInfoDetail/' + id)).length, 1);
  assert.equal(lines.filter(line => /^(POST|PUT|PATCH|DELETE) \/app\/(v2\/custom|custom|templateRes)/.test(line)).length, 0);
}, { accounts: ['athlete', 'second'] }));
test('745 server: the progress report and the workout review know a deload by its name', { timeout: 120_000 }, () => { const D = template(2, 'HIP K3F7 · Góra A · Deload', [action(1), action(4)]), row = (offset, plan, trainingId) => ({ date: day(offset), type: 3, isFinish: 1, code: plan.code, title: plan.name, trainingId }); return withServer({ templates: [T, D], calendar: [row(-20, T, 561), row(-10, T, 562), row(-3, D, 563)], sessions: { 561: session(40), 562: session(45), 563: session(30) } }, async ({ call }) => {
  const out = await call('gm_coach_get_progress_report', { consent_to_read_history: true, exercise_ids: [901] }), row = out.value.strength?.[0]; assert.ok(row, out.text); assert.deepEqual([row.trend.last.date, row.lighterSessions?.count, row.sessionCount], [day(-10), 1, 3], out.text);
  const seen = await call('gm_coach_review_workout', { consent_to_read_history: true, effort: 'easier' }); assert.equal(seen.value.workout?.date, day(-3), seen.text); assert.ok(seen.value.rows.every(item => ['keep', 'none'].includes(item.verdict) && item.nextKg === undefined), seen.text);
}); });
