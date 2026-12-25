// 745: faults found with invented people — portable plans, measurements, progress report, nutrition. All data here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeExerciseProgress, analyzeTrainingPatterns, bodyMeasurementTrend, buildProgressReport, emptyBodyMeasurementRecord, exportBodyMeasurementBundle, mergeBodyMeasurements, normalizeBodyMeasurement, reportedNutrition } from '../plugin/body-progress.mjs';
import { completedHistoryCoverage, scanCompletedExerciseHistory } from '../plugin/completed-exercise-history.mjs';
import { createNativeWorkoutReader } from '../plugin/native-workout-reader.mjs';
import { exportPortablePlan } from '../plugin/portable-plan-codec.mjs';
import { exportSharedPlan, importSharedPlan } from '../plugin/portable-shared-plan.mjs';
import { captureRetainedPortableSource } from '../plugin/retained-portable-source.mjs';
import { snapshotNormalizedPlan } from '../plugin/reviewed-plan-record.mjs';
import { normalizeSupersetBlocks } from '../plugin/superset-serialization.mjs';
import { withServer, day } from './fixtures/followup-744-server.mjs';

const read = name => readFileSync(new URL('../plugin/' + name, import.meta.url), 'utf8');
const TODAY = '2030-03-20';
const kg = (reps, weight) => ({ unit: 'reps', reps, summaryWeight: weight, weightUnit: 'kg' });
const match = (date, ...sets) => ({ date, sessionId: date, sets });
const date = (from, add) => new Date(Date.parse(from + 'T00:00:00Z') + add * 86_400_000).toISOString().slice(0, 10);

// ---------- 5 and 6: portable plans ----------
const metadata = new Map([1, 2, 3].map(id => [id, { batch: { id, actionLibraryList: [{ id: 100 + id }] } }]));
const work = (extra = {}) => ({ unit: 'reps', reps: 10, mode: 1, rest: 60, rirTarget: 2, rmLevel: 13, percent1RM: 70, percentResolved: { method: 'auto-reps-plus-rir', inputs: { reps: 10, rirTarget: 2 } }, ...extra });
const row = (id, sets, extra = {}) => ({ entryId: id, id, title: 'Invented lift ' + id, section: 'main', loadType: 'smart-rm', smartRmPresetName: 'Gain Muscle', sets, ...extra });
const captured = exercises => plan => { const normalized = { name: 'Invented', evidence: [], decisionEvidence: [], ...plan, exercises }; return captureRetainedPortableSource(normalized, normalized, metadata); };

test('745/5 the reviewed plan snapshot accepts a drop set', () => {
  const plan = { name: 'Invented', exercises: [row(1, [work({ rest: 0 }), work({ percent1RM: 58, dropSet: true })])] };
  assert.equal(snapshotNormalizedPlan(plan).exercises[0].sets[1].dropSet, true);
  assert.throws(() => snapshotNormalizedPlan({ ...plan, exercises: [row(1, [work({ secretNote: 'x' })])] }), /unexpected/);
});

test('745/5 the retained source keeps a normalized superset, a one-sided exercise, RIR, %1RM and the drop set', () => {
  const exercises = [row(1, [work(), work()]), row(2, [work(), work()]), row(3, [work({ rest: 0 }), work({ percent1RM: 58, dropSet: true, percentResolved: { method: 'manual-override', inputs: { percentReason: 'drop set' } } })], { sideTransitionSeconds: 5, sideTransitionRationale: 'Zmiana strony.' })];
  const supersetBlocks = normalizeSupersetBlocks([{ rounds: 2, transitionRestSeconds: 15, recoveryRestSeconds: 90, members: [{ exerciseId: 1, setupKey: 'bar' }, { exerciseId: 2, setupKey: 'bar' }] }], exercises);
  assert.ok(supersetBlocks[0].steps.length && supersetBlocks[0].setupDeclarationStatus, 'the normalized block carries derived fields');
  const source = captured(exercises)({ supersetBlocks });
  assert.equal(source.status, undefined, source.detail);
  const kept = source.source.prescription;
  assert.deepEqual(kept.supersetBlocks, [{ rounds: 2, transitionRestSeconds: 15, recoveryRestSeconds: 90, members: [{ exerciseId: 1, setupKey: 'bar' }, { exerciseId: 2, setupKey: 'bar' }] }]);
  assert.equal(kept.exercises[2].unilateralPrescription, 'paired-symmetric');
  assert.deepEqual(kept.exercises[2].sets.map(set => [set.percent1RM, set.percentReason, set.dropSet, set.rirTarget, set.restSeconds]), [[70, undefined, undefined, 2, 0], [58, 'drop set', true, 2, 60]]);
  assert.equal(captured([row(1, [work({ percent1RM: 47 })])])({}).source.prescription.exercises[0].sets[0].percent1RM, undefined, 'a percent the archive cannot hold never rejects the whole plan');
});

