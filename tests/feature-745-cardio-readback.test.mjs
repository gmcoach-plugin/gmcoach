// 1.0.745: ski/row intervals (catalog dataStatType 3) are sent as seconds (completionMethod 2) and come back with 3. The whole plan is saved,
// an interrupted save is finished without duplicates, and a real difference still stops it. Invented plan, person and catalog; synthetic API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withServer, saveInterview, day } from './fixtures/followup-744-server.mjs';
import { resolveSavedTemplateSetUnit, verifyCreatedTemplateReadback } from '../plugin/saved-templates.mjs';
import { rememberCatalogTypes, needsCatalogTypes, unitTraces } from '../plugin/catalog-types.mjs';
import { catalogUnit, planUnitProblems, timedSubstitutes, unitUnconfirmed } from '../plugin/catalog-units.mjs';

let n = 0;
const item = (title, muscle, type, more = {}) => { n++; return { id: 900 + n, tab: 1, title, deviceTypes: '1', isLeftRight: 0, isBarbell: /Barbell/.test(title) ? 1 : 0, countType: 2, dataStatType: type, accessories: '101', foldingStoolAngle: '', trainingPartId: 1, mainMuscleGroupName: muscle, isUseDevice: 1, outPositionShow: 5, outPositionAiCourse: 5, actionLibraryList: [{ id: 1900 + n, name: title }], ...more }; };
const library = [item('Barbell Bench Press', 'Pecs', 1), item('Barbell Bent Over Row', 'Lats', 1), item('Barbell Romanian Deadlift', 'Hamstrings', 1), item('Barbell Squat', 'Quads', 1), item('Seated Barbell Shoulder Press', 'Front Delts', 1), item('Barbell Hip Thrust', 'Glutes', 1), item('Barbell Floor Press', 'Pecs', 1),
  item('Aerobic Skiing (Straight Arms)', 'Full Body', 3, { tab: 4, accessories: '102' }), item('Aerobic Skiing (bent arms)', 'Full Body', 3, { tab: 4, accessories: '102' }), item('Dead Bug', 'Abs', 5, { tab: 3, accessories: '', isUseDevice: 0, outPositionShow: null, outPositionAiCourse: 0 }), item('Butterfly Stretch', 'Glutes', 5, { tab: 3, accessories: '', isUseDevice: 0, outPositionShow: null, outPositionAiCourse: 0 })];
const tabs = [{ id: 1, name: 'Strength' }, { id: 3, name: 'Recovery' }, { id: 4, name: 'Row & Ski' }];
const row = title => library.find(entry => entry.title === title), id = title => row(title).actionLibraryList[0].id, SKI = [row('Aerobic Skiing (Straight Arms)').id, row('Aerobic Skiing (bent arms)').id];
const lift = (title, reps = 8) => ({ exercise: id(title), sets: 3, reps, rir: 2, restSec: 120 }), ski = title => ({ exercise: id(title), sets: 5, durationSec: 60, restSec: 60 });
const T = (templateId, dayOffset, exercises) => ({ templateId, dayOffset, title: templateId, warmupOmittedReason: 'test', stretchingOmittedReason: 'test', exercises });
const core = { exercise: id('Dead Bug'), sets: 2, durationSec: 30, restSec: 45 };
const input = () => ({ startDate: day(7), totalWeeks: 6, goal: 'Budowa masy mięśniowej', acceptSuggestions: ['hold:forearms', 'prog:B2', 'prog:B3'], exerciseRotation: { all: 'kept', reason: 'test' },
  blocks: [{ blockId: 'B1', weeks: [1, 2] }, { blockId: 'B2', weeks: [3, 4] }, { blockId: 'B3', weeks: [5] }], deload: { week: 6, setsFactor: 0.5, rir: 4 },
  templates: [T('A', 0, [lift('Barbell Bench Press'), lift('Barbell Bent Over Row'), core]), T('B', 1, [lift('Barbell Squat'), lift('Barbell Romanian Deadlift'), core]), T('C', 2, [lift('Seated Barbell Shoulder Press'), lift('Barbell Bent Over Row', 10), core]), T('D', 3, [lift('Barbell Hip Thrust'), lift('Barbell Bench Press', 10), core]),
    T('E', 4, [ski('Aerobic Skiing (Straight Arms)'), ski('Aerobic Skiing (bent arms)')])] });
