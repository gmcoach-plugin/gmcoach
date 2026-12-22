// 744 (live 1.0.742: an added set copied the 0 s rest that belongs directly before a drop set, so the account got
// 60/60/0/0/60 s): which set may be copied, where it goes, which rest it gets, and where a rest of 0 s is allowed.
// Sets are compiled rows ({restSeconds | rest, dropSet, mode, side}) or build input rows ({restSec, technique}).
const keyOf = set => ['restSeconds', 'rest', 'restSec'].find(key => Number.isFinite(set?.[key])) ?? null;
const restOf = set => { const key = keyOf(set); return key ? set[key] : null; };
export const isDropRow = set => set?.dropSet === true || set?.technique === 'dropSet';
import { isTimedSet as isTimed } from './catalog-units.mjs';
const SHORT = 15, CLUSTER = 30;
/** The usual rest of the exercise: never the short one that leads into a drop set. null = none known. */
export function ordinaryRest(sets) {
  const rests = sets.filter((set, i) => !isDropRow(set) && !isDropRow(sets[i + 1])).map(restOf).filter(rest => rest > SHORT);
  const all = rests.length ? rests : sets.map(restOf).filter(rest => rest > SHORT);
  if (!all.length) return null;
  const count = new Map(); for (const rest of all) count.set(rest, (count.get(rest) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}
const withRest = (set, rest) => { const key = keyOf(set); return key && rest !== null ? { ...set, [key]: rest } : { ...set }; };
/**
 * The set an additional work set copies and its place. Not a drop set, not a part of a rest-pause cluster and not a single last
 * set in another resistance mode: those techniques stay last. Ascending or descending sets: the last one, as planned.
 */
export function copySource(sets) {
  const work = sets.map((set, index) => ({ set, index })).filter(({ set }) => !isDropRow(set)); if (!work.length) return { index: sets.length - 1, set: sets.at(-1) };
  const reps = work.every(({ set }) => !isTimed(set)), long = work.some(({ set, index }) => !isDropRow(sets[index + 1]) && restOf(set) > CLUSTER);
  const short = index => restOf(sets[index]) !== null && restOf(sets[index]) <= CLUSTER && !isDropRow(sets[index + 1]) && index < sets.length - 1;
  let pool = reps && long ? work.filter(({ index }) => !short(index) && !(index > 0 && short(index - 1))) : work;
  if (!pool.length) pool = work;
  const modes = new Map(); for (const { set } of pool) modes.set(set.mode ?? 1, (modes.get(set.mode ?? 1) ?? 0) + 1);
  const main = [...modes].sort((a, b) => b[1] - a[1])[0];
  if (modes.size > 1 && main[1] > pool.length / 2) pool = pool.filter(({ set }) => (set.mode ?? 1) === main[0]);
  return pool.at(-1);
}
/** → { sets, at } with `count` more work sets; at = how many of the old sets stay before the new ones. */
export function addWorkSets(sets, count) {
  const { set, index } = copySource(sets), beforeDrop = isDropRow(sets[index + 1]);
  const rest = beforeDrop ? ordinaryRest(sets) ?? (isTimed(set) ? 30 : 90) : restOf(set), copies = Array.from({ length: count }, () => withRest(structuredClone(set), rest));
  // directly before a drop set the old set keeps the short rest, so the new ones go in front of it
  const at = beforeDrop ? index : index + 1;
  return { sets: [...sets.slice(0, at), ...copies, ...sets.slice(at)], at };
}
/** The short rest before a drop set returns to the usual one when that drop set is gone. before = sets that had a drop set next. */
export function restoreAfterDrop(sets, before, usual) {
  sets.forEach((set, i) => { const key = keyOf(set); if (key && before.has(set) && !isDropRow(set) && !isDropRow(sets[i + 1]) && set[key] <= SHORT) set[key] = usual ?? (isTimed(set) ? 30 : 90); });
}
/**
 * 0 s is allowed directly before a drop set, inside a superset, between two sides, and after the last set of a warm-up or
 * stretching exercise or after a single timed work such as 20 min of cardio (nothing of it follows). Everywhere else the usual rest is written. Changes the sets; → [{ set, from, to }]
 */
export function repairZeroRests(exercise, { superset = false } = {}) {
  const sets = Array.isArray(exercise?.sets) ? exercise.sets : [], fixed = [];
  if (superset) return fixed;
  const usual = ordinaryRest(sets);
  sets.forEach((set, i) => {
    const next = sets[i + 1], key = keyOf(set);
    if (!key || set[key] !== 0 || isDropRow(next) || (next && set.side && next.side && set.side !== next.side) || (!next && ((exercise.section ?? 'main') !== 'main' || (sets.length === 1 && isTimed(set))))) return;
    set[key] = usual ?? (isTimed(set) ? 30 : 90); fixed.push({ set: i + 1, from: 0, to: set[key] });
  });
  return fixed;
}
const entryOf = exercise => exercise?.entryId ?? exercise?.id;
export const supersetEntries = plan => new Set((plan?.supersetBlocks ?? []).flatMap(block => (block?.members ?? []).map(member => member?.exerciseId ?? member)));
/** One session plan → [{ entryId, title, sets: [{ set, from, to }] }] */
export function repairPlanRests(plan) {
  const members = supersetEntries(plan);
  return (plan?.exercises ?? []).flatMap(exercise => { const sets = repairZeroRests(exercise, { superset: members.has(entryOf(exercise)) || exercise?.superset !== undefined }); return sets.length ? [{ entryId: entryOf(exercise), title: exercise.title, sets }] : []; });
}
/** "60/60/60/0/60" when the values differ, else one value. */
export const seriesLabel = values => new Set(values).size > 1 ? values.join('/') : String(values[0] ?? '-');
