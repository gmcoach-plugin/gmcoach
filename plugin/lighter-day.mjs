// 745: one planned workout made easier after a bad night, fatigue or an infection. Pure logic: the safety gate and the changed plan.
// Every main exercise stays; there are fewer sets and more reserve (or a lower %1RM). The plan of the cycle, its other dates and its
// progression are never touched: the caller saves the result as a copy for one day (the mechanism of 744).
import { openSymptom, symptomStopText, splitMovementConfirmations, textKey } from './injury-safety.mjs';
import { overrideAuthorizes, recordOverride } from './user-override.mjs';
import { needsClearance, CLEARANCE_NOTE } from './health-conditions.mjs';
import { allowedPercents } from './percent-1rm.mjs';
import { isTimedSet } from './catalog-units.mjs';
import { isDropRow, ordinaryRest } from './set-rests.mjs';
import { floorKg } from './rotation-loads.mjs';

export const LIGHTER_REASONS = ['poor_sleep', 'fatigue', 'stress', 'after_infection'];
export const LIGHTER_SYMPTOMS = ['none', 'chest_pain', 'fainting', 'breathlessness', 'fever', 'still_ill', 'new_pain'];
export const LIGHTER_LEVELS = ['light', 'very_light'];
/** Share of the sets that goes, extra reserve, percent points down, kg factor and share of a long cardio set. */
const DOSE = { light: { cut: 1 / 3, reserve: 1, percent: 5, kg: 0.95, time: 0.75 }, very_light: { cut: 1 / 2, reserve: 2, percent: 10, kg: 0.9, time: 0.5 } };
const TEXT = {
  pl: {
    ask: 'Czy masz teraz któryś z tych objawów?', labels: { none: 'Żaden z nich', chest_pain: 'Ból w klatce piersiowej', fainting: 'Omdlenie albo zawroty głowy', breathlessness: 'Duszność w spoczynku albo kołatanie serca', fever: 'Gorączka', still_ill: 'Infekcja jeszcze trwa', new_pain: 'Nowy ból stawu lub mięśnia' },
    urgent: 'Dziś nie trenuj. Ból w klatce, omdlenie, duszność w spoczynku lub kołatanie serca wymagają pilnego kontaktu z lekarzem; przy silnych objawach dzwoń pod numer alarmowy 112. Niczego nie zmieniono w planie.',
    ill: 'Dziś nie trenuj. Gorączka albo trwająca infekcja to czas na odpoczynek, a nie lżejszy trening. Skontaktuj się z lekarzem, zwłaszcza gdy objawy są silne lub nie mijają, i wróć do ćwiczeń dopiero po ich ustąpieniu. Niczego nie zmieniono w planie.',
    pain: 'Mniejsza liczba serii nie rozwiązuje nowego bólu. Pomiń bolesne ćwiczenie albo wymień je na ten dzień (gm_coach_swap_exercise, reason=pain).'
  },
  en: {
    ask: 'Do you have any of these symptoms now?', labels: { none: 'None of them', chest_pain: 'Chest pain', fainting: 'Fainting or dizziness', breathlessness: 'Breathlessness at rest or palpitations', fever: 'Fever', still_ill: 'The infection is not over', new_pain: 'New joint or muscle pain' },
    urgent: 'Do not train today. Chest pain, fainting, breathlessness at rest or palpitations need urgent contact with a doctor; with severe symptoms call the emergency number (112). Nothing was changed in the plan.',
    ill: 'Do not train today. Fever or an ongoing infection calls for rest, not for a lighter workout. Contact a doctor, especially when the symptoms are strong or do not pass, and return only after they are gone. Nothing was changed in the plan.',
    pain: 'Fewer sets do not solve a new pain. Skip the painful exercise or swap it for this day (gm_coach_swap_exercise, reason=pain).'
  }
};
/** null = go on; otherwise a question or a stop. Without an answer about the symptoms nothing is prepared. */
/** A warning symptom written in the profile stops like the one chosen in the question (one dictionary: warning-symptoms.mjs). */
export function profileSymptomGate(profileData, language = 'pl') {
  const hit = openSymptom(profileData?.injuryLimitations); if (!hit) return null;
  // 745: the user's explicit order (userOverride) goes on, with the risk written down
  if (overrideAuthorizes('warning_symptom')) { recordOverride('warning_symptom', symptomStopText(hit, language)); return null; }
  return { status: 'stop', reason: 'red_flags', guardCode: 'warning_symptom', message: symptomStopText(hit, language) + (language === 'en' ? ' Nothing was changed.' : ' Niczego nie zmieniono.'), options: wayOn(language, splitMovementConfirmations(profileData.injuryLimitations).text) };
}
/** Every stop names what can be done now. */
const wayOn = (language, text) => language === 'en' ? [
  { value: 'cleared', label: 'It was examined or has passed and a doctor agreed', how: 'With the user\'s consent save the profile (gm_coach_save_training_profile) with injuryLimitations = the same text + " Objaw zbadany, lekarz pozwolił na trening: „' + textKey(text) + '”." and repeat.' },
  { value: 'rest', label: 'Rest today, move the workout', how: 'gm_coach_missed_workouts' }, { value: 'override', label: 'Go on anyway, at my own risk', how: 'The same call with userOverride {authorized:true, codes:["warning_symptom"], reason: the user\'s words}.' }] : [
  { value: 'cleared', label: 'Objaw jest zbadany albo minął, a lekarz pozwolił', how: 'Za zgodą użytkownika zapisz profil (gm_coach_save_training_profile): injuryLimitations = ten sam opis + „Objaw zbadany, lekarz pozwolił na trening: „' + textKey(text) + '”.” i powtórz.' },
  { value: 'rest', label: 'Dziś odpoczywam, przełóż trening', how: 'gm_coach_missed_workouts' }, { value: 'override', label: 'Chcę mimo to, na własne ryzyko', how: 'To samo wywołanie z userOverride {authorized:true, codes:["warning_symptom"], reason: słowa użytkownika}.' }];
