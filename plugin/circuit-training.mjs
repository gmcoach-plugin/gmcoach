// 745: circuits ("obwody"): 3-6 stations with and without load, done one after another, with NO change of attachment, cable height
// or bench inside the circuit. The plan stores a circuit as an ordinary superset block (interleaved single sets), so writing, reading,
// moving, exporting and the consent/science gates stay exactly as they are. Speediance has no field "circuit" (see the skill).
// Research used (checked by search): PMID 33924785 (meta-analysis of 45 studies), PMID 18438256 (heavy circuit, 35 s between sets, same
// repetitions as with 3 min of rest for the same muscle), PMID 18076244 and PMID 24045632 (repetitions fall with 1 min of rest, 2 min is
// about the minimum that keeps them), DOI 10.1519/JSC.0b013e3182023a51. Everything marked COACH below is a coaching decision, not a result.
import { exerciseTraits } from './exercise-rotation.mjs';
import { catalogUnit } from './catalog-units.mjs';
import { allowedPercents } from './program-payload.mjs';
import { repsToFailureAt } from './training-cycle-prescription.mjs';
import { equipmentOf } from './equipment-order.mjs';
import { supersetRests } from './superset-serialization.mjs';
import { supersetsForbidden } from './superset-pairing.mjs';
import { healthConditions } from './health-conditions.mjs';
import { hasOpenDescription, openSymptom, splitMovementConfirmations } from './injury-safety.mjs';
import { clausesOf, readParts } from './warning-symptoms.mjs';

export const MAX_STATIONS = 6, MIN_STATIONS = 3, CIRCUIT_KEY = 'circuit-';
const MAX_BLOCKS = 3, BENCHES = new Set([1, 9]), MAX_LOAD_STEP = 5, FULL_SESSION_SETS = 10;
const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const int = value => Number.isSafeInteger(value);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// ---------- goal ----------
/** COACH: %1RM and repetitions per goal (the %1RM range follows the studies above; the machine starts at 50%). reps = [start, top] of double progression. */
export const CIRCUIT_GOALS = Object.freeze({
  conditioning: { label: 'kondycja', percent: [50, 60], reps: [13, 15], repsMin: 12, rir: 3, sec: [30, 45], bodyReps: [12, 16], rounds: 3, transition: 10, recovery: 75, restMin: 45, stations: [4, 6], levers: ['volume', 'rounds', 'rest', 'load'] },
  fat_loss: { label: 'redukcja', percent: [55, 70], reps: [10, 12], repsMin: 10, rir: 2, sec: [30, 45], bodyReps: [10, 15], rounds: 3, transition: 10, recovery: 60, restMin: 45, stations: [4, 5], levers: ['volume', 'load', 'rest', 'rounds'] },
  hypertrophy: { label: 'hipertrofia, finisz', percent: [60, 70], reps: [10, 12], repsMin: 9, rir: 2, sec: [30, 40], bodyReps: [10, 15], rounds: 3, transition: 15, recovery: 75, restMin: 60, stations: [3, 3], levers: ['volume', 'load', 'rest'] },
  strength: { label: 'siła, akcesoria', percent: [60, 75], reps: [8, 10], repsMin: 8, rir: 2, sec: [20, 30], bodyReps: [8, 12], rounds: 3, transition: 15, recovery: 90, restMin: 75, stations: [3, 3], levers: ['volume', 'load', 'rest'] }
});
/** Goal text → { key, protectMain, timeLimited }; protectMain = only accessories may enter, the main lifts keep their own sets. */
export function circuitGoal(goal, { maxSessionMinutes } = {}) {
  const text = String(goal ?? '').toLowerCase();
  const fat = /reduk|odchudz|spal\w* tk|tłuszcz|tluszcz|fat[- ]?loss|weight[- ]?loss|schud|cutting/.test(text), endurance = /wytrzyma|endurance|kondycj|stamina|wydoln|conditioning/.test(text);
  const strength = /sił|\bsil[aey]\b|strength|1rm|power/.test(text.replace(/wytrzyma\S* sił\S*/g, '')), hyper = /hipertrof|hypertroph|mas[aęy] (mię|mie)|\bmas[aęy]\b|muscle|rozbud|sylwet/.test(text);
  const timeLimited = (int(maxSessionMinutes) && maxSessionMinutes <= 35) || /mało czasu|malo czasu|krótkie tren|krotkie tren|short on time|little time/.test(text);
  const key = strength && !fat && !endurance && !hyper ? 'strength' : hyper || strength || /mieszan|mixed|ogóln|general/.test(text) ? 'hypertrophy' : fat ? 'fat_loss' : endurance ? 'conditioning' : timeLimited ? 'fat_loss' : null;
  return { key, protectMain: key === 'hypertrophy' || key === 'strength', timeLimited, wanted: key === 'conditioning' || key === 'fat_loss' || timeLimited };
}

// ---------- what the user said ----------
const said = (texts, words) => texts.some(text => clausesOf(text).some(clause => readParts(clause).some(part => words.test(part.text))));
const textsOf = value => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(textsOf) : isObj(value) ? Object.values(value).flatMap(textsOf) : [];
export function circuitOptOut(input, profileData) {
  if (input?.circuits === 'off') return 'circuits:off';
  return textsOf([profileData, input?.intakeAnswers]).some(text => /(^|[^a-ząćęłńóśźż])(bez|żadnych|zadnych|nie chc\S+|nie lubi\S*|nie rób|unika\S*|no|without|avoid|hate)\s+(\S+\s+){0,2}(obwod|obwód|circuit)/i.test(text)) ? 'preferencja użytkownika' : null;
}
/** Facts that make a circuit gentler or stop it. */
export function circuitSafety(input, profileData) {
  const fields = ['injuryLimitations', 'additionalTrainingContext', 'recoveryContext', 'exerciseRestrictions', 'healthNotes', 'medicalConditions'];
  const from = list => [profileData, input?.intakeAnswers].filter(isObj).flatMap(source => list.flatMap(field => textsOf(source[field]))).map(text => splitMovementConfirmations(text).text).filter(Boolean);
  const texts = from(fields), conditions = texts.flatMap(text => healthConditions(text)), stated = from(['injuryLimitations', 'healthNotes', 'medicalConditions']);
  const levels = [profileData?.experienceLevel, input?.intakeAnswers?.experienceLevel].map(value => String(value ?? '').toLowerCase());
  // unread: a description of health the server does not understand never gets the full dose, even after "no pain"
  return { specialist: [profileData, input?.intakeAnswers].filter(isObj).some(source => openSymptom(source.injuryLimitations)?.watch === undefined && openSymptom(source.injuryLimitations) !== null), condition: conditions.some(row => row.level === 'clearance'), unread: conditions.length > 0 || stated.some(hasOpenDescription),
    pain: said(texts, /\b(?:bol\w*|pain\w*|kontuzj\w*|uraz\w*|injur\w*)\b/), knee: said(texts, /\b(?:kolan\w*|knees?)\b/), beginner: levels.some(level => /począt|poczat|beginner|novice/.test(level)) };
}

