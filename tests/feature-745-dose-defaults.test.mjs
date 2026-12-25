// 1.0.745 A1-A6: default doses decided by the server. Invented plans and histories; no account, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { doseRirGap } from '../plugin/training-cycle-prescription.mjs';
import { expandCycleTemplatesCollect } from '../plugin/cycle-session-templates.mjs';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, compactPreviewTables, movementPattern, buildCycleInputSchema } from '../plugin/cycle-build.mjs';
import { loadPreviousCyclePrograms } from '../plugin/previous-cycle-programs.mjs';
import { suggestIntensityTechniques } from '../plugin/intensity-techniques.mjs';
import { proposeSupersets } from '../plugin/superset-pairing.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const resolveExercise = createCatalogResolver(structuredClone(fixture.catalog));
const RAISE = 'Standing Dual-Handle Lateral Raise', CURL = 'Standing Barbell Biceps Curl', PUSH = 'Standing Barbell Triceps Push Down', FLY = 'Kneeling Dual-Handle Low-to-High Chest Fly', BENCH = 'Incline Barbell Bench Press', PRESS = 'Incline Dual-Handle Chest Press', ROW = 'Seated Barbell Row', PULL = 'Kneeling Dual-Handle Lat Pulldown', SQUAT = 'Barbell Squat', REAR = 'Standing Single-Arm Rear Delt Fly', HAMMER = 'Kneeling Tricep Rope Hammer Curl';
const L = (exercise, reps = 12, extra = {}) => ({ exercise, sets: 3, reps, rir: 1, restSec: 75, ...extra });
const T = (exercises, templateId = 'A', dayOffset = 0) => ({ templateId, dayOffset, title: templateId, warmupOmittedReason: 'test', stretchingOmittedReason: 'test', exercises });
const cycle = (exercises, extra = {}) => ({ startDate: '2030-01-07', totalWeeks: 6, goal: 'Hipertrofia', templates: Array.isArray(exercises[0]?.exercises) ? exercises : [T(exercises)],
  blocks: [{ blockId: 'B1', weeks: [1, 2] }, { blockId: 'B2', weeks: [3, 4] }, { blockId: 'B3', weeks: [5, 6] }], deload: { week: 6, setsFactor: 0.5, rir: 4 }, exerciseRotation: { all: 'kept', reason: 'test' }, ...extra });
const compile = (input, ctx = {}) => { const out = compileBuildCycle(input, { resolveExercise, ...ctx }); assert.deepEqual(out.issues, []); return out; };
/** {block: 'sets×reps@%/RIR'} of an exercise, from the final tables. */
const doses = (args, title, templateId = 'A') => Object.fromEntries(compactPreviewTables(args, { verbose: true }).filter(row => row.sessionId.startsWith(templateId + '.')).map(row => {
  const parts = row.rows.find(text => text.split('|')[1] === title)?.split('|'); return [row.sessionId.slice(templateId.length + 1), parts && `${parts[2]} ${parts[3].replace('%1RM', '')}`]; }));
const fix = (out, code) => out.autoFixes.find(row => row.code === code);
const drop = { exercise: RAISE, rows: [{ reps: 12, rir: 1, restSec: 75 }, { reps: 12, rir: 1, restSec: 75 }, { reps: 12, rir: 1, restSec: 0 }, { reps: 12, rir: 1, restSec: 75, technique: 'dropSet' }] };
const pair = (exercise, reps, extra = {}) => L(exercise, reps, { superset: { group: 'S', setupKey: 'x' }, ...extra });
const deps = extra => { const drafts = new Map(), sent = []; return { sent, resolveExercise, draftStore: { save: async value => { const ref = randomUUID().replaceAll('-', ''); drafts.set(ref, structuredClone(value)); return { cycleDraftRef: ref }; }, peek: async ref => structuredClone(drafts.get(ref) ?? null), get: async ref => structuredClone(drafts.get(ref) ?? null), alias: async () => {} }, overrideAuthorizes: code => code === 'science_gate', preview: async args => { sent.push(structuredClone(args)); return { cyclePreviewId: randomUUID() }; }, ...extra }; };

