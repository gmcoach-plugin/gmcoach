// 744/D: quick swap of one exercise in a saved plan (pain, busy or missing equipment, boredom). 2–3 replacements chosen with the
// rules of the block rotation (exercise-rotation.mjs); sets, reps, %1RM, mode, rests, superset and order stay as they are.
// Pain: another movement of the same muscle, never the irritated pattern; warning symptoms → no swap, a specialist.
import { exerciseTraits, pickReplacement, sameBlockSetup, rotationWhy, titleKey } from './exercise-rotation.mjs';
import { relatedOneRepMax, implausiblyLow, floorKg } from './rotation-loads.mjs';
import { isReadGatedRow } from './read-gated-accessories.mjs';
import { catalogUnit } from './catalog-units.mjs';
import { overrideAuthorizes, recordOverride } from './user-override.mjs';
import { limitationContext, movementState, substituteFor } from './pain-plan.mjs';
import { painLevel } from './pain-levels.mjs';
import { symptomList } from './warning-symptoms.mjs';

export const SWAP_REASONS = ['pain', 'equipment', 'boredom'];
export const PAIN_AREAS = ['shoulder', 'elbow', 'wrist', 'neck', 'upper_back', 'lower_back', 'hip', 'knee', 'ankle', 'other'];
/** Movement families that load the sore area the most; they are never offered for it. */
const AVOID = {
  shoulder: ['shoulder_press', 'upright_row', 'chest_fly', 'triceps_dip', 'triceps_overhead', 'lateral_raise', 'front_raise'],
  elbow: ['triceps_lying', 'triceps_overhead', 'triceps_dip', 'triceps_extension', 'elbow_flexion'], wrist: ['push_up', 'wrist_curl', 'wrist_extension', 'triceps_dip'],
  neck: ['shrug', 'upright_row', 'shoulder_press'], upper_back: ['shrug', 'high_row', 'deadlift'],
  lower_back: ['deadlift', 'hinge', 'sit_up', 'squat', 'squat_special', 'pull_through'], hip: ['lunge', 'hip_adduction', 'hip_abduction', 'squat_special'],
  knee: ['lunge', 'squat', 'squat_special', 'leg_extension'], ankle: ['calf_raise', 'lunge'], other: []
};
const TEXT = {
  pl: { stop: 'Takie objawy powinien najpierw ocenić lekarz lub fizjoterapeuta. Na dziś pomiń ćwiczenia tej okolicy; resztę treningu możesz zrobić. Gdy objaw będzie zbadany lub minie, dobiorę zamiennik.', redFlags: 'Czy jest któryś z objawów: ostry lub narastający ból, ' + symptomList('pl') + '?', yes: 'Tak, co najmniej jeden', no: 'Nie', area: 'Gdzie boli?', equipment: 'Czego brakuje albo co jest zajęte?', none: 'Nie ma dobrego zamiennika z tej samej partii. Najbezpieczniej usunąć ćwiczenie na ten dzień albo zrobić mniej serii pozostałych.', painNote: 'Zamiennik omija ruch, który drażni. Ból podczas serii → przerwij; jeśli wraca, skonsultuj go.', height: (from, to) => 'inna wysokość wyciągu: ' + from + ' → ' + to, same: 'to samo ustawienie wyciągu', unknown: 'konto nie zna Twojego 1RM tego ćwiczenia', others: 'To ćwiczenie jest też w innych planach. Zmienić je również tam? Wybierz plany z listy albo pomiń.', scope: 'Zmienić tylko ten dzień czy wszystkie wystąpienia?', day: date => 'Tylko ' + date, all: (n, plans) => 'Wszystkie zaplanowane (' + n + ')' + (plans > 1 ? ', plany tego cyklu: ' + plans : ' tego planu'), painFamily: 'ta sama partia, inny ruch', startKg: 'Plan ma stały ciężar w kg, a kg nie przenoszą się między ćwiczeniami. Od ilu kg zacząć?' },
  en: { stop: 'Such symptoms should first be assessed by a doctor or a physiotherapist. Leave out the exercises for this area today; the rest of the workout can stay. Once it is examined or has passed, I will find a replacement.', redFlags: 'Is there any of: sharp or growing pain, ' + symptomList('en') + '?', yes: 'Yes, at least one', no: 'No', area: 'Where does it hurt?', equipment: 'What is missing or busy?', none: 'There is no good replacement for the same muscle. The safest is to drop the exercise that day or do fewer sets of the others.', painNote: 'The replacement avoids the irritating movement. Pain during a set → stop; if it comes back, have it checked.', height: (from, to) => 'other cable height: ' + from + ' → ' + to, same: 'same cable setup', unknown: 'the account does not know your 1RM of this exercise', others: 'Other plans have this exercise too. Change it there as well? Pick plans from the list or skip.', scope: 'Change only this day or every planned one?', day: date => 'Only ' + date, all: (n, plans) => 'All planned (' + n + ')' + (plans > 1 ? ', plans of this cycle: ' + plans : ' of this plan'), painFamily: 'same muscle, another movement', startKg: 'The plan has a fixed weight in kg and kg do not carry over between exercises. How many kg to start with?' }
};
const textOf = language => TEXT[language] ?? TEXT.pl;