// ---------- exercise → station ----------
const PART = { chest_press: 'chest', narrow_press: 'triceps', chest_fly: 'chest', push_up: 'chest', shoulder_press: 'shoulders', lateral_raise: 'shoulders', upright_row: 'shoulders', front_raise: 'shoulders', rear_fly: 'shoulders', face_pull: 'shoulders', rear_row: 'shoulders',
  vertical_pull: 'back', horizontal_pull: 'back', high_row: 'back', straight_arm_pull: 'back', shrug: 'back', squat: 'quads', squat_special: 'quads', lunge: 'quads', leg_extension: 'quads', hinge: 'posterior', deadlift: 'posterior', pull_through: 'posterior', hip_thrust: 'posterior', hip_extension: 'posterior', hip_abduction: 'posterior', leg_curl: 'posterior', hip_adduction: 'adductors', calf_raise: 'calves',
  elbow_flexion: 'biceps', wrist_curl: 'forearms', wrist_extension: 'forearms', anti_rotation: 'core', side_plank: 'core', side_plank_dynamic: 'core', oblique_rotation: 'core', oblique_flexion: 'core', climber: 'core', plank: 'core', plank_dynamic: 'core', leg_raise: 'core', sit_up: 'core', crunch: 'core' };
const SHARED = { chest_press: ['triceps', 'shoulders'], narrow_press: ['chest', 'shoulders'], push_up: ['triceps', 'shoulders', 'core'], shoulder_press: ['triceps'], upright_row: ['back'], rear_fly: ['back'], face_pull: ['back'], rear_row: ['back', 'biceps'], vertical_pull: ['biceps', 'forearms'], horizontal_pull: ['biceps', 'forearms'], high_row: ['biceps', 'shoulders'], straight_arm_pull: ['triceps'], shrug: ['forearms'],
  squat: ['posterior'], squat_special: ['posterior'], lunge: ['posterior'], hinge: ['back', 'forearms'], deadlift: ['quads', 'back', 'forearms'], climber: ['shoulders'], plank: ['shoulders'], plank_dynamic: ['shoulders'] };
const MUSCLE_PART = { pecs: 'chest', chest: 'chest', lats: 'back', back: 'back', traps: 'back', spine: 'back', quads: 'quads', glutes: 'posterior', hamstrings: 'posterior', abs: 'core', core: 'core', calves: 'calves', biceps: 'biceps', triceps: 'triceps', forearms: 'forearms', 'front delts': 'shoulders', 'side delts': 'shoulders', 'rear delts': 'shoulders', shoulders: 'shoulders', adductors: 'adductors' };
export const PART_PL = { chest: 'klatka', back: 'plecy', shoulders: 'barki', quads: 'przód uda', posterior: 'pośladki i tył uda', adductors: 'przywodziciele', calves: 'łydki', biceps: 'biceps', triceps: 'triceps', forearms: 'przedramiona', core: 'brzuch' };
const SIDE = { chest: 'push', shoulders: 'push', triceps: 'push', back: 'pull', biceps: 'pull', forearms: 'pull', quads: 'lower', posterior: 'lower', adductors: 'lower', calves: 'lower', core: 'core' };
const ACCESSORY = new Set(['chest_fly', 'lateral_raise', 'upright_row', 'front_raise', 'rear_fly', 'face_pull', 'rear_row', 'straight_arm_pull', 'shrug', 'leg_extension', 'hip_extension', 'hip_abduction', 'hip_adduction', 'leg_curl', 'calf_raise', 'elbow_flexion', 'wrist_curl', 'wrist_extension', 'anti_rotation', 'side_plank', 'side_plank_dynamic', 'oblique_rotation', 'oblique_flexion', 'climber', 'plank', 'plank_dynamic', 'leg_raise', 'sit_up', 'crunch', 'triceps_overhead', 'triceps_pushdown', 'triceps_kickback', 'triceps_lying', 'triceps_dip', 'triceps_extension']);
const TIRING = new Set(['squat', 'squat_special', 'lunge', 'hinge', 'deadlift', 'push_up', 'climber']), SKILLED = new Set(['hinge', 'deadlift', 'shoulder_press']);

/** Catalog row → what a circuit needs to know. part/setup null = unknown (never guessed). */
export function stationFacts(row) {
  const traits = exerciseTraits(row, 'main'), family = traits.family, cable = isObj(row?.cableSetup) ? row.cableSetup : null;
  const part = PART[family] ?? (/^triceps_/.test(family ?? '') ? 'triceps' : null) ?? MUSCLE_PART[String(row?.muscleGroup ?? '').toLowerCase()] ?? null;
  const accessories = typeof cable?.accessories === 'string' ? cable.accessories : Array.isArray(row?.requiredAccessoryIds) ? row.requiredAccessoryIds.join(',') : null;
  const ids = String(accessories ?? '').split(',').map(id => id.trim()).filter(Boolean).sort((a, b) => a - b), angle = typeof cable?.foldingStoolAngle === 'string' ? cable.foldingStoolAngle : null;
  const kind = String(row?.kind ?? '').toLowerCase(), bench = ids.some(id => BENCHES.has(Number(id))) || Boolean(angle);
  const mat = cable?.isUseDevice === 0 && ['bodyweight', 'recovery', 'mat'].includes(kind);
  let setup = null, why = null;
  if (!cable || ![0, 1].includes(cable.isUseDevice) || accessories === null) why = 'nieznane ustawienie sprzętu w katalogu';
  else if (cable.isUseDevice === 0 && !mat) why = 'inne urządzenie niż wyciągi i mata';
  else if (mat && (ids.length || angle)) why = 'ćwiczenie bez ciężaru wymaga dodatkowego sprzętu';
  else if (mat) setup = 'mat';
  else if (equipmentOf({ ...cable, accessories }).position === null) why = 'nieznana wysokość wyciągów';
  else if (bench && angle === null) why = 'nieznany kąt ławki';
  else setup = [equipmentOf({ ...cable, accessories }).position, ids.join('+'), angle ?? ''].join('|');
  return { row, title: row?.groupTitle ?? row?.title ?? '', family, part, shared: SHARED[family] ?? [], mat, setup, why, bench, position: cable?.outPositionShow ?? null, unit: catalogUnit(row), unilateral: traits.unilateral ?? traits.oneSideName === true, plyo: traits.plyo === true,
    accessory: ACCESSORY.has(family), tiring: TIRING.has(family) || traits.plyo === true, skilled: SKILLED.has(family) || (/single[- ]leg|balance/i.test(traits.title) && traits.position !== 'lying') };
}
export const sharesMuscle = (a, b) => shares(a, b);
const shares = (a, b) => a.part === b.part || a.shared.includes(b.part) || b.shared.includes(a.part);