test('745 A1: 6 weeks without any change for isolations → every working block progresses, with a drop set and a superset', () => {
  const input = cycle([L(BENCH, 8), drop, pair(CURL, 12), pair(PUSH, 12)]), out = compile(input), raise = doses(out.args, RAISE);
  assert.deepEqual(doses(out.args, CURL), { B1: '3×12 RIR 1 66', B2: '3×10 RIR 1 70', B3: '3×10* RIR 1 70', 'B3-deload': doses(out.args, CURL)['B3-deload'] });
  assert.equal(new Set(['B1', 'B2', 'B3'].map(block => JSON.stringify(expandCycleTemplatesCollect(out.args).args.sessions.find(row => row.sessionId === 'A.' + block).plan.exercises.find(row => row.title === RAISE).sets.map(set => [set.reps, set.percent1RM, set.rirTarget])))).size, 3, JSON.stringify(raise));
  // the drop set stays last, lighter than the set before it, with no rest before it; superset pairs keep equal rounds
  const at = block => out.args.blocks.find(row => row.blockId === block);
  for (const block of ['B2', 'B3']) assert.ok(at(block).changes.some(change => change.exercise === 102 && change.percent1RM && !(change.setIndexes ?? [1, 2, 3, 4]).includes(4)), block);
  assert.equal(out.args.sessionTemplates[0].plan.exercises.find(row => row.title === RAISE).sets.at(-1).dropSet, true);
  assert.deepEqual(doses(out.args, PUSH).B3, doses(out.args, CURL).B3);
  assert.equal(out.args.sessionTemplates[0].plan.supersetBlocks.length, 1);
  assert.match(JSON.stringify(fix(out, 'isolation_progress').rows), /12×66% → 10×70% → 10×70% \(ost. 11\)/);
  // the deload is not heavier than the week before it
  const sets = text => Number(text.split('×')[0]), percent = text => Number(/(\d+)$/.exec(text)[1]);
  assert.ok(sets(doses(out.args, CURL)['B3-deload']) < 3); assert.ok(percent(doses(out.args, CURL)['B3-deload']) <= 75);
  assert.deepEqual(compile(structuredClone(input)).args, out.args, 'the same draft gives the same plan');
});

test('745 A1: explicit doses in the blocks are not overwritten; an accepted prog:<block> adds nothing on top', () => {
  const changes = (reps, percent) => [{ templateId: 'A', exercise: CURL, reps, percent1RM: percent, percentReason: 'trener' }, { templateId: 'A', exercise: RAISE, setIndexes: [1, 2, 3], reps, percent1RM: percent, percentReason: 'trener' }];
  const base = [L(BENCH, 8), drop, pair(CURL, 12), pair(PUSH, 12)];
  const out = compile(cycle(base, { blocks: [{ blockId: 'B1', weeks: [1, 2] }, { blockId: 'B2', weeks: [3, 4], changes: changes(12, 65) }, { blockId: 'B3', weeks: [5, 6], changes: changes(11, 66) }] }));
  assert.deepEqual([doses(out.args, CURL).B2, doses(out.args, CURL).B3], ['3×12 RIR 1 65', '3×11 RIR 1 66']);
  assert.match(doses(out.args, RAISE).B2, /12.*65/); assert.match(doses(out.args, RAISE).B3, /11.*66/);
  assert.equal(doses(out.args, PUSH).B2, '3×10 RIR 1 70', 'the other isolation still progresses');
  assert.match(JSON.stringify(fix(out, 'isolation_progress').held), /dawka podana jawnie/);
  const plain = compile(cycle(base)), withProg = compile(cycle(base, { acceptSuggestions: ['prog:B2', 'prog:B3'] }));
  for (const title of [CURL, PUSH, RAISE]) assert.deepEqual(doses(withProg.args, title), doses(plain.args, title), title);
});