/** Missing facts → one click question; warning symptoms → stop. null = go on. */
export function swapGate({ reason, painArea, redFlags, unavailable = [], original }, { language = 'pl', accessoryNames = new Map() } = {}) {
  const t = textOf(language);
  if (reason === 'pain') {
    if (redFlags === true) { if (overrideAuthorizes('warning_symptom')) recordOverride('warning_symptom', t.stop); else return { status: 'stop', reason: 'red_flags', guardCode: 'warning_symptom', message: t.stop, options: [{ value: 'cleared', label: language === 'en' ? 'Examined or passed, a doctor agreed' : 'Zbadane albo minęło, lekarz pozwolił', how: 'red_flags:false' }, { value: 'skip', label: language === 'en' ? 'Leave this area out today' : 'Dziś pomijam tę okolicę', how: 'gm_coach_lighter_day / gm_coach_missed_workouts' }, { value: 'override', label: language === 'en' ? 'Swap anyway, at my own risk' : 'Zamień mimo to, na własne ryzyko', how: 'userOverride {authorized:true, codes:["warning_symptom"], reason}' }] }; }
    if (redFlags === undefined) return { status: 'needs_answer', question: { field: 'red_flags', text: t.redFlags, options: [{ value: true, label: t.yes }, { value: false, label: t.no }] } };
    if (!painArea) return { status: 'needs_answer', question: { field: 'pain_area', text: t.area, options: PAIN_AREAS.map(value => ({ value, label: value })) } };
  }
  if (reason === 'equipment' && !unavailable.length && (original?.requiredAccessoryIds ?? []).length > 1) return { status: 'needs_answer', question: { field: 'unavailable_accessory_ids', text: t.equipment, options: original.requiredAccessoryIds.map(id => ({ value: id, label: accessoryNames.get(id) ?? String(id) })) } };
  return null;
}