// ---------- order ----------
/** Best order of 2-6 stations: never the same muscle group twice in a row; null when that is impossible. Deterministic. */
export function orderStations(stations) {
  let best = null, bestScore = Infinity;
  const cost = (a, b, wrap) => (a.part === b.part ? (wrap ? 3 : Infinity) : 0) + (wrap ? 0 : (shares(a, b) ? 4 : 0) + (SIDE[a.part] === SIDE[b.part] ? 2 : 0) + (a.tiring && b.skilled ? 5 : 0) + (a.mat === b.mat ? 1 : 0));
  const walk = (path, left, score) => {
    if (score >= bestScore) return;
    if (!left.length) { const total = score + (path.length > 2 ? cost(path.at(-1), path[0], true) : 0); if (total < bestScore) { best = path; bestScore = total; } return; }
    left.forEach((next, i) => walk([...path, next], left.filter((_, k) => k !== i), score + (path.length ? cost(path.at(-1), next, false) : 0) + i * 0.01));
  };
  walk([], stations, 0);
  return best;
}
/** Up to max stations: other muscle groups first, loaded and unloaded in turn. */
function pickStations(list, max) {
  const left = [...list], out = [], count = new Map();
  while (left.length && out.length < max) {
    const score = s => (count.get(s.part) ?? 0) * 10 + (out.length && out.at(-1).mat === s.mat ? 1 : 0);
    let at = 0; left.forEach((s, i) => { if (score(s) < score(left[at])) at = i; });
    const [next] = left.splice(at, 1); out.push(next); count.set(next.part, (count.get(next.part) ?? 0) + 1);
  }
  return out;
}

// ---------- dose: Smart RM %, repetitions, reserve ----------
const presetFor = reps => reps >= 13 ? 'Stamina' : reps >= 8 ? 'Gain Muscle' : 'Strength';
const levelsFor = reps => { try { return allowedPercents(presetFor(reps).toLowerCase()); } catch { return []; } };
const workSeconds = dose => (int(dose.sec) ? dose.sec : (dose.reps ?? 12) * 2.7) * (dose.sides ?? 1) + 10;
/** Real rest of the muscle of station i: the other stations + the short rests + the rest after the round; less when another station uses the same muscle. */
export function localRest(stations, doses, i, { transition, recovery }) {
  const n = stations.length, gapAfter = k => k === n - 1 ? recovery : transition;
  let rest = gapAfter(i), nearest = null;
  for (let step = 1; step < n; step++) { const k = (i + step) % n; rest += workSeconds(doses[k]) + gapAfter(k); }
  let gap = gapAfter((i - 1 + n) % n);
  for (let step = 1; step < n; step++) { const k = (i - step + n) % n; if (shares(stations[i], stations[k])) { nearest = gap; break; } gap += workSeconds(doses[k]) + gapAfter((k - 1 + n) % n); }
  return { seconds: Math.round(rest), effective: Math.round(nearest === null ? rest : (rest + nearest) / 2), shared: nearest !== null };
}
/** COACH: repetitions lost per further round. About 2 min of real rest keeps most of them (PMID 24045632), 1 min does not (PMID 18076244). */
export const lossPerRound = seconds => seconds >= 120 ? 0.5 : seconds >= 90 ? 0.75 : seconds >= 60 ? 1 : 1.5;
/** Highest %1RM of the right preset at which the LAST round still leaves `rir` repetitions; null = none. */
export function fitPercent({ reps, rir, rounds, rest, max = 100 }) {
  const need = reps + rir + Math.ceil(lossPerRound(rest) * (rounds - 1));
  return levelsFor(reps).filter(p => p <= max && repsToFailureAt(p) >= need).at(-1) ?? null;
}
/** Reserve left in every round for a dose. */
export const roundReserve = ({ percent1RM, reps, rounds, rest }) => Array.from({ length: rounds }, (_, r) => Math.floor(repsToFailureAt(percent1RM) - reps - lossPerRound(rest) * r));

/** First dose of a loaded station. own = values the user stated ({reps, percent1RM, rir}); they win as far as the machine allows them. */
export function stationDose({ goal, gentle = false, rounds, rest, own = {} }) {
  const g = CIRCUIT_GOALS[goal] ?? CIRCUIT_GOALS.hypertrophy, notes = [];
  const rir = own.rir ?? g.rir + (gentle ? 1 : 0), fit = (reps, max = g.percent[1]) => fitPercent({ reps, rir, rounds, rest, max });
  const top = gentle ? g.percent[1] - 5 : g.percent[1], fixed = { reps: int(own.reps), percent: int(own.percent1RM) };
  if (fixed.percent) {
    const wanted = own.percent1RM, all = levelsFor(fixed.reps ? own.reps : 12);
    let percent = all.includes(wanted) ? wanted : all.filter(p => p <= wanted).at(-1) ?? all[0];
    if (percent !== wanted) notes.push(`${wanted}% nie ma w presecie ${presetFor(fixed.reps ? own.reps : 12)}: ${percent}%`);
    let reps = fixed.reps ? own.reps : clamp(repsToFailureAt(percent) - rir - Math.ceil(lossPerRound(rest) * (rounds - 1)), 2, g.reps[1]);
    if (!fixed.reps && !levelsFor(reps).includes(percent)) percent = levelsFor(reps).filter(p => p <= percent).at(-1);
    if (repsToFailureAt(percent) < reps + rir) { const lower = levelsFor(reps).filter(p => repsToFailureAt(p) >= reps + rir).at(-1); if (lower) { notes.push(`${percent}% × ${reps} z zapasem ${rir} jest niewykonalne: ${lower}%`); percent = lower; } else { reps = Math.max(2, repsToFailureAt(50) - rir); percent = 50; notes.push(`${own.reps} powt. z zapasem ${rir} nie da się nawet przy 50%: ${reps} powt.`); } }
    return { reps, low: reps, high: reps, percent1RM: percent, rir, preset: presetFor(reps), fixed, notes };
  }
  if (fixed.reps) {
    let reps = own.reps, percent = reps <= 20 ? fit(reps, 90) : null;
    while (percent === null && reps > 2) { reps = Math.min(reps, 20) - 1; percent = fit(reps, 90); }
    if (reps !== own.reps) notes.push(`${own.reps} powt. z zapasem ${rir} w ostatniej rundzie jest za dużo nawet przy 50%: ${reps} powt.`);
    // 745: within the goal unless the stated repetitions themselves ask for another load
    if (percent > g.percent[1] && reps >= g.repsMin) percent = levelsFor(reps).filter(p => p <= g.percent[1]).at(-1);
    return { reps, low: reps, high: reps, percent1RM: percent, rir, preset: presetFor(reps), fixed, notes };
  }
  // double progression: the load is right for the TOP of the range, the first block starts at the bottom of it
  let low = g.reps[0], high = g.reps[1];
  while (high > g.repsMin && (fit(high, top) ?? 0) < g.percent[0]) high--;
  low = Math.min(low, high);
  let percent = fit(high, top);
  while (percent === null && high > 5) { high--; low = Math.min(low, high); percent = fit(high, top); }
  if (percent < g.percent[0]) notes.push('krótki odpoczynek tej partii: ciężar poniżej zwykłego zakresu celu');
  return { reps: low, low, high, percent1RM: percent, rir, preset: presetFor(low), fixed, notes };
}