test('745 A1: a clear refusal turns it off (all or one exercise), and the schema takes these ids', () => {
  const one = [L(CURL), L(PUSH)], all = compile(cycle(one, { acceptSuggestions: ['hold:isolation'] })), single = compile(cycle(one, { acceptSuggestions: ['hold:isolation:A:101'] }));
  assert.equal(new Set(['B1', 'B2', 'B3'].map(block => doses(all.args, CURL)[block])).size, 1);
  assert.match(JSON.stringify(fix(all, 'isolation_progress').held), /rezygnacja/);
  assert.equal(doses(single.args, CURL).B3, doses(single.args, CURL).B1); assert.notEqual(doses(single.args, PUSH).B3, doses(single.args, PUSH).B1);
  const pattern = new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern);
  for (const id of ['hold:isolation', 'hold:isolation:A:101', 'volume:ramp']) assert.ok(pattern.test(id), id);
});

test('745 A1: small single-joint work never goes under 10 reps, in any goal; load, then a set, then the last set 1 RIR closer', () => {
  const list = [RAISE, REAR, CURL, PUSH, FLY], sets = (out, title) => ['B1', 'B2', 'B3'].map(block => { const change = expandCycleTemplatesCollect(out.args).args.sessions.find(row => row.sessionId.startsWith('A.' + block)); return change.plan.exercises.find(row => row.title === title).sets; });
  for (const goal of ['Hipertrofia', 'Siła']) for (const title of list) for (const reps of [10, 12]) {
    const out = compile({ ...cycle([L(title, reps)]), goal }), blocks = sets(out, title);
    for (const set of blocks.flat()) { assert.ok(set.reps >= 10, `${goal} ${title} ${set.reps}`); assert.equal(new Set(blocks.map(row => JSON.stringify(row.map(s => [s.reps, s.percent1RM, s.rirTarget])))).size, 3, `${title} ${reps}: every block differs`); assert.ok(set.percent1RM === undefined || doseRirGap(set.percent1RM, set.reps, set.rirTarget) >= (reps === 12 ? 0 : -1) /* the machine's own level for 10 reps RIR 1 is 73%, one rep tighter than the table */, `${title} ${set.reps}×${set.percent1RM} RIR ${set.rirTarget}`); }
  }
  const out = compile(cycle([L(RAISE, 12)])); assert.deepEqual(['B1', 'B2', 'B3'].map(block => doses(out.args, RAISE)[block]), ['3×12 RIR 1 66', '3×10 RIR 1 70', '4×10 RIR 1 70']);
  // no time for a set: another lever, said in one sentence; a beginner stays at RIR 1
  const short = compile(cycle([L(RAISE, 12)]), { isoTimeOff: new Set(['A.B3']) }), last = sets(short, RAISE)[2]; assert.deepEqual(last.map(set => [set.reps, set.rirTarget]), [[10, 1], [10, 1], [11, 0]]);
  assert.match(JSON.stringify(fix(short, 'isolation_progress')), /limit czasu sesji, więc ostatnia seria 11 powt\., RIR 0/);
  assert.ok(sets(compile(cycle([L(RAISE, 12)]), { isoTimeOff: new Set(['A.B3']), experienceLevel: 'beginner' }), RAISE)[2].every(set => set.rirTarget === 1));
  // an explicit lower number of the user stays
  assert.match(doses(compile({ ...cycle([L(RAISE, 8)]) }).args, RAISE).B1, /×8 /);
});