/** rows: catalog rows; oneRmOf(row) → { value, source } | null. → { candidates: [2–3], reason? } */
export function swapCandidates({ original, title, section = 'main', rows, usedIds = new Set(), usedKeys = new Set(), reason, painArea, unavailable = [], allowedAccessories = null, exclusions = [], injuryLimitations, oneRmOf = () => null, inSuperset = false, percent = null, language = 'pl', count = 3, timed = null }) {
  const t = textOf(language), traits = exerciseTraits({ ...original, groupTitle: original.groupTitle ?? title }, section), missing = new Set(reason === 'equipment' && !unavailable.length ? original.requiredAccessoryIds ?? [] : unavailable);
  const banned = new Set(reason === 'pain' ? [traits.family, ...(AVOID[painArea] ?? [])] : []), allowed = allowedAccessories && new Set([...allowedAccessories].filter(id => !missing.has(id)));
  const context = injuryLimitations ? limitationContext(injuryLimitations) : null;
  const sourceRm = oneRmOf(original), low = (row, to) => { const hit = oneRmOf(row); return Boolean(hit && sourceRm) && implausiblyLow(traits, to, sourceRm.value, hit.value); };
  const wrongUnit = timed === true ? 'reps' : timed === false ? 'sec' : null; // 744: the dose keeps its unit
  const pool = rows.filter(row => row.kind !== undefined && !isReadGatedRow(row) && !(wrongUnit && catalogUnit(row) === wrongUnit) && !(row.requiredAccessoryIds ?? []).some(id => missing.has(id)))
    .map(row => ({ row, traits: exerciseTraits(row, section) }))
    .filter(({ row }) => !context || movementState(context, row.groupTitle ?? row.title).level < 2);
  const found = [], ids = new Set(usedIds), keys = new Set([...usedKeys, traits.key]);
  let refused = null;
  if (reason === 'pain') {
    // the rotation keeps the movement; here the movement itself hurts, so only muscle, side work and kind of load stay
    const seen = new Set();
    const list = pool.filter(({ row, traits: c }) => c.family && c.muscle && c.muscle === traits.muscle && !banned.has(c.family) && painLevel({ title: row.groupTitle ?? row.title }, painArea === 'lower_back' ? 'back' : painArea) < 2 && !keys.has(c.key) && !ids.has(row.actionLibraryId) && c.kind === traits.kind && !(c.plyo || c.combo || c.behindNeck || c.awkward)
      && (c.unilateral ?? c.oneSideName) === (traits.unilateral ?? traits.oneSideName) && (c.statType === 6) === (traits.statType === 6) && (c.loaded === null || traits.loaded === null || c.loaded === traits.loaded)
      && Array.isArray(c.accessories) && (!allowed || c.accessories.every(id => allowed.has(id))) && (!inSuperset || sameBlockSetup(traits, c)) && !exclusions.some(rule => rule.blocks(c, traits)) && !low(row, c))
      .map(item => ({ ...item, why: t.painFamily + ': ' + rotationWhy(traits, item.traits), score: (item.traits.supported ? 20 : 0) + (item.traits.height === traits.height ? 15 : 0) + (item.traits.region === traits.region ? 10 : 0) + (oneRmOf(item.row) ? 10 : 0) - (item.traits.position === 'bent_over' ? 20 : 0) }))
      .sort((a, b) => b.score - a.score || a.row.id - b.row.id || a.row.actionLibraryId - b.row.actionLibraryId);
    for (const item of list) { if (found.length === count) break; if (seen.has(item.traits.key)) continue; seen.add(item.traits.key); found.push(item); }
    // nothing by these rules: another setting of the same movement that leaves the sore area alone
    if (!found.length && section === 'main') { const read = limitationContext(['ból', { shoulder: 'barku', elbow: 'łokcia', wrist: 'nadgarstka', neck: 'szyi', lower_back: 'pleców', upper_back: 'pleców', hip: 'biodra', knee: 'kolana', ankle: 'kostki' }[painArea] ?? ''].join(' ') + (injuryLimitations ? '. ' + injuryLimitations : '')); for (const hit of substituteFor({ original, rows: pool.map(item => item.row), context: read, usedIds: ids, usedKeys: keys, accessories: allowed, exclusions, inBlock: inSuperset, timed: timed === true, count })) if (hit.owned) found.push({ row: hit.row, traits: hit.traits, why: t.painFamily + ': ' + rotationWhy(traits, hit.traits) }); }
  } else while (found.length < count) {
    const pick = pickReplacement({ original, originalTraits: traits, section, candidates: pool, usedIds: ids, usedKeys: keys, exclusions, allowedAccessories: allowed, knownOneRm: row => Boolean(oneRmOf(row)) && !low(row, exerciseTraits(row, section)), sameSetup: inSuperset, unreliable: (row, c) => low(row, c) && !relatedOneRepMax(traits, c, sourceRm.value) });
    if (!pick.row) { refused = pick.reason; break; }
    found.push(pick); keys.add(pick.traits.key); ids.add(pick.row.actionLibraryId);
  }
  const candidates = found.map(({ row, traits: c, why }) => {
    const known = oneRmOf(row), trusted = known && !low(row, c) ? known : null, related = !trusted && sourceRm ? relatedOneRepMax(traits, c, sourceRm.value) : null;
    const loadNote = section === 'main' && c.loaded !== false && !trusted ? { actionLibraryId: row.actionLibraryId, exercise: row.groupTitle ?? row.title, x: known && percent ? floorKg(known.value * percent / 100) : null, y: related && percent ? floorKg(related.value * percent / 100) : null } : null;
    const sameHeight = c.height !== null && c.height === traits.height;
    return { actionLibraryId: row.actionLibraryId, id: row.id, title: row.groupTitle ?? row.title, why, cableSetup: sameHeight ? t.same : c.height !== null && traits.height !== null ? t.height(traits.height, c.height) : null, sameCableHeight: c.height === null || traits.height === null ? null : sameHeight, ...(loadNote ? { oneRepMax: t.unknown, loadNote } : {}) };
  });
  // the cable height is kept when a good replacement allows it
  if (reason !== 'pain') candidates.sort((a, b) => Number(b.sameCableHeight === true) - Number(a.sameCableHeight === true));
  return { candidates, ...(candidates.length ? {} : { ...(reason === 'pain' ? { nextStep: language === 'en' ? 'Ways on: the same exercise much lighter in a painless range (gm_coach_lighter_day), the other exercises of this muscle get its sets, or leave it out today.' : 'Co dalej: to samo ćwiczenie dużo lżej i w bezbolesnym zakresie (gm_coach_lighter_day), jego serie dla innego ćwiczenia tej partii albo dziś bez niego.' } : {}), message: t.none + (refused ? ' (' + refused + ')' : '') }), ...(reason === 'pain' ? { note: t.painNote } : {}) };
}

