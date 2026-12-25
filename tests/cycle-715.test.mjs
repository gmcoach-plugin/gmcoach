import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { compileBuildCycle, createCatalogResolver, compactPreviewTables, doseFeasible, rampUpEntries, deloadSeconds, timedStepFrom, timedDoseSummary, progressionReview } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect } from '../plugin/cycle-session-templates.mjs';

// 715: public synthetic regressions (catalog of tests/fixtures/build-cycle-704.json, no account data).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const omit = { stretchingOmittedReason: 'prośba użytkownika', warmupOmittedReason: 'prośba użytkownika' };
const pct = { percent1RM: 66, percentReason: 'kontynuacja poprzedniego planu' };
function input(exercises, extra = {}) {
  return { startDate: '2026-12-21', totalWeeks: 6, goal: 'Hipertrofia', deload: { week: 6, setsFactor: 0.5, rir: 4 },
    templates: [{ templateId: 'GA', dayOffset: 0, title: 'Góra', ...omit, exercises }],
    blocks: [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [] }, { blockId: 'B3', weeks: [5, 6], changes: [] }], ...extra };
}
const rows = (compiled, sessionId, opts) => compactPreviewTables(compiled.args, { verbose: true, ...opts }).find(s => s.sessionId === sessionId).rows;
// The real per-set RIR rule of the preview (mcp_server normalizePlan source lines), as in the live harnesses.
const server = readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
const line = name => { const at = server.indexOf(`const ${name} = `); if (at < 0) throw new Error('validator line not found: ' + name); return server.slice(at, server.indexOf(';\n', at) + 1); };
const rule = new vm.Script(`${line('validRirTarget')}\n${line('needsResearchBackedRir')}\nthis.out = !validRirTarget || needsResearchBackedRir;`);
function setRirInvalid(set, loadType) { const ctx = { set, loadType, isTimed: set.unit === 'sec' || set.unit === 'seconds', Number }; rule.runInNewContext(ctx); return ctx.out; }

// live 1.0.714 shape: ramp-up sets with kg in the MAIN part before the work sets of the same exercise.
const rampMain = [
  { exercise: 'Incline Barbell Bench Press', sets: 2, reps: 8, weight: 23, weightUnit: 'kg', loadType: 'customize-manual', restSec: 60 },
  { exercise: 'Incline Barbell Bench Press', sets: 4, reps: 8, rir: 2, restSec: 150, ...pct },
  { exercise: 'Kneeling Dual-Handle Lat Pulldown', sets: 3, reps: 10, rir: 2, restSec: 120, ...pct },
  { exercise: 'Standing Dual-Handle Lateral Raise', sets: 3, reps: 12, rir: 1, restSec: 75, ...pct },
  { exercise: 'Bodyweight Bulgarian Split Squat', sets: 2, durationSec: 55, restSec: 45 },
  { exercise: 'Side Plank', sets: 2, durationSec: 45, restSec: 30 }
];

test('715/1: ramp-up kg sets in the main part (before heavier work sets of the same exercise) → warm-up RIR 4 in call 1', () => {
  assert.deepEqual(rampUpEntries(rampMain), [0]);
  const compiled = compileBuildCycle(input(structuredClone(rampMain)), { resolveExercise });
  assert.deepEqual(compiled.issues.map(i => i.code), []);
  assert.ok(compiled.autoFixes.some(f => f.code === 'ramp_up_section'));
  const ramp = compiled.args.sessionTemplates[0].plan.exercises[0];
  assert.equal(ramp.section, 'warmup');
  assert.ok(ramp.sets.every(s => s.rirTarget === 4 && s.weight === 23));
  // variants: rows form, the work entry given in Customize kg (heavier), and NOT a ramp-up when the later entry is lighter
  assert.deepEqual(rampUpEntries([{ exercise: 'X', rows: [{ reps: 8, weight: 20 }, { reps: 6, weight: 30 }] }, { exercise: 'X', sets: 3, reps: 8, weight: 50 }]), [0]);
  assert.deepEqual(rampUpEntries([{ exercise: 'X', sets: 2, reps: 8, weight: 60 }, { exercise: 'X', sets: 3, reps: 8, weight: 50 }]), []);
  assert.deepEqual(rampUpEntries([{ exercise: 'X', sets: 2, reps: 8, weight: 20, rir: 3 }, { exercise: 'X', sets: 3, reps: 8, rir: 2 }]), []);
  // 720: a real work set without RIR (no later work entry of the same exercise) is a work set — RIR filled by role, never rir_missing
  const bad = compileBuildCycle(input([{ exercise: 'Seated Barbell Row', sets: 3, reps: 10, weight: 40, loadType: 'customize-manual', restSec: 90 }]), { resolveExercise });
  assert.ok(!bad.issues.some(i => i.code === 'rir_missing'));
  assert.ok(bad.args.sessionTemplates[0].plan.exercises[0].sets.every(set => set.rirTarget === 2 && set.weight === 40));
});