test('745/5 shared decisions with a wildcard target are archived with the exact targets and values the server checked', () => {
  const evidence = [{ id: 'e1', researchSourceId: 'pubmed:1', researchBatchIds: ['b1'], supports: 'Invented.', coveredCategories: ['set_effort_rir'], title: 'Invented study', url: 'https://pubmed.ncbi.nlm.nih.gov/1/', publicationDate: '2022', finding: 'Invented.', population: 'Invented.', limitations: 'Invented.' }];
  const decision = { category: 'set_effort_rir', status: 'applied', relationship: 'indirect', evidenceIds: ['e1'], supportingExcerpts: [{ evidenceId: 'e1', excerpt: 'one two three four five' }], reasoning: 'Invented.' };
  const raw = { name: 'Invented', evidence, decisionEvidence: [{ ...decision, target: 'set:*' }], exercises: [row(1, [work()])] };
  const checked = [{ ...decision, target: 'set:1:1', value: 'rirTarget=2' }];
  const kept = captureRetainedPortableSource(raw, { ...raw, decisionEvidence: checked }, metadata);
  assert.equal(kept.status, undefined, kept.detail);
  assert.deepEqual(kept.source.research.decisionEvidence, checked);
  assert.equal(captureRetainedPortableSource(raw, raw, metadata).status, 'unavailable', 'a value is never invented');
});

const dropSource = rest => ({ prescription: { name: 'Invented', exercises: [{ entryId: 1, id: 1, actionLibraryId: 101, title: 'Invented lift 1', section: 'main', loadType: 'smart-rm', smartRmPresetName: 'Gain Muscle', sets: [
  { unit: 'reps', reps: 10, mode: 1, restSeconds: rest, rirTarget: 1, percent1RM: 72, sourceRmSelector: 12 }, { unit: 'reps', reps: 8, mode: 1, restSeconds: 90, rirTarget: 1, percent1RM: 58, percentReason: 'drop set', dropSet: true, sourceRmSelector: 13 }] }] }, research: { evidence: [], decisionEvidence: [] } });
const share = source => exportSharedPlan({ source, staticWeightUnit: 'kg', staticLoadProtocol: 'account-unit-verbatim', exerciseMetadata: [{ entryId: 1, exportIsUnilateral: false, exportIsBarbell: true }] });

test('745/6 0 s before a drop set: full archive without the client file, said openly; import returns every field', () => {
  const zero = share(dropSource(0));
  assert.equal(zero.representation, 'source-only');
  assert.match(zero.referenceClientFileOmitted.note, /bez pliku/);
  const sixty = share(dropSource(60));
  assert.deepEqual([sixty.representation, sixty.referenceClientFileOmitted], ['paired-reference-client-json', undefined]);
  for (const [file, rest] of [[zero, 0], [sixty, 60]]) {
    const back = importSharedPlan({ artifactText: file.artifactText });
    assert.deepEqual(JSON.parse(JSON.stringify(back.planForPreview.exercises[0].sets)), dropSource(rest).prescription.exercises[0].sets.map(({ sourceRmSelector: _s, ...set }) => set));
    assert.deepEqual(back.changes, []);
  }
  const wrong = dropSource(60); wrong.prescription.exercises[0].sets[0].sourceRmSelector = undefined;
  assert.throws(() => share(wrong), 'other export errors stay errors');
});

test('745/6 a file written before 745 (no %1RM, no drop set) still opens', () => {
  const source = dropSource(60); for (const set of source.prescription.exercises[0].sets) for (const key of ['percent1RM', 'percentReason', 'dropSet']) delete set[key];
  const referenceClientJson = { name: 'Invented', exercises: [] };
  const sidecar = exportPortablePlan({ referenceClientJson, payload: { ...source, mapping: [], sourceOnlyOmissions: [0, 1].map(sourceSetIndex => ({ sourceEntryId: 1, sourceSetIndex, reason: 'not-represented-in-reference-client-json' })), staticSourceContext: { unit: 'unknown', protocol: 'unknown' } } });
  const back = importSharedPlan({ artifactText: JSON.stringify({ kind: 'gm-coach-shared-plan', version: 1, representation: 'source-only', referenceClientJson, sidecar }) });
  assert.ok(back.planForPreview.exercises[0].sets.every(set => !('percent1RM' in set) && !('dropSet' in set)));
  assert.deepEqual(back.changes, []);
});

