// 745: the whole way of a circuit on the real MCP server with a synthetic Speediance API: request → preview → consent → save → read back,
// compared set by set; then a swap, another date, export and import. Every person, plan and exercise row here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withServer, saveInterview, day } from './fixtures/followup-744-server.mjs';

let n = 0;
const cable = (title, muscle, more = {}) => { n++; return { id: 900 + n, tab: 1, title, deviceTypes: '1', isLeftRight: 0, isBarbell: /Barbell/.test(title) ? 1 : 0, countType: 2, dataStatType: 1, accessories: '102', foldingStoolAngle: '', trainingPartId: 1, mainMuscleGroupName: muscle, isUseDevice: 1, outPositionShow: 5, outPositionAiCourse: 5, actionLibraryList: [{ id: 1900 + n, name: title }], ...more }; };
const bar = { accessories: '101' }, mat = (title, muscle, more = {}) => cable(title, muscle, { tab: 2, accessories: '', isUseDevice: 0, outPositionShow: null, outPositionAiCourse: 0, dataStatType: 5, ...more }), recovery = (title, muscle) => mat(title, muscle, { tab: 3 });
const library = [cable('Barbell Bench Press', 'Pecs', { accessories: '101,109' }), cable('Barbell Floor Press', 'Pecs', bar), cable('Dual-Handle Front Squat', 'Quads'), cable('Dual-Handle Narrow Stance Squat', 'Quads'), cable('Dual-Handle Bent-Over Row', 'Lats'), cable('Bent-Over Dual-Handle Wide Row', 'Lats'), cable('Barbell Romanian Deadlift', 'Hamstrings', bar), cable('Barbell Stiff-Leg Deadlift', 'Hamstrings', bar), cable('Barbell Bent Over Row', 'Lats', bar), cable('Bent Over Barbell Row With Underhand Grip', 'Lats', bar),
  cable('Standing Dual-Handle Biceps Curl', 'Biceps'), cable('Dual-Handle Zottman Curl', 'Biceps'), cable('Single-Arm Triceps Kickback', 'Triceps', { isLeftRight: 1 }), cable('Standing Dual-Handle Lat Pulldown', 'Lats', { outPositionAiCourse: 41, outPositionShow: 41 }),
  mat('Bodyweight Plank', 'Abs'), mat('Alternating Hand to Elbow Plank', 'Abs'), mat('Alternating Cross Crunch', 'Abs'), mat('Alternating Oblique Crunch', 'Abs'), mat('Bodyweight Sumo Squat', 'Quads'), mat('Bodyweight Squat', 'Quads'), recovery('Dead Bug', 'Abs'), recovery('Bird Dog', 'Abs'), recovery('Butterfly Stretch', 'Glutes'), recovery('Frog Stretch', 'Glutes'),
  cable('Bent-Over Dual-Handle Triceps Extension', 'Triceps'), cable('Bent-Over Dual-Handle underhand Triceps kickback', 'Triceps')];
const tabs = [{ id: 1, name: 'Strength' }, { id: 2, name: 'Bodyweight' }, { id: 3, name: 'Recovery' }];
const id = title => library.find(row => row.title === title).actionLibraryList[0].id, lib = new Map(library.map(row => [row.actionLibraryList[0].id, row]));
const main = (title, more = {}) => ({ exercise: id(title), section: 'main', sets: 3, reps: 12, rir: 2, restSec: 75, ...more }), timed = title => ({ exercise: id(title), section: 'main', sets: 3, durationSec: 30, restSec: 45 });
const PATTERNS = {
  conditioning: { goal: 'Kondycja i wytrzymałość', circuit: {}, exercises: [main('Dual-Handle Front Squat'), main('Dual-Handle Bent-Over Row'), timed('Alternating Cross Crunch'), timed('Alternating Hand to Elbow Plank')] },
  fat_loss: { goal: 'Redukcja tkanki tłuszczowej', circuit: { restBetweenSec: 0 }, exercises: [main('Barbell Romanian Deadlift'), main('Barbell Bent Over Row'), timed('Bodyweight Plank'), timed('Bodyweight Squat')] },
  hypertrophy: { goal: 'Budowa masy mięśniowej', circuit: { stations: [id('Standing Dual-Handle Biceps Curl'), id('Single-Arm Triceps Kickback'), id('Bodyweight Plank')] }, changes: [{ exercise: id('Barbell Bench Press'), reps: 9 }],
    exercises: [main('Barbell Bench Press', { sets: 4, reps: 8, restSec: 150 }), main('Standing Dual-Handle Biceps Curl'), main('Single-Arm Triceps Kickback', { unilateral: 'paired-symmetric' }), timed('Bodyweight Plank')] },
  strength: { goal: 'Siła', circuit: {}, changes: [{ exercise: id('Barbell Bench Press'), reps: 6 }],
    exercises: [main('Barbell Bench Press', { sets: 4, reps: 5, restSec: 180 }), main('Standing Dual-Handle Biceps Curl'), main('Bent-Over Dual-Handle Triceps Extension'), timed('Bodyweight Plank')] }
};
const input = ({ goal, circuit, exercises, changes }) => ({ startDate: day(7), totalWeeks: 6, goal, maxSessionMinutes: 60, deload: { week: 6, setsFactor: 0.5, rir: 4 },
  blocks: [{ blockId: 'B1', weeks: [1, 2] }, { blockId: 'B2', weeks: [3, 4], ...(changes ? { changes } : {}) }, { blockId: 'B3', weeks: [5], ...(changes ? { changes: changes.map(row => ({ ...row, reps: row.reps + 1 })) } : {}) }],
  templates: [{ templateId: 'A', dayOffset: 0, title: 'A', circuit, exercises: [{ exercise: id('Dead Bug'), section: 'warmup', sets: 1, durationSec: 45, restSec: 10 }, ...exercises, { exercise: id('Butterfly Stretch'), section: 'stretching', sets: 1, durationSec: 30, restSec: 0 }] }] });