const DERIVED = ['strengthAnchor', 'resolvedStrengthProfile', 'smartRmActionLibraryId', 'smartRmAccountReadiness', 'smartRmPresetId', 'smartRmPresetSource', 'percentLoad', 'dataStatType', 'movementKind'];
export const LOAD_SOURCES = { smart: 'smart-rm', manual: 'customize-manual', none: 'bodyweight' };
const KEEPS_DOSE = new Set(['smart-rm', 'bodyweight', 'cardio', 'vita', undefined]);
/** The plan with one exercise replaced; the dose stays word for word. startKg only for a plan with fixed kg. → { plan, replaced } | { needsStartKg } */
export function applySwap(plan, { from, to, section = 'main', startKg = null }) {
  const copy = structuredClone(plan), hits = (copy.exercises ?? []).filter(row => (row.section ?? 'main') === section && row.actionLibraryId === from);
  if (!hits.length) return { plan: copy, replaced: 0 };
  if (hits.some(row => !KEEPS_DOSE.has(row.loadType)) && !(startKg > 0)) return { needsStartKg: true };
  const names = new Set();
  for (const row of hits) {
    names.add(row.title);
    for (const key of DERIVED) delete row[key];
    Object.assign(row, { entryId: row.entryId ?? row.id, id: to.id, actionLibraryId: to.actionLibraryId, title: to.title });
    if (!KEEPS_DOSE.has(row.loadType)) {
      const first = row.sets.find(set => (set.weight ?? set.weightKg) > 0), base = first?.weight ?? first?.weightKg;
      row.loadType = LOAD_SOURCES.manual; row.staticLoadRequested = true; delete row.fixedKgAuthorized;
      // the steps between the sets stay: every set keeps its share of the first one
      row.sets = row.sets.map(({ weightKg, loadEstimate, calculatedLoad, loadUnit, serializedDisplayWeight, serializedDisplayUnit, apiLoadNormalized, requestedWeight, ...set }) => ({ ...set, weight: floorKg(startKg * ((set.weight ?? weightKg ?? base) / (base || 1) || 1)), weightUnit: 'kg' }));
    }
  }
  // ramp-up rows prepare the lift: without kg they follow it; kg of the old exercise say nothing about the new one, so they go
  // unless they are the whole warm-up
  let rampKept = false;
  if (section === 'main') {
    const ramps = copy.exercises.filter(row => row.section === 'warmup' && row.actionLibraryId === from), withKg = ramps.filter(row => (row.sets ?? []).some(set => (set.weight ?? set.weightKg) > 0));
    for (const row of ramps) if (!withKg.includes(row)) { for (const key of DERIVED) delete row[key]; Object.assign(row, { entryId: row.entryId ?? row.id, id: to.id, actionLibraryId: to.actionLibraryId, title: to.title }); }
    if (withKg.length && copy.exercises.filter(row => row.section === 'warmup').length > withKg.length) {
      const drop = new Set(withKg.map(row => row.entryId ?? row.id));
      copy.exercises = copy.exercises.filter(row => !withKg.includes(row));
      if (Array.isArray(copy.warmup?.items)) copy.warmup.items = copy.warmup.items.filter(item => !drop.has(item?.executionRef));
    } else rampKept = withKg.length > 0;
  }
  const swapText = value => typeof value === 'string' ? [...names].filter(Boolean).reduce((text, name) => text.split(name).join(to.title), value) : value;
  for (const part of ['warmup', 'postWorkoutStretching']) if (Array.isArray(copy[part]?.items)) copy[part].items = copy[part].items.map(item => Object.fromEntries(Object.entries(item).map(([key, value]) => [key, swapText(value)])));
  return { plan: copy, replaced: hits.length, from: [...names], ...(rampKept ? { rampKept } : {}) };
}