// ---------- 8: stagnation and gaps ----------
const session = (id, day, extra = {}) => ({ training_id: id, date: day, kind: 'program', ...extra });
const report = (mobileSessions, extra = {}) => ({ mobileSessions, calendarCompletedSessions: [], unsupportedCalendarSessions: [], mobileHistoryCoverage: { complete: true }, calendarCompletedHistoryCoverage: { complete: true, failedMonths: [], unreadMonths: [] }, ...extra });
const scan = (extra = {}) => ({ matches: [], diagnostics: [], ...extra });

test('745/8 the read limit shortens the examined period; only gaps inside it count', () => {
  const rows = [session(1, '2030-01-05'), session(2, '2030-02-10'), session(3, '2030-03-10')], mobile = scan({ unreadThroughDate: '2030-01-05', diagnostics: [{ reason: 'session-limit-reached' }] });
  assert.deepEqual(completedHistoryCoverage({ mobile, calendar: scan(), report: report(rows) }), { complete: true, from: '2030-01-06', gaps: [], gapCount: 0 });
  const gaps = (extra, own = mobile, calendar = scan()) => completedHistoryCoverage({ mobile: own, calendar, report: report(rows, extra) }).gaps;
  const single = day => ({ unsupportedCalendarSessions: [{ training_id: '9', date: day, kind: 'unsupported' }] });
  assert.equal(gaps(single('2030-02-20')).length, 1, 'an unread session inside the period');
  assert.equal(gaps(single('2030-01-02')).length, 0, 'the same before the period');
  assert.equal(gaps({ ...single('2030-02-20'), mobileSessions: [...rows, session(9, '2030-02-20', { kind: 'free' })] }).length, 0, 'an app exercise read from the mobile feed');
  assert.equal(gaps({ ...single('2030-02-20'), mobileSessions: [...rows, session(9, '2030-02-21', { kind: 'free' })] }).length, 1, 'same ID on another day proves nothing');
  assert.deepEqual(gaps({ calendarCompletedHistoryCoverage: { complete: false, failedMonths: ['2030-02'], unreadMonths: ['2029-12'] } }), [{ reason: 'calendar-month-unread', date: '2030-02' }]);
  assert.equal(gaps({ mobileHistoryCoverage: { complete: false } }).length, 1);
  assert.equal(gaps({}, { ...mobile, diagnostics: [...mobile.diagnostics, { reason: 'session-read-or-normalization-failed', sessionId: '2' }] }).length, 1);
  assert.equal(gaps({ calendarCompletedSessions: [{ training_id: '7', date: '2030-02-20', kind: 'course' }] }, mobile, { available: false, matches: [] }).length, 1, 'a course that was never read');
  assert.equal(completedHistoryCoverage({ mobile: { ...mobile, available: false }, report: report(rows) }).complete, false);
});

test('745/8 the scan reports the newest unread day; one year of calendar is 13 months', async () => {
  const now = new Date(2030, 2, 20, 12), summaries = [1, 2, 3].map(id => ({ training_id: String(id), kind: 'program', date: `2030-03-1${id}` }));
  const limited = await scanCompletedExerciseHistory({ summaries, groupId: 1, maxSessions: 2, days: 90, now, fetchSession: async () => { throw new Error('unread'); } });
  assert.equal(limited.unreadThroughDate, '2030-03-11');
  assert.equal((await scanCompletedExerciseHistory({ summaries, groupId: 1, maxSessions: 3, days: 90, now, fetchSession: async () => { throw new Error('unread'); } })).unreadThroughDate, undefined);
  const months = [];
  const reader = createNativeWorkoutReader({ now: () => now, apiRead: async path => {
    if (!path.includes('monthNew')) return { code: 0, data: [] };
    const month = /date=(\d{4}-\d{2})/.exec(path)[1], [y, m] = month.split('-').map(Number); months.push(month);
    return { code: 0, data: Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => ({ date: `${month}-${String(i + 1).padStart(2, '0')}`, trainingPlanList: [] })) };
  } });
  assert.equal((await reader.workoutsReport(365)).calendarCompletedHistoryCoverage.complete, true);
  assert.equal(months.length, 13);
});