// ---------- progression ----------
const copyState = state => ({ ...state, doses: state.doses.map(dose => ({ ...dose })) });
const restOfStation = (stations, state, i) => localRest(stations, state.doses, i, state).effective;
const feasible = (stations, state) => state.doses.every((dose, i) => !int(dose.percent1RM) || dose.fixed?.percent || dose.fixed?.reps || (fitPercent({ reps: dose.reps, rir: dose.rir, rounds: state.rounds, rest: restOfStation(stations, state, i) }) ?? 0) >= dose.percent1RM);
/** One lever → the next state, or null when nothing can rise safely. */
function pull(lever, stations, state, plan) {
  const next = copyState(state); let changed = false;
  if (lever === 'volume') for (const dose of next.doses) {
    if (int(dose.sec) && !dose.fixed?.sec && dose.sec < plan.g.sec[1]) { dose.sec = Math.min(plan.g.sec[1], dose.sec + 5); changed = true; }
    else if (int(dose.reps) && !dose.fixed?.reps && dose.reps < dose.high) { dose.reps = dose.kind === 'body' ? Math.min(dose.high, dose.reps + 2) : dose.high; changed = true; }
  }
  if (lever === 'rounds' && plan.roundsFree && state.rounds < plan.roundsMax) { next.rounds++; for (const dose of next.doses) if (int(dose.percent1RM) && !dose.fixed.reps) dose.reps = dose.low; changed = true; }
  if (lever === 'rest' && plan.restFree && state.recovery - 15 >= plan.restMin) { next.recovery -= 15; changed = true; }
  if (lever === 'load') next.doses.forEach((dose, i) => {
    if (!int(dose.percent1RM) || dose.fixed.percent || dose.fixed.reps || dose.reps <= dose.low) return;
    const top = fitPercent({ reps: dose.low, rir: dose.rir, rounds: next.rounds, rest: restOfStation(stations, state, i), max: Math.min(plan.top, dose.percent1RM + MAX_LOAD_STEP) });
    if (top > dose.percent1RM) { dose.percent1RM = top; dose.reps = dose.low; changed = true; }
  });
  for (const dose of next.doses) if (int(dose.percent1RM)) dose.preset = presetFor(dose.reps);
  return changed && feasible(stations, next) ? { ...next, lever } : null;
}
const LEVER_PL = { start: 'start', volume: 'więcej powtórzeń lub czasu pracy', rounds: 'jedna runda więcej', rest: 'krótsza przerwa po rundzie', load: 'wyższy %1RM, powtórzenia znów od dołu zakresu', hold: 'bez zmian (utrzymanie)' };

function buildStates({ stations, goal, gentle, spec, tight, count }) {
  const g = CIRCUIT_GOALS[goal], explicit = field => int(spec?.[field]);
  let rounds = explicit('rounds') ? spec.rounds : g.rounds - (gentle ? 1 : 0) - (tight >= 2 ? 1 : 0); rounds = clamp(rounds, explicit('rounds') ? 1 : 2, 6);
  const recovery = explicit('restAfterRoundSec') ? clamp(spec.restAfterRoundSec, 1, 600) : Math.max(g.restMin, g.recovery + (gentle ? 30 : 0) - (tight >= 3 ? 15 : 0));
  const transition = explicit('restBetweenSec') ? clamp(spec.restBetweenSec, 0, 120) : tight >= 3 ? 5 : g.transition + (gentle ? 5 : 0);
  const own = station => ({ reps: station.own?.reps ?? spec?.reps, percent1RM: station.own?.percent1RM ?? spec?.percent1RM, rir: station.own?.rir ?? spec?.rir, sec: station.own?.durationSec ?? spec?.workSec });
  const state = { rounds, recovery, transition, doses: stations.map(station => {
    const given = own(station), sides = station.unilateral ? 2 : 1;
    if (station.unit === 'sec') return { kind: 'time', sec: given.sec ?? (g.sec[0] - (gentle ? 10 : 0)), fixed: { sec: int(given.sec) }, sides };
    if (station.kg) return { kind: 'kg', reps: station.kg.reps, rir: station.kg.rir, weight: station.kg.weight, high: station.kg.reps, low: station.kg.reps, fixed: { reps: true }, sides };
    if (station.mat) return { kind: 'body', reps: given.reps ?? g.bodyReps[0] - (gentle ? 2 : 0), low: g.bodyReps[0], high: given.reps ?? g.bodyReps[1], rir: given.rir ?? g.rir + (gentle ? 1 : 0), fixed: { reps: int(given.reps) }, sides };
    return { kind: 'load', reps: given.reps ?? g.reps[1], sides };
  }) };
  const notes = [];
  // the dose depends on the rest, the rest on the time of the other stations: the first pass uses the top of the range
  const first = copyState(state);
  stations.forEach((station, i) => { if (state.doses[i].kind !== 'load') return; const dose = stationDose({ goal, gentle, rounds, rest: Math.min(restOfStation(stations, first, i), restOfStation(stations, { ...first, recovery }, i)), own: own(station) }); state.doses[i] = { kind: 'load', sides: state.doses[i].sides, ...dose }; notes.push(...dose.notes.map(note => station.title + ': ' + note)); });
  // the real rest is a little shorter with fewer repetitions of the others: never above what fits it
  for (let pass = 0; pass < 3; pass++) stations.forEach((station, i) => { const dose = state.doses[i]; if (dose.kind !== 'load' || dose.fixed.percent || dose.fixed.reps) return; const max = fitPercent({ reps: dose.high, rir: dose.rir, rounds, rest: restOfStation(stations, state, i), max: dose.percent1RM }); if (max !== null) dose.percent1RM = max; else { dose.high = dose.reps = dose.low = Math.max(5, dose.low - 1); dose.preset = presetFor(dose.reps); dose.percent1RM = 50; } });
  const levers = ({ rounds: ['rounds'], work: ['volume'], rest: ['rest'], load: ['volume', 'load'], none: [] })[spec?.progression] ?? g.levers;
  const plan = { g, top: gentle ? g.percent[1] - 5 : g.percent[1], restMin: g.restMin + (gentle ? 15 : 0), restFree: !explicit('restAfterRoundSec') || spec?.progression === 'rest', roundsFree: tight < 1 && (!explicit('rounds') || spec?.progression === 'rounds'), roundsMax: gentle ? 4 : 5 };
  const states = [{ ...state, lever: 'start' }];
  let at = 0;
  for (let k = 1; k < count; k++) {
    let next = null;
    for (let tries = 0; tries < levers.length && !next; tries++) next = pull(levers[at++ % levers.length], stations, states.at(-1), plan);
    states.push(next ?? { ...copyState(states.at(-1)), lever: 'hold' });
  }
  return { states, notes };
}