async function raw(rpc, name, args) { const message = await rpc('tools/call', { name, arguments: { profile: 'athlete', ...args } }), text = message.result?.content?.[0]?.text ?? JSON.stringify(message.error); let value; try { value = JSON.parse(text); } catch { value = text; } return { failed: Boolean(message.error || message.result?.isError), text, value }; }
/** Request → preview → review; the reviewed cyclePreviewId. */
async function reviewed(call, rpc, args = input()) {
  let sent = args, value;
  for (let i = 0; i < 5; i++) { const out = await call('gm_coach_build_cycle', sent); assert.equal(out.failed, false, out.text.slice(0, 1500)); value = out.value; if (value.status === "preview") break; assert.ok(value.nextCall, JSON.stringify({ ...value, autoFixesNew: 0, coachingQuality: 0, needsAttention: 0 }).slice(0, 4000)); sent = value.nextCall.arguments; }
  assert.equal(value.status, 'preview', JSON.stringify({ ...value, nextCall: 0, autoFixes: 0, needsAttention: 0, required: 0, researchCalls: 0 }).slice(0, 5000));
  const four = ['weekly_volume', 'frequency', 'progression_rotation', 'recovery_deload'], decisions = sent.sharedDecisionEvidence.filter(entry => four.includes(entry.category)), used = new Set(decisions.flatMap(entry => entry.evidenceIds)), cyclePreviewId = value.cyclePreviewId;
  const first = await raw(rpc, 'gm_coach_review_training_cycle', { profile: undefined, cyclePreviewId, rationale: 'Cztery bloki z progresją i dniem nart.', evidence: sent.sharedEvidence.filter(entry => used.has(entry.id)), decisionEvidence: decisions.map(({ targets: _t, ...entry }) => ({ ...entry, status: 'applied', value: value.reviewBindingValues[entry.category], reviewedValue: value.reviewBindingValues[entry.category] })) });
  if (first.failed) {
    const guard = JSON.parse(first.text.slice(first.text.indexOf('{"guard"')).split('\n')[0]).guard; assert.equal(guard.code, 'cycle_style_review_required', first.text.slice(0, 1500));
    const second = await raw(rpc, 'gm_coach_review_training_cycle', { profile: undefined, cyclePreviewId, styleCompatibilityReview: { ...guard.nextCall.arguments.styleCompatibilityReview, decision: 'reviewed-compatible', rationale: 'Plan zgodny z celem i stylem.' } }); assert.equal(second.failed, false, second.text.slice(0, 1500));
  }
  return { cyclePreviewId, value };
}
const answers = { sessionsPerWeek: 5, absPreference: 'yes', obliquesPreference: 'yes', bodyweightPreference: 'yes', warmupPreference: 'no', stretchingPreference: 'no' };
// 745: a long write answers before the host gives up; the same call follows it to the end
const execute = async (rpc, cyclePreviewId) => { for (;;) { const saved = await raw(rpc, 'speediance_execute_training_cycle', { cyclePreviewId, confirm: true }); if (saved.value?.executionStatus !== 'in-progress') return saved; } };
const codes = value => Object.fromEntries(SKI.map(key => [key, value]));