const answers = goal => ({ primaryGoal: goal, sessionsPerWeek: 1, absPreference: 'yes', obliquesPreference: 'yes', bodyweightPreference: 'yes', warmupPreference: 'yes', stretchingPreference: 'yes' });

/** „3 rundy: A 13 powt. @ 50% → B 30 s; 10 s między stacjami, 75 s po rundzie” → every single set in order. */
function setsOf(text) {
  const [, rounds, list, between, after] = /^(\d+) rund\S*: (.*); (\d+) s między stacjami, (\d+) s po rundzie$/.exec(text) ?? assert.fail(text);
  const stations = list.split(' → ').map(part => { const [, title, amount, unit, , percent, , side] = /^(.*?) (\d+) (s|powt\.)( @ (\d+)%)?( na (stronę))?$/.exec(part) ?? assert.fail(part); return { title, amount, unit, percent: percent ?? '', side: Boolean(side) }; });
  return Array.from({ length: Number(rounds) }, () => stations.map((station, i) => ({ ...station, rest: Number(i === stations.length - 1 ? after : between) }))).flat();
}
async function raw(rpc, name, args) { const message = await rpc('tools/call', { name, arguments: args }), text = message.result?.content?.[0]?.text ?? JSON.stringify(message.error); let value; try { value = JSON.parse(text); } catch { value = text; } return { failed: Boolean(message.error || message.result?.isError), text, value }; }
/** Request → preview, with the science drafts of the server. */
async function preview(call, args) {
  let sent = args; for (let i = 0; i < 4; i++) { const { value, failed, text } = await call('gm_coach_build_cycle', sent); assert.equal(failed, false, text.slice(0, 1500)); if (value.status === 'preview') return { value, sent }; assert.ok(value.nextCall, text.slice(0, 3000)); sent = value.nextCall.arguments; }
  return assert.fail('no preview');
}
async function review(rpc, { value, sent }) {
  const four = ['weekly_volume', 'frequency', 'progression_rotation', 'recovery_deload'], decisions = sent.sharedDecisionEvidence.filter(row => four.includes(row.category)), used = new Set(decisions.flatMap(row => row.evidenceIds)), cyclePreviewId = value.cyclePreviewId;
  const first = await raw(rpc, 'gm_coach_review_training_cycle', { cyclePreviewId, rationale: 'Obwód z progresją i lżejszym tygodniem.', evidence: sent.sharedEvidence.filter(row => used.has(row.id)), decisionEvidence: decisions.map(({ targets: _t, ...row }) => ({ ...row, status: 'applied', value: value.reviewBindingValues[row.category], reviewedValue: value.reviewBindingValues[row.category] })) });
  if (!first.failed) return; const guard = JSON.parse(first.text.slice(first.text.indexOf('{"guard"'), first.text.indexOf('\n', first.text.indexOf('{"guard"')) < 0 ? undefined : first.text.indexOf('\n', first.text.indexOf('{"guard"')))).guard; assert.equal(guard.code, 'cycle_style_review_required', first.text.slice(0, 1500));
  const second = await raw(rpc, 'gm_coach_review_training_cycle', { cyclePreviewId, styleCompatibilityReview: { ...guard.nextCall.arguments.styleCompatibilityReview, decision: 'reviewed-compatible', rationale: 'Obwód zgodny z celem i stylem.' } }); assert.equal(second.failed, false, second.text.slice(0, 1500));
}
const circuitRows = (plan, sets) => { const titles = new Set(sets.map(row => row.title)); return plan.actionLibraryList.filter(row => titles.has(row.title)); };
/** Saved rows = the text the user agreed to, set by set. */
function compare(plan, text) {
  const sets = setsOf(text), saved = circuitRows(plan, sets); let at = 0;
  for (const set of sets) {
    const row = saved[at++], label = `${plan.name}, seria ${at}: ${set.title}`; assert.ok(row, label);
    const amounts = String(row.setsAndReps).split(','), sides = String(row.leftRight).split(','), rests = String(row.breakTime2).split(',').map(Number);
    assert.equal(row.title, set.title, label); assert.equal(amounts.length, set.side ? 2 : 1, label); assert.ok(amounts.every(value => value === set.amount), label + ' ' + row.setsAndReps);
    assert.deepEqual(set.side ? sides.sort() : sides, set.side ? ['1', '2'] : ['0'], label + ' strony'); assert.equal(rests.at(-1), set.rest, label + ' przerwa');
    assert.equal(String(row.percent1rmStr ?? '').split(',')[0], set.percent, label + ' %1RM'); assert.ok(String(row.sportMode).split(',').every(value => value === '1'), label + ' tryb');
    if (set.percent) assert.equal(row.templatePresetId, Number(set.amount) >= 13 ? 3 : 1, label + ' preset'); else assert.ok(!(row.templatePresetId > 0), label);
  }
  assert.equal(saved.length, sets.length, 'no other set of these exercises'); const index = plan.actionLibraryList.indexOf(saved[0]); assert.deepEqual(plan.actionLibraryList.slice(index, index + saved.length), saved, 'the circuit is one piece');
  const loaded = saved.map(row => lib.get(row.actionLibraryId)).filter(row => row.isUseDevice); assert.equal(new Set(loaded.map(row => row.outPositionAiCourse + '|' + row.accessories + '|' + row.foldingStoolAngle)).size, 1);
  return sets;
}

