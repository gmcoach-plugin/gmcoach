// 744 (live 1.0.742): an exercise the catalog runs on repetitions (dataStatType 1) was planned for 45 s; Speediance saved it as
// 45 repetitions with a weight, so the write of a cycle stopped at its first template. dataStatType 1 = repetitions, 4/5 = seconds
// (every saved set of the test fixtures agrees; observed, not a documented API contract). A missing or conflicting type decides nothing.
// 745: 3 = cardio on the machine (ski, row), seconds; never offered as a warm-up or stretching substitute. Every type: catalog-types.mjs.
import { exerciseTraits, titleKey } from './exercise-rotation.mjs';
import { isReadGatedRow } from './read-gated-accessories.mjs';
import { CARDIO_TYPE, TIMED_TYPES as TIMED } from './catalog-types.mjs';

const KNOWN = new Set([1, ...TIMED, 6]); // 6 = own completion type of the catalog; any other value is not known
/** 'reps' | 'sec' | null for a catalog record or a resolver row. */
export const catalogUnit = row => row?.dataStatTypeStatus !== undefined && row.dataStatTypeStatus !== 'available' ? null : row?.dataStatType === 1 ? 'reps' : TIMED.has(row?.dataStatType) ? 'sec' : null;
/** The catalog was asked and has no usable answer (other than "never asked"). */
export const unitUnconfirmed = row => ['missing', 'conflict', 'invalid'].includes(row?.dataStatTypeStatus) || (row?.dataStatType !== undefined && row.dataStatType !== null && !KNOWN.has(row.dataStatType));
export const isTimedSet = set => ['sec', 'seconds'].includes(set?.unit) || Number.isSafeInteger(set?.durationSeconds) || Number.isSafeInteger(set?.durationSec);
const isLoaded = traits => traits.loaded === true;

/**
 * Timed exercises for the same joint/region of a warm-up or stretching position, without equipment first.
 * row/rows: rows of the catalog resolver; allowedAccessories: what the plan already uses; exclusions: rotationExclusions(...).
 */
export function timedSubstitutes({ row, section = 'warmup', rows = [], usedIds = new Set(), usedKeys = new Set(), allowedAccessories = new Set(), exclusions = [], limit = 3 }) {
  const part = section === 'stretching' ? 'stretching' : 'warmup', own = exerciseTraits(row, part), muscle = String(row?.muscleGroup ?? '').toLowerCase();
  const words = new Set(own.key.split(' ')), seen = new Set(), pool = [];
  for (const candidate of rows) {
    if (catalogUnit(candidate) !== 'sec' || candidate.dataStatType === CARDIO_TYPE || candidate.id === row.id || usedIds.has(candidate.actionLibraryId) || isReadGatedRow(candidate) || !Array.isArray(candidate.requiredAccessoryIds)) continue;
    const traits = exerciseTraits(candidate, part);
    if (seen.has(traits.key) || usedKeys.has(traits.key) || traits.plyo || traits.combo || isLoaded(traits)) continue;
    const sameRegion = own.region ? traits.family === own.family && traits.region === own.region : traits.family && muscle && String(candidate.muscleGroup ?? '').toLowerCase() === muscle;
    if (!sameRegion || !candidate.requiredAccessoryIds.every(id => allowedAccessories.has(id)) || exclusions.some(rule => rule.blocks(traits, own))) continue;
    seen.add(traits.key);
    pool.push({ row: candidate, score: (candidate.requiredAccessoryIds.length ? 0 : 1000) + (candidate.kind === row.kind ? 100 : 0) + (own.goal && traits.goal === own.goal ? 50 : 0) + traits.key.split(' ').filter(word => words.has(word)).length * 5 + (traits.position === own.position ? 3 : 0) });
  }
  return pool.sort((a, b) => b.score - a.score || a.row.actionLibraryId - b.row.actionLibraryId).slice(0, limit).map(item => item.row);
}
const GOAL_REPS = { strength: 6, hypertrophy: 10, mixed: 10, endurance: 15 };
/** Repetitions for a main exercise planned in seconds: the previous plan, then the goal; null = ask. */
export function repsInsteadOfSeconds({ previousReps = null, goal = null, isolation = false }) {
  if (Number.isSafeInteger(previousReps) && previousReps > 0) return { reps: previousReps, source: 'previous_plan' };
  const reps = GOAL_REPS[goal];
  return reps ? { reps: isolation ? Math.max(12, reps) : reps, source: 'goal' } : null;
}
/**
 * Positions of one plan ({exercises:[{id, title, section, sets}]}) whose unit the catalog contradicts. recordOf(id) → catalog record.
 * → { mismatches: [{ index, exercise, section, message, substitutes }], unconfirmed: [title] }
 */
export function planUnitProblems(plan, recordOf, rows = []) {
  const mismatches = [], unconfirmed = [], list = Array.isArray(plan?.exercises) ? plan.exercises : [];
  const usedIds = new Set(list.map(exercise => exercise?.actionLibraryId)), usedKeys = new Set(list.map(exercise => titleKey(exercise?.title)));
  list.forEach((exercise, index) => {
    if (!Array.isArray(exercise?.sets) || !exercise.sets.some(isTimedSet)) return;
    const record = recordOf(exercise.id); if (!record) return;
    const title = record.title ?? exercise.title ?? String(exercise.id);
    if (unitUnconfirmed(record)) { unconfirmed.push(title); return; }
    if (catalogUnit(record) !== 'reps') return;
    const section = exercise.section ?? 'main', own = rows.find(row => row.id === record.id) ?? record;
    const substitutes = section === 'main' ? [] : timedSubstitutes({ row: own, section, rows, usedIds, usedKeys, allowedAccessories: new Set(own.requiredAccessoryIds ?? []) }).map(row => ({ id: row.id, actionLibraryId: row.actionLibraryId, title: row.groupTitle ?? row.title }));
    mismatches.push({ index, exercise: title, section, substitutes, message: `Ćwiczenie ${index + 1} (${title}): Speediance prowadzi je na powtórzenia, nie na czas; sekundy zapisałyby się jako powtórzenia. ` + (substitutes.length ? 'Zamień na ćwiczenie na czas: ' + substitutes.map(row => `${row.title} (actionLibraryId ${row.actionLibraryId})`).join(', ') + ', albo podaj powtórzenia.' : 'Podaj powtórzenia (reps) zamiast sekund albo wybierz ćwiczenie na czas.') });
  });
  return { mismatches, unconfirmed: [...new Set(unconfirmed)] };
}
