import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, applyHolidayMoves, buildCycleInputSchema } from '../plugin/cycle-build.mjs';

// 721: skip:<session>:<date> holiday variant, organization.scheduleExceptions in build_cycle, reviewBindingValues in the
// preview, and the scheduleExceptions hint in cycle_intake_conflict (synthetic data only).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const omit = { warmupOmittedReason: 'prośba użytkownika', stretchingOmittedReason: 'prośba użytkownika' };
const base = (extra = {}) => ({
  startDate: '2026-12-21', totalWeeks: 5, goal: 'Hipertrofia', deload: { week: 5, setsFactor: 0.5, rir: 4 },
  templates: [{ templateId: 'GA', dayOffset: 4, title: 'Góra', ...omit, exercises: [
    { exercise: 'Incline Barbell Bench Press', entryId: 111, sets: 4, reps: 10, rir: 2, restSec: 150 },
    { exercise: 'Seated Barbell Row', entryId: 112, sets: 4, reps: 10, rir: 2, restSec: 120 },
    { exercise: 'Kneeling Dual-Handle Lat Pulldown', entryId: 113, sets: 3, reps: 12, rir: 2, restSec: 90 }] }],
  blocks: [{ blockId: 'B1', weeks: [1, 2], progression: 'Akumulacja.', changes: [] }, { blockId: 'B2', weeks: [3, 4], progression: 'RIR 1.', changes: [{ exercise: 111, rir: 1 }, { exercise: 112, rir: 1 }, { exercise: 113, rir: 1 }] }],
  ...extra
});
const memoryStore = () => { const map = new Map(); let n = 0; return { save: async value => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(value)); return { cycleDraftRef: id, expiresAt: 'later' }; }, peek: async ref => structuredClone(map.get(ref)) }; };
const run = (input, previewFacts) => { const seen = []; return runBuildCycle(input, { resolveExercise, draftStore: memoryStore(), overrideAuthorizes: code => code === 'science_gate', preview: async args => { seen.push(args); return { cyclePreviewId: 'p'.repeat(32), expiresAt: 'x', ...(previewFacts ? { facts: previewFacts } : {}) }; } }).then(result => ({ result, seen })); };

test('721/1: holidays offer a skip variant matching the acceptSuggestions schema', async () => {
  const { result } = await run(base());
  const row = result.needsAttention.holidays.find(item => /Boże Narodzenie GA\.B1$/.test(item.session));
  assert.ok(row, JSON.stringify(result.needsAttention.holidays));
  const skip = row.variants.find(variant => variant.key.startsWith('skip:'));
  assert.equal(skip.key, 'skip:GA.B1:2026-12-25');
  assert.ok(row.variants.some(variant => variant.key.startsWith('move:')), 'move variants stay');
  assert.ok(new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern).test(skip.key));
  assert.match(result.needsAttention.holidaysNote, /skip:/);
});

test('721/2: accepted skip cuts the session (no move), records a frequency exception and shows skippedByUser', async () => {
  const { result, seen } = await run(base({ acceptSuggestions: ['skip:GA.B1:2026-12-25'] }));
  assert.equal(result.status, 'preview');
  const args = seen.at(-1);
  assert.ok(Array.isArray(args.occurrences) && !args.occurrences.some(row => row.sessionId === 'GA.B1' && /^2026-12-2[0-9]$/.test(row.date) && row.date <= '2026-12-27'), JSON.stringify(args.occurrences?.slice(0, 3)));
  assert.equal(args.occurrences.length, 4, 'one of five occurrences cut, the rest not moved');
  const exception = args.organization.scheduleExceptions.find(item => item.weeks.includes(1));
  assert.deepEqual(exception.dimensions, ['frequency']);
  assert.equal(exception.userAuthorized, true);
  assert.match(exception.reason, /na życzenie użytkownika/);
  assert.equal(result.skippedByUser[0].sessionId, 'GA.B1');
  assert.match(result.skippedByUser[0].status, /pominięta na życzenie użytkownika/);
  assert.ok(!JSON.stringify(result).includes('userOverridden'));
  assert.ok(!result.needsAttention?.holidays?.some(item => /^2026-12-25 /.test(item.session)), 'the holiday no longer reported');
});

test('721/3: skip of a non-holiday session is not applied (reported, nothing cut)', () => {
  const compiled = compileBuildCycle(base({ acceptSuggestions: ['skip:GA.B1:2026-12-26'] }), { resolveExercise });
  assert.ok(compiled.autoFixes.some(fix => fix.code === 'suggestion_not_applied' && fix.suggestion === 'skip:GA.B1:2026-12-26'));
  assert.ok(!compiled.args.skippedByUser);
  assert.equal(applyHolidayMoves(undefined, ['skip:A:2026-12-25']).args, undefined);
});

test('721/4: organization with only scheduleExceptions keeps default blocks/deload and passes through to the preview', async () => {
  const exceptions = [{ weeks: [1], dimensions: ['frequency'], reason: 'w tygodniu świątecznym trenuję tylko pon+wt', userAuthorized: true }];
  const { seen } = await run(base({ organization: { scheduleExceptions: exceptions } }));
  const organization = seen.at(-1).organization;
  assert.deepEqual(organization.scheduleExceptions, exceptions);
  assert.ok(Array.isArray(organization.blocks) && organization.blocks.length > 0);
  assert.equal(organization.deloadPolicy.week, 5);
  assert.match(buildCycleInputSchema.properties.organization.description, /scheduleExceptions/);
});

test('721/5: preview returns the four review binding values straight from the preview facts', async () => {
  const bindingValues = { weekly_volume: 'cyclePrescription=aa;category=weekly_volume', frequency: 'cyclePrescription=aa;category=frequency', progression_rotation: 'cyclePrescription=aa;category=progression_rotation;x=1', recovery_deload: 'cyclePrescription=aa;category=recovery_deload', other: 'z' };
  const { result } = await run(base(), { bindingValues });
  assert.deepEqual(Object.keys(result.reviewBindingValues), ['weekly_volume', 'frequency', 'progression_rotation', 'recovery_deload']);
  assert.equal(result.reviewBindingValues.progression_rotation, bindingValues.progression_rotation);
  const { result: none } = await run(base());
  assert.equal(none.reviewBindingValues, undefined);
});

test('721/6: tool description and cycle_intake_conflict message mention scheduleExceptions and skip', () => {
  const source = readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
  assert.match(source, /cycle_intake_conflict', `[^`]*organization\.scheduleExceptions[^`]*skip:<sesja>:<data>/);
  assert.match(source, /reviewBindingValues: cztery wartości dla gm_coach_review_training_cycle/);
  assert.match(source, /Święto: needsAttention\.holidays oferuje move:<sesja>:<data> albo skip:<sesja>:<data>/);
});