// ---------- text ----------
const roundsPl = n => n === 1 ? '1 runda' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? n + ' rundy' : n + ' rund';
const doseText = dose => (int(dose.sec) ? dose.sec + ' s' : dose.reps + ' powt.' + (int(dose.percent1RM) ? ' @ ' + dose.percent1RM + '%' : Number.isFinite(dose.weight) ? ' @ ' + dose.weight + ' kg' : '')) + (dose.sides === 2 ? ' na stronę' : '');
export const circuitLine = (stations, state) => roundsPl(state.rounds) + ': ' + stations.map((station, i) => station.title + ' ' + doseText(state.doses[i])).join(' → ') + `; ${Math.max(1, state.transition)} s między stacjami, ${state.recovery} s po rundzie`;
function doseWhy(stations, state) {
  const rows = stations.map((station, i) => ({ station, dose: state.doses[i], rest: localRest(stations, state.doses, i, state) })).filter(row => int(row.dose.percent1RM) && int(row.dose.reps));
  if (!rows.length) return 'Obwód bez ciężaru: dawka to czas lub powtórzenia z zapasem.';
  return 'Skąd ciężar: ' + rows.map(({ station, dose, rest }) => { const reserve = roundReserve({ percent1RM: dose.percent1RM, reps: dose.reps, rounds: state.rounds, rest: rest.effective }); return `${station.title}: ${PART_PL[station.part]}, odpoczynek ok. ${rest.seconds} s${rest.shared ? ' (mięśnie pracują też na innej stacji)' : ''} → ${dose.reps} powt. przy ${dose.percent1RM}% 1RM, zapas ok. ${reserve[0]} w 1. i ${reserve.at(-1)} w ostatniej rundzie`; }).join('; ') + '.';
}
const REASON = { conditioning: 'cel kondycyjny: praca różnych partii bez długich przerw podnosi tętno i wydolność', fat_loss: 'cel redukcyjny: dużo pracy w krótkim czasie, z ciężarem, który pomaga utrzymać mięśnie', hypertrophy: 'krótki finisz akcesoriów: więcej pracy bez wydłużania sesji, główne boje bez zmian', strength: 'tylko akcesoria: główne boje siłowe zostają w zwykłych seriach z pełną przerwą' };
const HANDLE_NOTE = 'Przed stacją bez ciężaru odłóż uchwyt lub drążek; wysokości wyciągów i osprzętu nie zmieniaj.';

// ---------- one template ----------
const actionOf = (raw, resolve) => { const hit = typeof resolve === 'function' ? resolve(raw?.exercise) : null; const list = hit?.all ?? hit?.candidates ?? []; return hit?.status === 'resolved' ? hit : hit?.status === 'ambiguous' && list.length && list.every(row => row.id === list[0].id) ? list[0] : null; }; // several coach videos of one exercise share their setup
const hasDrop = raw => (Array.isArray(raw.rows) ? raw.rows : []).some(row => row?.technique === 'dropSet' || row?.dropSet === true);
const kgOf = raw => { const row = [raw, ...(Array.isArray(raw.rows) ? raw.rows : [])].find(item => Number.isFinite(item?.weight)); return row ? { weight: row.weight, reps: row.reps ?? raw.reps ?? raw.rows?.[0]?.reps, rir: row.rir ?? raw.rir ?? 2 } : null; };
function planCircuit(template, { mild = null, resolve, goal, safety, spec, auto, tight, count, previous }) {
  const g = CIRCUIT_GOALS[goal.key], excluded = [], out = why => excluded.push(why);
  const main = template.exercises.filter(raw => isObj(raw) && (raw.section ?? 'main') === 'main'), named = Array.isArray(spec?.stations) ? spec.stations.map(item => isObj(item) ? item : { exercise: item }) : null;
  const ramped = new Set(template.exercises.filter(raw => isObj(raw) && raw.section === 'warmup').map(raw => actionOf(raw, resolve)).filter(row => row && row.cableSetup?.isUseDevice === 1).map(row => row.actionLibraryId));
  const wants = (raw, row) => !named ? {} : named.find(item => [raw.entryId, raw.ref, raw.exercise, row?.actionLibraryId, row?.title, row?.groupTitle].some(value => value !== undefined && String(value).toLowerCase() === String(item.exercise).toLowerCase()));
  const found = [];
  const heavy = main.find(raw => { const row = actionOf(raw, resolve); return row && row.cableSetup?.isUseDevice !== 0; });
  for (const raw of main) {
    const row = actionOf(raw, resolve), wanted = wants(raw, row);
    if (!wanted) continue;
    const name = row?.groupTitle ?? row?.title ?? String(raw.exercise), no = why => out({ exercise: name, why });
    if (!row) { no('nieznane ćwiczenie'); continue; }
    const facts = stationFacts(row), kg = kgOf(raw);
    if (raw.superset) { no('jest już w superserii'); continue; }
    if (hasDrop(raw)) { no('ma drop set'); continue; }
    if (['cardio', 'vita'].includes(raw.loadType)) { no('cardio ma osobną część'); continue; }
    if (goal.protectMain && !facts.mat && (raw === heavy || ramped.has(row.actionLibraryId) || !facts.accessory) && !(goal.key === 'hypertrophy' && named && raw !== heavy && !ramped.has(row.actionLibraryId))) { no('główny bój zostaje w zwykłych seriach'); continue; }
    if (!facts.setup) { no(facts.why); continue; }
    if (!facts.part) { no('nieznana partia mięśni'); continue; }
    const unit = facts.unit ?? (row.dataStatType !== undefined ? null : int(raw.durationSec) ? 'sec' : !facts.mat || int(raw.reps) ? 'reps' : null);
    if (!unit || (!facts.mat && unit !== 'reps')) { no('nieznana jednostka (powtórzenia czy czas)'); continue; }
    if (kg && (auto || !int(kg.reps))) { no('stały ciężar w kg (Customize)'); continue; }
    if (facts.plyo && (safety.knee || safety.beginner || !named)) { no(safety.knee ? 'bez skoków przy bólu kolan' : 'skoki tylko na wyraźne życzenie'); continue; }
    if (facts.unilateral && !named && raw.unilateral === undefined) { no('praca na jedną stronę wydłuża rundę'); continue; }
    if (facts.unilateral && auto) { no('praca na jedną stronę wydłuża rundę'); continue; }
    found.push({ ...facts, unit, raw, entryId: raw.entryId, own: mild?.has(template.templateId + '|' + raw.entryId) ? { ...wanted, reps: 12, rir: 4 } : wanted, /* 745: the gentlest version because of pain keeps its reserve in a circuit too */ kg: kg && !facts.mat ? kg : null, unilateral: facts.unilateral || raw.unilateral === 'paired-symmetric' });
  }
  // 745: a circuit never repeats a muscle group that already has a full session of sets (COACH: 10 counted sets; direct = 1, helping = 0.5)
  const setCount = raw => int(raw.sets) ? raw.sets : (raw.rows ?? []).reduce((sum, row) => sum + (int(row?.sets) ? row.sets : 1), 0) || 3, rounds = int(spec?.rounds) ? spec.rounds : g.rounds;
  const others = main.map(raw => ({ raw, facts: stationFacts(actionOf(raw, resolve) ?? {}) }));
  const setsElsewhere = station => others.reduce((sum, item) => sum + (item.raw === station.raw ? 0 : item.facts.part === station.part ? setCount(item.raw) : item.facts.shared.includes(station.part) ? setCount(item.raw) / 2 : 0), 0);
  const full = [], fullNotes = [];
  for (const station of found) { const elsewhere = setsElsewhere(station); if (elsewhere + rounds <= FULL_SESSION_SETS) continue;
    if (named) fullNotes.push(`${station.title}: ${PART_PL[station.part]} ma w tej sesji już ok. ${elsewhere} serii; obwód dokłada ${rounds}.`); else { full.push(station); out({ exercise: station.title, why: `${PART_PL[station.part]}: ta partia ma w tej sesji już komplet serii (ok. ${elsewhere})` }); } }
  for (const station of full) found.splice(found.indexOf(station), 1);
  // one setup of the cables: the group with the most muscle groups (then the most exercises, then the first)
  const groups = new Map(); for (const station of found) if (!station.mat) groups.set(station.setup, [...(groups.get(station.setup) ?? []), station]);
  let mats = found.filter(station => station.mat);
  const value = list => new Set([...list, ...mats].map(station => station.part)).size * 10 + list.length;
  const setup = [...groups].sort((a, b) => value(b[1]) - value(a[1]))[0]?.[0] ?? null, loaded = setup ? groups.get(setup) : [];
  for (const [key, list] of groups) if (key !== setup) for (const station of list) out({ exercise: station.title, why: 'inne ustawienie wyciągów, osprzętu lub ławki' });
  const bench = loaded.some(station => station.bench);
  if (bench && !named && mats.length) { for (const station of mats) out({ exercise: station.title, why: 'rozłożona ławka zajmuje miejsce na matę' }); mats = []; }
  const wantedMax = int(spec?.stationCount) ? spec.stationCount : named ? named.length : g.stations[1];
  const max = clamp(Math.min(wantedMax, safety.gentle && !named ? 4 : MAX_STATIONS), 2, MAX_STATIONS);
  const pool = [...loaded, ...mats]; let stations = pickStations(pool, max), ordered = null;
  // both kinds, when both are there
  if (stations.length > 1 && loaded.length && mats.length && new Set(stations.map(station => station.mat)).size === 1) stations[stations.length - 1] = (stations[0].mat ? loaded : mats)[0];
  while (stations.length >= 2 && !(ordered = orderStations(stations))) {
    const count2 = part => stations.filter(station => station.part === part).length;
    let drop = stations.length - 1; stations.forEach((station, i) => { if (count2(station.part) >= count2(stations[drop].part)) drop = i; });
    out({ exercise: stations[drop].title, why: 'ta sama partia co sąsiednia stacja' }); stations = stations.filter((_, i) => i !== drop);
  }
  if (named) for (const station of pool) if (!stations.includes(station) && !excluded.some(row => row.exercise === station.title)) out({ exercise: station.title, why: 'ponad liczbę stacji' });
  const mixed = stations.some(station => station.mat) && stations.some(station => !station.mat);
  if (!ordered || ordered.length < 2 || (ordered.length < MIN_STATIONS && auto) || (auto && !mixed))
    return { status: 'none', excluded, reason: !ordered || ordered.length < 2 ? 'za mało ćwiczeń na jednym ustawieniu wyciągów i na macie' : ordered.length < MIN_STATIONS ? 'tylko dwie zgodne stacje' : ordered[0].mat ? 'brak ćwiczenia z ciężarem na zgodnym ustawieniu' : 'brak ćwiczenia bez ciężaru (bez sprzętu)', loaded, setup };
  const { states, notes } = buildStates({ stations: ordered, goal: goal.key, gentle: safety.gentle, spec, tight, count }); notes.push(...fullNotes);
  if (bench && mats.length) notes.push('Ławka zostaje rozłożona: połóż matę obok.');
  return { status: ordered.length < MIN_STATIONS ? 'pair' : 'circuit', stations: ordered, states, excluded, notes, setup, mixed, asked: named ? named.length : int(spec?.stationCount) ? spec.stationCount : null, previous };
}
const DOSE_FIELDS = ['sets', 'setsFactor', 'reps', 'durationSec', 'percent1RM', 'percentReason', 'preset', 'rir', 'restSec', 'weight', 'weightUnit', 'technique', 'setIndexes'];
const rowOf = (dose, state, why) => ({ sets: state.rounds, restSec: state.recovery, ...(int(dose.sec) ? { durationSec: dose.sec } : dose.kind === 'kg' ? {} : { reps: dose.reps, rir: dose.rir }), ...(dose.kind === 'load' ? { percent1RM: dose.percent1RM, percentReason: why, preset: dose.preset } : {}) });
const percentReason = (stations, state, i) => { const dose = state.doses[i], rest = localRest(stations, state.doses, i, state); return dose.kind === 'load' ? (dose.fixed.percent ? 'user: podany %1RM w obwodzie' : `obwód: ${dose.reps} powt. + zapas ${dose.rir} w ostatniej z ${state.rounds} rund, partia odpoczywa ok. ${rest.seconds} s`) : undefined; };

