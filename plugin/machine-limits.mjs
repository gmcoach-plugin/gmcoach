// 745 (reported by a user: a plan above 100 kg): what a Speediance machine can resist, per model, in one table, and how a plan stays under it.
// Totals: official product pages of the manufacturer (checked by the project, December 2026). Per cable: stated for Gym Monster 1/2/3 and 3S;
// for 2S and Ultra it is an INFERENCE (half of the total), for Gym Pal and Gym Nano nothing is stated, so the careful 50 kg is used.
// Minimum 3.5 kg / 8 lb. The manufacturer gives no separate limits for the eccentric and chain modes, so load + their extra must fit the total.
import { AsyncLocalStorage } from 'node:async_hooks';
import { expandCycleTemplatesCollect } from './cycle-session-templates.mjs';
import { allowedPercents, roundPercentLoadKg } from './program-payload.mjs';
import { inferSmartRmPresetName } from './goal-preset-routing.mjs';
import { quantizeCustomizeLoad } from './customize-load-step.mjs';
import { isLighterName } from './cycle-template-names.mjs';
import { repsToFailureAt } from './training-cycle-prescription.mjs';
import { effectivePercent1RM } from './cycle-session-templates.mjs';
import { bindMachineReader, DEFAULT_MACHINE, MACHINE_MODELS } from './static-load-limits.mjs';

const KG_PER_LB = 0.45359237;
/** Coaching decisions, not study results or machine data. modeReserve: possible extra resistance of eccentric/chains (the maker gives no number). */
export const LIMIT_RULES = Object.freeze({ modeReserve: 1.25, near: 0.9, maxReps: 20, maxRepsKg: 30, longSetReps: 13, longSetRest: 120, restStep: 15, minRest: 60, maxSets: 6, dropFactor: 0.8 });

/** Model key from any spelling ("GM2", "Gym Monster 2S", "gm-3s", "Ultra"); null = not recognised. */
export function machineModelOf(text) {
  const t = String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!t) return null;
  if (/pal/.test(t)) return 'pal';
  if (/nano/.test(t)) return 'nano';
  if (/ultra/.test(t)) return 'ultra';
  const hit = /(?:monster|gm|speediance|^)([123])(s(?!e|t)|s$)?/.exec(t);
  if (hit) return hit[1] === '1' ? 'gm1' : 'gm' + hit[1] + (hit[2] ? 's' : '');
  return null; // "Gym Monster" alone names no generation: 100/50 as for an unknown model
}
/**
 * {model, label, known, kg: {total, cable}, lb: {total, cable}, source}. machineLimits of the user go first when they are lower; a higher
 * value than the model allows counts only with aboveModel (his explicit order, override code machine_limit).
 */
export function machineLimitsOf(profileData, { aboveModel = false } = {}) {
  const own = profileData?.machineLimits, model = machineModelOf(profileData?.machineModel) ?? machineModelOf(own?.model), base = MACHINE_MODELS[model] ?? DEFAULT_MACHINE;
  const out = { model, label: base.label, known: model !== null, kg: { ...base.kg }, lb: { ...base.lb }, source: model ? 'model' : 'unknown-model' };
  for (const [field, side] of [['maxBarbell', 'total'], ['maxCable', 'cable']]) {
    const value = own?.[field]; if (!(value > 0) || !['kg', 'lb'].includes(own.unit)) continue;
    const kg = own.unit === 'kg' ? value : value * KG_PER_LB, lb = own.unit === 'lb' ? value : value / KG_PER_LB;
    if (kg > out.kg[side] * 1.005 && !aboveModel) { out.ignored = true; continue; }
    out.kg[side] = own.unit === 'kg' ? value : Math.floor(kg * 2) / 2; out.lb[side] = own.unit === 'lb' ? value : Math.floor(lb * 10) / 10; out.source = 'user';
  }
  return out;
}
export const maxOf = (limits, unilateral, unit = 'kg') => (limits ?? DEFAULT_MACHINE)[unit === 'lb' ? 'lb' : 'kg'][unilateral ? 'cable' : 'total'];

// The model of the profile this call works on: set when the profile is read, used by the deep validators that know no profile.
const scope = new AsyncLocalStorage();
export const withMachineScope = action => scope.getStore() ? action() : scope.run({ limits: null }, action);
export const noteMachine = (profileData, options) => { const store = scope.getStore(); if (store) store.limits = machineLimitsOf(profileData, options); };
// a saved plan whose loads this call cannot change (only its rests, name or date) is written back with them, whatever the limit
const UNTOUCHED = { kg: { total: Infinity, cable: Infinity }, lb: { total: Infinity, cable: Infinity } };
const keepSavedLoads = keep => { const store = scope.getStore(); if (store) store.untouched = keep; };
export const currentMachine = () => scope.getStore()?.limits ?? null;
bindMachineReader(() => scope.getStore()?.untouched ? UNTOUCHED : currentMachine());