const titlesOf = plan => plan.actionLibraryList.map(row => row.title), dosesOf = plan => plan.actionLibraryList.map(row => [row.setsAndReps, row.percent1rmStr, row.breakTime2, row.templatePresetId, row.sportMode, row.leftRight].map(String));
/** Another date, export and import, and a swap: the circuit stays one piece. */
async function followUp({ call, rpc, readState, read }) {
  const before = await readState(), plan = before.templates[0], dates = before.calendar.filter(row => row.code === plan.code).map(row => row.date);
  const moved = await call('speediance_schedule_saved_program', { program_code: plan.code, program_name: plan.name, move_from: dates[0], date: day(9), base_digest: read.value.baseDigest, confirm: true }); assert.equal(moved.value.moved, true, moved.text);
  const after = await readState(); assert.deepEqual(after.templates, before.templates); assert.ok(after.calendar.some(row => row.code === plan.code && row.date === day(9)));
  const artifact = await call('gm_coach_export_saved_portable_source', { program_code: plan.code, base_digest: read.value.baseDigest }); assert.equal(artifact.failed, false, artifact.text.slice(0, 1000));
  const shared = await raw(rpc, 'gm_coach_export_shared_plan', { savedArtifact: artifact.value }), imported = await raw(rpc, 'gm_coach_import_shared_plan', { artifactUri: shared.value.artifactUri }); assert.equal(imported.failed, false, imported.text.slice(0, 1000));
  const source = imported.value.planForPreview; assert.deepEqual(source.supersetBlocks.map(block => [block.members.length, block.rounds, block.transitionRestSeconds, block.recoveryRestSeconds]), [[4, 3, 10, 75]], 'the block, not only the order');
  const { currentReviewRequired: _r, evidence: _e, decisionEvidence: _d, ...rest } = source, item = (section, shape) => ({ status: 'included', items: source.exercises.filter(row => row.section === section).map(shape) });
  const whole = { ...rest, scienceGate: 'user_declined', evidence: [], decisionEvidence: [], warmup: item('warmup', row => ({ kind: 'dynamic_mobility', activity: row.title, dosage: '1 × ' + row.sets[0].durationSeconds + ' s', executionRef: row.entryId })), postWorkoutStretching: item('stretching', row => ({ target: row.title, method: 'static', dosage: '1 × ' + row.sets[0].durationSeconds + ' s', instructions: 'Spokojnie, bez bólu.', executionRef: row.entryId })) };
  // the imported plan written again = the same sets on the account
  const created = await agreed(call, 'speediance_preview_program', { ...whole, name: 'Import obwodu' }), again = await call('speediance_create_program', { ...created.args, previewId: created.value.previewId, confirm: true }); assert.equal(again.value.created, true, again.text.slice(0, 2500));
  const twin = (await readState()).templates.find(row => row.code === again.value.templateCode); assert.deepEqual([titlesOf(twin), dosesOf(twin)], [titlesOf(plan), dosesOf(plan)]);
  // an edit of the saved plan: one repetition less on one station
  const digest = (await call('speediance_get_saved_program', { program_code: twin.code })).value.baseDigest, edited = structuredClone(whole), squat = edited.exercises.find(row => row.title === 'Dual-Handle Front Squat'); squat.sets.forEach(set => { set.reps = 14; });
  const seenEdit = await agreed(call, 'speediance_preview_saved_program_update', { ...edited, name: twin.name, program_code: twin.code, base_digest: digest, allowed_changes: ['dose', 'load', 'unknown_metadata'] });
  const updated = await call('speediance_update_saved_program', { program_code: twin.code, base_digest: digest, edit_preview_id: seenEdit.value.editPreviewId, confirm: true }); assert.equal(updated.value.updated, true, updated.text.slice(0, 2500));
  const changed = (await readState()).templates.find(row => row.code === twin.code); assert.deepEqual(titlesOf(changed), titlesOf(plan)); assert.deepEqual(changed.actionLibraryList.map(row => String(row.setsAndReps)), plan.actionLibraryList.map(row => row.title === 'Dual-Handle Front Squat' ? '14' : String(row.setsAndReps))); assert.deepEqual(changed.actionLibraryList.map(row => String(row.breakTime2)), plan.actionLibraryList.map(row => String(row.breakTime2)));
  const run = args => call('gm_coach_swap_exercise', args), start = { program_code: plan.code, actionLibraryId: id('Dual-Handle Bent-Over Row') };
  const offer = await run({ action: 'propose', ...start, reason: 'boredom' }); assert.deepEqual(offer.value.candidates.map(row => row.title), ['Bent-Over Dual-Handle Wide Row'], 'never the pulldown at another height');
  assert.equal((await run({ action: 'prepare', ...start, reason: 'boredom', replacement_id: id('Standing Dual-Handle Lat Pulldown'), scope: 'all' })).failed, true);
  const ready = await run({ action: 'prepare', ...start, reason: 'boredom', replacement_id: id('Bent-Over Dual-Handle Wide Row'), scope: 'day', date: day(9) }); assert.equal(ready.value.status, 'prepared', ready.text.slice(0, 2000));
  const day9 = await finishSwap(run, ready); assert.equal(day9.saved, true);
  const last = await readState(), copy = last.templates.find(row => row.code === last.calendar.find(item => item.date === day(9)).code);
  assert.notEqual(copy.code, plan.code); assert.deepEqual(titlesOf(copy), titlesOf(plan).map(title => title === 'Dual-Handle Bent-Over Row' ? 'Bent-Over Dual-Handle Wide Row' : title)); assert.deepEqual(dosesOf(copy), dosesOf(plan));
  // every date of the cycle: each block with this exercise changes, every circuit stays one piece with its dose
  const cycle = last.templates.filter(row => before.templates.some(old => old.code === row.code)), all = await run({ action: 'prepare', ...start, reason: 'boredom', replacement_id: id('Bent-Over Dual-Handle Wide Row'), scope: 'all' }); assert.equal(all.value.status, 'prepared', all.text.slice(0, 2000));
  const everywhere = await finishSwap(run, all); assert.equal(everywhere.saved, true); assert.ok(everywhere.savedPlans > 1);
  const now = await readState(); for (const old of cycle) { const row = now.templates.find(item => item.code === old.code); assert.deepEqual(titlesOf(row), titlesOf(old).map(title => title === 'Dual-Handle Bent-Over Row' ? 'Bent-Over Dual-Handle Wide Row' : title), old.name); assert.deepEqual(dosesOf(row), dosesOf(old), old.name); }
}
const answersFor = rows => rows.map(row => ({ field: row.field, decision: 'reviewed-compatible', rationale: 'Ta sama partia i ruch, bez konfliktu.', ...(row.scopeDigest ? { scopeDigest: row.scopeDigest } : {}), ...(row.userAnswerRequired ? { userConfirmed: true } : {}) }));
/** Preview, and once more with the answers about preferences when the server asks for them. */
async function agreed(call, tool, args) {
  let given = args, seen = await call(tool, given); const asked = seen.value?.requiredPreferenceReviews ?? (/\{"guard"/.test(seen.text) ? JSON.parse(seen.text.slice(seen.text.indexOf('{"guard"')).split('\n')[0]).guard.requiredPreferenceReviews : undefined);
  if (asked?.length) { given = { ...args, preferenceReviews: answersFor(asked) }; seen = await call(tool, given); }
  assert.equal(seen.failed, false, tool + ': ' + seen.text.slice(0, 3000)); assert.ok(seen.value.previewId ?? seen.value.editPreviewId, seen.text.slice(0, 3000)); return { value: seen.value, args: given };
}
async function finishSwap(run, ready) {
  const swap_ref = ready.value.swap_ref; let seen = await run({ action: 'preview', swap_ref, science_confirmed: true });
  if (seen.value.status === 'needs_preference_reviews') seen = await run({ action: 'preview', swap_ref, science_confirmed: true, preference_reviews: answersFor(seen.value.requiredPreferenceReviews).map(({ scopeDigest: _s, ...row }) => row) });
  assert.equal(seen.value.status, 'preview', seen.text.slice(0, 3000)); const saved = await run({ action: 'save', swap_ref, confirm: true }); assert.equal(saved.value.saved, true, saved.text.slice(0, 2500)); return saved.value;
}
for (const [key, pattern] of Object.entries(PATTERNS)) test(`745 server ${key}: 6 weeks from the request to the read-back, set by set`, { timeout: 600_000 }, () => withServer({ science: true, library, tabs }, async ({ call, rpc, readState }) => {
  const interview = await saveInterview(call, answers(pattern.goal)); assert.equal(interview.failed, false, interview.text);
  const ready = await preview(call, input(pattern)), shown = ready.value.circuits[0]; assert.equal(shown.blocks.length, 4); assert.ok(shown.reason && shown.dose);
  assert.equal((await readState()).templates.length, 0, 'nothing is written before consent');
  assert.equal((await raw(rpc, 'speediance_execute_training_cycle', { profile: 'athlete', cyclePreviewId: ready.value.cyclePreviewId, confirm: true })).failed, true, 'no review, no write');
  await review(rpc, ready);
  const write = () => raw(rpc, 'speediance_execute_training_cycle', { profile: 'athlete', cyclePreviewId: ready.value.cyclePreviewId, confirm: true }); let saved = await write(); while (saved.value?.executionStatus === 'in-progress') saved = await write(); // 745: a long write answers before the host gives up
  assert.equal(saved.failed, false, saved.text.slice(0, 2000));
  const state = await readState(); assert.equal(state.templates.length, 4); assert.equal(state.calendar.length, 6);
  const rounds = state.templates.map((plan, i) => { const sets = compare(plan, shown.blocks[i].circuit); return sets.length / new Set(sets.map(row => row.title)).size; }); assert.ok(rounds[3] < rounds[2] && rounds[3] >= 2, 'the lighter week has fewer rounds and is still a circuit');
  const easy = await call('speediance_get_saved_program', { program_code: state.templates[3].code }); assert.equal(easy.value.circuits?.[0].rounds, rounds[3]);
  if (key === 'strength') assert.ok(state.templates.every(plan => { const row = plan.actionLibraryList.find(item => /Bench|Floor Press/.test(item.title)); return String(row.setsAndReps).split(',').length > 1; }), 'the main lift keeps its own sets');
  const read = await call('speediance_get_saved_program', { program_code: state.templates[0].code }); assert.equal(read.failed, false, read.text.slice(0, 1000));
  const first = setsOf(shown.blocks[0].circuit), size = new Set(first.map(row => row.title)).size; assert.deepEqual(read.value.circuits.map(row => [row.stations, row.rounds, row.restBetweenSeconds, row.restAfterRoundSeconds]), [[first.slice(0, size).map(row => row.title), first.length / size, first[0].rest, first.at(-1).rest]]);
  if (key === 'conditioning') await followUp({ call, rpc, readState, read });
}, { replyMs: 400_000 }));
