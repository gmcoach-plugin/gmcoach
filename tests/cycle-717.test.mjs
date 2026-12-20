import test from 'node:test';
import assert from 'node:assert/strict';
import { doseRirGap, doseTooLight, gradedRampUp, deloadSetCounts, holidayMoveVariants, fullTablesOf, applyExerciseSuggestions, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { holidayConflicts } from '../plugin/polish-holidays.mjs';

test('717/2: %1RM–RIR lower bound — 66%×8 at RIR 2 is really ~RIR 5 (too light); 75%×8 RIR 2 is consistent', () => {
  assert.ok(doseRirGap(66, 8, 2) >= 3);
  assert.equal(doseTooLight(66, 8, 2), true);
  assert.equal(doseTooLight(75, 8, 2), false);
});

test('717/5: graded ramp-up — 2–3 steps ~40/60/80% with decreasing reps, all below the working kg', () => {
  assert.deepEqual(gradedRampUp(66).map(s => s.reps), [8, 5, 3]);
  assert.deepEqual(gradedRampUp(66).map(s => s.weight), [26, 40, 53]);
  const light = gradedRampUp(20);
  assert.equal(light.length, 2);
  assert.ok(light.every(s => s.weight < 20));
  assert.equal(gradedRampUp(0), null);
});

test('717/6: deload — one factor (~50%) for all exercises, equal work counts stay equal, min 1 set', () => {
  const counts = deloadSetCounts([4, 4, 3, 3, 2, 1], 0.5);
  assert.equal(counts[0], counts[1]);
  assert.equal(counts[2], counts[3]);
  assert.ok(counts.every(c => c >= 1));
  assert.ok(Math.abs(counts.reduce((a, b) => a + b, 0) - 8.5) <= 1.5);
});

test('717/7: holiday move variants — same week, free day, not a holiday, key move:<session>:<date>', () => {
  const occurrences = [{ date: '2026-12-21', sessionId: 'A.B1' }, { date: '2026-12-23', sessionId: 'B.B1' }, { date: '2026-12-25', sessionId: 'C.B1' }];
  const conflicts = holidayConflicts(occurrences);
  const variants = holidayMoveVariants(conflicts, occurrences, '2026-12-21');
  const v = variants[0].variants;
  assert.ok(v.length >= 1 && v.length <= 2);
  for (const row of v) {
    assert.match(row.key, /^move:C\.B1:\d{4}-\d{2}-\d{2}$/);
    const date = row.key.split(':')[2];
    assert.ok(!occurrences.some(o => o.date === date) && !['2026-12-24', '2026-12-25', '2026-12-26'].includes(date), date);
  }
  const pattern = new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern);
  for (const id of ['rir:align', 'rir:match', v[0].key, 'move_ex:GB:308:GA', 'add_ex:GA:423288866209793:2']) assert.ok(pattern.test(id), id);
});

test('717/3+4: move_ex moves an entry between templates; add_ex inserts a catalog exercise with given sets', () => {
  const input = { acceptSuggestions: ['move_ex:A:2:B', 'add_ex:B:777:2'], templates: [
    { templateId: 'A', exercises: [{ entryId: 1, exercise: 10, sets: 3, reps: 8 }, { entryId: 2, exercise: 11, sets: 3, reps: 12 }] },
    { templateId: 'B', exercises: [{ entryId: 3, exercise: 12, sets: 3, reps: 8 }] }] };
  const { input: out, applied } = applyExerciseSuggestions(input);
  assert.equal(applied.length, 2);
  assert.deepEqual(out.templates[0].exercises.map(e => e.entryId), [1]);
  const b = out.templates[1].exercises;
  assert.ok(b.some(e => e.exercise === 11));
  assert.ok(b.some(e => e.exercise === 777 && e.sets === 2));
});

test('717/size: full tables — a warm-up/stretch row equal to the previous session of the same template is "="', () => {
  const t = fullTablesOf([{ sessionId: 'A.B1', rows: ['w|X|1×10|RIR 4|30s|m1', 'm|Y|3×8'] }, { sessionId: 'A.B2', rows: ['w|X|1×10|RIR 4|30s|m1', 'm|Y|3×9'] }]);
  assert.deepEqual(t[1].rows, ['=', 'm|Y|3×9']);
});