test('745 A1: no higher level left → repetitions or one set, only when the session time allows it', async () => {
  const top = L(CURL, 8, { percent1RM: 80, percentReason: 'start', rir: 1 });
  const free = compile(cycle([top])), path = ['B1', 'B2', 'B3'].map(block => doses(free.args, CURL)[block]);
  assert.ok(new Set(path).size > 1 || fix(free, 'isolation_progress').held, JSON.stringify(path));
  const capped = compile(cycle([top]), { isoTimeOff: new Set(['A.B2', 'A.B3']) });
  for (const block of ['B2', 'B3']) assert.match(doses(capped.args, CURL)[block], /^3×/, 'no set added over the limit');
  assert.match(JSON.stringify(fix(capped, 'isolation_progress')), /limit czasu|→/);
});

test('745 A2: only a pair for the same muscle is reduced; antagonists and unrelated pairs are not; explicit % stays with a note', () => {
  const same = compile(cycle([pair(BENCH, 10), pair(FLY, 12)])), other = compile(cycle([pair(CURL, 12), pair(PUSH, 12)])), free = compile(cycle([pair(ROW, 10), pair(PRESS, 10)]));
  const fresh = Number(/(\d+)$/.exec(doses(other.args, PUSH).B1)[1]), low = Number(/(\d+)$/.exec(doses(same.args, FLY).B1)[1]);
  assert.ok(fresh - low >= 5 && fresh - low <= 10, `${fresh} → ${low}`); // both 12 reps RIR 1
  assert.equal(doses(same.args, BENCH).B1, doses(compile(cycle([L(BENCH, 10)])).args, BENCH).B1, 'the first exercise is untouched');
  for (const out of [other, free]) assert.equal(fix(out, 'same_muscle_dose'), undefined);
  assert.match(fix(same, 'same_muscle_dose').rows[0], /superserii/);
  const own = compile(cycle([pair(BENCH, 10), pair(FLY, 12, { percent1RM: 66, percentReason: 'trener' })]));
  assert.match(doses(own.args, FLY).B1, /66$/);
  const split = compile(cycle([pair(BENCH, 10), pair(FLY, 12)]), { splitSupersets: new Set(['A:101+102']) });
  assert.match(fix(split, 'same_muscle_dose').rows[0], /: 66→62% po /, 'a pair split because of the setup counts as a later exercise');
});

test('745 A2: strength goal — two main lifts are never offered as a superset, other pairs are', () => {
  const lift = (id, title) => ({ id, entryId: id, title, section: 'main', loadType: 'smart-rm', sets: [1, 2, 3].map(() => ({ unit: 'reps', reps: 5, rirTarget: 2, restSeconds: 150 })) });
  const args = { sessionTemplates: [{ templateId: 'A', plan: { exercises: [lift(1, BENCH), lift(2, ROW)] } }] };
  const setup = { heights: [3], accessories: [1], benchAngle: 0, needsCable: true };
  const seen = []; proposeSupersets(args, { setupOf: () => setup, templateIds: new Set(['A']), keepApart: (a, b) => { seen.push([a.title, b.title]); return true; } });
  const lifts = ['Barbell Bench Press', 'Barbell Row'].map((name, i) => ({ entryId: i + 1, muscleGroup: ['chest', 'back'][i], equipment: 'barbell', outPositionShow: 3, name })), offered = extra => suggestIntensityTechniques(lifts.map(row => ({ ...row, ...extra })), { goal: 'strength', timeLimited: true }).supersets.length;
  assert.deepEqual([offered({}), offered({ isolation: true })], [0, 1]);
  assert.ok(seen.length, 'the rule is asked for every pair'); assert.deepEqual(proposeSupersets(args, { setupOf: () => setup, templateIds: new Set(['A']), keepApart: () => true }).suggestions, []);
  const strength = compile(cycle([pair(BENCH, 5, { rir: 2 }), pair(ROW, 5, { rir: 2 })], { goal: 'Siła' }));
  assert.match(JSON.stringify(fix(strength, 'dose_note')), /główne boje osobno/);
});