/**
 * Compact build input → the same input with circuits. template.circuit = the coach's explicit description; acceptSuggestions
 * "circuit:<templateId>" = an accepted proposal; circuits:"auto" = the server picks; otherwise only proposals come back.
 * → { input, applied, proposals, notes }
 */
export function applyCircuits(input, { resolveExercise = null, profileData = null, tight = 0, dropped = new Set(), mild = null } = {}) {
  const none = { input, applied: [], proposals: [], notes: [] };
  if (!isObj(input) || !Array.isArray(input.templates) || typeof resolveExercise !== 'function') return none;
  const accepted = new Set((Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : []).filter(id => /^circuit:/.test(id)).map(id => id.slice(8)));
  const goal = circuitGoal(input.goal ?? profileData?.primaryGoal, { maxSessionMinutes: input.maxSessionMinutes }), optOut = circuitOptOut(input, profileData), facts = circuitSafety(input, profileData);
  const asked = input.templates.some(t => isObj(t?.circuit)) || accepted.size > 0 || input.circuits === 'auto';
  const strip = value => { const { circuits: _c, ...rest } = value; return { ...rest, templates: rest.templates.map(t => { if (!isObj(t) || t.circuit === undefined) return t; const { circuit: _t, ...own } = t; return own; }) }; };
  const notes = [], note = (templateId, reason, more = {}) => notes.push({ code: 'circuit_not_applied', templateId, reason, ...more });
  const bare = asked || input.circuits !== undefined ? strip(input) : input;
  if (optOut) { if (asked) for (const t of input.templates) if (isObj(t?.circuit) || accepted.has(t?.templateId)) note(t.templateId, 'użytkownik nie chce obwodów (' + optOut + ')'); return { ...none, input: bare, notes }; }
  if (!goal.key && asked) goal.key = 'hypertrophy', goal.protectMain = true;
  if (!goal.key) return { ...none, input: bare };
  const forbidden = supersetsForbidden(profileData?.supersetPreferences), blocks = Array.isArray(input.blocks) ? input.blocks.filter(isObj) : [], deloadWeek = input.deload?.week;
  const templates = bare.templates.map((t, ti) => isObj(t) && Array.isArray(t.exercises) ? { ...t, exercises: t.exercises.map((e, i) => isObj(e) && !int(e.entryId) ? { ...e, entryId: (ti + 1) * 100 + i + 1 } : e) } : t);
  const applied = [], proposals = [], changesOf = new Map(blocks.map(block => [block, Array.isArray(block.changes) ? [...block.changes] : []]));
  const drops = new Set();
  input.templates.forEach((source, ti) => {
    const t = templates[ti]; if (!isObj(t) || !Array.isArray(t.exercises)) return;
    const id = t.templateId, spec = isObj(source.circuit) ? source.circuit : null, wanted = spec !== null || accepted.has(id), auto = !spec, apply = wanted || input.circuits === 'auto';
    if (dropped.has(id)) { if (apply) note(id, 'z obwodem sesja przekracza limit czasu; ćwiczenia zostają w zwykłych seriach'); return; }
    if (!apply && (!(goal.wanted || goal.protectMain) || input.circuits === 'off')) return;
    if (auto && !wanted && forbidden) return;
    if (facts.specialist && !(spec?.clearedBySpecialist === true)) { if (apply) note(id, 'objaw alarmowy w opisie: najpierw ocena lekarza; do tego czasu zwykłe serie zamiast obwodu', { specialist: true }); return; }
    const safety = { ...facts, gentle: facts.condition || facts.specialist || facts.beginner || facts.pain || facts.unread };
    const working = blocks.filter(block => !(Array.isArray(block.weeks) && block.weeks.length && block.weeks.every(week => week === deloadWeek)) && (!Array.isArray(block.templateIds) || !block.templateIds.length || block.templateIds.includes(id))).sort((a, b) => Math.min(...(a.weeks ?? [99])) - Math.min(...(b.weeks ?? [99])));
    if (new Set(t.exercises.filter(isObj).map(e => e.superset?.group).filter(Boolean)).size >= MAX_BLOCKS) { if (apply) note(id, 'sesja ma już 3 bloki superserii'); return; }
    const plan = planCircuit(t, { mild, resolve: resolveExercise, goal, safety, spec, auto, tight, count: Math.max(1, working.length) });
    if (plan.status === 'none') { if (apply) note(id, plan.reason + '; ćwiczenia zostają w zwykłych seriach', { excluded: plan.excluded.slice(0, 8), ...(plan.loaded?.length ? { matCandidates: matCandidates(resolveExercise, plan.loaded, t) } : {}) }); return; }
    const reason = typeof spec?.reason === 'string' && spec.reason.trim() ? spec.reason.trim() : (goal.timeLimited ? 'mało czasu na sesję; ' : '') + REASON[goal.key];
    const line = circuitLine(plan.stations, plan.states[0]);
    if (!apply) { proposals.push({ id: 'circuit:' + id, templateId: id, goal: goal.key, main: !goal.protectMain, proposal: `${id}: obwód ${line}`, reason }); return; }
    const group = ['C' + (ti + 1), 'CIR' + (ti + 1)].find(name => !t.exercises.some(e => e?.superset?.group === name)), key = CIRCUIT_KEY + (plan.stations.some(s => !s.mat) ? 'p' + plan.stations.find(s => !s.mat).position : 'mat');
    const chosen = new Set(plan.stations.map(station => station.raw)), start = plan.states[0];
    const rows = plan.stations.map((station, i) => {
      const { rows: _r, sets: _s, reps: _p, durationSec: _d, rir: _i, restSec: _q, percent1RM: _o, percentReason: _w, preset: _e, weight: _k, weightUnit: _u, loadType: _l, technique: _t, dosage: _g, ...rest } = station.raw;
      const dose = start.doses[i];
      return { ...rest, section: 'main', ...(station.mat ? { loadType: 'bodyweight' } : {}), ...rowOf(dose, start, percentReason(plan.stations, start, i)), ...(dose.kind === 'kg' ? { reps: dose.reps, rir: dose.rir, weight: dose.weight, weightUnit: station.raw.weightUnit ?? 'kg' } : {}),
        superset: { group, setupKey: station.mat && key !== CIRCUIT_KEY + 'mat' ? 'mat-only' : key, transitionSec: start.transition } };
    });
    const rest = t.exercises.filter(raw => !chosen.has(raw)), lastMain = rest.reduce((at, raw, i) => (raw?.section ?? 'main') === 'main' ? i : at, -1);
    const at = lastMain >= 0 ? lastMain + 1 : Math.max(0, rest.findIndex(raw => raw?.section === 'stretching') < 0 ? rest.length : rest.findIndex(raw => raw?.section === 'stretching'));
    t.exercises = [...rest.slice(0, at), ...rows, ...rest.slice(at)];
    // the dose of a station belongs to the circuit: a change of one station alone would give unequal rounds
    const refs = new Map(plan.stations.flatMap(station => [station.entryId, station.raw.ref, station.raw.exercise, station.row.actionLibraryId, station.row.title, station.row.groupTitle].filter(value => value !== undefined).map(value => [String(value).toLowerCase(), station.entryId])));
    for (const block of blocks) {
      const list = changesOf.get(block), kept = []; let replaced = 0;
      for (const change of list) {
        const hit = isObj(change) && (change.templateId === undefined || change.templateId === id) && (change.exercise === undefined || refs.has(String(change.exercise).toLowerCase())) && DOSE_FIELDS.some(field => change[field] !== undefined);
        if (!hit) { kept.push(change); continue; }
        replaced++;
        if (change.templateId === undefined && change.exercise !== undefined) for (const other of templates) if (other !== t && isObj(other) && (other.exercises ?? []).some(e => [e?.entryId, e?.ref, e?.exercise].some(value => String(value).toLowerCase() === String(change.exercise).toLowerCase()))) kept.push({ ...change, templateId: other.templateId });
        if (change.exercise === undefined) kept.push(change);
      }
      if (replaced) notes.push({ code: 'circuit_dose_shared', templateId: id, blockId: block.blockId, note: 'Dawka stacji zmienia się razem z obwodem (równe rundy); zmiany pojedynczych stacji zastąpione. Własne wartości: templates[].circuit.' });
      changesOf.set(block, kept);
    }
    working.forEach((block, k) => { const state = plan.states[k]; changesOf.get(block).push(...plan.stations.map((station, i) => ({ templateId: id, exercise: station.entryId, ...rowOf(state.doses[i], state, percentReason(plan.stations, state, i)) }))); });
    // a deload written as its own block: fewer rounds and lighter
    for (const block of blocks) if (!working.includes(block) && Array.isArray(block.weeks) && block.weeks.length && block.weeks.every(week => week === deloadWeek) && (!block.templateIds?.length || block.templateIds.includes(id))) { const state = deloadState(plan.states.at(-1)); changesOf.get(block).push(...plan.stations.map((station, i) => ({ templateId: id, exercise: station.entryId, ...rowOf(state.doses[i], state, 'deload obwodu: mniej rund i lżej') }))); }
    for (const suggestion of Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : []) { const m = /^add_set:([^:]+):(\d+)/.exec(suggestion); if (m && m[1] === id && plan.stations.some(station => station.entryId === Number(m[2]))) { drops.add(suggestion); notes.push({ code: 'suggestion_not_applied', suggestion, reason: 'stacja obwodu ma tyle serii, ile rund; dodaj rundę całemu obwodowi (circuit.rounds)' }); } }
    const short = plan.asked && plan.stations.length < plan.asked ? `Zamiast ${plan.asked} stacji: ${plan.status === 'pair' ? 'para ćwiczeń' : plan.stations.length + ' stacje'} (powody w excluded). ` : plan.status === 'pair' ? 'Tylko dwie zgodne stacje: para zamiast obwodu. ' : '';
    applied.push({ templateId: id, group, goal: goal.key, kind: plan.status, stations: plan.stations, states: plan.states, blocks: working.map(block => block.blockId), reason: short + reason, notes: [...plan.notes, ...(plan.mixed ? [HANDLE_NOTE] : []), ...(safety.gentle ? ['Łagodniejsza dawka (początkujący, ból, opis zdrowia do wyjaśnienia lub zalecenie specjalisty): mniej rund, większy zapas, dłuższa przerwa.'] : []), ...(facts.condition ? ['Przy tym stanie zdrowia skonsultuj obwód z lekarzem prowadzącym; zwykłe serie są spokojniejszą opcją.'] : []), ...(tight ? ['Obwód skrócony, żeby zmieścić się w limicie czasu.'] : [])], excluded: plan.excluded });
  });
  for (const id of accepted) if (!templates.some(t => t?.templateId === id)) notes.push({ code: 'suggestion_not_applied', suggestion: 'circuit:' + id, reason: 'nie ma takiego szablonu' });
  if (!applied.length) return { input: bare, applied, proposals, notes };
  return { input: { ...bare, templates, ...(blocks.length ? { blocks: input.blocks.map(block => isObj(block) && changesOf.get(block)?.length ? { ...block, changes: changesOf.get(block) } : block) } : {}), ...(drops.size ? { acceptSuggestions: input.acceptSuggestions.filter(id => !drops.has(id)) } : {}) }, applied, proposals, notes };
}
/** Rounds of the lighter week: fewer than before, but at least 2 when the work had 3 or more, so it stays a circuit. */
export const deloadRounds = (work, planned = Math.ceil(work / 2)) => work >= 3 ? Math.min(work - 1, Math.max(2, planned)) : Math.max(1, planned);
/** Fewer rounds, two levels lighter, one repetition more in reserve. */
export function deloadState(state) {
  const next = copyState(state); next.rounds = deloadRounds(state.rounds);
  for (const dose of next.doses) {
    if (int(dose.sec)) dose.sec = Math.max(15, Math.round(dose.sec * 0.75 / 5) * 5);
    if (int(dose.percent1RM)) { const levels = levelsFor(dose.reps); dose.percent1RM = levels[Math.max(0, levels.indexOf(dose.percent1RM) - 2)] ?? dose.percent1RM; }
    if (int(dose.rir)) dose.rir = Math.min(4, dose.rir + 1);
  }
  return next;
}
/** Exercises without load that would complete a circuit: other muscle groups, no equipment, no jumps. */
function matCandidates(resolve, loaded, template) {
  if (typeof resolve.rows !== 'function') return [];
  const used = new Set(loaded.map(station => station.part)), out = [];
  for (const row of resolve.rows()) { if (String(row.kind).toLowerCase() !== 'bodyweight') continue; const facts = stationFacts(row); if (facts.setup !== 'mat' || !facts.part || !facts.unit || facts.unilateral || facts.plyo || used.has(facts.part) || template.exercises.some(e => e?.exercise === row.actionLibraryId)) continue; used.add(facts.part); out.push({ actionLibraryId: row.actionLibraryId, title: facts.title, part: PART_PL[facts.part] }); if (out.length === 3) break; }
  return out;
}