test('745/8 stagnation is named in a complete period and stays uncertain with a real gap', () => {
  const matches = Array.from({ length: 10 }, (_, i) => match(date('2030-01-10', i * 7), kg(10, 50), kg(10, 50)));
  const status = coverage => analyzeExerciseProgress({ groupId: 1, name: 'Row', matches, partial: true, coverage }).stagnation;
  const full = status({ complete: true, from: '2030-01-06', gaps: [] });
  assert.deepEqual([full.status, full.examinedFrom], ['plateau', '2030-01-06']);
  const gap = status({ complete: false, from: '2030-01-06', gaps: [{ reason: 'unsupported-calendar-session', date: '2030-02-20' }] });
  assert.equal(gap.status, 'uncertain');
  assert.match(gap.uncertainReasons.join(), /partialHistory.*2030-02-20/);
  assert.equal(status(null).status, 'uncertain');
});

// ---------- 9: repetitions ----------
const series = rows => analyzeExerciseProgress({ groupId: 1, name: 'Press', matches: rows.map(([reps, weight], i) => match(date('2030-01-10', i * 9), kg(reps, weight), kg(reps, weight))) });
test('745/9 12 → 15 reps with the same weight is progress without a higher 1RM', () => {
  const out = series([[12, 50], [12, 50], [12, 50], [12, 50], [15, 50], [15, 50], [15, 50]]);
  assert.deepEqual([out.metric, out.stagnation.status, out.trend.change, out.trend.last.value, out.trend.last.lowerBound], ['e1rm', 'progressing', 0, 70, true]);
  assert.deepEqual([out.trend.repProgress.fromReps, out.trend.repProgress.toReps, out.trend.repProgress.weight], [12, 15, 50]);
  assert.equal(out.sessions.at(-1).e1rm, null, 'no Epley value above 12 reps');
  assert.equal(series([[15, 40], [15, 40], [15, 40], [15, 40], [20, 40], [20, 40]]).stagnation.status, 'progressing', 'also without any set up to 12 reps');
  const old = series([[12, 50], [15, 50], [15, 50], [15, 50], [15, 50], [15, 50], [15, 50]]).stagnation;
  assert.deepEqual([old.status, old.daysSinceBest], ['plateau', 45], 'old repetition progress is not progress now');
});
test('745/9 a lighter high-rep day is neither a drop nor progress', () => {
  const out = series([[6, 80], [15, 40], [6, 80], [20, 40], [6, 80], [25, 40], [6, 80]]);
  assert.deepEqual([out.stagnation.status, out.trend.change, out.skippedHighRepSessions.count, out.repRecords], ['plateau', 0, 3, undefined]);
});

// ---------- 10, 13, 16: measurements and weeks ----------
const norm = input => normalizeBodyMeasurement(input, { today: TODAY });
test('745/10 a second measurement of the day adds its fields and shows what it overwrote', () => {
  const save = (record, input, now) => mergeBodyMeasurements(record, [norm({ date: '2030-03-10', ...input })], { now });
  const first = save(emptyBodyMeasurementRecord(), { weight: 71.5, weight_unit: 'kg', hips: 95, circumference_unit: 'cm', note: 'rano' }, 'T1');
  const second = save(first.record, { waist: 32, circumference_unit: 'in' }, 'T2');
  const [entry] = second.record.entries;
  assert.deepEqual([second.record.entries.length, second.replaced, second.changes, entry.weightKg, entry.circumferencesCm, entry.note, entry.circumferenceInputUnit], [1, 1, [], 71.5, { hips: 95, waist: 81.3 }, 'rano', 'cm']);
  const third = save(second.record, { weight: 71, weight_unit: 'kg' }, 'T3');
  assert.deepEqual(third.changes, [{ date: '2030-03-10', source: 'manual', field: 'weight', label: 'masa', before: 71.5, after: 71, unit: 'kg' }]);
  assert.deepEqual(third.record.entries[0].circumferencesCm, { hips: 95, waist: 81.3 });
  const moved = mergeBodyMeasurements(emptyBodyMeasurementRecord(), exportBodyMeasurementBundle(third.record).entries.map(norm), { now: 'T3' });
  assert.deepEqual(moved.record.entries, third.record.entries, 'mixed cm/in survive the bundle');
  assert.equal(first.record.entries[0].circumferencesCm.waist, undefined, 'the earlier record is not changed in place');
});
test('745/16 tomorrow is refused, today is fine', () => {
  assert.throws(() => norm({ date: '2030-03-21', weight: 70, weight_unit: 'kg' }), /przyszłości.*2030-03-20/);
  assert.equal(norm({ date: TODAY, weight: 70, weight_unit: 'kg' }).weightKg, 70);
});
test('745/13 the cut first week and the running week are not weeks without training', () => {
  const weeks = (startDate, endDate) => analyzeTrainingPatterns({ sessionDates: ['2030-03-05'], startDate, endDate }).weeksWithoutTraining;
  assert.deepEqual(weeks('2030-02-20', '2030-03-20'), ['2030-02-25', '2030-03-11'], 'Wednesday to Wednesday');
  assert.deepEqual(weeks('2030-02-25', '2030-03-17'), ['2030-02-25'], 'a week ending today still runs');
});

