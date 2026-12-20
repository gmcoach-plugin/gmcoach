import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileBuildCycle, createCatalogResolver, compactPreviewTables, repsToFailureAt, doseFeasible, timedLadderFrom, oneRepMaxesFrom } from '../plugin/cycle-build.mjs';

// 714: public synthetic regressions (catalog of tests/fixtures/build-cycle-704.json, no account data).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const omit = { stretchingOmittedReason: 'prośba użytkownika' };
const pct = { percent1RM: 66, percentReason: 'kontynuacja poprzedniego planu' };
function input(exercises, extra = {}) {
  return { startDate: '2026-12-21', totalWeeks: 6, goal: 'Hipertrofia', deload: { week: 6, setsFactor: 0.5, rir: 4 },
    templates: [{ templateId: 'GA', dayOffset: 0, title: 'Góra', ...omit, exercises }],
    blocks: [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [] }, { blockId: 'B3', weeks: [5, 6], changes: [] }], ...extra };
}
const base = [
  { exercise: 'Incline Barbell Bench Press', section: 'warmup', sets: 2, reps: 8, weight: 20, weightUnit: 'kg', restSec: 60 },
  { exercise: 'Incline Barbell Bench Press', entryId: 111, sets: 4, reps: 8, rir: 2, restSec: 150, ...pct },
  { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 113, sets: 3, reps: 10, rir: 2, restSec: 90, ...pct },
  { exercise: 'Incline Dual-Handle Low-to-High Chest Fly', entryId: 114, rows: [{ reps: 12, rir: 1, restSec: 0, ...pct }, { reps: 12, technique: 'dropSet', restSec: 90 }] },
  { exercise: 'Side Plank', entryId: 115, sets: 2, durationSec: 45, restSec: 30 }
];
const rows = (compiled, sessionId, opts) => compactPreviewTables(compiled.args, { verbose: true, ...opts }).find(s => s.sessionId === sessionId).rows;