// ---------- reading a compiled plan ----------
export const isCircuitBlock = block => (block?.members ?? []).length > 3 || (block?.members ?? []).some(member => String(member?.setupKey ?? '').startsWith(CIRCUIT_KEY));
/** Circuits of one compiled plan, described from what would be saved (after rotation, deload and every block change). */
export function describePlanCircuits(plan, rowOfAction = () => null) {
  const byEntry = new Map((plan?.exercises ?? []).map(exercise => [exercise.entryId ?? exercise.id, exercise]));
  return (Array.isArray(plan?.supersetBlocks) ? plan.supersetBlocks : []).filter(isCircuitBlock).map(block => {
    const list = block.members.map(member => byEntry.get(member.exerciseId)).filter(Boolean), rests = supersetRests(block, plan.exercises);
    const stations = list.map(exercise => { const row = rowOfAction(exercise.actionLibraryId); const facts = row ? stationFacts(row) : { part: null, shared: [] }; return { ...facts, title: exercise.title }; });
    const state = { rounds: list[0]?.sets?.length ?? 0, transition: rests.transition, recovery: rests.recovery, doses: list.map((exercise, i) => { const set = exercise.sets?.[0] ?? {}; return { ...(set.unit === 'sec' || int(set.durationSeconds) ? { sec: set.durationSeconds ?? set.durationSec } : { reps: set.reps }), ...(int(set.percent1RM) ? { percent1RM: set.percent1RM } : {}), ...(Number.isFinite(set.weight) ? { weight: set.weight } : {}), rir: set.rirTarget, sides: exercise.unilateralPrescription || stations[i].unilateral ? 2 : 1 }; }) };
    return { stations, state, text: circuitLine(stations, state), dose: stations.every(station => station.part) ? doseWhy(stations, state) : null };
  });
}
/** Preview rows: one circuit per template and block, with the reason and where the load comes from. sessions = expanded sessions. */
export function circuitPreview(sessions, applied, rowOfAction) {
  const out = new Map();
  for (const session of sessions) for (const circuit of describePlanCircuits(session.plan, rowOfAction)) {
    const dot = session.sessionId.lastIndexOf('.'), own = session.sessionId.slice(0, dot), blockId = session.sessionId.slice(dot + 1), base = applied.find(row => own === row.templateId || own.startsWith(row.templateId + '-r'));
    const templateId = base?.templateId ?? own, entry = out.get(templateId) ?? { templateId, ...(base ? { reason: base.reason } : {}), blocks: [], ...(base?.notes.length ? { notes: base.notes } : {}), ...(base?.excluded.length ? { excluded: base.excluded.slice(0, 8).map(row => row.exercise + ': ' + row.why) } : {}) };
    const at = base?.blocks.indexOf(blockId) ?? -1;
    entry.dose ??= circuit.dose;
    entry.blocks.push({ blockId, circuit: circuit.text, ...(at >= 0 ? { change: LEVER_PL[base.states[at].lever] } : base ? { change: 'deload: mniej rund i lżej' } : {}) });
    out.set(templateId, entry);
  }
  return [...out.values()];
}