/** 745: with a condition that needs a doctor's consent the day gets the smallest dose and says so. */
export function profileHealthCare(profileData, language = 'pl') {
  return needsClearance([profileData?.injuryLimitations, profileData?.healthNotes, profileData?.medicalConditions]) ? { level: 'very_light', healthNote: (CLEARANCE_NOTE[language] ?? CLEARANCE_NOTE.pl) + (language === 'en' ? '. This version is the smallest dose; talk to your doctor about training.' : '. Ta wersja ma najmniejszą dawkę; skonsultuj trening z lekarzem prowadzącym.') } : null;
}
export function lighterGate({ symptoms, language = 'pl' } = {}) {
  const t = TEXT[language] ?? TEXT.pl, has = (...list) => list.some(name => symptoms.includes(name));
  if (!Array.isArray(symptoms) || !symptoms.length) return { status: 'needs_answer', question: { field: 'symptoms', text: t.ask, multiple: true, options: LIGHTER_SYMPTOMS.map(value => ({ value, label: t.labels[value] })) } };
  if (has('chest_pain', 'fainting', 'breathlessness')) {
    if (overrideAuthorizes('warning_symptom')) recordOverride('warning_symptom', t.urgent);
    else return { status: 'stop', reason: 'red_flags', guardCode: 'warning_symptom', message: t.urgent, options: [{ value: 'rest', label: language === 'en' ? 'Rest and move the workout' : 'Odpoczywam, przełóż trening', how: 'gm_coach_missed_workouts' }, { value: 'later', label: language === 'en' ? 'It has passed and a doctor agreed' : 'Minęło i lekarz pozwolił', how: language === 'en' ? 'Repeat with symptoms:["none"] after the user says so.' : 'Po takich słowach użytkownika powtórz z symptoms:["none"].' }, { value: 'override', label: language === 'en' ? 'Go on anyway, at my own risk' : 'Chcę mimo to, na własne ryzyko', how: 'userOverride {authorized:true, codes:["warning_symptom"], reason}' }] };
  }
  if (has('fever', 'still_ill')) return { status: 'stop', reason: 'illness', message: t.ill, nextStep: 'Termin można przenieść po wyzdrowieniu: gm_coach_missed_workouts.' };
  if (has('new_pain')) return { status: 'stop', reason: 'new_pain', message: t.pain, nextStep: 'Zapytaj, co boli i przy którym ćwiczeniu, i od razu wywołaj gm_coach_swap_exercise (action=propose, reason=pain, scope=day): zamiennik na tę samą partię. Reszta treningu zostaje.' };
  return null;
}

const keep = (count, cut) => count <= 1 ? count : Math.max(count >= 3 ? 2 : cut < 0.5 ? count : 1, count - Math.max(1, Math.round(count * cut)));
const SERVER_LOADS = ['weightKg', 'loadEstimate', 'calculatedLoad', 'loadUnit', 'serializedDisplayWeight', 'serializedDisplayUnit', 'apiLoadNormalized', 'requestedWeight'];
function easierSet(set, exercise, dose, isDeload) {
  if (isTimedSet(set)) return { ...set };
  const out = { ...set };
  if (Number.isSafeInteger(set.rirTarget)) out.rirTarget = Math.max(set.rirTarget, Math.min(isDeload ? 5 : 4, set.rirTarget + dose.reserve));
  if (isDeload) return out; // the week is already lighter: its loads stay
  if (Number.isFinite(set.percent1RM)) {
    const list = allowedPercents(exercise.smartRmPresetName ?? 'Gain Muscle'), lower = list.filter(value => value <= set.percent1RM - dose.percent).at(-1) ?? list[0];
    if (lower < set.percent1RM) Object.assign(out, { percent1RM: lower, percentReason: 'Lżejszy dzień: ' + set.percent1RM + '% → ' + lower + '% 1RM, tylko w tym terminie.' });
  }
  const weight = set.weight ?? set.weightKg;
  if (weight > 0) { for (const key of SERVER_LOADS) if (key !== 'weightKg' || set.weight > 0) delete out[key]; const kg = (set.weightUnit ?? 'kg') === 'kg', value = kg ? floorKg(weight * dose.kg) : Math.floor(weight * dose.kg); if (value > 0) out[set.weight > 0 ? 'weight' : 'weightKg'] = value; }
  return out;
}