// ---------- 11: nutrition ----------
test('745/11 the report repeats only declared nutrition data', () => {
  const record = { profileData: { averageCaloriesKcal: 1700, energyBalance: 'deficit', nutritionContext: 'Wegetariańska, alergia na orzechy.' }, fieldUpdatedAt: { averageCaloriesKcal: '2030-03-01T12:00:00.000Z' } };
  const trend = bodyMeasurementTrend([norm({ date: '2030-03-01', weight: 74, weight_unit: 'kg' }), norm({ date: '2030-03-15', weight: 72, weight_unit: 'kg' })]);
  const { nutrition } = buildProgressReport({ today: TODAY, days: 30, sessionDates: [], measurementTrend: trend, nutrition: reportedNutrition(record, trend) });
  assert.deepEqual([nutrition.averageCaloriesKcal, nutrition.energyBalanceLabel, nutrition.nutritionContext, nutrition.savedTo, nutrition.measuredWeight.ratePerWeekKg], [1700, 'deficyt', 'Wegetariańska, alergia na orzechy.', '2030-03-01', -1]);
  assert.equal(reportedNutrition({ profileData: { bodyMassKg: 74, energyBalance: 'unknown' } }), null);
  assert.equal('nutrition' in buildProgressReport({ today: TODAY, days: 30, sessionDates: [] }), false);
});
test('745/11 the plan decision keeps allergies and the diet next to calories, also in a long note', () => {
  const source = read('cycle-build.mjs'), part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const value = new Function(`const isObj = v => v && typeof v === 'object', text = v => typeof v === 'string' && v.trim().length > 0;\n${part('function clipWords(', '\n}\n')}\n}\n${part('const DIET_FACT', 'export function deriveDecisionValue')}\nreturn nutritionValue;`)();
  const out = value({ averageCaloriesKcal: 1700, energyBalance: 'deficit', nutritionContext: 'Je zwykle cztery posiłki dziennie i gotuje w weekend na kilka dni. '.repeat(4) + 'Wegetariańska, alergia na orzechy.' });
  assert.match(out, /1700 kcal.*deficyt.*Wegetariańska, alergia na orzechy/);
  assert.ok(out.length <= 300, String(out.length));
  assert.equal(value({}), null);
});