test('715/2: deload of a Customize main exercise (kg) is a valid block change (weight/weightUnit), kg ×0.9', () => {
  const compiled = compileBuildCycle(input([{ exercise: 'Seated Barbell Row', sets: 4, reps: 10, weight: 40, weightUnit: 'kg', loadType: 'customize-manual', rir: 2, restSec: 90 }]), { resolveExercise });
  assert.deepEqual(compiled.issues.map(i => i.code), []);
  const { issues, args } = expandCycleTemplatesCollect(compiled.args);
  assert.deepEqual(issues, []);
  const deload = args.sessions.find(s => /deload/.test(s.sessionId)).plan.exercises[0];
  assert.ok(deload.sets.every(s => s.weight === 36 && s.weightUnit === 'kg'));
  // weight on a set without kg is named, not silently written
  const smart = compileBuildCycle(input([{ exercise: 'Seated Barbell Row', sets: 3, reps: 10, rir: 2, restSec: 90, ...pct }]), { resolveExercise });
  smart.args.blocks[1].changes.push({ exercise: smart.args.sessionTemplates[0].plan.exercises[0].entryId, weight: 50 });
  assert.ok(expandCycleTemplatesCollect(smart.args).issues.some(i => i.problem === 'weight_on_set_without_kg'));
});

test('715/3: kg in the tables — previous Smart RM row "66% 1RM · 66 kg": same dose → =kg, new %1RM → ~kg (estimate)', () => {
  const compiled = compileBuildCycle(input(structuredClone(rampMain), { acceptSuggestions: ['prog:B2'] }), { resolveExercise });
  const bench = compiled.args.sessionTemplates[0].plan.exercises.find(e => e.section === 'main' && /Bench/.test(e.title));
  const previousMain = [{ templateId: 'GA', main: [{ actionLibraryId: bench.actionLibraryId, sets: 2, reps: 8, load: '23 kg' }, { actionLibraryId: bench.actionLibraryId, sets: 4, reps: 8, percent1RM: 66, load: '66 kg' }] }];
  assert.match(rows(compiled, 'GA.B1', { previousMain }).find(r => r.startsWith('m|Incline Barbell Bench Press')), /\|=66kg$/);
  assert.match(rows(compiled, 'GA.B2', { previousMain }).find(r => r.startsWith('m|Incline Barbell Bench Press')), /70%1RM.*\|~70kg$/);
  // without a previous plan: the profile 1RM; without either: Smart RM
  const oneRepMaxes = new Map([[bench.id, 100]]);
  assert.match(rows(compiled, 'GA.B1', { oneRepMaxes }).find(r => r.startsWith('m|Incline Barbell Bench Press')), /\|~66kg 1RM$/);
  assert.match(rows(compiled, 'GA.B1').find(r => r.startsWith('m|Incline Barbell Bench Press')), /\|Smart RM$/);
});

test('715/4-5: exhausted levers (RIR 1, top realistic reps, extra set used) → one %1RM level up with 1–2 reps fewer, realistic', () => {
  const compiled = compileBuildCycle(input(structuredClone(rampMain), { acceptSuggestions: ['prog:B2', 'prog:B3'] }), { resolveExercise });
  assert.deepEqual(compiled.issues.map(i => i.code), []);
  const raise = ['B1', 'B2', 'B3'].map(b => rows(compiled, 'GA.' + b).find(r => r.startsWith('m|Standing Dual-Handle Lateral Raise')));
  assert.match(raise[0], /3×12\|RIR 1 66%1RM/);
  // 745: isolation progress is the default: the load step first, never under 10 reps, then a set
  assert.match(raise[1], /3×10\|RIR 1 70%1RM/);
  assert.match(raise[2], /(?:4×10|3×10\*)\|RIR 1 70%1RM/);
  assert.ok(doseFeasible(70, 10, 1));
  const review = progressionReview(compiled.args, { goal: 'Hipertrofia' });
  assert.deepEqual(review.flat, []);
});

