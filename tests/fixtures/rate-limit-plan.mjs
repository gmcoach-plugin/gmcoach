// 745: a plan of 20 templates and 32 dates on the real server with a synthetic API, a Speediance-like request limit and a test clock.
// The waits of the throttle do not really wait: they move the clock. Every plan and person here is invented.
import assert from 'node:assert/strict';
import { day } from './followup-744-server.mjs';

let n = 0;
const TITLES = [['Barbell Bench Press', 'Pecs', '101,109'], ['Barbell Floor Press', 'Pecs', '101'], ['Dual-Handle Front Squat', 'Quads', '102'], ['Dual-Handle Bent-Over Row', 'Lats', '102'], ['Barbell Bent Over Row', 'Lats', '101'], ['Barbell Romanian Deadlift', 'Hamstrings', '101'], ['Standing Dual-Handle Biceps Curl', 'Biceps', '102'], ['Bent-Over Dual-Handle Triceps Extension', 'Triceps', '102'], ['Barbell Shoulder Press', 'Front Delts', '101'], ['Barbell Hip Thrust', 'Glutes', '101'], ['Dual-Handle Lateral Raise', 'Side Delts', '102'], ['Seated Cable Row', 'Lats', '101']];
export const library = TITLES.map(([title, muscle, accessories]) => { n++; return { id: 900 + n, tab: 1 + n % 3, title, deviceTypes: '1', isLeftRight: 0, isBarbell: /Barbell/.test(title) ? 1 : 0, countType: 2, dataStatType: 1, accessories, foldingStoolAngle: '', trainingPartId: 1, mainMuscleGroupName: muscle, isUseDevice: 1, outPositionShow: 5, outPositionAiCourse: 5, actionLibraryList: [{ id: 1900 + n, name: title }] }; });
export const tabs = [{ id: 1, name: 'Strength' }, { id: 2, name: 'Strength 2' }, { id: 3, name: 'Strength 3' }];
const id = title => library.find(row => row.title === title).actionLibraryList[0].id, main = title => ({ exercise: id(title), section: 'main', sets: 3, reps: 8, rir: 2, restSec: 90 });
const DAYS = [['Barbell Bench Press', 'Dual-Handle Bent-Over Row', 'Dual-Handle Lateral Raise'], ['Dual-Handle Front Squat', 'Standing Dual-Handle Biceps Curl', 'Bent-Over Dual-Handle Triceps Extension'], ['Barbell Floor Press', 'Barbell Bent Over Row', 'Barbell Shoulder Press'], ['Barbell Romanian Deadlift', 'Barbell Hip Thrust', 'Seated Cable Row']];
export const input = { startDate: day(7), totalWeeks: 8, goal: 'Budowa masy mięśniowej', maxSessionMinutes: 60, deload: { week: 8, setsFactor: 0.5, rir: 4 },
  blocks: [[1, 2], [3, 4], [5, 6], [7]].map((weeks, i) => ({ blockId: 'B' + (i + 1), weeks, ...(i ? { changes: DAYS.flat().map(title => ({ exercise: id(title), reps: 8 + i })) } : {}) })),
  templates: DAYS.map((titles, i) => ({ templateId: 'ABCD'[i], dayOffset: [0, 1, 3, 4][i], title: 'ABCD'[i], exercises: titles.map(main) })) };
/** The same plan, one workout a week: 3 templates and 4 dates. */
export const smallInput = { ...input, totalWeeks: 4, deload: { week: 4, setsFactor: 0.5, rir: 4 }, blocks: input.blocks.slice(0, 2).map((block, i) => ({ ...block, weeks: i ? [3] : [1, 2], ...(block.changes ? { changes: block.changes.slice(0, 3) } : {}) })), templates: input.templates.slice(0, 1) };
export const answers = { sessionsPerWeek: 4, absPreference: 'yes', obliquesPreference: 'yes', bodyweightPreference: 'yes' };

