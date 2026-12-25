// 745: a short calibration session for the exercises of a plan whose 1RM is not known. A few key lifts, graded sets up to 8 reps with
// 3 reps in reserve, never a maximal attempt; the 1RM is an estimate from the finished set and the reserve the user reports.
// QuickTest (gm_coach_prepare_quick_test_preview) checks three presets with one set each and cannot hold graded sets, so this session
// is a normal plan and goes through the normal preview, science gate, consent and write.
import { exerciseTraits } from './exercise-rotation.mjs';
import { validateMovementRestrictions, hasOpenDescription, openSymptom } from './injury-safety.mjs';
import { healthConditions, CLEARANCE_NOTE } from './health-conditions.mjs';
import { PERCENT_1RM_BY_RM_LEVEL as CURVE } from './percent-1rm.mjs';
import { performedSets } from './workout-correction.mjs';

/** Big loaded lifts, the most useful first; one exercise per movement. */
const KEY = ['squat', 'chest_press', 'horizontal_pull', 'deadlift', 'hinge', 'shoulder_press', 'vertical_pull', 'hip_thrust', 'lunge', 'high_row', 'narrow_press'];
const HOW = 'Smart RM: ustaw ciężar na maszynie sam. Zacznij wyraźnie za lekko, w każdej serii trochę dołóż i skończ, gdy zostają 2–3 powtórzenia zapasu. Bez prób maksymalnych; ból = przerwij.';
export const DECLINED_NOTE = 'Bez kalibracji: plan zostaje w Smart RM. W pierwszej serii ustaw ręcznie spodziewany ciężar i zostaw 3–4 powtórzenia zapasu; za lekko: dodaj 5–10%, za ciężko: odejmij.';
const isKnown = (row, known) => known.some(item => item.value > 0 && (item.actionLibraryId ? item.actionLibraryId === row.actionLibraryId : item.groupId === row.id));
/** 1RM values of the profile and of the account in one shape. A working set counts too: the plan can derive a 1RM from it. */
export const anchorValues = anchors => (anchors ?? []).map(row => ({ groupId: row.groupId, actionLibraryId: row.actionLibraryId ?? null, value: row.oneRepMax ?? row.workingWeight ?? 0 }));

/** Key lifts of the plan without a 1RM. rows: catalog resolver rows; limit 3 for a gentle session, 4 otherwise. */
export function calibrationTargets(rows, known, { limit = 4 } = {}) {
  const pool = [], seen = new Set(), missing = [];
  for (const row of rows) {
    if (!row || seen.has(row.actionLibraryId) || isKnown(row, known)) continue;
    seen.add(row.actionLibraryId);
    const traits = exerciseTraits(row, 'main'); if (traits.loaded === false || [4, 5, 6].includes(row.dataStatType)) continue;
    missing.push(row.title);
    const rank = KEY.indexOf(traits.family);
    if (rank >= 0 && !traits.plyo && !traits.combo) pool.push({ row, rank, family: traits.family });
  }
  const picked = [];
  for (const item of pool.sort((a, b) => a.rank - b.rank)) if (picked.length < limit && !picked.some(other => other.family === item.family)) picked.push(item);
  return { targets: picked.map(item => item.row), missing };
}

/** The shared curve starts at 4 reps. One rep to failure is the 1RM itself; 2 and 3 follow Brzycki, which meets the curve at 4. */
const PERCENT = { ...CURVE, 1: 100, 2: 97.2, 3: 94.4 };
/** The movement check judges restrictions, so "nothing hurts" is unknown to it. Only a text made of nothing but such sentences counts. */
const plain = text => text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '').replace(/\(deklaracja uzytkownika\)/g, '').trim();
const PAIN_FREE = /^(?:(?:teraz|obecnie|aktualnie|now|currently) )?(?:nic (?:mnie |mi )?(?:teraz |obecnie |aktualnie |juz )?nie (?:boli|dolega)|nie boli mnie nic|nie mam (?:zadnych |zadnego )?(?:boli|bolu|dolegliwosci)|bez (?:bolu|dolegliwosci)|nothing hurts|no pain|pain free|i have no pain)(?: (?:teraz|obecnie|aktualnie|now|currently))?$/;
const isPainFree = text => { const parts = plain(text).split(/[.,;!\n]+/).map(part => part.trim()).filter(Boolean); return parts.length > 0 && parts.every(part => PAIN_FREE.test(part) || validateMovementRestrictions(part, []).status === 'allowed'); };

/** none = no test, gentle = fewer exercises and sets with more reserve. */
export function calibrationMode(profileData = {}, { symptoms = [] } = {}) {
  if (symptoms.some(name => name !== 'none')) return { mode: 'none', reason: 'objawy' };
  if (openSymptom(profileData.injuryLimitations)) return { mode: 'none', reason: 'objaw alarmowy w profilu' };
  const stated = [profileData.injuryLimitations, profileData.healthNotes, profileData.medicalConditions].flat().filter(text => typeof text === 'string'), conditions = stated.flatMap(text => healthConditions(text));
  const limits = String(profileData.injuryLimitations ?? '').trim(), reasons = [];
  if (!['intermediate', 'advanced'].includes(profileData.experienceLevel)) reasons.push('początkujący albo nieznany staż');
  if (limits && validateMovementRestrictions(limits, []).status !== 'allowed' && (!isPainFree(limits) || hasOpenDescription(limits)) || conditions.length) reasons.push('uraz lub choroba w profilu');
  if (profileData.ageYears >= 65) reasons.push('wiek');
  return reasons.length ? { mode: 'gentle', reason: reasons.join(', '), ...(conditions.some(row => row.level === 'clearance') ? { healthNote: CLEARANCE_NOTE.pl + '. Test jest łagodny; przed nim zapytaj lekarza prowadzącego, a bez jego opinii zostań przy Smart RM z dużym zapasem.' } : {}) } : { mode: 'standard' };
}