/** Same rule as in a cycle: reps that keep the reserve at the lower load, up to a readable maximum; then the larger reserve is said as it is. */
function repsAtLoad({ reps, rir, weight, max, keepReps }) {
  if (keepReps) return { reps, rir }; // a lighter day or a deload stays lighter
  const failure = epleyFailure(weight * (1 + (reps + (rir ?? 0)) / 30), max), next = Math.min(LIMIT_RULES.maxRepsKg, Math.max(reps, failure - (rir ?? 2)));
  return { reps: next, rir: next === LIMIT_RULES.maxRepsKg && failure - next > (rir ?? 0) ? Math.min(5, failure - next) : rir };
}
const presetOfRow = (row, goal) => GOAL_PRESET[row.trainingGoal] ?? row.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle';
const GOAL_PRESET = { hypertrophy: 'Gain Muscle', strength: 'Strength', endurance: 'Stamina' };
const knownRm = row => row?.loadType === 'smart-rm' && row.percentLoad?.oneRepMax?.value > 0 ? row.percentLoad.oneRepMax.value : null;
const isSpecial = set => (set?.mode ?? 1) !== 1;
/** A load that may be over the limit of this machine (then the side flag of the catalog is needed). */
export const mayPassLimit = (exercises, limits = currentMachine()) => (Array.isArray(exercises) ? exercises : []).some(row => Array.isArray(row?.sets) && (row.loadType === 'customize-manual' ? row.sets.some(set => set?.weight * (isSpecial(set) ? LIMIT_RULES.modeReserve : 1) > maxOf(limits, true, set.weightUnit)) : knownRm(row) * (row.sets.some(isSpecial) ? LIMIT_RULES.modeReserve : 1) > maxOf(limits, true)));
/** Smart RM with a given 1RM: the same method as in a cycle (level down, reps up to the same reserve, a preset that has these reps). null = fits. */
function fitSmartRow(row, { limits, one, goal, keepModes, keepReps }) {
  const rm = knownRm(row), max = maxOf(limits, one), preset = presetOfRow(row, goal), percentOf = set => { try { return set.unit === 'reps' ? effectivePercent1RM(set, preset)?.percent1RM : null; } catch { return null; } };
  const kgOf = set => { const p = percentOf(set); return Number.isFinite(p) ? roundPercentLoadKg(rm * p / 100).kg : 0; }, over = set => kgOf(set) > max;
  const plain = (set, kg = kgOf(set)) => !keepModes && isSpecial(set) && kg * LIMIT_RULES.modeReserve > max ? { ...set, mode: 1 } : set;
  if (!row.sets.some(over)) { const sets = row.sets.map(set => plain(set)); return sets.some((set, i) => set !== row.sets[i]) ? { row: { ...row, sets } } : null; }
  const cap = allowedPercents('gain muscle').filter(p => roundPercentLoadKg(rm * p / 100).kg <= max).at(-1) ?? null, wanted = Math.max(...row.sets.map(kgOf)), factor = Math.min(1, max / wanted), reason = `limit maszyny ${max} kg`;
  const rested = (set, reps) => { const key = ['restSeconds', 'rest'].find(name => set[name] > LIMIT_RULES.longSetRest); return reps >= LIMIT_RULES.longSetReps && reps > set.reps && key ? { [key]: LIMIT_RULES.longSetRest } : {}; };
  const honest = (failure, reps, rir) => Number.isSafeInteger(rir) ? { rirTarget: failure - reps > rir ? Math.min(5, failure - reps) : rir } : {};
  if (cap === null) { // even 50% of this 1RM is too much: fixed kg
    const { percentLoad: _l, smartRmPresetName: _n, smartRmPresetId: _i, trainingGoal: _g, ...rest } = row; let work = max;
    return { factor, row: { ...rest, loadType: 'customize-manual', staticLoadRequested: true, sets: row.sets.map(({ percent1RM: _p, percentReason: _r, ...set }) => { if (set.dropSet === true) { work = Math.max(3.5, Math.floor(work * LIMIT_RULES.dropFactor)); return { ...set, weight: work, weightUnit: 'kg' }; } work = max; const failure = epleyFailure(rm, max), reps = keepReps ? set.reps : Math.min(LIMIT_RULES.maxRepsKg, Math.max(set.reps, failure - (set.rirTarget ?? 2))); return { ...set, mode: 1, reps, weight: max, weightUnit: 'kg', ...(keepReps ? {} : honest(failure, reps, set.rirTarget)), ...rested(set, reps) }; }) } };
  }
  const failure = repsToFailureAt(cap), wish = set => keepReps ? set.reps : Math.min(LIMIT_RULES.maxReps, Math.max(set.reps, failure - (set.rirTarget ?? 2))), work = row.sets.filter(set => set.dropSet !== true), pinned = row.userPinnedPreset === true || row.smartRmPresetSource === 'user';
  let next = pinned ? preset : presetForReps(Math.max(...work.filter(over).map(wish)), preset);
  // lighter work sets keep their own reps, so the preset may only change when it has them too
  if (next !== preset && work.some(set => !over(set) && (set.reps < PRESET_REPS[next][0] || set.reps > PRESET_REPS[next][1]))) next = preset;
  const [low, high] = PRESET_REPS[next], within = reps => Math.min(high, Math.max(low, reps)); let above = null;
  const sets = row.sets.flatMap(set => {
    if (set.dropSet === true) { const own = percentOf(set), lower = allowedPercents(next.toLowerCase()).filter(p => p < above && p <= own).at(-1) ?? null; if (own < above && next === preset && !over(set)) { above = own; return [plain(set)]; } if (lower === null) return []; above = lower; return [plain({ ...set, reps: within(set.reps), percent1RM: lower, percentReason: reason }, roundPercentLoadKg(rm * lower / 100).kg)]; }
    if (!over(set)) { above = percentOf(set); return [plain(set)]; }
    above = cap; const reps = within(wish(set)); return [{ ...set, mode: 1, reps, percent1RM: cap, percentReason: reason, ...(keepReps ? {} : honest(failure, reps, set.rirTarget)), ...rested(set, reps) }];
  });
  // a drop set without a lighter level went away: the set before it gets an ordinary rest again
  sets.forEach((set, i) => { if (set.dropSet === true || sets[i + 1]?.dropSet === true) return; for (const key of ['restSeconds', 'rest']) if (set[key] <= 15 && row.sets.length !== sets.length) sets[i] = { ...set, [key]: 90 }; });
  const { smartRmPresetId: _i, ...rest } = row;
  return { factor, row: next === preset ? { ...row, sets } : { ...rest, trainingGoal: Object.keys(GOAL_PRESET).find(key => GOAL_PRESET[key] === next), smartRmPresetName: next, sets } };
}
/**
 * One plan outside a cycle (an import from a stronger machine, a hand-written preview) with loads over the limit (fixed kg, or Smart RM with a given 1RM): load down to the limit,
 * reps by the same method as in a cycle, drop sets and warm-up sets in proportion to the new load. Pure and repeatable; a plan within the limit
 * comes back as the same object. → {exercises, changes: [{exercise, section, was, now}]}
 */
