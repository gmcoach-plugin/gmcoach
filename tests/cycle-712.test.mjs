import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, coachingQuality, compactPreviewTables, deloadPrecheck, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { checkPlanDraft } from '../plugin/cycle-session-templates.mjs';
import { easterSunday, polishHolidays, holidayConflicts } from '../plugin/polish-holidays.mjs';

// 712: public synthetic regressions (catalog of tests/fixtures/build-cycle-704.json, no account data).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const INCLINE = resolveExercise('Incline Barbell Bench Press').actionLibraryId;
const omit = { warmupOmittedReason: 'prośba użytkownika', stretchingOmittedReason: 'prośba użytkownika' };
function input({ blocks, deload = { week: 5, setsFactor: 0.5, rir: 4 }, dayOffset = 0, extra = [] } = {}) {
  return {
    startDate: '2026-12-21', totalWeeks: deload?.week ?? 5, goal: 'Hipertrofia', ...(deload ? { deload } : {}),
    templates: [{ templateId: 'GA', dayOffset, title: 'Góra', ...omit, exercises: [
      { exercise: 'Incline Barbell Bench Press', entryId: 111, sets: 4, reps: 10, rir: 2, restSec: 150 },
      { exercise: 'Seated Barbell Row', entryId: 112, sets: 4, reps: 10, rir: 2, restSec: 120 },
      { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 113, sets: 3, reps: 12, rir: 2, restSec: 90 },
      ...extra
    ] }],
    blocks: blocks ?? [{ blockId: 'B1', weeks: [1, 2], progression: 'Akumulacja.', changes: [] }, { blockId: 'B2', weeks: [3, 4], progression: 'RIR 1.', changes: [{ exercise: 111, rir: 1 }, { exercise: 112, rir: 1 }, { exercise: 113, rir: 1 }] }]
  };
}
function memoryStore() {
  const map = new Map(); let n = 0;
  return { save: async value => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(value)); return { cycleDraftRef: id, expiresAt: 'later' }; }, peek: async ref => structuredClone(map.get(ref)) };
}
const rowsOf = (tables, sessionId) => tables.previewTables.find(row => row.sessionId === sessionId).rows;
const fixOf = (fixes, code) => (fixes ?? []).filter(fix => fix.code === code);

test('712/1: an accepted add_set is applied once per base state — resent templates that already contain it get nothing more', async () => {
  const draftStore = memoryStore();
  const deps = { resolveExercise, draftStore };
  const first = await runBuildCycle({ ...input(), acceptSuggestions: ['add_set:GA:112'] }, deps);
  let tables = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, fullTables: true }, deps);
  assert.match(rowsOf(tables, 'GA.B1').find(row => row.includes('Seated Barbell Row')), /\|5×10/);
  // the chat copies the 5-set table back into templates (live 1.0.711) — still 5 sets, reported as already applied
  const resent = input();
  resent.templates[0].exercises[1].sets = 5;
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, templates: resent.templates }, deps);
  tables = await runBuildCycle({ cycleDraftRef: second.cycleDraftRef, fullTables: true }, deps);
  assert.match(rowsOf(tables, 'GA.B1').find(row => row.includes('Seated Barbell Row')), /\|5×10/);
  assert.equal(fixOf(second.autoFixesNew, 'suggestion_already_applied')[0]?.suggestion, 'add_set:GA:112');
  // an explicitly larger count wins: nothing is added and the reason is shown
  resent.templates[0].exercises[1].sets = 7;
  const third = await runBuildCycle({ cycleDraftRef: second.cycleDraftRef, templates: resent.templates }, deps);
  tables = await runBuildCycle({ cycleDraftRef: third.cycleDraftRef, fullTables: true }, deps);
  assert.match(rowsOf(tables, 'GA.B1').find(row => row.includes('Seated Barbell Row')), /\|7×10/);
  assert.ok(third.needsAttention.notApplied.some(text => /^add_set:GA:112: serie zmienione jawnie/.test(text)), JSON.stringify(third.needsAttention));
});

test('712/1b: an accepted add_set that would exceed maxSessionMinutes is not applied and is reported with the time', async () => {
  const base = compileBuildCycle(input(), { resolveExercise });
  const minutes = checkPlanDraft(base.args, { maxSessionMinutes: 5 }).issues.find(issue => issue.code === 'time_budget' && issue.sessionId === 'GA.B1').estimatedWorkMinutes;
  const result = await runBuildCycle({ ...input(), maxSessionMinutes: minutes, acceptSuggestions: ['add_set:GA:112'] }, { resolveExercise, draftStore: memoryStore() });
  assert.ok(!(result.issues ?? []).some(issue => issue.code === 'time_budget'), JSON.stringify(result.issues));
  assert.match(result.needsAttention.notApplied[0], /^add_set:GA:112: time_budget: GA\.B\d ok\. \d+ min > \d+ min$/);
});