/** A complete preview input: every exercise in Smart RM, percent chosen by the server from reps + reserve, last set 8 reps. */
export function calibrationPlan(rows, { mode = 'standard' } = {}) {
  const steps = mode === 'gentle' ? [[10, 5], [8, 4]] : [[10, 5], [8, 4], [8, 3]];
  return {
    rationale: 'Sesja kalibracyjna: kilka głównych ćwiczeń bez znanego 1RM, serie stopniowane do 8 powtórzeń z zapasem ' + steps.at(-1)[1] + ', bez prób maksymalnych. Wynik posłuży do oszacowania 1RM i ciężarów w planie. ' + HOW,
    supersetBlocks: [],
    exercises: rows.map(row => ({ id: row.id, entryId: row.id, actionLibraryId: row.actionLibraryId, title: row.title, section: 'main', loadType: 'smart-rm', smartRmPresetName: 'Gain Muscle', setSchemeReason: 'Serie stopniowane: każda trochę cięższa, ostatnia służy do oszacowania 1RM.',
      sets: steps.map(([reps, rirTarget]) => ({ unit: 'reps', reps, rirTarget, mode: 1, restSeconds: 120 })) })),
    warmup: { status: 'omitted_user_preference', omissionReason: 'Pierwsze, lekkie serie stopniowane są rozgrzewką do każdego ćwiczenia; krótką rozgrzewkę ogólną zrób przed startem.', items: [] },
    postWorkoutStretching: { status: 'omitted_user_preference', omissionReason: 'Krótka sesja testowa bez rozciągania.', items: [] }
  };
}

/**
 * One exercise → { status:'estimated', oneRepMaxKg, from } or a reason why not. reserve = reps left in the last set, said by the user;
 * without it nothing is estimated. sets: [{kg, reps}].
 */
export function estimateOneRepMax({ sets, reserve }) {
  const worked = (sets ?? []).filter(set => set.kg > 0 && Number.isSafeInteger(set.reps) && set.reps > 0), last = worked.at(-1);
  if (!last) return { status: 'no_data', message: 'Brak kg albo powtórzeń ostatniej serii.' };
  if (!Number.isSafeInteger(reserve) || reserve < 0) return { status: 'needs_reserve', message: 'Ile powtórzeń zapasu zostało w ostatniej serii?' };
  const level = last.reps + reserve;
  if (reserve > 5 || level > 15) return { status: 'too_light', message: 'Seria była za lekka, by wiarygodnie oszacować 1RM. Następnym razem dołóż ciężar.' };
  const percent = PERCENT[level], value = last.kg * 100 / percent;
  return { status: 'estimated', oneRepMaxKg: Math.round(value * 2) / 2, from: { kg: Math.round(last.kg * 10) / 10, reps: last.reps, reserve }, accuracy: level > 12 ? 'low' : 'normal' };
}
/** Performed sets of a session readback in the shape above; both sides of a one-sided exercise: the weaker last set. */
export function setsOf(exercise) {
  const bySide = new Map();
  for (const set of performedSets(exercise)) if (!set.seconds && set.kg > 0 && set.amount > 0) bySide.set(set.side, [...(bySide.get(set.side) ?? []), { kg: set.kg, reps: set.amount }]);
  return [...bySide.values()].sort((a, b) => a.at(-1).kg * (1 + a.at(-1).reps / 30) - b.at(-1).kg * (1 + b.at(-1).reps / 30))[0] ?? [];
}
/** New estimates replace only the anchor of the same exercise; a 1RM the user reported himself is kept unless he agrees to replace it. */
export function mergeAnchors(existing, rows, { replaceReported = false } = {}) {
  const out = [...(existing ?? [])], kept = [];
  for (const row of rows) {
    const index = out.findIndex(old => old.groupId === row.groupId && (old.actionLibraryId ?? row.actionLibraryId) === row.actionLibraryId), old = out[index];
    if (old && old.anchorKind !== 'estimated-e1RM' && !replaceReported) { kept.push(row.exerciseName); continue; }
    if (old) out.splice(index, 1);
    out.push(row);
  }
  return { anchors: out, kept };
}

// ---------- proposal in the plan preview ----------
const declined = new Set();
export const declineCalibration = profile => { declined.add(profile); };
/** null, or a short offer for the preview of a new plan. A refusal is remembered until the server restarts. */
export function calibrationOffer(sessionTemplates, { oneRepMaxOf, resolve, profile } = {}) {
  if (typeof resolve !== 'function' || (profile ? declined.has(profile) : declined.size > 0)) return null;
  const rows = [], known = [];
  for (const row of (sessionTemplates ?? []).flatMap(item => item?.plan?.exercises ?? [])) {
    if ((row.section ?? 'main') !== 'main' || row.loadType !== 'smart-rm') continue;
    const hit = resolve(row.actionLibraryId); if (hit?.status !== 'resolved') continue;
    if (oneRepMaxOf(row) > 0) known.push({ actionLibraryId: hit.actionLibraryId, value: 1 }); else rows.push(hit);
  }
  const { targets } = calibrationTargets(rows, known);
  if (!targets.length) return null;
  return { tool: 'gm_coach_calibration_session', exercise_ids: targets.map(row => row.actionLibraryId), missing1RM: targets.map(row => row.title), ask: 'Zapytaj raz przed zapisem: krótka sesja kalibracyjna (bez maksów) czy od razu plan? Odmowa: action=decline i plan jak dotąd w Smart RM.' };
}
