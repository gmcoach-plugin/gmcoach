// 742 (live 1.0.741): after the rotation Speediance computed the kg of never-performed exercises from its low default 1RM
// (dual-handle drag curl 4.5 kg after a 22 kg biceps curl, reverse-grip push down 7 kg after 46 kg), so a whole block was
// far too light although its %1RM went up. A replacement is compared with the exercise it replaces; only exercises whose kg
// mean the same thing are compared (same movement family, same implement, same one-/two-sided work, both with external load).
import { exerciseTraits } from './exercise-rotation.mjs';

/** A replacement below this share of the source 1RM is not believable for the same movement and implement (live plan: real pairs 0.59–1.2, defaults 0.14–0.48). */
export const LOW_LOAD_RATIO = 0.55;
export const ESTIMATE_SOURCE = 'gm-coach-related-exercise-estimate';
/** Sources the user or the coach stated on purpose are never called unreliable. */
const STATED = /^(oneRepMaxes|intakeAnswers|profile|user|local-training-profile)/;
const words = key => new Set(String(key ?? '').split(' ').filter(word => word && !['mainframe', 'floor', 'the', 'and'].includes(word)));
const KNOWN_WORDS = /^(standing|seated|kneeling|half|lying|supine|prone|bent|over|bench|incline|inclined|reverse|grip|underhand|overhand|neutral|narrow|close|wide|hammer|stiff|romanian|dual|handle|single|arm|leg)$/;

export function comparableLoads(from, to) {
  if (!from?.family || from.family !== to?.family || from.region !== to.region) return false;
  if (!from.implement || from.implement !== to.implement) return false;
  const side = x => x.unilateral ?? (x.oneSideName ? true : false);
  return side(from) === side(to) && Boolean(from.alternating) === Boolean(to.alternating) && from.loaded !== false && to.loaded !== false && !to.plyo && !from.plyo;
}
/** Cautious share of the source 1RM: 0.75, lower for another grip, position, bench angle or movement variant; never below 0.4. */
export function estimateFactor(from, to) {
  let factor = 0.75; const why = [];
  if (Boolean(from.reverseGrip) !== Boolean(to.reverseGrip) || (from.grip ?? null) !== (to.grip ?? null) || Boolean(from.narrow) !== Boolean(to.narrow)) { factor *= 0.75; why.push('inny chwyt'); }
  if (from.position !== to.position) { factor *= 0.85; why.push('inna pozycja'); }
  if (Boolean(from.incline) !== Boolean(to.incline)) { factor *= 0.85; why.push('inny kąt ławki'); }
  const old = words(from.key);
  if (to.awkward && !from.awkward || [...words(to.key)].some(word => !old.has(word) && !KNOWN_WORDS.test(word))) { factor *= 0.9; why.push('inny wariant ruchu'); }
  return { factor: Math.max(0.4, factor), why };
}
/** Estimated 1RM of `to` from a known 1RM of `from`, rounded DOWN; null when the two loads cannot be compared. */
export function relatedOneRepMax(from, to, sourceOneRm) {
  if (!(sourceOneRm > 0) || !comparableLoads(from, to)) return null;
  const { factor, why } = estimateFactor(from, to);
  const value = Math.floor(sourceOneRm * factor * 10) / 10;
  return value >= 1 && value <= 500 ? { value, factor: Math.round(factor * 100) / 100, why } : null;
}
/** true = the 1RM of the new exercise is much lower than the replaced one can explain (default of a never-performed exercise). */
export function implausiblyLow(from, to, sourceOneRm, oneRm) {
  if (!(sourceOneRm > 0) || !(oneRm > 0)) return false;
  if (!comparableLoads(from, to)) {
    // another implement: kg are not converted, only an absurd default is refused (live pairs: handles 0.27–0.55 of a barbell)
    const side = x => x?.unilateral ?? (x?.oneSideName ? true : false);
    if (!from?.family || from.family !== to?.family || from.region !== to.region || side(from) !== side(to) || !from.implement || !to.implement || from.implement === to.implement) return false;
    return oneRm / sourceOneRm < (from.implement === 'handles' && to.implement === 'barbell' ? 0.5 : 0.15);
  }
  return oneRm / sourceOneRm < Math.min(LOW_LOAD_RATIO, estimateFactor(from, to).factor * 0.8);
}
/** The comparable exercise that says most about `traits`: the closest variant, then the lower 1RM. */
const nearestSource = (traits, id, rows) => rows.filter(row => row.id !== id && comparableLoads(row.traits, traits)).map(row => ({ row, factor: estimateFactor(row.traits, traits).factor })).sort((a, b) => b.factor - a.factor || a.row.oneRm - b.row.oneRm)[0]?.row ?? null;
/**
 * 744: exercises whose 1RM a comparable exercise of the same plan contradicts. rows: [{id, traits, oneRm, stated?}].
 * From the strongest down, so one far too low exercise never becomes the measure of another one. → [{row, source, estimate}]
 */