// ---------- the real server: 5a, 8, 10, 15, 16 ----------
test('745 server: strength profile uses the newer body mass with its day; the report carries nutrition; a merge shows both values', () => withServer({}, async ({ call }) => {
  const ok = async (name, args) => { const out = await call(name, args); assert.equal(typeof (out.value ?? out), 'object', JSON.stringify(out)); return out.value ?? out; };
  await ok('gm_coach_save_training_profile', { consent_confirmed: true, profile_data: { bodyMassKg: 74, averageCaloriesKcal: 1700, energyBalance: 'deficit', nutritionContext: 'Bez laktozy.' } });
  const profile = () => ok('gm_coach_get_strength_profile', {});
  let mass = await profile(); assert.deepEqual([mass.bodyMassKg, mass.bodyMassSource, mass.bodyMassDate], [74, 'local-training-profile', day(0)]);
  const save = measurement => ok('gm_coach_save_body_measurements', { consent_confirmed: true, measurements: [measurement] });
  await save({ date: day(-9), weight: 76, weight_unit: 'kg' });
  mass = await profile(); assert.deepEqual([mass.bodyMassKg, mass.latestBodyMassMeasurement], [74, { value: 76, date: day(-9) }], 'an older measurement does not replace a newer profile');
  await save({ date: day(0), weight: 72, weight_unit: 'kg' });
  mass = await profile(); assert.deepEqual([mass.bodyMassKg, mass.bodyMassSource, mass.bodyMassDate], [72, 'body-measurement', day(0)]);
  assert.match(mass.bodyMassNote, /w profilu jest 74 kg/);
  const merged = await save({ date: day(0), weight: 71.8, weight_unit: 'kg', waist: 80, circumference_unit: 'cm' });
  assert.deepEqual(merged.overwrittenValues.map(item => [item.field, item.before, item.after]), [['weight', 72, 71.8]]);
  const progress = await ok('gm_coach_get_progress_report', { consent_to_read_history: true });
  assert.deepEqual([progress.nutrition.averageCaloriesKcal, progress.nutrition.nutritionContext], [1700, 'Bez laktozy.']);
}));
test('745/5 a failed local copy of a saved cycle is named in the result, never swallowed', () => {
  const server = read('mcp_server.mjs'), execute = server.slice(server.indexOf("case 'speediance_execute_training_cycle': {"), server.indexOf("case 'gm_coach_export_saved_portable_source':"));
  assert.match(execute, /catch \(error\) \{ localRecordProblems\.set\(code,/);
  assert.match(execute, /localRecordWarnings: \[\.\.\.localRecordProblems\]/);
  assert.match(execute, /Nie zapisuj planu ponownie/);
});

// ---------- 17, 18: skill texts and versions ----------
test('745/17 nutrition: one activity factor, a lower limit, meals that add up, one tone', () => {
  const skill = read('skills/nutrition/SKILL.md'), reference = read('skills/nutrition/references/nutrition-reference.md');
  const plan = (kgMass, cm, age, sex, pal, floor) => { const bmr = 10 * kgMass + 6.25 * cm - 5 * age + sex, tdee = Math.round(bmr * pal / 10) * 10, target = Math.max(Math.round(tdee * 0.8 / 50) * 50, floor, Math.ceil(bmr / 50) * 50), protein = 2 * kgMass, fat = Math.floor(target * 0.25 / 9), carbs = Math.round((target - protein * 4 - fat * 9) / 4); return { bmr, tdee, target, protein, fat, carbs, sum: protein * 4 + fat * 9 + carbs * 4 }; };
  const man = plan(80, 180, 30, 5, 1.4, 1500), woman = plan(50, 155, 60, -161, 1.4, 1200);
  assert.deepEqual(man, { bmr: 1780, tdee: 2490, target: 2000, protein: 160, fat: 55, carbs: 216, sum: 1999 });
  assert.deepEqual(woman, { bmr: 1007.75, tdee: 1410, target: 1200, protein: 100, fat: 33, carbs: 126, sum: 1201 });
  for (const part of ['× 1,4 = 2492 → 2490', '2000 kcal', '55 g (495 kcal)', '216 g (864 kcal)', 'Suma 1999 kcal']) assert.ok(reference.includes(part), part);
  for (const part of ['siedząca 1,4', '1007,75 × 1,4 = 1410,85 → 1410', 'cel 1200 kcal', '33 g (297 kcal)', '126 g (504 kcal)', 'Suma 1201 kcal', '1500 kcal (mężczyzna)', 'nie norma medyczna']) assert.ok(skill.includes(part), part);
  const meals = [...reference.matchAll(/\| (\d{3}) \| (\d+)\/(\d+)\/(\d+) \|/g)].map(found => found.slice(1).map(Number));
  assert.equal(meals.length, 5);
  for (const [kcal, protein, fat, carbs] of meals) assert.equal(kcal, protein * 4 + fat * 9 + carbs * 4);
  assert.deepEqual([0, 1, 2, 3].map(i => meals.reduce((sum, meal) => sum + meal[i], 0)), [2243, 177, 63, 242]);
  assert.doesNotMatch(skill, /z lekkim humorem/);
  assert.match(skill, /Dieta, kalorie i masa ciała to tematy bez żartów/);
});
test('745/18 every manifest names the same release', () => {
  const version = name => JSON.parse(read(name)).version.split('+')[0];
  assert.deepEqual([version('.claude-plugin/plugin.json'), version('.codex-plugin/plugin.json')], [version('plugin.json'), version('plugin.json')]);
});