export async function raw(rpc, name, args) { const message = await rpc('tools/call', { name, arguments: args }), text = message.result?.content?.[0]?.text ?? JSON.stringify(message.error); let value; try { value = JSON.parse(text); } catch { value = text; } return { failed: Boolean(message.error || message.result?.isError), text, value }; }
/** The same call again while the server says that Speediance asks for a break; the test clock moves to retryAt. */
export async function patient(run, { onPause = async () => {} } = {}) { for (let i = 0; i < 80; i++) { const out = await run(); const at = out.value?.retryAt ?? /retryAt: (\S+Z)/.exec(out.text)?.[1]; if (!at && out.value?.executionStatus !== 'in-progress') return out; await onPause(out, at); } return assert.fail('never finished'); }
export async function previewPlan(call, wait, plan = input) {
  let sent = plan; for (let i = 0; i < 6; i++) { const { value, failed, text } = await patient(() => call('gm_coach_build_cycle', sent), wait); assert.equal(failed, false, text.slice(0, 1500)); if (value.status === 'preview') return { value, sent }; assert.ok(value.nextCall, text.slice(0, 3000)); sent = value.nextCall.arguments; }
  return assert.fail('no preview');
}
export async function reviewPlan(rpc, { value, sent }, wait) {
  const four = ['weekly_volume', 'frequency', 'progression_rotation', 'recovery_deload'], decisions = sent.sharedDecisionEvidence.filter(row => four.includes(row.category)), used = new Set(decisions.flatMap(row => row.evidenceIds)), cyclePreviewId = value.cyclePreviewId;
  const first = await patient(() => raw(rpc, 'gm_coach_review_training_cycle', { cyclePreviewId, rationale: 'Plan z progresją i lżejszym tygodniem.', evidence: sent.sharedEvidence.filter(row => used.has(row.id)), decisionEvidence: decisions.map(({ targets: _t, ...row }) => ({ ...row, status: 'applied', value: value.reviewBindingValues[row.category], reviewedValue: value.reviewBindingValues[row.category] })) }), wait);
  if (!first.failed) return; const at = first.text.indexOf('{"guard"'); assert.ok(at >= 0, first.text.slice(0, 1500)); const guard = JSON.parse(first.text.slice(at).split('\n')[0]).guard;
  const second = await patient(() => raw(rpc, 'gm_coach_review_training_cycle', { cyclePreviewId, styleCompatibilityReview: { ...guard.nextCall.arguments.styleCompatibilityReview, decision: 'reviewed-compatible', rationale: 'Plan zgodny z celem i stylem.' } }), wait); assert.equal(second.failed, false, second.text.slice(0, 1500));
}

/** Test clock and limit inside the server process. window: refuses the request that is over `limit` in the last windowMs; block: a refusal
 * closes the account for the whole windowMs. A second request while closed is counted as `hammered`. clock.json: how far the clock moved. */
export const limited = ({ limit = Infinity, windowMs = 300_000, block = false, retryAfter = null, slowPostMs = 0 } = {}) => `
{ const { writeFileSync: put, readFileSync: get, existsSync: has } = await import('node:fs'), base = process.env.F744_STATE.replace('state.json', ''), clock = base + 'clock.json', stats = base + 'limit.json';
  const realTimeout = globalThis.setTimeout, realNow = Date.now.bind(Date); let slept = 0, moved = 0; const RealDate = Date;
  globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(RealDate.now()); } }; RealDate.now = Date.now = () => realNow() + slept + moved;
  setInterval(() => { try { if (has(clock)) moved = Math.max(moved, Number(get(clock, 'utf8')) || 0); } catch { /* being written */ } }, 50).unref();
  // only the waits of the throttle move the clock; every other timer is real
  globalThis.setTimeout = (run, ms, ...args) => { if (ms >= 100 && /speediance-throttle\\.mjs/.test(new Error().stack)) { slept += Math.ceil(ms); return realTimeout(run, 0, ...args); } return realTimeout(run, ms, ...args); };
  const inner = globalThis.fetch, times = [], seen = { accepted: 0, refused: 0, hammered: 0, longest: 0, refusedAt: [] }; let closedUntil = 0, streak = 0;
  // a restarted process goes on with the same clock and the same limit
  try { const old = JSON.parse(get(stats, 'utf8')); times.push(...old.times); closedUntil = old.closedUntil; for (const key of Object.keys(seen)) seen[key] = old[key]; moved = has(clock) ? Number(get(clock, 'utf8')) || 0 : 0; slept = Math.max(0, old.now - realNow() - moved); } catch { /* the first start */ }
  globalThis.fetch = async (input, options) => {
    if (!/speediance/i.test(new URL(String(input?.url ?? input)).hostname)) return inner(input, options);
    const at = Date.now(); while (times.length && times[0] <= at - ${windowMs}) times.shift();
    const refuse = (options?.method === 'POST' && has(base + 'closed')) || at < closedUntil || times.length >= ${Number.isFinite(limit) ? limit : 1e9};
    if (refuse) { streak++; seen.refused++; if (at < closedUntil) seen.hammered++; seen.longest = Math.max(seen.longest, streak); seen.refusedAt.push(at); if (${block} && at >= closedUntil) closedUntil = at + ${windowMs}; }
    else { streak = 0; seen.accepted++; times.push(at); }
    put(stats, JSON.stringify({ ...seen, now: at, times, closedUntil })); if (refuse) return ${retryAfter === null ? `new Response(JSON.stringify({ code: 2001, message: 'Request too frequent, please try again later' }), { status: 200 })` : `new Response('busy', { status: 429, headers: { 'retry-after': '${retryAfter}' } })`};
    const answer = await inner(input, options); if (${slowPostMs} && options?.method === 'POST') await new Promise(resolve => realTimeout(resolve, ${slowPostMs})); return answer;
  };
}`;