// ---------- reading a saved template ----------
/** Saved rows (one entry per API row, in order) → circuits: ≥3 different exercises, one set each, repeated ≥2 times in the same order. */
export function detectSavedCircuits(rows) {
  const list = Array.isArray(rows) ? rows : [], out = [];
  for (let i = 0; i < list.length; i++) {
    for (let size = MAX_STATIONS; size >= MIN_STATIONS; size--) {
      const ids = list.slice(i, i + size); if (ids.length < size || ids.some(row => row.sets !== 1) || new Set(ids.map(row => row.id)).size !== size) continue;
      let rounds = 1; while (ids.every((row, k) => list[i + rounds * size + k]?.id === row.id && list[i + rounds * size + k]?.sets === 1)) rounds++;
      if (rounds < 2) continue;
      out.push({ stations: ids.map(row => row.title ?? row.id), rounds, firstRow: i + 1, restBetweenSeconds: ids[0].rest ?? null, restAfterRoundSeconds: ids.at(-1).rest ?? null });
      i += rounds * size - 1; break;
    }
  }
  return out;
}
/** The same for the readable exercises of a saved program; both sides of one-sided work in one row = one set. */
export const savedCircuits = exercises => detectSavedCircuits((exercises ?? []).map(e => { const sets = e.sets ?? [], sides = new Set(sets.map(set => set.sideLabel ?? set.side));
  return { id: `${e.groupId ?? e.exerciseId}:${e.actionLibraryId}`, title: e.name ?? e.exerciseName ?? null, sets: sets.length === 2 && sides.size === 2 ? 1 : sets.length, rest: sets.at(-1)?.restSeconds ?? null }; }));