test('715/6: timed work — personal step and source, deload shorter for EVERY timed main exercise, never below the template', () => {
  assert.equal(deloadSeconds(55), 35);
  assert.equal(deloadSeconds(12), 10);
  assert.equal(deloadSeconds(8), 8);
  assert.deepEqual(timedStepFrom({ primaryGoal: 'Wytrzymałość mięśniowa', experienceLevel: 'advanced' }).core, 10);
  assert.deepEqual(timedStepFrom({ primaryGoal: 'Wytrzymałość mięśniowa', experienceLevel: 'beginner' }).core, 5);
  assert.deepEqual(timedStepFrom({ primaryGoal: 'Hipertrofia', exercisePreferences: 'brzuch na czas 30→40→50 s' }).core, 10);
  const compiled = compileBuildCycle(input(structuredClone(rampMain), { acceptSuggestions: ['prog:B2', 'prog:B3'] }), { resolveExercise, timedStep: timedStepFrom({ primaryGoal: 'Hipertrofia' }) });
  const split = ['B1', 'B2', 'B3', 'B3-deload'].map(b => rows(compiled, 'GA.' + b).find(r => r.startsWith('m|Bodyweight Bulgarian Split Squat')));
  assert.deepEqual(split.map(r => r.split('|')[2]), ['2×55s', '2×60s', '2×65s', '1×40s']);
  const summary = timedDoseSummary(compiled.args, { timedStep: timedStepFrom({ primaryGoal: 'Hipertrofia' }), deloadWeek: 6 });
  assert.ok(summary.some(s => /Bulgarian.*2×55\/60\/65 s, deload 1×40 s \(dyn\. \+5\)/.test(s)), summary.join('\n'));
  // seconds stay seconds (no repetition RIR on timed rows)
  assert.ok(compiled.args.sessionTemplates[0].plan.exercises.filter(e => e.sets[0].unit === 'sec').every(e => e.sets.every(s => s.rirTarget === undefined && s.reps === undefined)));
});

test('715/C: invariant — everything the server generates (ramp-up RIR, deload, prog, inheritance, kg changes) passes its own expansion and the preview RIR rule', () => {
  const variants = [
    input(structuredClone(rampMain)),
    input(structuredClone(rampMain), { acceptSuggestions: ['prog:B2', 'prog:B3'] }),
    input([{ exercise: 'Seated Barbell Row', sets: 4, reps: 10, weight: 40, loadType: 'customize-manual', rir: 2, restSec: 90 }, { exercise: 'Seated Barbell Row', sets: 1, reps: 8, weight: 20, restSec: 60, section: 'warmup' }], { acceptSuggestions: ['prog:B2', 'prog:B3'] }),
    input(structuredClone(rampMain), { deload: { week: 6, setsFactor: 0.6, rir: 3 }, blocks: [{ blockId: 'B1', weeks: [1, 2, 3] }, { blockId: 'B2', weeks: [4, 5, 6] }], acceptSuggestions: ['prog:B2'] }),
    // one work set + drop row, prog from B1: the deload must not cut reps below the preset (no preset change → deload_policy)
    input([{ exercise: 'Incline Dual-Handle Low-to-High Chest Fly', rows: [{ reps: 8, rir: 1, restSec: 0, ...pct }, { reps: 12, technique: 'dropSet', restSec: 90 }] }], { acceptSuggestions: ['prog:B1', 'prog:B2', 'prog:B3'] }),
    input([{ exercise: 'Incline Barbell Bench Press', rows: [{ reps: 8, weight: 20 }, { reps: 6, weight: 30 }] }, { exercise: 'Incline Barbell Bench Press', sets: 3, reps: 6, weight: 50, rir: 2, restSec: 150 }, { exercise: 'Plank with Hip Drop', sets: 3, durationSec: 40, restSec: 30 }], { acceptSuggestions: ['prog:B2', 'prog:B3'] })
  ];
  for (const [n, raw] of variants.entries()) {
    const compiled = compileBuildCycle(raw, { resolveExercise, timedStep: timedStepFrom({ primaryGoal: 'Hipertrofia' }) });
    assert.deepEqual(compiled.issues.map(i => i.code + ':' + (i.problem ?? '')), [], 'variant ' + n);
    const { issues, args } = expandCycleTemplatesCollect(compiled.args);
    assert.deepEqual(issues, [], 'variant ' + n);
    for (const session of args.sessions) for (const exercise of session.plan.exercises) for (const set of exercise.sets) assert.equal(setRirInvalid(set, exercise.loadType), false, `variant ${n} ${session.sessionId} ${exercise.title}`);
  }
});