export function fitPlanToMachine(exercises, { limits = currentMachine(), unilateralOf = () => false, goal = '', keepModes = false, keepReps = false } = {}) {
  if (!mayPassLimit(exercises, limits)) return { exercises, changes: [] };
  const changes = [], factors = new Map(), text = (sets, loadOf = () => 'bez kg') => { const out = []; for (const set of sets) { const one = `${set.reps ?? (set.durationSeconds ?? '?') + ' s'} × ${set.weight > 0 ? set.weight + ' ' + (set.weightUnit ?? 'kg') : loadOf(set)}${set.rirTarget === undefined ? '' : ' RIR ' + set.rirTarget}${set.dropSet === true ? ' (drop set)' : ''}${isSpecial(set) ? ' tryb ' + (set.mode === 2 ? 'łańcuchy' : 'ekscentryczny') : ''}`; const last = out.at(-1); if (last?.one === one) last.n++; else out.push({ one, n: 1 }); } return out.map(row => row.n + '×(' + row.one + ')').join(', '); };
  const down = (weight, unit, least) => { const low = Math.min(weight, unit === 'lb' ? 14.3 : 7); return Math.max(low, quantizeCustomizeLoad(least, unit, 'floor')); };
  // the extra of eccentric or chains may not fit
  const plain = (set, weight, max) => !keepModes && isSpecial(set) && weight * LIMIT_RULES.modeReserve > max ? { ...set, mode: 1 } : set;
  const isRamp = row => (row.section ?? 'main') !== 'main';
  const main = row => {
    const one = unilateralOf(row.id) === true; let factor = 1, top = Infinity;
    const sets = row.sets.map(set => {
      if (!(set?.weight > 0)) return set;
      const unit = set.weightUnit === 'lb' ? 'lb' : 'kg', max = quantizeCustomizeLoad(maxOf(limits, one, unit), unit, 'floor');
      if (set.dropSet === true) { if (factor === 1) { top = set.weight; return plain(set, set.weight, maxOf(limits, one, unit)); } const weight = down(set.weight, unit, Math.min(set.weight * factor, top * LIMIT_RULES.near)); top = weight; return plain({ ...set, weight }, weight, maxOf(limits, one, unit)); }
      factor = Math.min(1, max / set.weight); top = Math.min(set.weight, max);
      if (factor === 1) return plain(set, set.weight, maxOf(limits, one, unit));
      const next = Number.isSafeInteger(set.reps) ? repsAtLoad({ reps: set.reps, rir: set.rirTarget, weight: set.weight, max, keepReps }) : null, rest = next?.reps >= LIMIT_RULES.longSetReps && next.reps > set.reps ? LIMIT_RULES.longSetRest : null, key = ['restSeconds', 'rest'].find(name => set[name] > LIMIT_RULES.longSetRest);
      return { ...set, weight: max, ...(next ? { reps: next.reps, ...(set.rirTarget === undefined ? {} : { rirTarget: next.rir }) } : {}), ...(rest && key ? { [key]: rest } : {}), ...((set.mode ?? 1) !== 1 ? { mode: 1 } : {}) };
    });
    return { ...row, sets };
  };
  const heaviest = row => Math.max(0, ...row.sets.filter(set => set.dropSet !== true).map(set => set.weight ?? 0));
  const own = row => row?.loadType === 'customize-manual' && Array.isArray(row.sets), first = exercises.map(row => { if (knownRm(row) && Array.isArray(row.sets) && !isRamp(row)) { const fitted = fitSmartRow(row, { limits, one: unilateralOf(row.id) === true, goal, keepModes, keepReps }); if (!fitted) return row; if (fitted.factor < 1) factors.set(row.actionLibraryId ?? row.id, Math.min(factors.get(row.actionLibraryId ?? row.id) ?? 1, fitted.factor)); return fitted.row; } if (!own(row) || isRamp(row)) return row; const next = main(row), before = heaviest(row), after = heaviest(next); if (after < before) factors.set(row.actionLibraryId ?? row.id, Math.min(factors.get(row.actionLibraryId ?? row.id) ?? 1, after / before)); return next; });
  const out = first.map(row => {
    if (isRamp(row) && knownRm(row) && Array.isArray(row.sets)) { // a Smart RM warm-up set: lighter than the work, reps stay
      const max = maxOf(limits, unilateralOf(row.id) === true), rm = knownRm(row), preset = presetOfRow(row, goal), at = set => { try { return effectivePercent1RM(set, preset)?.percent1RM ?? null; } catch { return null; } }, top = max * LIMIT_RULES.near, heavy = set => roundPercentLoadKg(rm * at(set) / 100).kg > max;
      if (!row.sets.some(heavy)) return row; const level = allowedPercents(preset.toLowerCase()).filter(p => rm * p / 100 <= top).at(-1);
      if (level !== undefined) return { ...row, sets: row.sets.map(set => heavy(set) ? { ...set, percent1RM: level, percentReason: `limit maszyny ${max} kg` } : set) };
      const { percentLoad: _l, smartRmPresetName: _n, smartRmPresetId: _i, trainingGoal: _g, ...rest } = row; return { ...rest, loadType: 'customize-manual', staticLoadRequested: true, sets: row.sets.map(({ percent1RM: _p, percentReason: _r, ...set }) => ({ ...set, mode: 1, weight: Math.floor(max * 0.6), weightUnit: 'kg' })) };
    }
    if (!own(row) || !isRamp(row)) return row;
    const one = unilateralOf(row.id) === true, factor = factors.get(row.actionLibraryId ?? row.id) ?? 1;
    return { ...row, sets: row.sets.map(set => { if (!(set?.weight > 0)) return set; const unit = set.weightUnit === 'lb' ? 'lb' : 'kg', cap = maxOf(limits, one, unit) * LIMIT_RULES.near, wanted = set.weight * factor; const next = factor === 1 && set.weight <= cap / LIMIT_RULES.near ? set : { ...set, weight: down(set.weight, unit, Math.min(wanted, cap)) }; return plain(next, next.weight, cap / LIMIT_RULES.near); }) };
  });
  const smartText = row => set => { const rm = knownRm(row); if (!rm) return 'bez kg'; let p = null; try { p = effectivePercent1RM(set, presetOfRow(row, goal))?.percent1RM; } catch { /* reps outside the preset: named without a load */ } return Number.isFinite(p) ? `${p}% 1RM (ok. ${roundPercentLoadKg(rm * p / 100).kg} kg)` : 'Smart RM'; };
  exercises.forEach((row, i) => { if (JSON.stringify(row) !== JSON.stringify(out[i])) changes.push({ exercise: row.title ?? String(row.id), section: row.section ?? 'main', was: text(row.sets, smartText(row)), now: text(out[i].sets, smartText(out[i])) }); });
  return changes.length ? { exercises: out, changes } : { exercises, changes };
}
/** A saved plan put on a date, or edited in something other than its loads and doses: the loads on the account stay as they are. */
const keepsLoads = (args, saved) => args.allowed_changes === undefined ? saved === true && args.program_code === undefined : (saved || args.program_code !== undefined) && !args.allowed_changes.some(name => ['load', 'dose', 'exercise_selection', 'resistance_mode'].includes(name));
/** One sentence (and the question about the model) for such a plan above the accepted limit. */
export function savedLoadNotice(args, { goal, saved = false, unilateralOf = () => false, limits = currentMachine() ?? machineLimitsOf(null) } = {}) {
  if (!Array.isArray(args?.exercises) || !keepsLoads(args, saved)) return {};
  const { changes } = fitPlanToMachine(args.exercises, { limits, unilateralOf, goal: args.intakeAnswers?.primaryGoal ?? goal ?? '', keepModes: true }); if (!changes.length) return {};
  const names = [...new Set(changes.map(row => row.exercise))], question = machineModelQuestion({ limits, near: names });
  return { machineLimitNotice: { note: `Ciężar w tym planie (${names.slice(0, 3).join(', ')}) jest wyższy niż przyjęty limit: ${limits.kg.total} kg łącznie, ${limits.kg.cable} kg na linkę (${limits.label}). Ta zmiana go nie rusza; powiedz o tym użytkownikowi jednym zdaniem.`, ...(question ? { question: { ...question, how: 'Odpowiedź zapisz za zgodą: gm_coach_save_training_profile, machineModel.' } } : {}) } };
}
/** „było → jest” of every changed position, for the user before consent. */
export const limitRows = changes => changes.map(row => `${row.exercise}${row.section === 'warmup' ? ' (serie wstępne)' : ''}: było ${row.was} → jest ${row.now}`);
export const LIMIT_CHANGES_NOTE = 'Ciężary ponad limit tej maszyny obniżono, a powtórzenia dobrano do tego samego zapasu. Pokaż użytkownikowi każdą pozycję „było → jest” przed zgodą na zapis; plik źródłowy zostaje bez zmian.';
/** The whole plan input: its exercises and the kg written in the warm-up list. → {args, changes} */
export function fitPlanArgs(args, { goal, saved = false, ...options } = {}) {
  if (!Array.isArray(args?.exercises)) return { args, changes: [] };
  // a plan already on the account keeps its modes unless the edit is about them: another change would leave the approved scope
  const keep = keepsLoads(args, saved); keepSavedLoads(keep); if (keep) return { args, changes: [] };
  const keepModes = (saved || args.program_code !== undefined) && !(args.allowed_changes ?? []).includes('resistance_mode');
  const { exercises, changes } = fitPlanToMachine(args.exercises, { ...options, goal: args.intakeAnswers?.primaryGoal ?? goal ?? '', keepModes, keepReps: args.isDeload === true || isLighterName(args.name) }); if (!changes.length) return { args, changes };
  const ramps = new Map(exercises.filter((row, i) => row !== args.exercises[i] && row.section === 'warmup' && row.sets.every(set => set.weight > 0)).map(row => [row.entryId ?? row.id, row]));
  const items = args.warmup?.items?.map(item => { const row = ramps.get(item?.executionRef); return row && /\d\s*(?:kg|lb)\b/i.test(String(item.dosage ?? '')) ? { ...item, dosage: `${row.sets.map(set => set.reps).join('/')} powt. × ${row.sets.map(set => set.weight).join('/')} ${row.sets[0].weightUnit ?? 'kg'}` } : item; });
  return { args: { ...args, exercises, ...(items ? { warmup: { ...args.warmup, items } } : {}) }, changes };
}
/** Loads named by a read-only suggestion (suggestedLoad + its unit), capped with one sentence. */
export function capSuggestedLoads(value, unilateralOf = () => false, limits = currentMachine()) {
  const walk = (item, id) => {
    if (Array.isArray(item)) return item.map(row => walk(row, id));
    if (!isObj(item)) return item;
    const own = item.exerciseId ?? item.exercise_id ?? id, unit = item.unit ?? item.displayUnit ?? item.loadUnit, out = Object.fromEntries(Object.entries(item).map(([key, row]) => [key, walk(row, own)]));
    if (item.suggestedLoad > 0 && ['kg', 'lb'].includes(unit)) { const max = maxOf(limits, unilateralOf(own), unit); if (item.suggestedLoad > max) { out.suggestedLoad = max; out.machineLimit = { max, unit, requested: item.suggestedLoad, note: `Maszyna daje najwyżej ${max} ${unit}. Zostań przy tym ciężarze i rób więcej powtórzeń z tym samym zapasem.` }; } }
    return out;
  };
  return walk(value, null);
}

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const splitId = id => { const at = id.lastIndexOf('.'); return [id.slice(0, at), id.slice(at + 1)]; };
const PRESET_REPS = { 'Gain Muscle': [8, 12], Stamina: [13, 20], Strength: [2, 8] };
const presetForReps = (reps, now) => { const fits = name => reps >= PRESET_REPS[name][0] && reps <= PRESET_REPS[name][1]; return fits(now) ? now : reps > 12 ? 'Stamina' : fits('Gain Muscle') ? 'Gain Muscle' : 'Strength'; };
const epleyFailure = (oneRm, kg) => Math.max(1, Math.round(30 * (oneRm / kg - 1)));

