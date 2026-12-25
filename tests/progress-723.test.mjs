import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeExerciseProgress, analyzeTrainingPatterns, bodyMeasurementTrend, buildProgressReport, emptyBodyMeasurementRecord, epleyE1rm, markLighterSessions, mergeBodyMeasurements, normalizeBodyMeasurement } from '../plugin/body-progress.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const TODAY = '2026-12-18';

async function withServer(run) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'gm-coach-723-'));
  const child = spawn(process.execPath, [path.join(root, 'mcp_server.mjs')], { env: { ...process.env, PLUGIN_DATA: path.join(tmp, 'data'), CODEX_HOME: path.join(tmp, 'codex') }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const pending = new Map();
  let buffer = '', nextId = 1;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      let message; try { message = JSON.parse(line); } catch { continue; }
      pending.get(message.id)?.(message); pending.delete(message.id);
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`${method} timeout`)), 20000);
    pending.set(id, message => { clearTimeout(timer); resolve(message); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const call = async (name, args) => {
    const message = await request('tools/call', { name, arguments: args });
    const result = message.result ?? {};
    const text = result.content?.[0]?.text ?? message.error?.message ?? '';
    return { isError: Boolean(result.isError || message.error), text, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
  try {
    await request('initialize', {});
    return await run({ call, request, dataDir: path.join(tmp, 'data') });
  } finally {
    child.kill();
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

test('723 measurement validation requires units, ranges and a metric', () => {
  const entry = normalizeBodyMeasurement({ date: '2026-12-01', weight: 180, weight_unit: 'lb', circumference_unit: 'in', waist: 34 }, { today: TODAY });
  assert.equal(entry.weightKg, 81.65);
  assert.deepEqual(entry.weightInput, { value: 180, unit: 'lb' });
  assert.equal(entry.circumferencesCm.waist, 86.4);
  assert.equal(entry.source, 'manual');
  for (const [input, code] of [
    [{ date: '2026-12-01', weight: 80 }, /body_measurement_unit_required/],
    [{ date: '2026-12-01', waist: 80 }, /body_measurement_unit_required/],
    [{ date: '2026-12-01', weight: 800, weight_unit: 'kg' }, /out_of_range/],
    [{ date: '2026-12-01', circumference_unit: 'cm', arm: 400 }, /out_of_range/],
    [{ date: '2026-12-01', body_fat_percent: 90 }, /out_of_range/],
    [{ date: '2026-02-30', weight: 80, weight_unit: 'kg' }, /prawdziwą datą/],
    [{ date: '2027-01-05', weight: 80, weight_unit: 'kg' }, /przyszłości/],
    [{ date: '2026-12-01' }, /co najmniej jedną/],
    [{ date: '2026-12-01', weight: 80, weight_unit: 'kg', height: 180 }, /Nieznane pola/],
    [{ date: '2026-12-01', weight: 80, weight_unit: 'kg', source: 'fitbit' }, /źródło/]
  ]) assert.throws(() => normalizeBodyMeasurement(input, { today: TODAY }), code, JSON.stringify(input));
});

test('723 trend: change from first/previous, weekly averages, source priority and same-day replacement', () => {
  const norm = input => normalizeBodyMeasurement(input, { today: TODAY });
  let { record } = mergeBodyMeasurements(emptyBodyMeasurementRecord(), [
    norm({ date: '2026-11-02', weight: 85, weight_unit: 'kg', circumference_unit: 'cm', waist: 92 }),
    norm({ date: '2026-11-03', weight: 84.6, weight_unit: 'kg' }),
    norm({ date: '2026-11-16', weight: 84, weight_unit: 'kg' }),
    norm({ date: '2026-11-30', weight: 83, weight_unit: 'kg', circumference_unit: 'cm', waist: 89.5 }),
    norm({ date: '2026-11-30', weight: 90, weight_unit: 'kg', source: 'google_fit' })
  ], { now: 'T1' });
  const replaced = mergeBodyMeasurements(record, [norm({ date: '2026-11-30', weight: 82.8, weight_unit: 'kg', circumference_unit: 'cm', waist: 89.5 })], { now: 'T2' });
  assert.equal(replaced.replaced, 1);
  record = replaced.record;
  assert.equal(record.entries.length, 5);
  assert.equal(record.consentGrantedAt, 'T1');
  const trend = bodyMeasurementTrend(record.entries);
  assert.equal(trend.metrics.weight.last.value, 82.8, 'manual wins over google_fit on the same day');
  assert.equal(trend.metrics.weight.changeFromFirst, -2.2);
  assert.equal(trend.metrics.weight.changeFromPrevious, -1.2);
  assert.equal(trend.metrics.weight.ratePerWeek, -0.55);
  assert.deepEqual(trend.metrics.weight.weeklyAverages[0], { weekStart: '2026-11-02', average: 84.8, count: 2 });
  assert.equal(trend.metrics.waist.changeFromFirst, -2.5);
  assert.equal(trend.metrics.chest, undefined);
  const removed = mergeBodyMeasurements(record, [], { removeDates: ['2026-11-30'] });
  assert.equal(removed.removed, 2);
  assert.equal(removed.record.entries.length, 3);
});

const set = (reps, weight, unit = 'kg') => ({ set: 1, unit: 'reps', reps, summaryWeight: weight, weightUnit: unit });
const match = (date, sets) => ({ date, sessionId: date, sets });

test('723 strength trend, records and stagnation with questions only', () => {
  const progressing = analyzeExerciseProgress({ groupId: 1, name: 'Squat', matches: [
    match('2026-10-01', [set(5, 80), set(5, 80)]), match('2026-10-15', [set(5, 85), set(5, 85)]),
    match('2026-11-20', [set(5, 90), set(5, 90)]), match('2026-12-10', [set(5, 92.5), set(5, 92.5)])
  ] });
  assert.equal(progressing.metric, 'e1rm');
  assert.equal(progressing.trend.first.value, epleyE1rm(80, 5));
  assert.equal(progressing.trend.last.value, 107.9);
  assert.equal(progressing.records.length, 3);
  assert.equal(progressing.stagnation.status, 'progressing');

  const plateau = analyzeExerciseProgress({ groupId: 2, name: 'Bench', matches: [
    match('2026-10-01', [set(5, 70), set(5, 70), set(5, 70)]), match('2026-10-20', [set(5, 75), set(5, 75), set(5, 75)]),
    match('2026-11-25', [set(5, 75), set(4, 75), set(5, 72.5)]), match('2026-12-05', [set(5, 72.5), set(5, 72.5), set(5, 72.5)]),
    match('2026-12-15', [set(5, 75), set(5, 72.5), set(5, 72.5)])
  ] });
  assert.equal(plateau.stagnation.status, 'plateau');
  assert.ok(plateau.stagnation.weeksWithoutRecord >= 3);
  assert.equal(plateau.stagnation.causesAreQuestionsOnly, true);
  assert.ok(plateau.stagnation.questionsToConsider.every(question => question.endsWith('?')));
  assert.ok(plateau.stagnation.questionsToConsider.some(q => /sen/i.test(q)) && plateau.stagnation.questionsToConsider.some(q => /diet/i.test(q)) && plateau.stagnation.questionsToConsider.some(q => /objętość/i.test(q)));

  const doseChanged = analyzeExerciseProgress({ groupId: 3, name: 'Row', matches: [
    match('2026-10-01', [set(8, 60), set(8, 60), set(8, 60), set(8, 60)]), match('2026-10-10', [set(8, 62), set(8, 62), set(8, 62), set(8, 62)]),
    match('2026-12-01', [set(8, 60)]), match('2026-12-10', [set(8, 61)])
  ] });
  assert.equal(doseChanged.stagnation.status, 'plateau-dose-changed');

  assert.equal(analyzeExerciseProgress({ groupId: 4, name: 'Curl', matches: [match('2026-12-01', [set(10, 20)])] }).stagnation.status, 'insufficient-data');
  const mixed = analyzeExerciseProgress({ groupId: 5, name: 'Press', matches: [match('2026-11-01', [set(5, 50)]), match('2026-12-01', [set(5, 110, 'lb')])] });
  assert.equal(mixed.metric, 'bestSetReps'); // 734: per-set comparison instead of the session sum
  assert.match(mixed.unitWarning, /jednostki/);
  assert.equal(epleyE1rm(100, 15), null, 'no e1RM above 12 reps');
});

test('723 patterns: weekly regularity, weekdays, streaks, gaps and estimated missed sessions', () => {
  const sessionDates = ['2026-11-02', '2026-11-04', '2026-11-06', '2026-11-09', '2026-11-11', '2026-11-16', '2026-11-30', '2026-12-02', '2026-12-07', '2026-12-09', '2026-12-14'];
  const patterns = analyzeTrainingPatterns({ sessionDates, startDate: '2026-11-02', endDate: '2026-12-20', expectedSessionsPerWeek: 3 });
  assert.equal(patterns.sessionCount, 11);
  assert.equal(patterns.weekdayDistribution.Pn, 6);
  assert.deepEqual(patterns.mostFrequentDays, ['Pn']);
  assert.deepEqual(patterns.weeksWithoutTraining, ['2026-11-23']);
  assert.deepEqual(patterns.weekStreak, { current: 3, longest: 3 });
  assert.equal(patterns.longestGapDays, 14);
  assert.equal(patterns.adherence.assessedFullWeeks, 7);
  assert.equal(patterns.adherence.estimatedMissedSessions, 10);
});

test('723 report links milestones, records and measurements', () => {
  const dates = [];
  for (let day = 0; day < 84; day += 2) dates.push(new Date(Date.UTC(2026, 8, 26 + day)).toISOString().slice(0, 10));
  const trend = bodyMeasurementTrend([normalizeBodyMeasurement({ date: '2026-10-01', weight: 86, weight_unit: 'kg', circumference_unit: 'cm', waist: 94 }, { today: TODAY }), normalizeBodyMeasurement({ date: '2026-12-15', weight: 83, weight_unit: 'kg', circumference_unit: 'cm', waist: 90 }, { today: TODAY })]);
  const report = buildProgressReport({ today: TODAY, days: 90, sessionDates: dates, expectedSessionsPerWeek: 3, measurementTrend: trend,
    exercises: [{ groupId: 1, name: 'Squat', matches: [match('2026-10-01', [set(5, 80)]), match('2026-11-01', [set(5, 85)]), match('2026-12-10', [set(5, 90)])] }] });
  assert.equal(report.range.startDate, '2026-09-20');
  assert.equal(report.summaryTable[0].exercise, 'Squat');
  assert.equal(report.summaryTable[0].unit, 'kg');
  const types = report.milestones.map(item => item.type);
  for (const type of ['session-count', 'week-streak', 'personal-record', 'body-weight-change', 'waist-change']) assert.ok(types.includes(type), type);
  assert.equal(report.measurements.relativeStrength[0].e1rmPerKgBodyweight, 1.27);
  assert.match(report.method.causes, /pytania/);
});

test('723 server: per-profile isolation, consent, validation and portable export/import', async () => {
  await withServer(async ({ call, request }) => {
    const listed = await request('tools/list', {});
    const tools = new Map(listed.result.tools.map(tool => [tool.name, tool]));
    for (const name of ['gm_coach_save_body_measurements', 'gm_coach_get_body_measurements', 'gm_coach_get_progress_report']) assert.ok(tools.has(name), name);
    assert.equal(tools.get('gm_coach_get_body_measurements').annotations.readOnlyHint, true);
    assert.equal(tools.get('gm_coach_get_progress_report').annotations.readOnlyHint, true);
    assert.deepEqual(tools.get('gm_coach_get_progress_report').inputSchema.required, ['consent_to_read_history']);

    const denied = await call('gm_coach_save_body_measurements', { profile: 'anna', measurements: [{ date: '2026-12-01', weight: 60, weight_unit: 'kg' }] });
    assert.ok(denied.isError);
    const noUnit = await call('gm_coach_save_body_measurements', { profile: 'anna', consent_confirmed: true, measurements: [{ date: '2026-12-01', weight: 60 }] });
    assert.ok(noUnit.isError);
    assert.match(noUnit.text, /body_measurement_unit_required|weight_unit/);
    const importNoConsent = await call('gm_coach_save_body_measurements', { profile: 'anna', consent_confirmed: true, measurements: [{ date: '2026-12-01', weight: 60, weight_unit: 'kg', source: 'apple_health' }] });
    assert.ok(importNoConsent.isError);
    assert.match(importNoConsent.text, /import/);

    const saved = await call('gm_coach_save_body_measurements', { profile: 'anna', consent_confirmed: true, measurements: [{ date: '2026-11-01', weight: 62, weight_unit: 'kg', circumference_unit: 'cm', waist: 72 }, { date: '2026-12-01', weight: 61, weight_unit: 'kg', circumference_unit: 'cm', waist: 70.5 }] });
    assert.equal(saved.isError, false, saved.text);
    assert.equal(saved.data.entryCount, 2);
    await call('gm_coach_save_body_measurements', { profile: 'jan', consent_confirmed: true, measurements: [{ date: '2026-12-02', weight: 200, weight_unit: 'lb' }] });

    const anna = (await call('gm_coach_get_body_measurements', { profile: 'anna', include_portable_bundle: true })).data;
    const jan = (await call('gm_coach_get_body_measurements', { profile: 'jan' })).data;
    const empty = (await call('gm_coach_get_body_measurements', { profile: 'ola' })).data;
    assert.equal(anna.entries.length, 2);
    assert.equal(anna.trend.metrics.weight.changeFromFirst, -1);
    assert.equal(anna.trend.metrics.waist.changeFromFirst, -1.5);
    assert.equal(jan.entries.length, 1);
    assert.equal(jan.entries[0].weightKg, 90.72);
    assert.equal(empty.saved, false);
    assert.equal(anna.portableBundle.kind, 'gm-coach-body-measurements');
    assert.ok(!JSON.stringify(anna.portableBundle).includes('anna'), 'bundle carries no profile identity');

    const importBlocked = await call('gm_coach_save_body_measurements', { profile: 'ola', consent_confirmed: true, import_bundle: anna.portableBundle });
    assert.ok(importBlocked.isError);
    const imported = await call('gm_coach_save_body_measurements', { profile: 'ola', consent_confirmed: true, import_consent_confirmed: true, import_bundle: anna.portableBundle });
    assert.equal(imported.isError, false, imported.text);
    const ola = (await call('gm_coach_get_body_measurements', { profile: 'ola' })).data;
    assert.deepEqual(ola.entries.map(entry => [entry.date, entry.weightKg, entry.circumferencesCm.waist]), anna.entries.map(entry => [entry.date, entry.weightKg, entry.circumferencesCm.waist]));
    const badBundle = await call('gm_coach_save_body_measurements', { profile: 'ola', consent_confirmed: true, import_consent_confirmed: true, import_bundle: { kind: 'other', entries: [] } });
    assert.ok(badBundle.isError);

    const reportDenied = await call('gm_coach_get_progress_report', { profile: 'anna', exercise_ids: [1] });
    assert.ok(reportDenied.isError);
  });
});

test('723 tools are documented, packaged and referenced by the coach skill', async () => {
  const read = file => readFile(path.join(root, file), 'utf8');
  const [reference, skill, files] = await Promise.all([read('skills/speediance-coach/references/tools-reference.md'), read('skills/coach/SKILL.md'), read('scripts/plugin-files.txt')]);
  for (const name of ['gm_coach_save_body_measurements', 'gm_coach_get_body_measurements', 'gm_coach_get_progress_report']) {
    assert.ok(reference.includes(`### ${name}`), name);
    assert.ok(skill.includes(`\`${name}\``), name);
  }
  assert.match(skill, /## Pomiary ciała i raport postępów \(723\)/);
  assert.match(skill, /humor/);
  const lines = files.split('\n').map(line => line.trim());
  for (const file of ['body-progress.mjs', 'tests/progress-723.test.mjs']) assert.ok(lines.includes(file), file);
});

test('745 progress: a deload is shown but is no drop, no stagnation and no reference', () => {
  const at = (date, id, kg) => ({ date, sessionId: id, sessionType: 'program', sets: Array.from({ length: 3 }, () => set(8, kg)) });
  const raw = [at('2026-11-01', 1, 50), at('2026-11-20', 2, 55), at('2026-12-01', 3, 60), at('2026-12-10', 4, 45)], run = titles => analyzeExerciseProgress({ groupId: 1, name: 'E', matches: markLighterSessions(raw, titles) });
  assert.equal(run([]).trend.last.date, '2026-12-10'); const out = run([{ training_id: '4', kind: 'program', title: 'HIP K3F7 · Góra A · Deload' }, { training_id: 3, kind: 'free', title: 'Deload' }]);
  assert.equal(out.trend.last.date, '2026-12-01'); assert.equal(out.sessionCount, 4); assert.equal(out.lighterSessions.count, 1); assert.equal(out.sessions.at(-1).lighter, true);
});