export function lowAgainstPlan(rows) {
  const trusted = [], low = [];
  for (const row of [...rows].filter(item => item.traits?.family && item.oneRm > 0).sort((a, b) => b.oneRm - a.oneRm)) {
    const source = row.stated ? null : nearestSource(row.traits, row.id, trusted), estimate = source && implausiblyLow(source.traits, row.traits, source.oneRm, row.oneRm) ? relatedOneRepMax(source.traits, row.traits, source.oneRm) : null;
    if (estimate && estimate.value > row.oneRm) low.push({ row, source, estimate }); else trusted.push(row);
  }
  return low;
}
export const statedOneRm = rm => STATED.test(String(rm?.source ?? ''));
export const floorKg = kg => { const step = kg <= 10 ? 0.5 : 1; return Math.floor(kg / step + 1e-9) * step; };
/** One description of Smart RM kg for the preview and for the saved template. */
export const SMART_RM_LEGEND = 'Smart RM: zapisany jest %1RM, a kg wylicza Speediance z 1RM konta (np. „70% 1RM · 84 kg” w odczycie); to nadal Smart RM, nie stały ciężar.';
export const FIRST_SET_HOW = 'Pierwsza seria: gdy maszyna pokazuje dużo mniej, ustaw ręcznie spodziewany ciężar i zostaw zapas 3–4 powtórzeń; za lekko → dodaj 5–10%, za ciężko → odejmij.';

const percentOf = label => { const hit = /(\d{1,3})% 1RM/.exec(String(label ?? '')); return hit ? Number(hit[1]) : null; };
const kgOf = label => { const hit = /([\d.]+) kg/.exec(String(label ?? '')); return hit ? Number(hit[1]) : null; };
/**
 * Saved templates of one cycle → positions whose kg are implausibly low for the exercise they replaced. programs: [{code, name, session,
 * weekFrom, deload, baseDigest, exercises:[{actionLibraryId, name, sets:[{displayLoad, rawWorkValue, unit}]}]}]; rowOf(actionLibraryId) → catalog row.
 */
export function findLowSavedLoads(programs, rowOf) {
  const rows = [];
  const sessions = new Map();
  for (const program of programs) sessions.set(program.session, [...(sessions.get(program.session) ?? []), program]);
  const traitsOf = exercise => { const row = rowOf(exercise.actionLibraryId); return row ? exerciseTraits({ ...row, groupTitle: row.groupTitle ?? exercise.name }, 'main') : null; };
  const workOf = program => program.exercises.map((exercise, index) => ({ exercise, index })).filter(({ exercise }) => exercise.sets.length && percentOf(exercise.sets[0].displayLoad) && kgOf(exercise.sets[0].displayLoad) > 0).map(item => { const first = item.exercise.sets[0], percent = percentOf(first.displayLoad), kg = kgOf(first.displayLoad); return { ...item, percent, kg, oneRm: kg * 100 / percent, traits: traitsOf(item.exercise) }; }).filter(item => item.traits?.family);
  // 744 (live 1.0.742: two far too light exercises stayed unreported): every exercise is compared with the closest comparable one of
  // the whole cycle, not only with the first block of its session, and a source that is itself far too low is left out.
  const firstOf = list => [...list].sort((a, b) => (a.weekFrom ?? 0) - (b.weekFrom ?? 0)).find(program => !program.deload);
  const all = programs.flatMap(program => workOf(program).map(item => ({ program, item }))), byId = new Map();
  for (const { item } of all) { const id = item.exercise.actionLibraryId, known = byId.get(id); if (!known || item.oneRm > known.oneRm) byId.set(id, { id, traits: item.traits, oneRm: item.oneRm, item }); }
  const low = new Map(lowAgainstPlan([...byId.values()]).map(hit => [hit.row.id, hit]));
  for (const { program, item } of all) {
    const hit = low.get(item.exercise.actionLibraryId); if (!hit) continue;
    // the note names the exercise this one replaced in the session when that one is a usable measure, otherwise the closest one
    const first = firstOf(sessions.get(program.session)), own = first && first !== program ? workOf(first).filter(row => !low.has(row.exercise.actionLibraryId) && comparableLoads(row.traits, item.traits)).map(source => ({ source, estimate: relatedOneRepMax(source.traits, item.traits, source.oneRm) })).filter(row => row.estimate && implausiblyLow(row.source.traits, item.traits, row.source.oneRm, item.oneRm)).sort((a, b) => a.estimate.value - b.estimate.value)[0] : null;
    const best = own ?? { source: hit.source.item, estimate: hit.estimate };
    const kgSets = item.exercise.sets.map(set => { const percent = percentOf(set.displayLoad); return percent ? floorKg(best.estimate.value * percent / 100) : null; });
    if (kgSets.some(kg => !(kg > 0)) || kgSets[0] <= item.kg) continue;
    // rounds of a superset are separate rows of the template: one line per exercise
    if (rows.some(row => row.code === program.code && row.actionLibraryId === item.exercise.actionLibraryId)) continue;
    rows.push({ code: program.code, name: program.name, baseDigest: program.baseDigest, session: program.session, deload: Boolean(program.deload), actionIndex: item.index, groupId: item.exercise.groupId, actionLibraryId: item.exercise.actionLibraryId, exercise: item.exercise.name, savedKg: item.kg, percent1RM: item.percent, replaced: best.source.exercise.name, replacedKg: best.source.kg, suggestedKg: kgSets[0], setKg: kgSets, estimateFactor: best.estimate.factor, why: best.estimate.why });
  }
  return rows;
}