/**
 * The last step of every compiled plan: no shown or sent load above the machine. Pure: without a load over the limit the same args come back.
 * oneRepMaxOf(exercise) → kg | null; unilateralOf(exercise) → boolean (then the load counts per cable).
 * Over the limit: the highest load that fits, repetitions raised to the same reserve (reps-RIR-%1RM table; Epley for kg), long sets with at
 * most 120 s of rest; a block that would then equal the one before gets a shorter rest, later one set. Eccentric/chains whose extra may not
 * fit become standard. → {args, rows: [text], near: [title], changed}
 */
export function limitMachineLoads(args, { limits, oneRepMaxOf = () => null, unilateralOf = () => false, goal = '' }) {
  const same = { args, rows: [], near: [], changed: false };
  let sessions; try { sessions = expandCycleTemplatesCollect(args).args?.sessions ?? []; } catch { return same; }
  const order = new Map((args.blocks ?? []).map((block, index) => [block?.blockId, Math.min(...(block?.weeks ?? [index]))])), plans = new Map();
  for (const { sessionId, plan } of sessions) { const [t, b] = splitId(sessionId); plans.set(t, [...(plans.get(t) ?? []), { b, plan }]); }
  for (const list of plans.values()) list.sort((x, y) => order.get(x.b) - order.get(y.b));
  const rows = new Map(), near = new Set(), edits = [], convert = [], ramps = [];
  for (const template of args.sessionTemplates ?? []) for (const exercise of template?.plan?.exercises ?? []) {
    if (!['smart-rm', 'customize-manual'].includes(exercise.loadType)) continue;
    const seen = (plans.get(template.templateId) ?? []).map(({ b, plan }) => ({ b, exercise: plan.exercises.find(row => row.entryId === exercise.entryId) })).filter(row => row.exercise?.sets?.length);
    const smart = exercise.loadType === 'smart-rm', oneRm = oneRepMaxOf(exercise), one = unilateralOf(exercise) === true;
    if (!seen.length || (smart && !(oneRm > 0))) continue;
    const presetOf = row => row.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle', unitOf = set => set.weightUnit === 'lb' ? 'lb' : 'kg';
    const percentOf = (row, set) => effectivePercent1RM(set, presetOf(row))?.percent1RM;
    const kgOf = (row, set) => smart ? set.unit === 'reps' && Number.isFinite(percentOf(row, set)) ? roundPercentLoadKg(oneRm * percentOf(row, set) / 100).kg : 0 : set.weight ?? 0;
    const maxFor = set => maxOf(limits, one, smart ? 'kg' : unitOf(set)), modeOver = (row, set) => (set.mode ?? 1) !== 1 && kgOf(row, set) * LIMIT_RULES.modeReserve > maxFor(set);
    const over = row => row.exercise.sets.some(set => kgOf(row.exercise, set) > maxFor(set)), peak = Math.max(...seen.flatMap(row => row.exercise.sets.map(set => kgOf(row.exercise, set) / maxFor(set))));
    if (peak >= LIMIT_RULES.near) near.add(exercise.title);
    if (!seen.some(over)) { // only the extra of a mode may not fit
      for (const { b, exercise: row } of seen) { const setIndexes = row.sets.flatMap((set, i) => modeOver(row, set) ? [i + 1] : []); if (!setIndexes.length) continue; edits.push({ b, change: { templateId: template.templateId, exercise: exercise.entryId, setIndexes, resistanceMode: 1 } }); rows.set(exercise.title + '|mode', `${exercise.title}: tryb standardowy, bo ciężar z dodatkiem trybu ekscentrycznego/łańcuchów mógłby przekroczyć ${maxFor(row.sets[0])} kg`); }
      continue;
    }
    const unit = smart ? 'kg' : unitOf(exercise.sets[0]), max = maxOf(limits, one, unit), wanted = Math.max(...seen.flatMap(row => row.exercise.sets.map(set => kgOf(row.exercise, set))));
    if ((exercise.section ?? 'main') !== 'main') { ramps.push({ template, exercise, max, unit }); continue; }
    const cap = smart ? allowedPercents('gain muscle').filter(p => roundPercentLoadKg(oneRm * p / 100).kg <= max).at(-1) ?? null : null, toKg = !smart || cap === null;
    if (smart && toKg) convert.push({ template, exercise, max });
    ramps.push({ template, ofMain: exercise, factor: max / wanted, max });
    let previous = null, text = null;
    for (const row of seen) {
      const drops = row.exercise.sets.filter(set => set.dropSet === true), work = row.exercise.sets.filter(set => set.dropSet !== true), deload = /deload/i.test(row.b) || (Number.isSafeInteger(args.deload?.week) && (args.blocks ?? []).some(block => block?.blockId === row.b && block.weeks?.length === 1 && block.weeks[0] === args.deload.week));
      const plainMode = set => modeOver(row.exercise, set) ? 1 : set.mode ?? 1;
      if (!over(row) && !toKg) { const setIndexes = row.exercise.sets.flatMap((set, at) => modeOver(row.exercise, set) ? [at + 1] : []); if (setIndexes.length) edits.push({ b: row.b, change: { templateId: template.templateId, exercise: exercise.entryId, setIndexes, resistanceMode: 1 } }); previous = { reps: work[0].reps, rir: work[0].rirTarget, sets: work.length, rest: work[0].restSeconds, load: percentOf(row.exercise, work[0]) }; continue; }
      const failure = (set, load) => toKg ? epleyFailure(smart ? oneRm : Math.min(oneRm > 0 && unitOf(set) === 'kg' ? oneRm : Infinity, set.weight * (1 + (set.reps + (set.rirTarget ?? 0)) / 30)), load) : repsToFailureAt(load), top = toKg ? LIMIT_RULES.maxRepsKg : LIMIT_RULES.maxReps;
      const states = work.map(set => {
        const own = kgOf(row.exercise, set), fits = own <= max && !(smart && toKg), load = fits ? (toKg ? own : percentOf(row.exercise, set)) : toKg ? max : cap;
        const reps = fits || deload ? set.reps : Math.min(top, Math.max(set.reps, failure(set, load) - (set.rirTarget ?? 2)));
        // at the top of the reps the reserve is larger than planned: said as it is (up to 5)
        const left = fits || deload || reps < top ? null : failure(set, load) - reps;
        return { reps, load, mode: fits ? plainMode(set) : 1, rir: left > (set.rirTarget ?? 0) ? Math.min(5, left) : set.rirTarget, rest: !deload && reps >= LIMIT_RULES.longSetReps && reps > set.reps ? Math.min(set.restSeconds, LIMIT_RULES.longSetRest) : set.restSeconds };
      });
      const first = states[0]; let extra = 0;
      // the same dose as in the block before: first a shorter rest, then one more set
      if (previous && !deload && previous.load === first.load && first.reps <= previous.reps && (first.rir ?? 0) >= (previous.rir ?? 0) && states.length <= previous.sets) {
        if (Math.min(previous.rest, first.rest) - LIMIT_RULES.restStep >= LIMIT_RULES.minRest) { const rest = Math.min(previous.rest, first.rest) - LIMIT_RULES.restStep; for (const state of states) state.rest = rest; }
        else if (states.length < LIMIT_RULES.maxSets) extra = 1;
      }
      if (!deload) previous = { reps: first.reps, rir: first.rir, sets: states.length + extra, rest: first.rest, load: first.load };
      const change = { templateId: template.templateId, exercise: exercise.entryId }, reason = `limit maszyny ${max} ${unit}`;
      const preset = toKg ? null : presetForReps(Math.max(...states.map(state => state.reps)), presetOf(row.exercise)), range = preset && PRESET_REPS[preset];
      const within = reps => range ? Math.min(range[1], Math.max(range[0], reps)) : reps;
      // a drop set stays lighter than the work sets; when no lighter level exists it goes, and the work sets stay
      const lower = toKg ? Math.floor(max * LIMIT_RULES.dropFactor) : allowedPercents(preset.toLowerCase()).filter(p => p < Math.min(...states.map(state => state.load)) - 2).at(-1) ?? null, trailing = drops.length && row.exercise.sets.slice(-drops.length).every(set => set.dropSet === true), keepDrops = drops.length === 1 && trailing && lower !== null;
      if (preset && preset !== presetOf(row.exercise)) edits.push({ b: row.b, change: { ...change, preset } });
      if (drops.length && !keepDrops) edits.push({ b: row.b, change: trailing ? { ...change, sets: work.length } : { ...change, technique: 'none' } });
      if (extra) edits.push({ b: row.b, change: { ...change, sets: states.length + 1 + (keepDrops ? 1 : 0) } });
      const list = [...states, ...(extra ? [states.at(-1)] : [])], loadOf = load => toKg ? { weight: load, weightUnit: unit } : { percent1RM: load, percentReason: reason };
      const groups = new Map(); list.forEach((state, i) => { const next = { ...change, reps: within(state.reps), ...loadOf(state.load), ...(Number.isSafeInteger(state.rir) ? { rir: state.rir } : {}), ...(keepDrops && i === list.length - 1 ? {} : { restSec: state.rest }), resistanceMode: state.mode }, key = JSON.stringify(next); groups.set(key, { next, at: [...(groups.get(key)?.at ?? []), i + 1] }); });
      const whole = groups.size === 1 && !keepDrops; for (const { next, at } of groups.values()) edits.push({ b: row.b, change: whole ? next : { ...next, setIndexes: at } });
      if (keepDrops) edits.push({ b: row.b, change: { ...change, setIndexes: [list.length + 1], reps: within(drops[0].reps), ...loadOf(Math.min(lower, toKg ? lower : percentOf(row.exercise, drops[0]))), resistanceMode: (toKg ? lower : roundPercentLoadKg(oneRm * lower / 100).kg) * LIMIT_RULES.modeReserve > max ? 1 : drops[0].mode ?? 1 } });
      text ??= `${exercise.title}: potrzeba ok. ${Math.round(wanted)} ${unit}, maszyna daje ${max} ${unit}${one ? ' na stronę' : ''}; dlatego ${list.length}×${within(first.reps)} przy ok. ${toKg ? first.load : roundPercentLoadKg(oneRm * first.load / 100).kg} ${unit}${Number.isSafeInteger(first.rir) ? ' (RIR ' + first.rir + ')' : ''}, a progres idzie powtórzeniami, przerwą i seriami` + (first.reps >= top ? '. To nadal lekko: opuszczaj 3–4 s albo wybierz wersję jednostronną lub trudniejszą' : '');
    }
    if (text && !rows.has(exercise.title)) rows.set(exercise.title, text);
  }
  if (!edits.length && !convert.length && !ramps.length) return { ...same, near: [...near] };
  const out = { ...args, sessionTemplates: structuredClone(args.sessionTemplates), blocks: (args.blocks ?? []).map(block => ({ ...block, changes: (block.changes ?? []).slice() })) };
  const entry = (template, id) => out.sessionTemplates.find(row => row.templateId === template.templateId).plan.exercises.find(row => row.entryId === id);
  for (const { template, exercise, max } of convert) {
    const row = entry(template, exercise.entryId); row.loadType = 'customize-manual'; row.staticLoadRequested = true; delete row.smartRmPresetName; delete row.trainingGoal; delete row.smartRmPresetId;
    row.sets = row.sets.map(({ percent1RM: _p, percentReason: _r, ...set }) => ({ ...set, weight: set.dropSet === true ? Math.floor(max * LIMIT_RULES.dropFactor) : max, weightUnit: 'kg' }));
    for (const block of out.blocks) block.changes = block.changes.flatMap(change => {
      if (change.percent1RM === undefined && change.preset === undefined || (change.templateId !== undefined && change.templateId !== template.templateId) || (change.exercise !== undefined && change.exercise !== exercise.entryId)) return [change];
      const { percent1RM: _p, percentReason: _r, preset: _s, ...rest } = change, own = Object.keys(rest).some(key => !['templateId', 'exercise', 'setIndexes'].includes(key)) ? [{ ...rest, templateId: template.templateId, exercise: exercise.entryId }] : [];
      if (change.exercise === exercise.entryId) return own;
      // a change for all exercises stays for the others
      return [...out.sessionTemplates.filter(t => change.templateId === undefined || t.templateId === change.templateId).flatMap(t => t.plan.exercises.filter(e => !(t.templateId === template.templateId && e.entryId === exercise.entryId)).map(e => ({ ...change, templateId: t.templateId, exercise: e.entryId }))), ...own];
    });
  }
  for (const { b, change } of edits) out.blocks.find(block => block.blockId === b).changes.push(change);
  // warm-up sets follow the new work load of their exercise, and never pass the limit themselves
  const scaled = new Set();
  for (const ramp of ramps) {
    const list = ramp.ofMain ? out.sessionTemplates.find(row => row.templateId === ramp.template.templateId).plan.exercises.filter(row => (row.section ?? 'main') === 'warmup' && row.actionLibraryId === ramp.ofMain.actionLibraryId && row.sets.some(set => set.weight > 0)) : [entry(ramp.template, ramp.exercise.entryId)];
    for (const row of list) {
      const key = ramp.template.templateId + '|' + row.entryId; if (scaled.has(key)) continue; scaled.add(key);
      const heaviest = Math.max(...row.sets.map(set => set.weight ?? 0)), factor = ramp.ofMain ? ramp.factor : ramp.max / heaviest;
      const fit = weight => { const value = Math.min(weight * factor, ramp.max * LIMIT_RULES.near); return Math.max(3.5, value <= 10 ? Math.floor(value * 2) / 2 : Math.floor(value)); };
      for (const set of row.sets) if (set.weight > 0) { set.weight = fit(set.weight); if (isSpecial(set) && set.weight * LIMIT_RULES.modeReserve > ramp.max) set.mode = 1; }
      for (const block of out.blocks) block.changes = block.changes.map(change => change.exercise === row.entryId && (change.templateId ?? ramp.template.templateId) === ramp.template.templateId && change.weight > 0 ? { ...change, weight: fit(change.weight) } : change);
      const plan = out.sessionTemplates.find(item => item.templateId === ramp.template.templateId).plan, item = plan.warmup?.items?.find(note => note.executionRef === row.entryId);
      if (item?.dosage && row.sets.every(set => set.weight > 0)) item.dosage = `${row.sets.map(set => set.reps).join('/')} powt. × ${row.sets.map(set => set.weight).join('/')} ${row.sets[0].weightUnit ?? 'kg'}`;
    }
  }
  return { args: out, rows: [...rows.values()], near: [...near], changed: true };
}

const MODEL_CHOICES = [['Gym Monster (1. generacja)', 'Gym Monster 1'], ['Gym Monster 2', 'Gym Monster 2'], ['Gym Monster 2S', 'Gym Monster 2S'], ['Gym Monster 3', 'Gym Monster 3'], ['Gym Monster 3S', 'Gym Monster 3S'], ['Ultra', 'Ultra'], ['Gym Pal lub Gym Nano', 'Gym Pal']];
/** One click for the model, only when a load comes near the limit and the model is not known. */
export function machineModelQuestion({ limits, near, cycleDraftRef = null }) {
  if (limits.known || !near.length) return null;
  return { question: 'Który model Speediance masz? Od tego zależy najwyższy ciężar (do 100 albo 120 kg).', why: 'Blisko limitu: ' + near.slice(0, 3).join(', ') + '. Na razie przyjęto 100 kg łącznie i 50 kg na linkę.',
    options: [...MODEL_CHOICES.map(([label, machineModel]) => ({ label, ...(cycleDraftRef ? { call: { tool: 'gm_coach_build_cycle', arguments: { cycleDraftRef, patch: { intakeAnswers: { machineModel } } } } } : { machineModel }) })), { label: 'Nie wiem (zostaw 100 kg)' }] };
}