test('745 A3: a server %1RM that does not fit new reps is moved; within tolerance nothing changes; explicit % only gets a note', () => {
  const blocks = (reps, extra = {}) => [{ blockId: 'B1', weeks: [1, 2] }, { blockId: 'B2', weeks: [3, 4], changes: [{ templateId: 'A', exercise: FLY, reps, ...extra }] }, { blockId: 'B3', weeks: [5, 6] }];
  const lines = [L(BENCH, 10), L(FLY, 12)]; // the fly is a later exercise: the server writes its %1RM
  const light = compile(cycle(lines, { blocks: blocks(8) })), percent = text => Number(/(\d+)$/.exec(text)[1]);
  assert.ok(percent(doses(light.args, FLY).B2) > percent(doses(light.args, FLY).B1), JSON.stringify(doses(light.args, FLY)));
  assert.match(JSON.stringify(fix(light, 'percent_matched')), /8 powt\. RIR 1 62→73%/);
  assert.equal(fix(compile(cycle(lines, { blocks: blocks(11) })), 'percent_matched'), undefined, 'one rep is within tolerance');
  const own = compile(cycle([L(CURL, 12, { percent1RM: 80, percentReason: 'trener' })]));
  assert.match(doses(own.args, CURL).B1, /80$/); assert.match(JSON.stringify(fix(own, 'dose_note')), /za ciężko; pasuje 66%/);
});

test('745 A4: a later exercise for the same muscle is a little lighter, once; a superset partner is not reduced twice', () => {
  const later = compile(cycle([L(BENCH, 10), L(ROW, 10), L(FLY, 12)]));
  assert.equal(doses(later.args, FLY).B1, '3×12 RIR 1 62'); assert.equal(fix(later, 'same_muscle_dose').exercises, 1);
  // third for the chest AND second in a pair for the chest: one reduction from the fresh level, not a sum
  const both = compile(cycle([L(BENCH, 10), pair(PRESS, 10), pair(FLY, 12)])), low = Number(/(\d+)$/.exec(doses(both.args, FLY).B1)[1]);
  assert.ok(low >= 56 && low < 66, String(low)); assert.equal(fix(both, 'same_muscle_dose').rows.filter(row => row.includes(FLY)).length, 1);
});

const day = (date, code, title, isFinish = 1) => ({ date, trainingPlanList: [{ type: 3, isFinish, code, title }] });
const readHistory = (days, startDate, { incomplete = [], fail = false } = {}) => loadPreviousCyclePrograms({ startDate, profile: 'x', today: '2030-01-02', dispatch: async (name, args) => {
  if (name === 'speediance_get_training_calendar') { if (fail) throw new Error('offline'); return { calendar: days.filter(row => row.date.startsWith(args.month)), calendarCoverage: { structuralMonthComplete: !incomplete.includes(args.month) } }; }
  throw new Error('not in fixture'); } });

test('745 A5: a real break of 2+ weeks → a lighter first week as its own block; the second week is the normal dose', async () => {
  const history = (await readHistory([day('2029-12-10', 'p1', 'Old A')], '2030-01-07')).history;
  assert.equal(history.lastCompleted, '2029-12-10');
  const d = deps({ loadPreviousPrograms: async () => ({ codes: [], programs: [], history }) }), out = await runBuildCycle({ ...cycle([L(BENCH, 8), L(CURL, 12)]), verbose: true }, d);
  assert.equal(out.status, 'preview', JSON.stringify(out.issues ?? out.error));
  const sent = d.sent.at(-1), percent = block => Number(/(\d+)$/.exec(doses(sent, BENCH)[block])[1]);
  assert.deepEqual(sent.blocks.slice(0, 2).map(row => [row.blockId, row.weeks]), [['B1-powrot', [1]], ['B1', [2]]]);
  assert.ok(percent('B1-powrot') <= percent('B1') * 0.9, JSON.stringify(doses(sent, BENCH)));
  assert.equal(fix({ autoFixes: out.autoFixes }, 'return_week').days, 28);
});