test('714/1: ramp-up kg sets and a drop row get RIR in the first compile (grouped autoFix); a work set without RIR is named', () => {
  const compiled = compileBuildCycle(input(structuredClone(base)), { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  const fix = compiled.autoFixes.filter(f => f.code === 'rir_default_filled');
  assert.deepEqual(fix.map(f => [f.title, f.warmupSets ?? 0, f.dropSets ?? 0]), [['Incline Barbell Bench Press', 2, 0], ['Incline Dual-Handle Low-to-High Chest Fly', 0, 1]]);
  const plan = compiled.args.sessionTemplates[0].plan;
  assert.ok(plan.exercises.every(e => e.sets.every(s => s.unit === 'sec' || Number.isSafeInteger(s.rirTarget))));
  const missing = structuredClone(base); delete missing[2].rir;
  const bad = compileBuildCycle(input(missing), { resolveExercise });
  // 720: a work set without RIR is no longer an issue — the server fills it by role (compound RIR 2) and reports it.
  assert.ok(!bad.issues.some(i => i.code === 'rir_missing'));
  const filled = bad.autoFixes.find(f => f.code === 'dose_filled' && f.title === 'Kneeling Dual-Handle Lat Pulldown');
  assert.deepEqual(filled.byRole, ['rir']);
  assert.ok(bad.args.sessionTemplates[0].plan.exercises.find(e => e.entryId === 113).sets.every(s => s.rirTarget === 2));
});

test('714/2: RIR–%1RM table (RTS): 75% ≈ 10 reps to failure → at RIR 1 at most 9', () => {
  assert.equal(repsToFailureAt(75), 10);
  assert.equal(doseFeasible(75, 9, 1), true);
  assert.equal(doseFeasible(75, 12, 1), false);
  assert.equal(repsToFailureAt(100), 1);
});

test('714/3: prog — %1RM rises only with RIR −1 and the same reps; reps rise only at an unchanged %1RM', () => {
  const compiled = compileBuildCycle(input(structuredClone(base), { acceptSuggestions: ['prog:B1', 'prog:B2', 'prog:B3'] }), { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  const bench = ['B1', 'B2', 'B3'].map(b => rows(compiled, 'GA.' + b).find(r => r.startsWith('m|Incline Barbell Bench Press')));
  assert.match(bench[0], /4×8\|RIR 1 70%1RM/);
  assert.match(bench[1], /4×9\|RIR 1 70%1RM/);
  assert.match(bench[2], /4×10\|RIR 1 70%1RM/);
  // 10 reps: 70% at RIR 1 is 11 = reps to failure → allowed; +1 rep (12 > 11) is not → +1 set instead
  const pull = ['B1', 'B2'].map(b => rows(compiled, 'GA.' + b).find(r => r.startsWith('m|Kneeling Dual-Handle Lat Pulldown')));
  assert.match(pull[0], /3×10\|RIR 1 70%1RM/);
  assert.match(pull[1], /4×10\|RIR 1 70%1RM/);
});

test('714/4: deload — every Smart RM main exercise ≥10 pp lower (realistic at RIR 4), reps not higher; plank shorter', () => {
  const compiled = compileBuildCycle(input(structuredClone(base), { acceptSuggestions: ['prog:B2', 'prog:B3'] }), { resolveExercise });
  const b3 = rows(compiled, 'GA.B3'), del = rows(compiled, 'GA.B3-deload');
  const p = r => Number(/ (\d+)%1RM/.exec(r)[1]), reps = r => Number(/\|\d+×(\d+)/.exec(r)[1]);
  for (const title of ['Incline Barbell Bench Press', 'Kneeling Dual-Handle Lat Pulldown', 'Incline Dual-Handle Low-to-High Chest Fly']) {
    const a = b3.find(r => r.startsWith('m|' + title)), d = del.find(r => r.startsWith('m|' + title));
    assert.ok(p(d) <= p(a) - 8, a + ' → ' + d);
    assert.ok(reps(d) <= reps(a));
    assert.match(d, /RIR 4/);
    assert.ok(doseFeasible(p(d), reps(d), 4), d);
  }
});

test('714/5: kg column — explicit kg, estimated ~kg from a profile 1RM, else "Smart RM"', () => {
  const compiled = compileBuildCycle(input(structuredClone(base)), { resolveExercise });
  const plain = rows(compiled, 'GA.B1');
  assert.match(plain.find(r => r.startsWith('w|Serie wstępne: Incline Barbell Bench Press')), /\|20kg$/);
  assert.match(plain.find(r => r.startsWith('m|Incline Barbell Bench Press')), /\|Smart RM$/);
  const groupId = compiled.args.sessionTemplates[0].plan.exercises.find(e => e.entryId === 111).id;
  const est = rows(compiled, 'GA.B1', { oneRepMaxes: oneRepMaxesFrom({ strengthAnchors: [{ groupId, oneRepMax: 100, unit: 'kg' }] }) });
  // 715: profile-1RM estimate is labelled "~Xkg 1RM" ("~Xkg" alone = estimate from the previous plan).
  assert.match(est.find(r => r.startsWith('m|Incline Barbell Bench Press')), /\|~66kg 1RM$/);
});

test('714/6: timed work — profile ladder "30→40→45 s" for core (deload first rung); without it prog adds +5 s per step', () => {
  const ladder = timedLadderFrom({ exercisePreferences: 'Brzuch na czas (30→40→45 s w blokach, deload krócej).' });
  assert.deepEqual([...ladder], [30, 40, 45]);
  assert.equal(ladder.core, true);
  assert.equal(timedLadderFrom({ exercisePreferences: 'bez drabinki' }), null);
  const withLadder = compileBuildCycle(input(structuredClone(base)), { resolveExercise, timedLadder: ladder });
  const secs = (c, b) => Number(/\|\d+×(\d+)s/.exec(rows(c, 'GA.' + b).find(r => r.startsWith('m|Side Plank')))[1]);
  // 714: template (previous plan) 45 s ≥ first rung → never below it; 727: the ladder top (45 s) is the upper bound → 45, 45, 45; deload first rung
  assert.deepEqual(['B1', 'B2', 'B3', 'B3-deload'].map(b => secs(withLadder, b)), [45, 45, 45, 30]);
  const short = structuredClone(base); short[4].durationSec = 20;
  const low = compileBuildCycle(input(short), { resolveExercise, timedLadder: ladder });
  assert.deepEqual(['B1', 'B2', 'B3'].map(b => secs(low, b)), [30, 40, 45], 'ladder only where its rungs are higher');
  const prog = compileBuildCycle(input(structuredClone(base), { acceptSuggestions: ['prog:B2', 'prog:B3'] }), { resolveExercise });
  assert.deepEqual(['B1', 'B2', 'B3'].map(b => secs(prog, b)), [45, 50, 55]);
});