test('712/2: a flat working block is detected although accessories move; prog:* is always offered and a block that holds the deload week is progressed', async () => {
  // B2: only the lat pulldown gets RIR 1 — the primary lift (incline press) and the row stay flat
  const blocks = [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [{ exercise: 113, rir: 1 }] }, { blockId: 'B3', weeks: [5, 6], changes: [{ exercise: 113, rir: 1 }] }];
  const raw = input({ blocks, deload: { week: 6, setsFactor: 0.5, rir: 4 } });
  const compiled = compileBuildCycle(raw, { resolveExercise });
  const flat = coachingQuality(compiled.args, { goal: 'Hipertrofia', inputBlocks: blocks }).warnings.find(row => row.code === 'progression_flat');
  assert.deepEqual(flat.blocks, ['B2', 'B3']);
  const result = await runBuildCycle(raw, { resolveExercise });
  assert.deepEqual(result.needsAttention.suggestions.filter(row => row.id.startsWith('prog:')).map(row => row.id), ['prog:B2']);
  // 745: B3 repeated B2 exactly, which the preview refuses, so the server sets its progress itself and says so
  assert.deepEqual((result.autoFixesNew ?? result.autoFixes).find(fix => fix.code === 'progress_set_by_server')?.blocks, ['B3']);
  // B3 = weeks 5–6 with the deload in week 6: prog:B3 is applied (was silently dropped in 1.0.711)
  const accepted = compileBuildCycle({ ...raw, acceptSuggestions: ['prog:B3', 'prog:X9'] }, { resolveExercise });
  assert.ok(fixOf(accepted.autoFixes, 'suggestion_accepted').some(fix => fix.suggestion === 'prog:B3' && fix.changes >= 2));
  assert.deepEqual(fixOf(accepted.autoFixes, 'suggestion_not_applied').map(fix => [fix.suggestion, fix.reason]), [['prog:X9', 'nie ma bloku X9']]);
  assert.ok(new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern).test('prog:B3'));
});

test('712/3: a loaded main exercise without an explicit change keeps the previous working block dose; explicit choices stay', () => {
  const blocks = [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [{ exercise: 111, rir: 1 }, { exercise: 112, rir: 1 }, { exercise: 113, rir: 1 }] }, { blockId: 'B3', weeks: [5], changes: [{ exercise: 113, rir: 2 }] }];
  const compiled = compileBuildCycle(input({ blocks, deload: { week: 6, setsFactor: 0.5, rir: 4 } }), { resolveExercise });
  assert.deepEqual(compiled.issues, []);
  const inherited = fixOf(compiled.autoFixes, 'dose_inherited');
  assert.deepEqual(inherited.map(fix => [fix.blockId, fix.from, fix.exercises]), [['B3', 'B2', 2]]);
  const b3 = compiled.args.blocks.find(block => block.blockId === 'B3').changes;
  assert.deepEqual(b3.filter(change => change.rir !== undefined).map(change => [change.exercise, change.rir]).sort(), [[111, 1], [112, 1], [113, 2]], 'explicit 113 RIR 2 is kept');
});

test('712/4: a continuation without explicit %1RM starts at the %1RM of the previous plan; tables show %1RM also when automatic', () => {
  const previousMain = new Map([['GA', { name: 'Plan W5', code: 'c1', main: [{ actionLibraryId: INCLINE, sets: 4, reps: 10, percent1RM: 66 }] }]]);
  const compiled = compileBuildCycle(input(), { resolveExercise, previousMain });
  const incline = compiled.args.sessionTemplates[0].plan.exercises.find(e => e.entryId === 111);
  assert.ok(incline.sets.every(set => set.percent1RM === 66 && /kontynuacja/.test(set.percentReason)));
  assert.equal(fixOf(compiled.autoFixes, 'percent_from_previous_plan')[0].percent1RM, 66);
  const explicit = input();
  explicit.templates[0].exercises[0] = { ...explicit.templates[0].exercises[0], percent1RM: 70, percentReason: 'wybór użytkownika' };
  const kept = compileBuildCycle(explicit, { resolveExercise, previousMain });
  assert.ok(kept.args.sessionTemplates[0].plan.exercises.find(e => e.entryId === 111).sets.every(set => set.percent1RM === 70), 'explicit %1RM wins');
  const rows = compactPreviewTables(compiled.args)[0].rows;
  assert.match(rows.find(row => row.includes('Incline Barbell Bench Press')), /RIR 2 66%1RM/);
  assert.match(rows.find(row => row.includes('Seated Barbell Row')), /RIR 2 \d{2}%1RM/, 'automatic Smart RM %1RM is visible');
});