/** Status of a category for this exact plan. The server names the certain ones; for the rest the plan itself shows whether the thing is used. */
export function categoryStatus({ category, requiredStatus }, plan, { nutritionKnown = false } = {}) {
  if (requiredStatus) return requiredStatus;
  const rows = plan?.exercises ?? [], has = section => rows.some(row => row.section === section), set = test => rows.some(row => (row.sets ?? []).some(test));
  if (category === 'nutrition_context') return nutritionKnown ? 'applied' : 'not_applicable';
  if (category === 'warmup') return plan?.warmup?.status === 'included' ? 'applied' : 'not_applicable';
  if (category === 'stretching_mobility') return has('stretching') || (plan?.warmup?.items ?? []).some(item => item?.kind === 'dynamic_mobility') ? 'applied' : 'not_used';
  if (category === 'post_workout_stretching') return plan?.postWorkoutStretching?.status === 'included' ? 'applied' : 'not_applicable';
  if (category === 'timed_exercise') return set(row => ['sec', 'seconds'].includes(row.unit)) ? 'applied' : 'not_applicable';
  if (category === 'resistance_modes') return set(row => (row.mode ?? 1) !== 1) ? 'applied' : 'not_used';
  return 'applied'; // unknown use is never declared as "not used"
}
/** One decision per category of this plan. drafted = server draft plus corrections of the model; an applied category without a source is missing. */
export function assembleDecisions(categories, drafted, plan, facts, wording = {}) {
  const byCategory = new Map((drafted ?? []).map(row => [row.category, row])), decisions = [], missing = [];
  for (const row of categories ?? []) {
    const status = categoryStatus(row, plan, facts), hit = byCategory.get(row.category);
    const value = row.exampleValue ?? (status === 'applied' ? wording.value ?? 'Bez zmian względem zapisanego planu; wymieniono jedno ćwiczenie.' : status);
    if (status !== 'applied') { decisions.push({ category: row.category, target: row.exampleTarget, value, status, relationship: 'not_applicable', evidenceIds: [], supportingExcerpts: [], sourceAssessments: [], reasoning: wording.unused ?? 'Ten plan tego nie używa albo zamiana tego nie dotyczy.' }); continue; }
    if (!hit?.evidenceIds?.length) { missing.push(row.category); continue; }
    decisions.push({ ...hit, target: row.exampleTarget, value, status, sourceAssessments: (hit.sourceAssessments ?? []).map(item => ({ ...item, reviewedValue: value })) });
  }
  return { decisions, missing };
}

/** Only the chosen day, or the plan itself. The plan is edited for one day only when every other month was read and has no date of it. */
export function swapScope({ scope, date, programCode, reservations, unreadMonths = [] }) {
  const own = [...new Set(reservations.filter(row => row.code === programCode).map(row => row.date))].sort();
  if (scope === 'all') return { mode: 'edit', dates: own };
  const others = own.filter(day => day !== date);
  return others.length || unreadMonths.length ? { mode: 'one-day-copy', date, otherDates: others } : { mode: 'edit', dates: own };
}
export const otherPlansQuestion = (plans, language) => ({ field: 'other_program_codes', multiSelect: true, text: textOf(language).others, options: plans.map(row => ({ value: row.program_code, label: row.name + ' (' + row.upcoming + ')' })) });
export const scopeQuestion = ({ date, dates, plans = 1, language = 'pl' }) => { const t = textOf(language); return { field: 'scope', text: t.scope, options: [...(date ? [{ value: 'day', label: t.day(date) }] : []), { value: 'all', label: t.all(dates.length, plans) }] }; };
export const startKgQuestion = language => ({ field: 'start_kg', text: textOf(language).startKg });
export { titleKey };