test('745 cardio server: 20 templates and 30 dates with a ski day are saved whole; read, edit and copy know the seconds', { timeout: 900_000 }, () => withServer({ science: true, library, tabs, returnCodes: codes('3') }, async ({ call, rpc, readState }) => {
  assert.equal((await saveInterview(call, answers)).failed, false);
  const { cyclePreviewId, value } = await reviewed(call, rpc); assert.doesNotMatch(JSON.stringify(value.autoFixes ?? []), /catalog_unit_unconfirmed/);
  const saved = await execute(rpc, cyclePreviewId); assert.equal(saved.failed, false, saved.text.slice(0, 2500));
  const state = await readState(); assert.equal(state.templates.length, 20); assert.equal(state.calendar.length, 30);
  const own = state.templates.filter(plan => plan.actionLibraryList.some(entry => SKI.includes(entry.groupId))); assert.equal(own.length, 4); assert.ok(own.every(plan => plan.actionLibraryList.every(entry => /^3(,3)*$/.test(entry.completionMethod))));
  const read = await call('speediance_get_saved_program', { program_code: own[0].code }); assert.equal(read.failed, false, read.text.slice(0, 800)); assert.match(read.text, /60 s/); assert.doesNotMatch(read.text, /jednostka pozostaje unknown/);
  const artifact = await call('gm_coach_export_saved_portable_source', { program_code: own[0].code, base_digest: read.value.baseDigest }); assert.equal(artifact.failed, false, artifact.text.slice(0, 1500));
    const shared = await raw(rpc, 'gm_coach_export_shared_plan', { profile: undefined, savedArtifact: artifact.value }), imported = await raw(rpc, 'gm_coach_import_shared_plan', { profile: undefined, artifactUri: shared.value.artifactUri }); assert.equal(imported.failed, false, imported.text.slice(0, 1000));
    for (const entry of imported.value.planForPreview.exercises.filter(item => SKI.includes(item.id))) assert.ok(entry.sets.every(set => /^sec/.test(set.unit) && set.durationSeconds >= 60 && set.reps === undefined), JSON.stringify(entry));
  const moved = await call('speediance_schedule_saved_program', { program_code: own[0].code, program_name: own[0].name, move_from: state.calendar.find(entry => entry.code === own[0].code).date, date: day(80), base_digest: read.value.baseDigest, confirm: true }); assert.equal(moved.failed, false, moved.text.slice(0, 1000));
}, { replyMs: 800_000 }));

test('745 cardio server: a save stopped by a real difference is finished later by the same call, without duplicates', { timeout: 900_000 }, () => withServer({ science: true, library, tabs, returnCodes: codes('1'), returnCount: 1 }, async ({ call, rpc, readState, edit }) => {
  assert.equal((await saveInterview(call, answers)).failed, false);
  const { cyclePreviewId } = await reviewed(call, rpc), stopped = await execute(rpc, cyclePreviewId);
  assert.equal(stopped.failed, true, 'repetitions instead of seconds'); assert.match(stopped.text, /bez duplikatów|bez ponownego POST/); assert.doesNotMatch(stopped.text, /Nie ponawiaj\. Lokalny znacznik/);
  const half = await readState(); assert.ok(half.templates.length > 0 && half.templates.length < 20); assert.equal(half.calendar.length, 0);
  // the account shows the row right again (as after the update of the plugin): the written templates are recognised, the rest is added
  await edit(state => { state.returnCodes = codes('3'); state.returnCount = 2; for (const plan of state.templates) for (const entry of plan.actionLibraryList) if (SKI.includes(entry.groupId)) { entry.completionMethod = '3,3,3,3,3'; entry.countType = 2; } });
  const { cyclePreviewId: again } = await reviewed(call, rpc);
  const done = await execute(rpc, cyclePreviewId); const last = done.failed ? await execute(rpc, again) : done; assert.equal(last.failed, false, last.text.slice(0, 2500));
  const state = await readState(); assert.equal(state.templates.length, 20); assert.equal(new Set(state.templates.map(plan => plan.name)).size, 20); assert.equal(state.calendar.length, 30);
  for (const plan of half.templates) assert.ok(state.templates.some(entry => entry.code === plan.code), 'the first templates stay');
}, { replyMs: 800_000 }));