test('712/5: the generated deload lowers the intensity of loaded main work and still passes the deload precheck', () => {
  const compiled = compileBuildCycle(input(), { resolveExercise });
  const deload = compiled.args.blocks.find(block => block.weeks.includes(5));
  const lowered = deload.changes.filter(change => Number.isFinite(change.percent1RM));
  assert.deepEqual(lowered.map(change => change.exercise).sort(), [111, 112, 113]);
  for (const change of lowered) {
    const [, from, to] = /deload: %1RM (\d+)→(\d+)/.exec(change.percentReason).map(Number);
    // 714: deload ~10 pp (highest level ≤ baseline − 10) and further down until reps + RIR 4 are realistic (was ≥2, ≤10 pp).
    assert.ok(from - to >= 8 && from - to <= 25 && to === change.percent1RM, change.percentReason);
  }
  assert.deepEqual(deloadPrecheck(compiled.args), []);
});

test('712/6: sessions on Polish holidays are reported with a proposed date (never blocking)', async () => {
  assert.equal(easterSunday(2027), '2027-03-28');
  assert.equal(easterSunday(2026), '2026-04-05');
  assert.equal(polishHolidays(2027).get('2027-03-29'), 'Poniedziałek Wielkanocny');
  assert.equal(polishHolidays(2026).get('2026-12-25'), 'Boże Narodzenie');
  assert.deepEqual(holidayConflicts([{ date: '2026-12-25', sessionId: 'A.B1' }, { date: '2026-12-28', sessionId: 'B.B1' }]), [{ date: '2026-12-25', holiday: 'Boże Narodzenie', sessionId: 'A.B1', proposedDate: '2026-12-27' }]);
  const result = await runBuildCycle(input({ dayOffset: 4 }), { resolveExercise });
  assert.ok(result.needsAttention.holidays.some(row => /^2026-12-25 \(pt\) Boże Narodzenie GA\.B1$/.test(row.session) && row.variants[0].key === 'move:GA.B1:2026-12-27') /* 717: holidays = {session, variants[key]} */, JSON.stringify(result.needsAttention.holidays));
  assert.notEqual(result.status, 'needs_fixes');
});

test('712/7: push:pull that the +1-set proposals cannot close within the time limit gets a move/swap message', async () => {
  const push = [
    { exercise: 'Incline Dual-Handle Chest Press', entryId: 114, sets: 4, reps: 10, rir: 2, restSec: 90 },
    { exercise: 'Seated Barbell Shoulder Press', entryId: 115, sets: 4, reps: 10, rir: 2, restSec: 90 },
    { exercise: 'Kneeling Dual-Handle Low-to-High Chest Fly', entryId: 116, sets: 4, reps: 12, rir: 2, restSec: 60 },
    { exercise: 'Standing Barbell Triceps Push Down', entryId: 117, sets: 4, reps: 12, rir: 2, restSec: 60 }
  ];
  const raw = input({ extra: push, blocks: [{ blockId: 'B1', weeks: [1, 2], changes: [] }, { blockId: 'B2', weeks: [3, 4], changes: [{ exercise: 111, rir: 1 }, { exercise: 112, rir: 1 }] }] });
  raw.templates[0].exercises = raw.templates[0].exercises.filter(e => e.entryId !== 113);
  const base = compileBuildCycle(raw, { resolveExercise });
  const minutes = checkPlanDraft(base.args, { maxSessionMinutes: 5 }).issues.find(issue => issue.code === 'time_budget' && issue.sessionId === 'GA.B2').estimatedWorkMinutes;
  const result = await runBuildCycle({ ...raw, maxSessionMinutes: minutes }, { resolveExercise });
  assert.match(result.needsAttention.balanceFix, /^push:pull \d+:\d+ \(więcej serii > maxSessionMinutes\): przenieś ~\d+ seri\w* z pchających na ciągnące \(np\. .+\) albo zamień .+ na ciągnące; jawnie w templates\.$/);
  assert.ok(!(result.needsAttention.suggestions ?? []).some(row => row.id.startsWith('add_set:')), 'no proposal over the time limit');
});