/** → { plan, rows:[{exercise, before, after}], changed }. The input plan is not modified. */
export function lightenPlan(plan, { level = 'light', isDeload = plan?.isDeload === true } = {}) {
  const dose = DOSE[level] ?? DOSE.light, copy = structuredClone(plan), rows = [], blocks = copy.supersetBlocks ?? [], ids = row => row.entryId ?? row.id;
  const blockOf = row => blocks.find(block => (block.members ?? []).some(member => member.exerciseId === ids(row)));
  const roundsOf = row => { const work = row.sets.filter(set => !isDropRow(set)), sides = new Set(work.map(set => set.side ?? 0)); return Math.max(...[...sides].map(side => work.filter(set => (set.side ?? 0) === side).length)); };
  const main = (copy.exercises ?? []).filter(row => (row.section ?? 'main') === 'main' && row.sets?.length), target = new Map(main.map(row => [row, keep(roundsOf(row), dose.cut)]));
  // the members of a superset run round by round, so they keep the same number of sets
  for (const block of blocks) { const members = main.filter(row => blockOf(row) === block); if (!members.length) continue; const rounds = Math.min(...members.map(row => target.get(row))); for (const row of members) target.set(row, rounds); if (block.rounds !== undefined) block.rounds = rounds; }
  for (const row of main) {
    const before = row.sets, usual = ordinaryRest(before), seen = new Map(), inBlock = Boolean(blockOf(row)), kept = [];
    before.forEach((set, index) => {
      if (isDropRow(set)) return;
      const side = set.side ?? 0, count = (seen.get(side) ?? 0) + 1; seen.set(side, count);
      if (count > target.get(row)) return;
      const next = easierSet(set, row, dose, isDeload);
      // a short rest that led into a removed drop set or cluster part becomes an ordinary one
      if (!inBlock && isDropRow(before[index + 1]) && usual !== null) next.restSeconds = usual;
      kept.push(next);
    });
    if (!inBlock && usual !== null && kept.at(-1).restSeconds <= 30 && !kept.at(-1).side && !isTimedSet(kept.at(-1))) kept.at(-1).restSeconds = usual;
    if (kept.length === 1 && before.length === 1 && isTimedSet(kept[0]) && kept[0].durationSeconds >= 300) kept[0].durationSeconds = Math.max(180, Math.round(kept[0].durationSeconds * dose.time / 60) * 60);
    row.sets = kept;
    rows.push({ exercise: row.title, before: describe(before), after: describe(kept) });
  }
  const changed = rows.some(row => row.before !== row.after);
  return { plan: copy, rows, changed };
}
function describe(sets) {
  const span = list => { const values = [...new Set(list.filter(value => value !== undefined && value !== null))]; return !values.length ? null : values.length === 1 ? String(values[0]) : Math.min(...values) + '–' + Math.max(...values); };
  const timed = sets.every(isTimedSet), work = sets.filter(set => !isDropRow(set)), drops = sets.length - work.length, percent = span(work.map(set => set.percent1RM)), kg = span(work.map(set => set.weight ?? set.weightKg)), reserve = span(work.map(set => set.rirTarget));
  return work.length + ' × ' + (timed ? span(work.map(set => set.durationSeconds)) + ' s' : span(work.map(set => set.reps))) + (percent ? ' @ ' + percent + '% 1RM' : kg ? ' @ ' + kg + ' ' + (work[0].weightUnit ?? 'kg') : '') + (reserve ? ', zapas ' + reserve : '') + (drops ? ' + drop set' : '');
}
/** Made by this tool before: lowering it again would add up both cuts. */
export const isLighterCopy = plan => /^Lżejsza wersja treningu/.test(plan?.rationale ?? '') || (plan?.exercises ?? []).some(row => (row.sets ?? []).some(set => /^Lżejszy dzień:/.test(set.percentReason ?? '')));
/** Text for a warm-up dose is not touched; the reason goes to the rationale of the copy. */
export const lighterRationale = (name, date, reason, level) => 'Lżejsza wersja treningu „' + name + '” tylko na ' + date + ' (' + ({ poor_sleep: 'słaby sen', fatigue: 'zmęczenie', stress: 'stres', after_infection: 'powrót po infekcji' })[reason] + '): ' + (level === 'very_light' ? 'około połowa serii i zapas większy o 2' : 'około jedna trzecia serii mniej i zapas większy o 1') + ' powt.; główne ćwiczenia zostają, reszta cyklu bez zmian.';