test('745 cardio server: one saved ski template is read, edited, made lighter and exported as seconds', { timeout: 240_000 }, () => {
  const skiRow = (n, title) => ({ id: n, sort: n, groupId: row(title).id, actionLibraryId: id(title), title, templatePresetId: -1, setsAndReps: '60,60,60', sportMode: '1,1,1', completionMethod: '3,3,3', countType: 2, weights: '0,0,0', counterweight2: '', breakTime: '60,60,60', breakTime2: '60,60,60', level: '0,0,0', leftRight: '0,0,0', selectCompletionMethod: '1,1,1', capacity: 0 });
  const plan = { id: 1, code: 'plan-1', name: 'Narty próbne', deviceType: 1, totalCapacity: 0, bgColor: 0, actionLibraryList: [skiRow(1, 'Aerobic Skiing (Straight Arms)'), skiRow(2, 'Aerobic Skiing (bent arms)')] };
  return withServer({ library, tabs, templates: [plan], calendar: [{ date: day(0), type: 3, isFinish: 0, code: 'plan-1', title: plan.name }], returnCodes: codes('3'), science: true }, async ({ call, rpc, readState }) => {
    await saveInterview(call, answers);
    const read = await call('speediance_get_saved_program', { program_code: 'plan-1' }), digest = /"baseDigest":\s*"([a-f0-9]{64})"/.exec(read.text)[1]; assert.match(read.text, /60 s/); assert.doesNotMatch(read.text, /unknown/);
    const none = { status: 'omitted_user_preference', omissionReason: 'Plan nie ma tej części.', items: [] }, exercise = (n, title) => ({ entryId: n, id: row(title).id, actionLibraryId: id(title), title, section: 'main', loadType: 'bodyweight', sets: [1, 2, 3].map(() => ({ unit: 'sec', durationSeconds: 60, mode: 1, restSeconds: 75 })) });
    const args = { name: plan.name, program_code: 'plan-1', base_digest: digest, warmup: none, postWorkoutStretching: none, supersetBlocks: [], rationale: 'Zmiana przerwy.', exercises: [exercise(1, 'Aerobic Skiing (Straight Arms)'), exercise(2, 'Aerobic Skiing (bent arms)')], scienceGate: 'user_declined', evidence: [], decisionEvidence: [], allowed_changes: ['rest'] };
    let edit = await call('speediance_preview_saved_program_update', args); const asked = /Scoped preference review required before approval: (\[.*?\])\. /s.exec(edit.text);
    if (asked) edit = await call('speediance_preview_saved_program_update', { ...args, preferenceReviews: JSON.parse(asked[1]).map(entry => ({ field: entry.field, scopeDigest: entry.scopeDigest, decision: 'reviewed-compatible', rationale: 'Zmienia się tylko przerwa.', ...(entry.userAnswerRequired ? { userConfirmed: true } : {}) })) });
    assert.equal(edit.failed, false, edit.text.slice(0, 1500)); assert.deepEqual(edit.value.editDiff.categories, ['rest']);
    const saved = await call('speediance_update_saved_program', { program_code: 'plan-1', base_digest: digest, edit_preview_id: edit.value.editPreviewId, confirm: true }); assert.equal(saved.value?.updated, true, saved.text.slice(0, 1500));
    assert.match(String((await readState()).templates[0].actionLibraryList[0].breakTime2), /^75,75/);
    const lighter = await call('gm_coach_lighter_day', { action: 'prepare', reason: 'fatigue', symptoms: ['none'], program_code: 'plan-1' }); assert.equal(lighter.failed, false, lighter.text.slice(0, 1200));
    const base = await call('gm_coach_get_saved_plan_baselines', { program_codes: ['plan-1'] }); assert.equal(base.failed, false, base.text.slice(0, 800)); assert.doesNotMatch(base.text, /"unit":\s*"unknown"/);
    const now = /"baseDigest":\s*"([a-f0-9]{64})"/.exec((await call('speediance_get_saved_program', { program_code: 'plan-1' })).text)[1];
    const artifact = await call('gm_coach_export_saved_portable_source', { program_code: 'plan-1', base_digest: now }); assert.equal(artifact.failed, false, artifact.text.slice(0, 1500));
    const shared = await raw(rpc, 'gm_coach_export_shared_plan', { profile: undefined, savedArtifact: artifact.value }), imported = await raw(rpc, 'gm_coach_import_shared_plan', { profile: undefined, artifactUri: shared.value.artifactUri }); assert.equal(imported.failed, false, imported.text.slice(0, 1000));
    for (const entry of imported.value.planForPreview.exercises.filter(item => SKI.includes(item.id))) assert.ok(entry.sets.every(set => /^sec/.test(set.unit) && set.durationSeconds >= 60 && set.reps === undefined), JSON.stringify(entry));
  }, { replyMs: 120_000 }); });