test('745 A5: no break without proof — recent training, an unread month, a failed read and an empty calendar', async () => {
  const days = [day('2029-12-10', 'p1', 'Old A')];
  const cases = { recent: await readHistory([...days, day('2029-12-30', 'p2', 'Old B')], '2030-01-07'), planned: await readHistory([...days, day('2030-01-04', 'p2', 'Old B', 0)], '2030-01-07'), unread: await readHistory(days, '2030-01-07', { incomplete: ['2030-01'] }), failed: await readHistory(days, '2030-01-07', { fail: true }), empty: await readHistory([], '2030-01-07') };
  for (const [name, read] of Object.entries(cases)) {
    const d = deps({ loadPreviousPrograms: async () => ({ codes: [], programs: [], history: read.history }) }), out = await runBuildCycle({ ...cycle([L(BENCH, 8), L(CURL, 12)]), verbose: true }, d);
    assert.equal(out.status, 'preview', name); assert.ok(!d.sent.at(-1).blocks.some(row => /powrot/.test(row.blockId)), name); assert.ok(!out.autoFixes.some(row => row.code === 'return_week'), name);
  }
});

test('745 A6: weekly sets against the previous training — a jump is named, consent stages it, missing data is said', () => {
  const { muscle } = movementPattern(CURL), input = cycle([L(CURL, 12, { sets: 5 }), L(PUSH, 12, { sets: 5 }), L(HAMMER, 12, { sets: 5 })]), known = { previousVolume: { status: 'known', source: 'wykonane treningi', weekly: { [muscle]: 5 } } };
  const named = compile(input, known), jump = fix(named, 'volume_jump');
  assert.deepEqual({ previous: jump.rows[0].previous, sets: jump.rows[0].sets, suggested: jump.rows[0].suggested }, { previous: 5, sets: 10, suggested: 7 });
  assert.match(doses(named.args, CURL).B1, /^5×/, 'sets given in the plan stay');
  const staged = compile({ ...input, acceptSuggestions: ['volume:ramp'] }, known), total = block => [CURL, HAMMER].reduce((sum, title) => sum + Number(doses(staged.args, title)[block].split('×')[0]), 0);
  assert.deepEqual(['B1', 'B2', 'B3'].map(total), [7, 9, 10]);
  assert.equal(fix(compile(input, { previousVolume: { status: 'known', source: 'x', weekly: { [muscle]: 9 } } }), 'volume_jump'), undefined);
  const missing = compile(input, { previousVolume: { status: 'missing', reason: 'brak odczytanego poprzedniego planu' } });
  assert.match(fix(missing, 'volume_history_missing').note, /nie zgaduje/); assert.equal(fix(missing, 'volume_jump'), undefined);
});

test('745: rotation keeps the progress in %1RM and reps, the time limit is respected, and a rebuild from the draft is identical', async () => {
  const input = { ...cycle([L(BENCH, 8), L(RAISE, 12), L(CURL, 12), L(REAR, 12)]), maxSessionMinutes: 60 }; delete input.exerciseRotation;
  const d = deps(), first = await runBuildCycle({ ...input, verbose: true }, d);
  assert.equal(first.status, 'preview', JSON.stringify(first.issues ?? first.error));
  const again = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, { ...d, draftStore: { ...d.draftStore } }); // another process: no cached result
  assert.equal(again.status, 'preview'); assert.deepEqual(d.sent.at(-1), d.sent.at(-2));
  const tables = compactPreviewTables(d.sent.at(-1), { verbose: true }), row = (block, index) => tables.find(item => item.sessionId === 'A.' + block).rows[index].split('|');
  assert.ok(tables.every(item => item.min <= 60)); assert.notDeepEqual(row('B1', 2).slice(2, 4), row('B2', 2).slice(2, 4));
  assert.match(row('B3', 2)[3], /%1RM/);
});