test('745 cardio server: an exercise of a plan with ski intervals is swapped; the ski sets stay exactly as they were', { timeout: 240_000 }, () => {
  const lifted = { id: 1, sort: 1, groupId: row('Barbell Bench Press').id, actionLibraryId: id('Barbell Bench Press'), title: 'Barbell Bench Press', templatePresetId: 1, setsAndReps: '10,10,10', sportMode: '1,1,1', completionMethod: '1,1,1', countType: 2, weights: '50,50,50', counterweight2: '12,12,12', percent1rmStr: '70,70,70', breakTime: '90,90,90', breakTime2: '90,90,90', level: '0,0,0', leftRight: '0,0,0', selectCompletionMethod: '1,1,1', capacity: 1500 };
  const skiing = { ...lifted, id: 2, sort: 2, groupId: SKI[0], actionLibraryId: id('Aerobic Skiing (Straight Arms)'), title: 'Aerobic Skiing (Straight Arms)', templatePresetId: -1, setsAndReps: '60,60,60', completionMethod: '3,3,3', weights: '0,0,0', counterweight2: '', percent1rmStr: undefined, breakTime: '60,60,60', breakTime2: '60,60,60', capacity: 0 };
  const plan = { id: 1, code: 'plan-1', name: 'Siła i narty', deviceType: 1, totalCapacity: 1500, bgColor: 0, actionLibraryList: [lifted, skiing] };
  return withServer({ library, tabs, templates: [plan], calendar: [{ date: day(2), type: 3, isFinish: 0, code: 'plan-1', title: plan.name }], returnCodes: codes('3'), science: true }, async ({ call, readState }) => {
    await saveInterview(call, answers); const run = args => call('gm_coach_swap_exercise', args), start = { program_code: 'plan-1', actionLibraryId: id('Barbell Bench Press'), reason: 'boredom' };
    const offer = await run({ action: 'propose', ...start }); assert.ok(offer.value.candidates?.some(entry => entry.title === 'Barbell Floor Press'), offer.text.slice(0, 1500));
    const ready = await run({ action: 'prepare', ...start, replacement_id: id('Barbell Floor Press'), scope: 'day', date: day(2) }); assert.equal(ready.value.status, 'prepared', ready.text.slice(0, 1500));
    let seen = await run({ action: 'preview', swap_ref: ready.value.swap_ref, science_confirmed: true });
    if (seen.value.status === 'needs_preference_reviews') seen = await run({ action: 'preview', swap_ref: ready.value.swap_ref, science_confirmed: true, preference_reviews: seen.value.requiredPreferenceReviews.map(entry => ({ field: entry.field, decision: 'reviewed-compatible', rationale: 'Ta sama partia i ruch.', ...(entry.userAnswerRequired ? { userConfirmed: true } : {}) })) });
    assert.equal(seen.value.status, 'preview', seen.text.slice(0, 1500)); const saved = await run({ action: 'save', swap_ref: ready.value.swap_ref, confirm: true }); assert.equal(saved.value.saved, true, saved.text.slice(0, 1500));
    const state = await readState(), now = state.templates.find(entry => entry.code === state.calendar.find(item => item.date === day(2)).code); assert.deepEqual(now.actionLibraryList.map(entry => entry.title), ['Barbell Floor Press', 'Aerobic Skiing (Straight Arms)']);
    const own = now.actionLibraryList[1]; assert.deepEqual([own.setsAndReps, own.completionMethod, own.breakTime2].map(String), ['60,60,60', '3,3,3', '60,60,60']);
  }, { replyMs: 120_000 }); });

const sent = (more = {}) => ({ groupId: 7001, actionLibraryId: 8001, templatePresetId: -1, setsAndReps: '60,60', breakTime: '60,60', breakTime2: '60,60', sportMode: '1,1', leftRight: '0,0', selectCompletionMethod: '1,1', completionMethod: '2,2', countType: '2,2', weights: '0,0', counterweight: '', counterweight2: '', level: '0,0', capacity: 0, ...more });
const verify = (got, more) => verifyCreatedTemplateReadback({ expectedPayload: { name: 'Plan próbny', totalCapacity: 0, actionLibraryList: [sent(more)] }, readback: { id: 5, code: 'c-1', name: 'Plan próbny', totalCapacity: 0, actionLibraryList: [{ ...sent(more), countType: 2, ...got }] }, expectedCode: 'c-1' });
const catalogSays = type => rememberCatalogTypes([{ id: 7001, dataStatType: type, dataStatTypeStatus: type === undefined ? 'missing' : 'available' }]);
test('745 cardio unit: code 3 is seconds only with catalog type 3; another code of a timed exercise counts when the dose is the same', () => {
  const unit = (type, code = '3') => { catalogSays(type); return resolveSavedTemplateSetUnit(sent({ completionMethod: code }), 0, 2).unit; };
  assert.deepEqual([unit(3), unit(1), unit(6), unit(5), unit(undefined), unit(3, '4'), unit(3, '1'), unit(3, '2')], ['seconds', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'reps', 'seconds']);
  catalogSays(3); assert.equal(resolveSavedTemplateSetUnit(sent({ completionMethod: '3' }), 0, 2, undefined, false, { dataStatType: 1, dataStatTypeStatus: 'available' }).unit, 'unknown', 'the given record goes first');
  assert.equal(verify({ completionMethod: '3,3' }).verified, true, JSON.stringify(verify({ completionMethod: '3,3' })));
  catalogSays(4); assert.equal(verify({ completionMethod: '7,7' }).verified, true); assert.ok(unitTraces().some(entry => entry.returnedCode === '7' && entry.dataStatType === 4), 'named in the diagnostics');
  for (const [type, got] of [[3, { completionMethod: '3,3', setsAndReps: '45,60' }], [3, { completionMethod: '3,3,3', setsAndReps: '60,60,60' }], [3, { completionMethod: '1,1', countType: 1 }], [4, { completionMethod: '7,7', countType: 1 }], [3, { completionMethod: '3,3', breakTime2: '30,30' }], [1, { completionMethod: '3,3' }], [undefined, { completionMethod: '3,3' }], [7, { completionMethod: '7,7' }]]) { catalogSays(type); assert.equal(verify(got).verified, false, JSON.stringify([type, got])); }
  catalogSays(undefined); assert.equal(needsCatalogTypes({ actionLibraryList: [sent({ completionMethod: '3' })] }), true); assert.equal(needsCatalogTypes([{ actionLibraryList: [sent()] }]), false);
});

test('745 cardio units before the save: known types are not warned about, an unknown one is; cardio is no warm-up substitute', () => {
  const typed = dataStatType => ({ dataStatType, dataStatTypeStatus: 'available' });
  assert.deepEqual([1, 3, 4, 5, 6, 7].map(type => catalogUnit(typed(type))), ['reps', 'sec', 'sec', 'sec', null, null]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(type => unitUnconfirmed(typed(type))), [false, true, false, false, false, false, true]);
  const plan = { exercises: [{ id: 1, title: 'X', section: 'main', sets: [{ unit: 'sec', durationSeconds: 60 }] }] };
  assert.deepEqual(planUnitProblems(plan, () => ({ id: 1, title: 'X', ...typed(7) })).unconfirmed, ['X']); assert.deepEqual(planUnitProblems(plan, () => ({ id: 1, title: 'X', ...typed(3) })), { mismatches: [], unconfirmed: [] });
  const base = { kind: 'recovery', muscleGroup: 'Lats', requiredAccessoryIds: [] }, rows = [{ id: 2, actionLibraryId: 2, title: 'Aerobic Rowing', ...base, ...typed(3) }];
  assert.deepEqual(timedSubstitutes({ row: { id: 1, title: 'Lat Row', ...base }, rows }), []);
});
