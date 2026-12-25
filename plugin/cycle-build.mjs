// 704: gm_coach_build_cycle — deterministic compiler from a compact coaching description to the existing
// speediance_preview_training_cycle input (sessionTemplates + blocks). The model makes only coaching decisions
// (exercises, sets, reps/time, RIR, rest, mode, techniques, block changes, deload size, scientific assessments);
// the server derives entry ids, catalog variants, presets for rep ranges, allowed %1RM levels, warmup/stretching
// sections, superset blocks, default organization, deload comparison and the scientific skeleton. Nothing here
// approves science or relaxes a guard: the compiled input runs through the unchanged full preview path.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { allowedPercents, getReferenceClientRmPresetRules, recommendReferenceClientRmPresetForReps, resolvePercent1RMSet, validateReferenceClientRmLevel } from './program-payload.mjs';
import { compareWeeklyPrescriptions, prescriptionProgressionLevers, repsToFailureAt, doseFeasible, doseRirGap, doseTooLight } from './training-cycle-prescription.mjs';
import { inferSmartRmPresetName, isBodyCompositionGoal, goalInterpretation } from './goal-preset-routing.mjs';
import { adaptToLimitations, carefulEntry } from './pain-plan.mjs';
import { readLimitations } from './injury-safety.mjs';
import { HEALTH_READING_SCHEMA } from './health-reading.mjs';
import { fitToTime, timeFitText, timeQuestion, withEntryIds } from './time-fit.mjs';
import { MOVE_VALUES } from './pain-levels.mjs';
import { goalQuestion, movementQuestion, symptomDigest, confirmedInjuryText, movementExclusions, movementAllowed, resolverWithoutRestricted } from './build-questions.mjs';
import { expandCycleTemplatesCollect, checkPlanDraft, groupDraftIssues, dropSetLoadCheck, dropSetHint, effectivePercent1RM, sessionWorkSeconds, withUnilateralLookup, currentUnilateralLookup } from './cycle-session-templates.mjs';
import { deriveExpectedEvidenceBindings, normalizeTrainingEvidence, TRAINING_EVIDENCE_CATEGORIES, countExcerptWords, EXCERPT_MIN_WORDS, EXCERPT_MAX_WORDS } from './training-evidence.mjs';
import { normalizeSupersetBlocks } from './superset-serialization.mjs';
import { applyCircuits, circuitPreview, isCircuitBlock, deloadRounds } from './circuit-training.mjs';
import { proposeSupersets, applySupersetSuggestions, supersetPairCompatibility } from './superset-pairing.mjs';
import { cycleTag, cycleBaseName, resolveNameLanguage, cycleTagOfArgs, parseTemplateName } from './cycle-template-names.mjs';
import { holidayConflicts } from './polish-holidays.mjs';
import { nutritionContextEvidenceRequirement } from './coaching-profile.mjs';
import { autoDraftScience, DRAFT_MARK } from './science-autodraft.mjs';
import { exerciseTraits, rotationExclusions, pickReplacement, titleKey } from './exercise-rotation.mjs';
import { supersetRests } from './superset-serialization.mjs';
import { createBuildBasis } from './cycle-build-basis.mjs';
import { lowAgainstPlan, relatedOneRepMax, implausiblyLow, statedOneRm, floorKg, ESTIMATE_SOURCE, SMART_RM_LEGEND } from './rotation-loads.mjs';
import { loadNoteLines } from './load-adjustment-notes.mjs';
import { addWorkSets, seriesLabel } from './set-rests.mjs'; // 744
import { catalogUnit, unitUnconfirmed, timedSubstitutes, repsInsteadOfSeconds } from './catalog-units.mjs'; // 744
import { alignSupersetRounds, givenSetCounts, isCircuit, pairExtraSets } from './superset-rounds.mjs'; // 745
import { addForearmRows, decideForearms, isForearmTitle, materializeForearms } from './forearm-defaults.mjs'; // 745
import { applyDoseDefaults, applyReturnWeek, DOSE_FIX_CODES, DOSE_RULES, isCarefulStart, previousWeeklyVolume, trainingBreakOf } from './dose-defaults.mjs'; // 745
import { isReadGatedRow, readGatedExercises, readGatedWarning } from './read-gated-accessories.mjs';
import { CONTINUATION_SCHEMA, answerKey, comparePlans, continuationAnswer, continuationQuestion, historyRefused, interviewQuestion, joinQuestions, previousPlanOf, refreshPlan, settingsIssues, settingsQuestion, undoRefresh, withAskText } from './continuation-plan.mjs'; // 745

export const BUILD_RESULT_MAX_BYTES = 24_000;
// 707: first needs_fixes and the preview result stay under 12 KB, continuation results under 8 KB; verbose:true up to 48 KB.
export const BUILD_FIRST_RESULT_MAX_BYTES = 12_000;
// 718 (eval 1.0.717: call 1 ~23 KB): the needs_science result (steps + one ready call) is bounded to 14 KB.
export const BUILD_SCIENCE_RESULT_MAX_BYTES = 14_000;
export const BUILD_CONTINUATION_MAX_BYTES = 8_000;
// 740: preview of a rotated plan (each block has its own exercises, so fewer rows repeat)
export const BUILD_ROTATED_RESULT_MAX_BYTES = 18_000;
// 745: isolations progress in every block, so the tables of the later blocks have more changed rows
export const BUILD_PROGRESS_RESULT_MAX_BYTES = 14_000;
export const BUILD_VERBOSE_MAX_BYTES = 48_000;
const ID = /^[A-Za-z0-9._-]{1,60}$/;
const PRESET_GOAL = { 'Gain Muscle': 'hypertrophy', Strength: 'strength', Stamina: 'endurance' };
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const isObj = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;

// ---------- science library (versioned, digest-bound; sources retrieved earlier by the PubMed tools) ----------
let libraryCache = null;
export function loadScienceLibrary() {
  if (libraryCache) return libraryCache;
  const raw = readFileSync(new URL('./science-library.json', import.meta.url), 'utf8');
  const data = JSON.parse(raw);
  libraryCache = Object.freeze({ ...data, digest: createHash('sha256').update(raw).digest('hex').slice(0, 32) });
  return libraryCache;
}
export function librarySourcesFor(categories, library = loadScienceLibrary()) {
  const wanted = new Set(categories);
  return (library.sources ?? []).filter(source => source.categories.some(category => wanted.has(category)))
    .map(source => ({ researchSourceId: source.researchSourceId, title: source.title, url: source.url, publicationDate: source.publicationDate, population: source.population,
      categories: source.categories.filter(category => wanted.has(category)), candidateExcerpts: source.candidateExcerpts ?? {}, usableAfterFreshBatch: true }));
}

// ---------- movement patterns ----------
const PATTERNS = [
  ['rear_delt', /rear delt|face pull|reverse fly/i, 'shoulders_rear', 'pull'],
  ['lateral_delt', /lateral raise|side raise|upright row/i, 'shoulders_side', 'push'],
  ['chest_isolation', /\bfly\b|flye|crossover|pec deck/i, 'chest', 'push'],
  ['vertical_push', /shoulder press|overhead press|military press|arnold|pike push/i, 'shoulders_front', 'push'],
  ['horizontal_push', /bench press|chest press|push[- ]?up|dip\b|floor press/i, 'chest', 'push'],
  ['vertical_pull', /pulldown|pull[- ]?up|chin[- ]?up|pull[- ]?down/i, 'back', 'pull'],
  ['horizontal_pull', /\brow\b|rowing/i, 'back', 'pull'],
  ['knee_flexion', /leg curl|hamstring curl|nordic/i, 'hamstrings', 'lower'],
  ['hinge', /deadlift|\brdl\b|hip thrust|good morning|glute bridge|hip hinge|kettlebell swing/i, 'glutes_hamstrings', 'lower'],
  ['knee_extension', /leg extension|knee extension/i, 'quads', 'lower'],
  ['squat', /squat|lunge|leg press|step[- ]?up|split squat/i, 'quads', 'lower'],
  ['calves', /calf/i, 'calves', 'lower'],
  ['forearm', /\bwrist (?:reverse )?curl|\breverse wrist curl|\bforearm curl|\bwrist (?:flexion|extension)/i, 'forearms', 'other'], // 745: neither push nor pull volume, never biceps
  ['triceps', /tricep|push ?down|skull|french press|kickback/i, 'triceps', 'push'],
  ['biceps', /curl/i, 'biceps', 'pull'],
  ['core', /plank|crunch|oblique|\babs?\b|sit[- ]?up|leg raise|dead bug|pallof|rollout/i, 'core', 'core']
];
// 713 (live 1.0.712: "Kneeling Tricep Rope Hammer Curl" and "Kneeling Tricep Rope Crunch" counted as triceps): "Tricep(s)
// Rope/Bar" names the attachment, not the muscle. The movement words of the rest of the name decide first; the full name
// (e.g. "Tricep Rope Overhead Extension") only when the rest names no movement.
const ATTACHMENT = /\btriceps?[- ](rope|bar|v[- ]?bar)\b/gi;
function patternOf(name) {
  for (const [pattern, regex, muscle, side] of PATTERNS) if (regex.test(name)) return { pattern, muscle, side };
  return null;
}
export function movementPattern(title) {
  const name = String(title ?? '');
  return patternOf(name.replace(ATTACHMENT, '$1')) ?? patternOf(name) ?? { pattern: 'other', muscle: 'other', side: 'other' };
}

// ---------- catalog resolution ----------
const norm = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Deterministic catalog resolver: numeric actionLibraryId or exact (normalized) title; otherwise candidates. */
// 708: one rule, the same as the preview validator (assertLoadTypeMatchesMovementKind): a catalog movement kind other than
// strength (recovery, bodyweight, mat/Pilates) never takes external resistance → loadType bodyweight, no weight.
const KIND_LOAD = { bodyweight: 'bodyweight', recovery: 'bodyweight', mat: 'bodyweight', pilates: 'bodyweight' };
export function catalogLoadType(kind) { return KIND_LOAD[String(kind ?? '').trim().toLowerCase()]; }
const MUSCLE_PL = { shoulders_rear: 'tylny bark', shoulders_side: 'boczny bark', shoulders_front: 'przedni bark', chest: 'klatka', back: 'plecy', hamstrings: 'dwugłowe uda', glutes_hamstrings: 'pośladki i dwugłowe', quads: 'czworogłowe', calves: 'łydki', triceps: 'triceps', biceps: 'biceps', forearms: 'przedramiona', core: 'brzuch' };
const RESISTED = new Set(['smart-rm', 'customize-manual', 'fixed-kg', 'profile-auto']);
// 727: catalog dataStatType values observed on timed work (4 = bodyweight hold/core, 5 = mobility/stretch; 6 = Vita is separate).
import { limitMachineLoads, machineLimitsOf, machineModelQuestion } from './machine-limits.mjs'; // 745
import { TIMED_TYPES as TIMED_DATA_STAT_TYPES } from './catalog-types.mjs'; // 745: with 3 = cardio on the machine
// 714: load types whose rep sets the preview requires a rirTarget for (mcp_server needsResearchBackedRir).
const RIR_LOAD_TYPES = new Set(['profile-auto', 'customize-manual', 'smart-rm', 'fixed-kg', 'bodyweight', 'vita']);
export function createCatalogResolver(catalogExercises = []) {
  const byVariant = new Map(), byTitle = new Map(), recoveryRows = [];
  for (const record of catalogExercises) {
    const variants = Array.isArray(record?.actionLibraryVariants) ? record.actionLibraryVariants : [];
    for (const variant of variants) {
      if (!Number.isSafeInteger(variant?.id)) continue;
      const row = { actionLibraryId: variant.id, id: record.id, title: variant.title ?? variant.name ?? record.title, groupTitle: record.title, ...(record.kind !== undefined ? { kind: record.kind } : {}), loadTypeHint: record.loadTypeHint ?? catalogLoadType(record.kind),
        ...(record.dataStatTypeStatus === 'available' && Number.isSafeInteger(record.dataStatType) ? { dataStatType: record.dataStatType } : {}), ...(record.dataStatTypeStatus !== undefined ? { dataStatTypeStatus: record.dataStatTypeStatus } : {}),
        ...(typeof record.mainMuscleGroupName === 'string' ? { muscleGroup: record.mainMuscleGroupName } : {}),
        ...(record.equipmentMetadataAvailable === true && Array.isArray(record.requiredAccessoryIds) ? { requiredAccessoryIds: record.requiredAccessoryIds } : {}),
        // 740: what the block rotation compares (category, one-/two-sided work, cable setup)
        ...(typeof record.category === 'string' ? { category: record.category } : {}), ...(typeof record.catalogUnilateral === 'boolean' ? { unilateral: record.catalogUnilateral } : {}), ...(isObj(record.cableSetup) ? { cableSetup: record.cableSetup } : {}) };
      if (String(record.kind ?? '').toLowerCase() === 'recovery') recoveryRows.push(row);
      byVariant.set(variant.id, [...(byVariant.get(variant.id) ?? []), row]);
      for (const key of new Set([norm(row.title), norm(record.title)])) if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), row]);
    }
  }
  const resolve = rawRef => {
    // 726 (live 1.0.725: "exercise":"424958774411265" → exercise_unknown ×32): a numeric actionLibraryId sent as a string is the id.
    const ref = typeof rawRef === 'string' && /^\d{1,18}$/.test(rawRef.trim()) && Number.isSafeInteger(Number(rawRef.trim())) && byVariant.has(Number(rawRef.trim())) ? Number(rawRef.trim()) : rawRef;
    if (Number.isSafeInteger(ref)) {
      const rows = byVariant.get(ref) ?? [];
      return rows.length === 1 ? { status: 'resolved', ...rows[0] } : rows.length ? { status: 'ambiguous', candidates: rows.slice(0, 5), all: rows } : { status: 'unknown' };
    }
    const key = norm(ref);
    const rows = (byTitle.get(key) ?? []).filter((row, i, all) => all.findIndex(other => other.actionLibraryId === row.actionLibraryId) === i);
    if (rows.length === 1) return { status: 'resolved', ...rows[0] };
    if (rows.length > 1) return { status: 'ambiguous', candidates: rows.slice(0, 5), all: rows };
    const words = key.split(' ').filter(Boolean);
    const near = [];
    for (const [title, list] of byTitle) if (words.length && words.every(word => title.includes(word))) near.push(...list);
    return { status: 'unknown', candidates: near.filter((row, i, all) => all.findIndex(other => other.actionLibraryId === row.actionLibraryId) === i).slice(0, 5) };
  };
  resolve.recoveryRows = recoveryRows;
  // 737: every catalog variant once (accessory rotation between blocks picks alternatives from here).
  resolve.rows = () => { const seen = new Set(), out = []; for (const rows of byVariant.values()) for (const row of rows) if (!seen.has(row.actionLibraryId)) { seen.add(row.actionLibraryId); out.push(row); } return out; };
  return resolve;
}

/** 706: every actionLibraryId of a previous plan (prepare_plan_inputs result) — basis for picking ambiguous variants. */
export function collectActionLibraryIds(value, out = new Set(), depth = 0) {
  if (depth > 12 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) { for (const item of value) collectActionLibraryIds(item, out, depth + 1); return out; }
  for (const [key, field] of Object.entries(value)) {
    if (key === 'actionLibraryId' && Number.isSafeInteger(field)) out.add(field);
    else if (key !== 'variantCandidates') collectActionLibraryIds(field, out, depth + 1);
  }
  return out;
}

// ---------- compiler ----------
/**
 * 715: indexes of main-part entries that are ramp-up sets of a later work entry of the same exercise (kg, no RIR, lighter or equal).
 * 716 (risk of 1.0.715: name vs actionLibraryId of the same exercise → rir_missing): with resolveExercise the same exercise is
 * the same resolved catalog variant (actionLibraryId; an ambiguous name = any of its candidates), not the same literal text.
 */
export function rampUpEntries(list, resolveExercise = null) {
  const idsOf = ref => {
    if (typeof resolveExercise !== 'function') return null;
    let found; try { found = resolveExercise(ref); } catch { return null; }
    const rows = found?.status === 'resolved' ? [found] : found?.status === 'ambiguous' ? found.all ?? found.candidates ?? [] : [];
    const ids = rows.map(row => row?.actionLibraryId).filter(Number.isSafeInteger);
    return ids.length ? new Set(ids) : null;
  };
  const sameExercise = (a, b) => { if (a === b) return true; const x = idsOf(a), y = idsOf(b); return !!x && !!y && [...x].some(id => y.has(id)); };
  const out = [];
  const rowsOf = raw => Array.isArray(raw?.rows) && raw.rows.length ? raw.rows.map(row => ({ ...raw, ...row })) : [raw];
  list.forEach((raw, index) => {
    if (!isObj(raw) || (raw.section ?? 'main') !== 'main' || raw.superset !== undefined) return;
    const rows = rowsOf(raw);
    if (!rows.every(row => Number.isFinite(row.weight) && !Number.isSafeInteger(row.rir) && row.durationSec === undefined && row.technique !== 'dropSet')) return;
    const key = raw.exercise;
    const work = list.slice(index + 1).find(other => isObj(other) && (other.section ?? 'main') === 'main' && sameExercise(other.exercise, key));
    if (!work) return;
    const workRows = rowsOf(work);
    const heavier = workRows.some(row => Number.isSafeInteger(row.rir)) || !workRows.some(row => Number.isFinite(row.weight)) || Math.max(...rows.map(row => row.weight)) < Math.max(...workRows.map(row => Number.isFinite(row.weight) ? row.weight : 0));
    if (heavier) out.push(index);
  });
  return out;
}
function setRows(exercise) {
  // 709: ownLoad marks a load given on the row itself (not inherited from the exercise level) — an explicit choice.
  if (Array.isArray(exercise.rows) && exercise.rows.length) return exercise.rows.map(row => ({ ...exercise, ...row, rows: undefined, ownLoad: isObj(row) && (row.percent1RM !== undefined || row.weight !== undefined) }));
  const count = Number.isSafeInteger(exercise.sets) ? exercise.sets : 1;
  return Array.from({ length: count }, () => ({ ...exercise, ownLoad: exercise.percent1RM !== undefined || exercise.weight !== undefined }));
}
function toSet(row, timed) {
  const set = timed ? { unit: 'sec', durationSeconds: row.durationSec } : { unit: 'reps', reps: row.reps };
  if (!timed && Number.isSafeInteger(row.rir)) set.rirTarget = row.rir;
  set.mode = row.mode ?? 1;
  set.restSeconds = row.restSec ?? (timed ? 30 : 90);
  if (Number.isFinite(row.percent1RM)) set.percent1RM = row.percent1RM;
  if (typeof row.percentReason === 'string' && row.percentReason.trim()) set.percentReason = row.percentReason.trim();
  if (Number.isFinite(row.weight)) { set.weight = row.weight; set.weightUnit = row.weightUnit ?? 'kg'; }
  if (row.technique === 'dropSet' || row.dropSet === true) set.dropSet = true;
  return set;
}
/** 717: graded ramp-up of a main lift: ~40/60/80% of the work kg ×8/5/3 (work kg ≥ 30), else ~50/75% ×8/4; device step 0.5 kg ≤ 10 kg, else 1 kg. */
export function gradedRampUp(workKg) {
  if (!(workKg > 0)) return null;
  const plan = workKg >= 30 ? [[0.4, 8], [0.6, 5], [0.8, 3]] : [[0.5, 8], [0.75, 4]];
  const out = [];
  for (const [factor, reps] of plan) {
    const raw = workKg * factor, step = raw <= 10 ? 0.5 : 1, kg = Math.round(raw / step) * step;
    if (kg > 0 && kg < workKg && (!out.length || kg > out.at(-1).weight)) out.push({ weight: kg, reps });
  }
  return out.length >= 2 ? out : null;
}
/**
 * 731 (plan HIP · Góra B: ramp 50/65/73% 1RM before work at 66% — the last ramp set heavier than the work): ramp-up sets are
 * derived from the work load C (first work set) by plan type, never from fixed %1RM:
 *  hypertrophy C ≤ 70% 1RM: 50% C ×10; C > 70%: 50% C ×8, 70% C ×5;
 *  strength C ≤ 85%: 40% ×8, 60% ×5, 80% ×3; C > 85%: 40% ×6, 55% ×4, 70% ×2, 85% ×1; endurance / deload: none.
 * Hard limit: every ramp set ≤ 90% C and strictly lighter than C.
 */
export const RAMP_LIMIT = 0.9;
export function rampKind(goal = '', deload = false) {
  if (deload) return 'none';
  const preset = inferSmartRmPresetName(String(goal ?? ''));
  return preset === 'Strength' ? 'strength' : preset === 'Stamina' ? 'none' : 'hypertrophy';
}
export function rampPlan(kind, cPercent = null) {
  if (kind === 'none') return [];
  if (kind === 'strength') return Number.isFinite(cPercent) && cPercent > 85 ? [[0.4, 6], [0.55, 4], [0.7, 2], [0.85, 1]] : [[0.4, 8], [0.6, 5], [0.8, 3]];
  return Number.isFinite(cPercent) && cPercent > 70 ? [[0.5, 8], [0.7, 5]] : [[0.5, 10]];
}
export function rampSteps(workKg, kind, cPercent = null) {
  if (!(workKg > 0)) return null;
  const out = [];
  for (const [factor, reps] of rampPlan(kind, cPercent)) {
    const raw = workKg * factor, step = raw <= 10 ? 0.5 : 1;
    let kg = Math.round(raw / step) * step;
    if (kg > workKg * RAMP_LIMIT) kg = Math.floor(workKg * RAMP_LIMIT / step) * step;
    if (kg > 0 && kg < workKg && (!out.length || kg > out.at(-1).weight)) out.push({ weight: kg, reps });
  }
  return out;
}
/**
 * 734 (live 1.0.733: "serie wstępne: brak 1RM" although the 1RM was in the account statistics and in intakeAnswers):
 * the ramp takes the 1RM (kg) in this order: input oneRepMaxes → intakeAnswers.strengthAnchors → stored profile
 * strengthAnchors → account statistics already read in this session (gm_coach_get_strength_profile /
 * speediance_get_exercise_statistics). Each source matches the exact variant (actionLibraryId), then the group, then the name.
 */
export const ONE_RM_SOURCE_ORDER = ['oneRepMaxes', 'intakeAnswers.strengthAnchors', 'profile.strengthAnchors', 'account-statistics'];
function oneRmRows(list, source) {
  const rows = [];
  const items = Array.isArray(list) ? list : isObj(list) ? Object.entries(list).map(([exercise, value]) => isObj(value) ? { exercise, ...value } : { exercise, oneRepMax: value }) : [];
  for (const a of items) {
    if (!isObj(a)) continue;
    const raw = isObj(a.oneRepMax) ? a.oneRepMax : a;
    const value = Number(isObj(a.oneRepMax) ? raw.value : a.oneRepMax ?? a.value);
    if (!(value > 0 && value <= 1000) || (raw.unit ?? a.unit ?? 'kg') !== 'kg') continue;
    const ref = a.exercise ?? a.exerciseName ?? a.name;
    const numeric = Number.isSafeInteger(ref) ? ref : typeof ref === 'string' && /^\d{1,18}$/.test(ref.trim()) && Number.isSafeInteger(Number(ref)) ? Number(ref) : null;
    rows.push({ ...(a.estimate === true || /szac|estimat|poprzedni|z planu|previous plan/i.test(String(a.source ?? '')) || raw.kind === 'estimated' || /estimated/.test(String(a.source ?? '')) ? { estimate: true } : {}), groupId: Number.isSafeInteger(a.groupId) ? a.groupId : null, actionLibraryId: Number.isSafeInteger(a.actionLibraryId) ? a.actionLibraryId : null, anyId: numeric, name: numeric === null && typeof ref === 'string' && ref.trim() ? norm(ref) : typeof a.exerciseName === 'string' ? norm(a.exerciseName) : null, value, source });
  }
  return rows;
}
export function oneRepMaxLayers({ input, profileData, observed, previousMain, savedCycle } = {}) {
  return [oneRmRows(input?.oneRepMaxes, 'oneRepMaxes'), oneRmRows(input?.intakeAnswers?.strengthAnchors, 'intakeAnswers.strengthAnchors'), oneRmRows(profileData?.strengthAnchors, 'profile.strengthAnchors'), oneRmRows(observed, 'account-statistics'), previousPlanOneRms(previousMain), ...(savedCycle?.length ? [oneRmRows(savedCycle, 'saved-cycle-estimate')] : [])];
}
/** 740: last source — kg ÷ %1RM of the same exercise in the previous plan (Smart RM rows of the saved templates). Always marked as an estimate. */
function previousPlanOneRms(previousMain) {
  const best = new Map();
  for (const plan of Array.isArray(previousMain) ? previousMain : []) for (const row of Array.isArray(plan?.main) ? plan.main : []) {
    const kg = /kg/.test(String(row?.load ?? '')) ? parseFloat(row.load) : NaN;
    if (!(kg > 0) || !(row.percent1RM > 0) || !Number.isSafeInteger(row.actionLibraryId)) continue;
    const value = Math.round(kg * 1000 / row.percent1RM) / 10;
    if (!(best.get(row.actionLibraryId) >= value)) best.set(row.actionLibraryId, value);
  }
  return [...best].map(([actionLibraryId, value]) => ({ groupId: null, actionLibraryId, anyId: null, name: null, value, source: 'previous-plan-estimate', estimate: true }));
}
function oneRepMaxOf(ctx, m) {
  if (!m) return null;
  if (Array.isArray(ctx?.oneRepMaxLayers)) {
    const names = new Set([m.title, m.groupTitle].filter(Boolean).map(norm));
    for (const layer of ctx.oneRepMaxLayers) {
      const pick = rows => rows.length ? rows.reduce((best, row) => row.value > best.value ? row : best) : null;
      const hit = pick(layer.filter(row => row.actionLibraryId === m.actionLibraryId || row.anyId === m.actionLibraryId))
        ?? pick(layer.filter(row => row.actionLibraryId === null && (row.groupId === m.id || row.anyId === m.id)))
        ?? pick(layer.filter(row => row.groupId === null && row.actionLibraryId === null && row.anyId === null && row.name && names.has(row.name)));
      if (hit) return { value: hit.value, source: hit.source, ...(hit.estimate ? { estimate: true } : {}) };
    }
  }
  const legacy = ctx?.oneRepMaxes instanceof Map ? ctx.oneRepMaxes.get(m.id) : undefined;
  return legacy > 0 ? { value: legacy, source: 'profile.strengthAnchors' } : null;
}
/** 745: 1RM in kg for the machine limit: a known one, else kg ÷ %1RM of the previous plan. */
function limitPlan(args, ctx, goal) {
  if (!args || !Array.isArray(args.sessionTemplates)) return { args, rows: [], near: [] };
  const previous = ctx?.previousMain instanceof Map ? [...ctx.previousMain.values()] : [], fallback = { oneRepMaxLayers: oneRepMaxLayers({ previousMain: previous }) };
  return limitMachineLoads(args, { limits: ctx?.machineLimits ?? machineLimitsOf(null), goal, oneRepMaxOf: row => (oneRepMaxOf(ctx, row) ?? oneRepMaxOf(fallback, row))?.value ?? null, unilateralOf: row => typeof ctx?.resolveExercise === 'function' && ctx.resolveExercise(row.actionLibraryId)?.unilateral === true });
}
function oneRepMaxHint(m) {
  const name = String(m?.title ?? 'ćwiczenie').replace(/'/g, '');
  return 'Rampa wymaga 1RM w kg; nie znaleziono go w: ' + ONE_RM_SOURCE_ORDER.join(' → ') + ' ani w poprzednim planie (szacunek kg ÷ %1RM). Podaj go w gm_coach_build_cycle (z cycleDraftRef): oneRepMaxes:[{exercise:' + (Number.isSafeInteger(m?.actionLibraryId) ? m.actionLibraryId : "'" + name + "'") + ', oneRepMax:100, unit:\'kg\'}] albo intakeAnswers.strengthAnchors:[{groupId:' + (Number.isSafeInteger(m?.id) ? m.id : '<groupId>') + ", exerciseName:'" + name + "', unit:'kg', source:'user-confirmed', oneRepMax:100}], albo odczytaj statystyki konta (gm_coach_get_strength_profile z ' + (Number.isSafeInteger(m?.id) ? 'exercise_ids:[' + m.id + '], ' : '') + 'refresh_speediance_data:true, consent_to_read_speediance:true) i powtórz build. Inaczej: rampa w rows (kg) albo rampOmittedReason.";
}
/** 731: a ramp set heavier than the limit (> 90% C or ≥ C) in kg or %1RM. */
export function rampSetTooHeavy(set, { workKg = null, workPercent = null } = {}) {
  if (Number.isFinite(set?.weight) && workKg > 0) return set.weight > workKg * RAMP_LIMIT + 1e-9 || set.weight >= workKg;
  if (Number.isFinite(set?.percent1RM) && workPercent > 0) return set.percent1RM > workPercent * RAMP_LIMIT + 1e-9 || set.percent1RM >= workPercent;
  return false;
}
/**
 * 731: every loaded ramp-up (warm-up entry of the same exercise as a main one) follows the table from its work load C, only
 * before the first multi-joint main exercise of the session, ≤ 90% C, as static Customize kg (merged with Customize work
 * into one position at serialization). rampReason = the coach's explicit decision: kept as written while within the limit;
 * rampReason starting "user:" = the user's explicit wish, kept even above it. Reported as autoFixes, never silent.
 */
function normalizeRampUps({ exercises, warmupItems, autoFixes, templateId, ctx, input }) {
  const mains = exercises.filter(e => e.section === 'main');
  const compound = e => { const mp = movementPattern(e.title ?? ''); return e.loadType !== 'bodyweight' && e.sets?.[0]?.unit === 'reps' && !ISOLATION_PATTERNS.has(mp.pattern) && mp.side !== 'core'; };
  const firstCompound = mains.find(compound) ?? null;
  const kind = rampKind(ctx?.primaryGoal ?? '', input?.deload === true);
  const remove = new Set();
  for (const item of warmupItems) {
    const w = item.exercise;
    if (!['customize-manual', 'smart-rm'].includes(w.loadType) || w.sets?.[0]?.unit !== 'reps') continue;
    const m = mains.find(e => e.actionLibraryId === w.actionLibraryId);
    if (!m) continue;
    const where = { templateId, exercise: w.entryId, title: w.title };
    const work = (m.sets ?? []).filter(set => set.dropSet !== true);
    const oneRm = oneRepMaxOf(ctx, m)?.value, estimated = oneRepMaxOf(ctx, m)?.estimate === true;
    let workKg = null, workPercent = null, unit = 'kg';
    if (m.loadType === 'customize-manual' && Number.isFinite(work[0]?.weight)) { workKg = work[0].weight; unit = work[0].weightUnit ?? 'kg'; if (oneRm > 0 && unit === 'kg') workPercent = workKg / oneRm * 100; }
    else if (m.loadType === 'smart-rm' && Number.isFinite(work[0]?.percent1RM)) { workPercent = work[0].percent1RM; if (oneRm > 0) workKg = oneRm * workPercent / 100; }
    const reason = text(item.raw?.rampReason) ? item.raw.rampReason.trim() : '';
    const heavy = w.sets.filter(set => rampSetTooHeavy(set, w.loadType === 'smart-rm' ? { workPercent, workKg: null } : { workKg: unit === (set.weightUnit ?? 'kg') ? workKg : null }));
    if (reason && (!heavy.length || /^user:/i.test(reason))) { if (heavy.length) autoFixes.push({ code: 'warmup_ramp_user_override', ...where, sets: heavy.length, rampReason: reason.slice(0, 160) }); continue; }
    // 740: an estimated 1RM only adds a missing ramp or stops a too heavy one; a given ramp within the limit stays as it is
    if (estimated && m.loadType === 'smart-rm' && w.loadType === 'customize-manual' && !heavy.length) continue;
    const from = w.sets.map(set => Number.isFinite(set.weight) ? set.weight + (set.weightUnit ?? 'kg') : Number.isFinite(set.percent1RM) ? set.percent1RM + '%1RM' : '?').join('/');
    const why = kind === 'none' ? (input?.deload === true ? 'deload' : 'wytrzymałość') : m !== firstCompound ? 'nie pierwsze ćwiczenie wielostawowe' : null;
    // the only warm-up item of the session stays (warmup_missing otherwise), still by the table and the limit
    if (why && warmupItems.length - remove.size > 1) { remove.add(item); autoFixes.push({ code: 'warmup_ramp_removed', ...where, from, reason: why, note: 'Rampa z ciężarem tylko przed pierwszym ćwiczeniem wielostawowym (hipertrofia/siła). Inaczej: rampReason.' }); continue; }
    const steps = workKg > 0 ? rampSteps(workKg, kind === 'none' ? 'hypertrophy' : kind, workPercent) : null;
    if (steps && steps.length) {
      const base = w.sets[0];
      w.loadType = 'customize-manual'; w.staticLoadRequested = true; delete w.smartRmPresetName; delete w.trainingGoal;
      w.sets = steps.map(step => ({ unit: 'reps', reps: step.reps, rirTarget: 4, mode: base.mode ?? 1, restSeconds: base.restSeconds ?? 60, weight: step.weight, weightUnit: unit }));
      const rampInfo = { kind, workKg: Math.round(workKg * 10) / 10, ...(Number.isFinite(workPercent) ? { workPercent: Math.round(workPercent) } : {}) };
      item.dosage = `${steps.map(s => s.reps).join('/')} powt. × ${steps.map(s => s.weight).join('/')} ${unit}`;
      const to = steps.map(s => `${s.weight}${unit}×${s.reps}`).join('/');
      autoFixes.push({ code: heavy.length ? 'warmup_ramp_too_heavy' : 'warmup_ramp_table', ...where, kind, from, to, workKg: rampInfo.workKg, ...(rampInfo.workPercent ? { workPercent: rampInfo.workPercent } : {}), note: 'Rampa liczona od ciężaru roboczego C wg typu planu, każda seria ≤ 90% C. Inną rampę: rampReason.' });
      continue;
    }
    // C unknown in kg (Smart RM without a 1RM anchor): only the sets over the limit go.
    if (heavy.length) {
      w.sets = w.sets.filter(set => !heavy.includes(set));
      if (!w.sets.length) remove.add(item);
      autoFixes.push({ code: 'warmup_ramp_too_heavy', ...where, kind, from, removedSets: heavy.length, note: 'Serie rozgrzewkowe ≥ 90% ciężaru roboczego usunięte (brak 1RM do przeliczenia na kg).' });
    }
    if (w.loadType === 'smart-rm') for (const set of w.sets) if (Number.isFinite(set.percent1RM) && !text(set.percentReason)) set.percentReason = 'seria rozgrzewkowa ≤ 90% ciężaru roboczego';
  }
  // 733 (live 1.0.732: Smart RM plan without any loaded ramp): the 731 table ramp is created by default before the first
  // multi-joint main exercise when none is given — unless the plan/template opts out (rampOmittedReason, no warm-up at all),
  // the plan type has none (endurance, deload) or C is unknown in kg (Smart RM without a 1RM anchor: reported, not guessed).
  const optOut = text(input?.rampOmittedReason) ? input.rampOmittedReason : ctx?.rampOmittedReason;
  if (firstCompound && kind !== 'none' && !optOut && !(text(input?.warmupOmittedReason) && !warmupItems.length) && firstCompound.superset === undefined
    && !warmupItems.some(item => item.exercise.actionLibraryId === firstCompound.actionLibraryId && !remove.has(item))) {
    const m = firstCompound, work = (m.sets ?? []).filter(set => set.dropSet !== true);
    const oneRm = oneRepMaxOf(ctx, m)?.value;
    let workKg = null, workPercent = null, unit = 'kg';
    if (m.loadType === 'customize-manual' && Number.isFinite(work[0]?.weight)) { workKg = work[0].weight; unit = work[0].weightUnit ?? 'kg'; if (oneRm > 0 && unit === 'kg') workPercent = workKg / oneRm * 100; }
    else if (m.loadType === 'smart-rm' && work[0]?.unit === 'reps') {
      workPercent = Number.isFinite(work[0].percent1RM) ? work[0].percent1RM : effectivePercent1RM(work[0], m.smartRmPresetName ?? inferSmartRmPresetName(ctx?.primaryGoal ?? '') ?? 'Gain Muscle')?.percent1RM ?? null;
      if (oneRm > 0 && Number.isFinite(workPercent)) workKg = oneRm * workPercent / 100;
    }
    const steps = workKg > 0 ? rampSteps(workKg, kind, workPercent) : null;
    const where = { templateId, title: m.title };
    if (steps?.length) {
      const entryId = Math.max(0, ...exercises.map(e => e.entryId ?? 0)) + 1;
      const exercise = { entryId, id: m.id, actionLibraryId: m.actionLibraryId, title: m.title, section: 'warmup', loadType: 'customize-manual', staticLoadRequested: true,
        sets: steps.map(step => ({ unit: 'reps', reps: step.reps, rirTarget: 4, mode: work[0]?.mode ?? 1, restSeconds: 60, weight: step.weight, weightUnit: unit })) };
      exercises.push(exercise);
      warmupItems.push({ raw: {}, exercise, dosage: `${steps.map(s => s.reps).join('/')} powt. × ${steps.map(s => s.weight).join('/')} ${unit}`, auto: true });
      autoFixes.push({ code: 'warmup_ramp_added', ...where, exercise: entryId, kind, ...(oneRepMaxOf(ctx, m) ? { oneRepMaxSource: oneRepMaxOf(ctx, m).source, ...(oneRepMaxOf(ctx, m).estimate ? { estimate: true } : {}) } : {}), to: steps.map(s => `${s.weight}${unit}×${s.reps}`).join('/'), workKg: Math.round(workKg * 10) / 10, ...(Number.isFinite(workPercent) ? { workPercent: Math.round(workPercent) } : {}), note: 'Serie wstępne (731, ≤90% C). Bez: rampOmittedReason.' });
    } else if (m.loadType === 'smart-rm') autoFixes.push({ code: 'warmup_ramp_needs_1rm', ...where, kind, actionLibraryId: m.actionLibraryId, groupId: m.id, checkedSources: ONE_RM_SOURCE_ORDER, note: oneRepMaxHint(m) });
  }
  if (!remove.size) return;
  for (const item of remove) { const i = exercises.indexOf(item.exercise); if (i >= 0) exercises.splice(i, 1); warmupItems.splice(warmupItems.indexOf(item), 1); }
}
function nearest(values, wanted) { return values.reduce((best, value) => Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best, values[0]); }

/** Compile one compact template; returns { template, issues, autoFixes, refs }. */
function compileTemplate(input, tIndex, ctx) {
  const issues = [], autoFixes = [], refs = new Map();
  const templateId = input.templateId;
  const exercises = [], supersetGroups = new Map(), warmupItems = [], stretchItems = [];
  const mainByAction = new Map(), unitPicks = new Set();
  // 715 (live 1.0.714: rir_missing ×8): ramp-up sets given in the main part — an entry with kg and no RIR followed in the same
  // template by work sets of the same exercise (RIR given, or a load not lighter) — are warm-up ramp-up sets, not work sets:
  // section warmup (RIR 4, ramp_up_set, untouched by deload/progression), reported once (ramp_up_section).
  const rawList = Array.isArray(input.exercises) ? input.exercises : [];
  const rampUp = new Set(rampUpEntries(rawList, ctx?.resolveExercise));
  if (rampUp.size) autoFixes.push({ code: 'ramp_up_section', templateId, exercises: [...rampUp].map(i => rawList[i].exercise), note: 'Serie z kg bez RIR przed seriami roboczymi tego samego ćwiczenia = serie wstępne (sekcja warmup, RIR 4). Jeśli to serie robocze, podaj w nich rir.' });
  rawList.forEach((raw0, index) => {
    let raw = rampUp.has(index) ? { ...raw0, section: 'warmup' } : raw0;
    const where = { templateId, exercise: raw?.ref ?? raw?.exercise ?? index + 1 };
    if (!isObj(raw)) { issues.push({ code: 'build_exercise_invalid', ...where, problem: 'not_object' }); return; }
    const entryId = Number.isSafeInteger(raw.entryId) ? raw.entryId : (tIndex + 1) * 100 + index + 1;
    // 707: block changes may name an exercise by entryId, ref, actionLibraryId or (unique) title; -1 marks an ambiguous key.
    if (raw.ref !== undefined) refs.set('r:' + String(raw.ref), entryId);
    refs.set('e:' + entryId, entryId);
    const putRef = (key, value) => refs.set(key, refs.has(key) && refs.get(key) !== value ? -1 : value);
    // 705: no silent fallback (id = variant ID, title = String(ID)); every exercise must be resolved by the account catalog
    // into its group ID, variant ID (actionLibraryVariants) and catalog title before anything reaches the preview.
    if (typeof ctx.resolveExercise !== 'function') { issues.push({ code: 'catalog_unavailable', ...where, query: raw.exercise, hint: 'Katalog konta nie został wczytany, więc ćwiczenia nie da się rozpoznać (ID grupy, wariant, nazwa). Ponów gm_coach_build_cycle; nic nie wysłano do podglądu.' }); return; }
    let resolved = ctx.resolveExercise(raw.exercise) ?? { status: 'unknown' };
    // 706: one title, several variants — pick deterministically the variant already used (previous plan from
    // gm_coach_prepare_plan_inputs or the same input given by actionLibraryId); ambiguous only without such a basis.
    if (resolved.status === 'ambiguous' && ctx.preferredActionIds instanceof Set) {
      const preferred = (resolved.all ?? resolved.candidates ?? []).filter(row => ctx.preferredActionIds.has(row.actionLibraryId));
      if (preferred.length === 1) {
        resolved = { status: 'resolved', ...preferred[0] };
        autoFixes.push({ code: 'variant_from_previous_plan', ...where, query: raw.exercise, actionLibraryId: preferred[0].actionLibraryId, source: ctx.preferredSource?.get?.(preferred[0].actionLibraryId) ?? 'previous_plan' });
      }
    }
    if (resolved.status === 'resolved' && (!Number.isSafeInteger(resolved.id) || !Number.isSafeInteger(resolved.actionLibraryId) || !text(resolved.title ?? resolved.groupTitle))) { issues.push({ code: 'exercise_unknown', ...where, query: raw.exercise, problem: 'catalog_record_incomplete', hint: 'Katalog nie podaje ID grupy, wariantu lub nazwy tego ćwiczenia; wybierz inne ćwiczenie z katalogu.' }); return; }
    if (resolved.status === 'ambiguous') {
      // 707: compact — recommended variant (exact title first) + candidate count; the full list only with verbose:true.
      const all = resolved.all ?? resolved.candidates ?? [];
      const recommended = all.find(row => norm(row.title) === norm(raw.exercise)) ?? all[0];
      issues.push({ code: 'exercise_ambiguous', ...where, query: raw.exercise, ...(recommended ? { recommended: { actionLibraryId: recommended.actionLibraryId, title: recommended.title } } : {}), candidateCount: all.length,
        ...(ctx.verbose ? { candidates: all.slice(0, 10).map(row => ({ actionLibraryId: row.actionLibraryId, groupId: row.id, title: row.title })) } : {}) });
      return;
    }
    if (resolved.status !== 'resolved') { issues.push({ code: 'exercise_unknown', ...where, query: raw.exercise, hint: 'Nie znaleziono tego ćwiczenia (nazwy ani ID wariantu) w katalogu konta; wybierz z candidates albo speediance_search_exercises. ID grupy nie zastępuje ID wariantu.', candidates: (resolved.candidates ?? []).map(row => ({ actionLibraryId: row.actionLibraryId, groupId: row.id, title: row.title })) }); return; }
    // 744 (live 1.0.742: "Alternating Arm Circles on an Incline Bench" 45 s saved as 45 repetitions × 2 kg): seconds for an exercise
    // the catalog runs on repetitions. Warm-up/stretching → a timed exercise of the same region; main → repetitions.
    const secondsGiven = Number.isSafeInteger(raw.durationSec) || (Array.isArray(raw.rows) && raw.rows.some(row => Number.isSafeInteger(row?.durationSec)));
    if (secondsGiven && unitUnconfirmed(resolved)) autoFixes.push({ code: 'catalog_unit_unconfirmed', title: resolved.groupTitle ?? resolved.title });
    if (secondsGiven && catalogUnit(resolved) === 'reps') {
      const title = resolved.groupTitle ?? resolved.title, part = raw.section ?? 'main';
      if (part !== 'main') {
        const others = rawList.filter((_, i) => i !== index).map(item => isObj(item) ? ctx.resolveExercise(item.exercise) : null).filter(row => row?.status === 'resolved');
        const [pick] = typeof ctx.resolveExercise.rows === 'function' ? timedSubstitutes({ row: resolved, section: part, rows: ctx.resolveExercise.rows(), usedIds: new Set([...others.map(row => row.actionLibraryId), ...unitPicks]), usedKeys: new Set(others.map(row => titleKey(row.groupTitle ?? row.title))), allowedAccessories: new Set(resolved.requiredAccessoryIds ?? []), exclusions: ctx.unitExclusions ?? [], limit: 1 }) : [];
        if (!pick) { issues.push({ code: 'duration_for_reps_exercise', ...where, title, section: part, hint: 'Speediance prowadzi to ćwiczenie na powtórzenia, a sekundy zapisałyby się jako powtórzenia. Katalog nie ma pewnego zamiennika na czas: podaj reps albo inne ćwiczenie (speediance_search_exercises).' }); return; }
        const { weight: _w, weightUnit: _u, loadType: _l, ...rest } = raw;
        raw = { ...rest, exercise: pick.actionLibraryId, ...(Array.isArray(raw.rows) ? { rows: raw.rows.map(({ weight: _rw, weightUnit: _ru, ...row }) => row) } : {}) };
        if (pick.unilateral !== true) { delete raw.unilateral; delete raw.sideTransitionSec; delete raw.sideTransitionRationale; }
        resolved = { status: 'resolved', ...pick }; unitPicks.add(pick.actionLibraryId);
        autoFixes.push({ code: 'timed_exercise_replaced', ...where, section: part, from: title, to: pick.groupTitle ?? pick.title, actionLibraryId: pick.actionLibraryId, note: 'Speediance prowadzi pierwsze ćwiczenie na powtórzenia, więc sekundy zapisałyby się źle. Zamiennik na czas z tej samej okolicy ciała; powiedz o tym użytkownikowi.' });
      } else {
        const all = ctx.previousMain instanceof Map ? [...ctx.previousMain.values()] : [], own = ctx.previousMain?.get?.(templateId);
        const before = [own, ...all].flatMap(plan => plan?.main ?? []).filter(row => row.actionLibraryId === resolved.actionLibraryId && Number.isSafeInteger(row.reps));
        const pattern = movementPattern(title), isolation = ISOLATION_PATTERNS.has(pattern.pattern) || pattern.side === 'core';
        const found = repsInsteadOfSeconds({ previousReps: (before.find(row => Number.isFinite(row.percent1RM)) ?? before.at(-1))?.reps, goal: goalClass(ctx.primaryGoal), isolation });
        if (!found) { issues.push({ code: 'duration_for_reps_exercise', ...where, title, section: part, hint: 'Speediance prowadzi to ćwiczenie na powtórzenia, a sekundy zapisałyby się jako powtórzenia. Podaj reps (np. 10) zamiast durationSec albo cel planu (goal).' }); return; }
        const seconds = Array.isArray(raw.rows) && raw.rows.length ? raw.rows.map(row => row?.durationSec ?? raw.durationSec) : raw.durationSec;
        const strip = ({ durationSec: _d, ...row }) => row;
        raw = { ...strip(raw), ...(raw.reps === undefined ? { reps: found.reps } : {}), ...(Array.isArray(raw.rows) ? { rows: raw.rows.map(row => isObj(row) ? { ...strip(row), reps: Number.isSafeInteger(row.reps) ? row.reps : found.reps } : row) } : {}) };
        if (raw.superset !== undefined && !Number.isSafeInteger(raw.rir)) raw.rir = isolation ? 1 : 2;
        autoFixes.push({ code: 'seconds_to_reps_catalog', ...where, title, fromSeconds: seconds, reps: found.reps, source: found.source, note: 'Speediance prowadzi to ćwiczenie na powtórzenia (sekundy zapisałyby się jako powtórzenia). Inna liczba = podaj reps.' });
      }
    }
    // 720 (live 1.0.717: rir_missing ×89 + reps_or_durationSec_required ×5 when the chat sent names only): a main exercise
    // without reps/durationSec, restSec or RIR takes them from the same exercise of the previous working plan (this template,
    // then any template), otherwise a default by role (compound RIR 2, rest 150 s ≤8 reps / 120 s; isolation RIR 1, 75 s;
    // core timed: first profile rung or 30 s, other bodyweight timed 45 s). Explicit values always win; reported grouped.
    if ((raw.section ?? 'main') === 'main' && raw.superset === undefined) {
      const all = ctx.previousMain instanceof Map ? [...ctx.previousMain.values()] : [];
      const own = (ctx.previousMain?.get?.(templateId)?.main ?? []).filter(row => row.actionLibraryId === resolved.actionLibraryId);
      const prevRows = own.length ? own : all.flatMap(plan => plan?.main ?? []).filter(row => row.actionLibraryId === resolved.actionLibraryId);
      const work = prevRows.find(row => Number.isFinite(row.percent1RM)) ?? prevRows.filter(row => !/kg/.test(String(row.load ?? '')) || Number.isFinite(row.percent1RM)).at(-1) ?? null;
      const title = resolved.groupTitle ?? resolved.title ?? '';
      const mp = movementPattern(title);
      const bodyweight = resolved.loadTypeHint === 'bodyweight' && catalogUnit(resolved) !== 'reps'; // 744: no default seconds for a repetitions exercise
      const fromPrev = [], byRole = [];
      const patch = {};
      const rowList = Array.isArray(raw.rows) && raw.rows.length ? raw.rows : null;
      const hasAmount = rowList ? rowList.every(row => Number.isSafeInteger(row?.reps ?? raw.reps) || Number.isSafeInteger(row?.durationSec ?? raw.durationSec)) : Number.isSafeInteger(raw.reps) || Number.isSafeInteger(raw.durationSec);
      if (!hasAmount) {
        const ladderFits = Array.isArray(ctx.timedLadder) && ctx.timedLadder.length >= 2 && bodyweight && (!ctx.timedLadder.core || mp.side === 'core');
        if (ladderFits && (Number.isSafeInteger(work?.durationSec) || mp.side === 'core')) { patch.durationSec = ctx.timedLadder[0]; byRole.push('durationSec'); }
        else if (Number.isSafeInteger(work?.durationSec) && catalogUnit(resolved) !== 'reps') { patch.durationSec = work.durationSec; fromPrev.push('durationSec'); }
        else if (Number.isSafeInteger(work?.reps)) { patch.reps = work.reps; fromPrev.push('reps'); }
        else if (bodyweight && (mp.side === 'core' || /plank|hold|isometric|wall sit/i.test(title))) { patch.durationSec = Array.isArray(ctx.timedLadder) && ctx.timedLadder.length ? ctx.timedLadder[0] : 30; byRole.push('durationSec'); }
        else if (bodyweight && /bulgarian|split squat|lunge|step/i.test(title) && !RESISTED.has(raw.loadType)) { patch.durationSec = 45; byRole.push('durationSec'); }
        else { patch.reps = ISOLATION_PATTERNS.has(mp.pattern) || mp.side === 'core' ? 12 : 10; byRole.push('reps'); }
      }
      if (raw.unilateral === undefined && work?.unilateral && (patch.durationSec !== undefined || Number.isSafeInteger(raw.durationSec))) patch.unilateral = work.unilateral;
      const timedNow = Number.isSafeInteger(patch.durationSec ?? raw.durationSec);
      const repsNow = patch.reps ?? raw.reps;
      const isolation = ISOLATION_PATTERNS.has(mp.pattern) || mp.side === 'core';
      if (raw.restSec === undefined && !(rowList && rowList.every(row => row?.restSec !== undefined))) {
        if (Number.isSafeInteger(work?.restSec) && work.restSec >= 30) { patch.restSec = work.restSec; fromPrev.push('restSec'); }
        else { patch.restSec = timedNow ? 30 : isolation ? 75 : (Number.isSafeInteger(repsNow) && repsNow <= 8 ? 150 : 120); byRole.push('restSec'); }
      }
      if (!timedNow && !Number.isSafeInteger(raw.rir)) {
        const rir = isolation ? 1 : 2;
        if (rowList) { const rowsOut = rowList.map(row => isObj(row) && !Number.isSafeInteger(row.rir) && row.technique !== 'dropSet' && row.dropSet !== true ? { ...row, rir } : row); if (rowsOut.some((row, i) => row !== rowList[i])) { patch.rows = rowsOut; byRole.push('rir'); } }
        else { patch.rir = rir; byRole.push('rir'); }
      }
      if (fromPrev.length || byRole.length) {
        raw = { ...raw, ...patch };
        autoFixes.push({ code: 'dose_filled', ...where, title, ...(fromPrev.length ? { fromPrevious: fromPrev } : {}), ...(byRole.length ? { byRole } : {}) });
      }
    }
    // 727 (live 1.0.726: Alternating Oblique Crunch reps:12 saved by Speediance as "12 s" → readback unit mismatch, cycle
    // write stopped after 7 of 15 templates): the catalog dataStatType 4 (bodyweight hold/core) and 5 (mobility/stretch) mark
    // work Speediance runs on time (44/44 saved actions of the real fixtures: 4/5 → seconds, 1 → reps; observed, not a
    // documented API contract). Reps given for such an exercise become seconds BEFORE the preview: the previous plan's
    // seconds of that exercise, else the profile duration ladder's first rung (core), else 30 s — reported, never silent.
    if (TIMED_DATA_STAT_TYPES.has(resolved.dataStatType)) {
      const rowList = Array.isArray(raw.rows) && raw.rows.length ? raw.rows : null;
      const repsGiven = rowList ? rowList.some(row => isObj(row) && Number.isSafeInteger(row.reps ?? raw.reps) && !Number.isSafeInteger(row.durationSec ?? raw.durationSec)) : Number.isSafeInteger(raw.reps) && !Number.isSafeInteger(raw.durationSec);
      if (repsGiven) {
        const own = (ctx.previousMain?.get?.(templateId)?.main ?? []).filter(row => row.actionLibraryId === resolved.actionLibraryId && Number.isSafeInteger(row.durationSec));
        const any = own.length ? own : (ctx.previousMain instanceof Map ? [...ctx.previousMain.values()] : []).flatMap(plan => plan?.main ?? []).filter(row => row.actionLibraryId === resolved.actionLibraryId && Number.isSafeInteger(row.durationSec));
        const ladder = Array.isArray(ctx.timedLadder) && ctx.timedLadder.length ? ctx.timedLadder[0] : null;
        const seconds = any.at(-1)?.durationSec ?? ((raw.section ?? 'main') === 'main' && ladder ? ladder : 30);
        const source = any.length ? 'previous_plan' : (raw.section ?? 'main') === 'main' && ladder ? 'profile_ladder' : 'default_30s';
        const strip = row => { const { reps: _r, rir: _i, ...rest } = row; return rest; };
        const fromReps = rowList ? rowList.map(row => row?.reps ?? raw.reps) : raw.reps;
        raw = { ...strip(raw), durationSec: seconds, ...(rowList ? { rows: rowList.map(row => isObj(row) ? { ...strip(row), durationSec: Number.isSafeInteger(row.durationSec) ? row.durationSec : seconds } : row) } : {}) };
        autoFixes.push({ code: 'reps_to_seconds_catalog_timed', ...where, title: resolved.groupTitle ?? resolved.title, dataStatType: resolved.dataStatType, fromReps, durationSec: seconds, source,
          note: 'Katalog Speediance: ćwiczenie na czas (zapisałoby się jako sekundy). Powtórzenia zamienione na sekundy przed podglądem; inna wartość = podaj durationSec.' });
      }
    }
    const section = raw.section ?? 'main';
    let rows = setRows(raw);
    const hint = resolved.loadTypeHint;
    if (hint === 'bodyweight' && raw.loadType !== undefined && RESISTED.has(raw.loadType)) { issues.push({ code: 'load_type_conflicts_catalog', ...where, loadType: raw.loadType, kind: resolved.kind ?? 'bodyweight', hint: 'Katalog: rodzaj ruchu bez oporu. Usuń loadType i weight (serwer ustawi bodyweight) albo wybierz wariant siłowy.' }); return; }
    if (hint === 'bodyweight' && raw.loadType === undefined && rows.some(row => Number.isFinite(row.weight))) {
      rows = rows.map(({ weight: _w, weightUnit: _u, ...row }) => row);
      autoFixes.push({ code: 'weight_dropped_bodyweight', ...where, kind: resolved.kind ?? 'bodyweight' });
    }
    // 717 (eval 1.0.716: one ramp-up step ~35% of the work kg): a one-step kg ramp-up of a main lift recognised by the server
    // (ramp_up_section) or copied from the previous plan (same kg there) becomes 2–3 graded steps (~40/60/80% of the work kg,
    // fewer reps each step); work kg = the previous plan's work kg of that exercise (or the explicit kg of its work sets).
    // A ramp-up the user wrote with several steps or own kg is kept. The steps count into the session minutes.
    let graded = null;
    if (section === 'warmup' && !Array.isArray(raw.rows) && rows.length && rows.every(row => Number.isFinite(row.weight) && row.weight === rows[0].weight && Number.isSafeInteger(row.reps) && row.durationSec === undefined)) {
      const sameExercise = other => { if (!isObj(other) || (other.section ?? 'main') !== 'main') return false; if (other.exercise === raw.exercise) return true; const found = ctx.resolveExercise(other.exercise); return found?.status === 'resolved' && found.actionLibraryId === resolved.actionLibraryId; };
      const workRaw = rawList.slice(index + 1).find(sameExercise);
      const sameRows = (ctx.previousMain?.get?.(templateId)?.main ?? []).filter(row => row.actionLibraryId === resolved.actionLibraryId);
      const previousRows = sameRows.filter(row => /kg/.test(String(row.load ?? '')));
      // the previous plan's ramp-up row of this exercise (no %1RM): same kg, or (kg not shown in the saved display) same sets × reps
      const fromPrevious = sameRows.some(row => !Number.isFinite(row.percent1RM) && (row.load !== undefined ? parseFloat(row.load) === rows[0].weight : row.reps === rows[0].reps && row.sets === rows.length));
      const workKg = Number.isFinite(workRaw?.weight) ? workRaw.weight : Math.max(0, ...previousRows.filter(row => Number.isFinite(row.percent1RM)).map(row => parseFloat(row.load)).filter(Number.isFinite));
      const steps = workRaw && (rampUp.has(index) || fromPrevious) && (rows[0].weightUnit ?? 'kg') === 'kg' && workKg > rows[0].weight ? gradedRampUp(workKg) : null;
      if (steps && steps.length > 1) {
        graded = { from: `${rows.length}×${rows[0].reps} ${rows[0].weight} kg`, to: `${steps.map(step => step.reps).join('/')} powt. × ${steps.map(step => step.weight).join('/')} kg`, workKg };
        rows = steps.map(step => ({ ...rows[0], reps: step.reps, weight: step.weight, weightUnit: 'kg', ownLoad: false }));
        autoFixes.push({ code: 'warmup_ramp_graded', ...where, title: resolved.groupTitle ?? resolved.title, from: graded.from, to: graded.to, workKg });
      }
    }
    const wanted = ctx.extraSets?.get?.(templateId + ':' + entryId) ?? 0;
    // 712 (live 1.0.711: GA:103 5 → 6 after the chat resent templates that already had the accepted set): an accepted
    // add_set is applied once per base state. The draft remembers {base, extra}; templates that already contain it get only
    // the missing part, an explicitly larger set count wins (reported, nothing added).
    let extra = wanted;
    if (wanted > 0) {
      const key = templateId + ':' + entryId, prior = ctx.appliedBase?.[key], id = 'add_set:' + key + (wanted > 1 ? ':' + wanted : '');
      let base = rows.length;
      if (prior && Number.isSafeInteger(prior.base) && rows.length > prior.base) {
        if (rows.length <= prior.base + wanted) { base = prior.base; extra = prior.base + wanted - rows.length; if (!extra) autoFixes.push({ code: 'suggestion_already_applied', ...where, suggestion: id, sets: rows.length }); }
        else { base = prior.base; extra = 0; autoFixes.push({ code: 'suggestion_not_applied', ...where, suggestion: id, reason: 'serie zmienione jawnie (' + rows.length + ' > ' + (prior.base + wanted) + '); jawna liczba serii zostaje' }); }
      }
      if (ctx.appliedOut) ctx.appliedOut[key] = { base, extra: wanted };
      ctx.extraApplied?.set?.(key, extra);
    }
    if (extra > 0) {
      // 744 (live 1.0.742: 60/60/0/0/60 s): the new set gets the usual rest and stands before the technique of the last sets
      const added = addWorkSets(rows, extra); rows = added.sets;
      ctx.extraAt?.set?.(templateId + ':' + entryId, { at: added.at, count: extra });
      autoFixes.push({ code: 'suggestion_accepted', ...where, suggestion: 'add_set:' + templateId + ':' + entryId + (extra > 1 ? ':' + extra : ''), sets: rows.length });
    }
    // 710 (live 1.0.709): kg only on the drop rows after Smart RM work sets (copied "4,5 kg" from the previous plan) made the
    // whole exercise Customize, and the drop set had no comparable previous load. One exercise is one load type: the work
    // sets stay Smart RM and the drop set gets a %1RM below the previous set (dropSet_load_set, with the kg it replaced).
    const isDrop = row => row.technique === 'dropSet' || row.dropSet === true;
    const kgOnDropOnly = raw.loadType === undefined && hint !== 'bodyweight' && rows.some(isDrop) && rows.some(row => !isDrop(row)) && rows.every(row => isDrop(row) ? row.percent1RM === undefined : !Number.isFinite(row.weight) && raw.weight === undefined) && rows.some(row => isDrop(row) && Number.isFinite(row.weight));
    const replacedKg = new Map();
    if (kgOnDropOnly) rows = rows.map((row, i) => { if (!isDrop(row) || !Number.isFinite(row.weight)) return row; replacedKg.set(i, { weight: row.weight, weightUnit: row.weightUnit ?? 'kg' }); const { weight: _w, weightUnit: _u, ...rest } = row; return { ...rest, ownLoad: false }; });
    const timed = rows.some(row => Number.isSafeInteger(row.durationSec));
    if (timed && rows.some(row => !Number.isSafeInteger(row.durationSec))) { issues.push({ code: 'build_exercise_invalid', ...where, problem: 'mixed_reps_and_time' }); return; }
    if (!timed && rows.some(row => !Number.isSafeInteger(row.reps))) { issues.push({ code: 'build_exercise_invalid', ...where, problem: 'reps_or_durationSec_required' }); return; }
    const loadType = raw.loadType ?? (hint === 'bodyweight' ? 'bodyweight' : rows.some(row => Number.isFinite(row.weight)) ? 'customize-manual' : timed ? 'bodyweight' : (hint ?? 'smart-rm'));
    if (raw.loadType === undefined && hint === 'bodyweight' && !timed) autoFixes.push({ code: 'load_type_from_catalog', ...where, loadType, kind: resolved.kind ?? 'bodyweight' });
    const exercise = { entryId, id: resolved.id, actionLibraryId: resolved.actionLibraryId, title: resolved.groupTitle ?? resolved.title, section, loadType, sets: rows.map(row => toSet(row, timed)) };
    // 708: the validator requires rirTarget for every rep set with load type bodyweight; warm-up/stretching default RIR 4.
    if (loadType === 'bodyweight' && !timed && section !== 'main' && exercise.sets.some(set => set.rirTarget === undefined)) {
      for (const set of exercise.sets) if (set.rirTarget === undefined) set.rirTarget = 4;
      autoFixes.push({ code: 'bodyweight_rir_default', ...where, rir: 4 });
    }
    // 714 (live 1.0.713: ramp-up sets with kg and a drop row without RIR → GM_COACH_INVALID_SET_DOSE only in the 3rd call,
    // "maszynowy preset RM" ×3 in the 2nd): every resisted rep set the preview needs a RIR for gets it now — warm-up/stretching
    // RIR 4 (light ramp-up, like the validator hint), a drop row the RIR of its preceding work set (same effort, lower load).
    // A main work set without RIR is the plan's decision: reported at once (rir_missing) with the exercise and set.
    if (!timed && RIR_LOAD_TYPES.has(loadType) && exercise.sets.some(set => set.rirTarget === undefined)) {
      const filled = { warmup: 0, dropSet: 0 };
      exercise.sets.forEach((set, i) => {
        if (set.rirTarget !== undefined) return;
        if (section !== 'main') { set.rirTarget = 4; filled.warmup++; return; }
        const previous = set.dropSet === true ? exercise.sets.slice(0, i).reverse().find(row => Number.isSafeInteger(row.rirTarget)) : null;
        if (previous) { set.rirTarget = previous.rirTarget; filled.dropSet++; return; }
        issues.push({ code: 'rir_missing', ...where, title: exercise.title, set: i + 1, field: 'rir', hint: `${exercise.title} (${templateId}), seria ${i + 1}: brak rir (RIR 0–5) w serii roboczej. Podaj rir w tej serii (np. jak w pozostałych seriach ćwiczenia).` });
      });
      if (filled.warmup || filled.dropSet) autoFixes.push({ code: 'rir_default_filled', ...where, title: exercise.title, ...(filled.warmup ? { warmupSets: filled.warmup, warmupRir: 4 } : {}), ...(filled.dropSet ? { dropSets: filled.dropSet } : {}) });
    }
    if (loadType === 'customize-manual') exercise.staticLoadRequested = true;
    if (raw.unilateral === 'paired-symmetric') { exercise.unilateralPrescription = 'paired-symmetric'; exercise.sideTransitionSeconds = raw.sideTransitionSec ?? 5; exercise.sideTransitionRationale = raw.sideTransitionRationale ?? 'Zmiana strony.'; }
    // Preset for the rep range: only when the user did not impose one.
    if (loadType === 'smart-rm' && !timed) {
      const reps = exercise.sets.map(set => set.reps);
      const goalPreset = inferSmartRmPresetName(ctx.primaryGoal ?? '') ?? 'Gain Muscle';
      const fits = name => { const rules = getReferenceClientRmPresetRules(name); return rules && reps.every(r => r >= rules.minReps && r <= rules.maxReps); };
      if (raw.preset) {
        exercise.smartRmPresetName = raw.preset; exercise.trainingGoal = PRESET_GOAL[raw.preset];
        if (!fits(raw.preset)) issues.push({ code: 'preset_rep_range', ...where, preset: raw.preset, reps: [...new Set(reps)], hint: 'Preset narzucony przez użytkownika nie obejmuje tych powtórzeń: zmień powtórzenia albo usuń preset (serwer dobierze).' });
      } else if (!fits(goalPreset)) {
        const fit = ['Gain Muscle', 'Strength', 'Stamina'].find(fits);
        if (fit) { exercise.smartRmPresetName = fit; exercise.trainingGoal = PRESET_GOAL[fit]; autoFixes.push({ code: 'preset_for_reps', ...where, reps: [...new Set(reps)], from: goalPreset, to: fit }); }
        else issues.push({ code: 'preset_rep_range', ...where, reps: [...new Set(reps)], hint: 'Żaden preset Smart RM nie obejmuje wszystkich serii; rozdziel ćwiczenie albo użyj Customize.', suggestion: recommendReferenceClientRmPresetForReps(reps[0]) });
      }
      const presetName = exercise.smartRmPresetName ?? goalPreset;
      let allowed = [];
      try { allowed = allowedPercents(presetName.toLowerCase()); } catch { allowed = []; }
      exercise.sets.forEach((set, i) => {
        if (!Number.isFinite(set.percent1RM) || !allowed.length || allowed.includes(set.percent1RM)) return;
        if (raw.percentStrict === true) { issues.push({ code: 'percent1RM_off_curve', ...where, set: i + 1, percent1RM: set.percent1RM, allowedPercents: allowed }); return; }
        const to = nearest(allowed, set.percent1RM);
        autoFixes.push({ code: 'percent1RM_nearest_level', ...where, set: i + 1, from: set.percent1RM, to, ...(autoFixes.some(fix => fix.code === 'percent1RM_nearest_level' && fix.templateId === templateId && fix.exercise === where.exercise && fix.from === set.percent1RM) ? {} : { note: `Smart RM ${presetName} nie ma poziomu ${set.percent1RM}% 1RM; najbliższy to ${to}%. Powiedz to użytkownikowi.` }) }); // 745
        set.percent1RM = to;
      });
      const ownPrevious = ctx.previousMain?.get?.(templateId);
      // 718 (eval 1.0.717: Seated Barbell Shoulder Press added to GA at an automatic 70% while GB kept 66%): an exercise without
      // a row in this template's previous plan takes the dose of the same exercise from another template's previous plan.
      const otherPrevious = !(ownPrevious?.main ?? []).some(row => row.actionLibraryId === exercise.actionLibraryId) && ctx.previousMain instanceof Map ? [...ctx.previousMain.values()].find(plan => (plan?.main ?? []).some(row => row.actionLibraryId === exercise.actionLibraryId && Number.isFinite(row.percent1RM))) : null;
      const previousPlan = otherPrevious ?? ownPrevious;
      // 712 (live 1.0.711: no %1RM given → auto 75–77% instead of the 66% of W5): work sets without an explicit %1RM start at
      // the %1RM of the same exercise and reps in the previous working plan (continuation); an explicit %1RM always wins.
      const carried = (previousPlan?.main ?? []).find(row => row.actionLibraryId === exercise.actionLibraryId && Number.isFinite(row.percent1RM) && (!Number.isSafeInteger(row.reps) || exercise.sets.some(set => set.reps === row.reps)));
      if (carried && allowed.includes(carried.percent1RM)) {
        let count = 0;
        for (const set of exercise.sets) if (set.dropSet !== true && !Number.isFinite(set.percent1RM) && (!Number.isSafeInteger(carried.reps) || set.reps === carried.reps)) { set.percent1RM = carried.percent1RM; count++; }
        if (count) autoFixes.push({ code: 'percent_from_previous_plan', ...where, sets: count, percent1RM: carried.percent1RM, source: 'previous_plan' + (previousPlan.code ? ':' + previousPlan.code : ''), note: 'Kontynuacja: %1RM z poprzedniego planu zamiast automatycznego; inną wartość podaj jawnie (percent1RM).' });
      }
      // 711 (live 1.0.710: 91× percent_reason_missing): a %1RM equal to the dose of the same exercise in the previous working
      // plan is a continuation — the server writes that reason (autoFix); any other manual %1RM still needs the user's reason.
      const previousPercents = new Set((previousPlan?.main ?? []).filter(row => row.actionLibraryId === exercise.actionLibraryId && Number.isFinite(row.percent1RM)).map(row => row.percent1RM));
      // 717 (eval 1.0.716: 66% ×8 at RIR 2 really leaves ~5 reps): a %1RM carried from the previous plan that is too light for
      // the stated RIR (RTS table, doseTooLight) is never changed silently (continuation); it is reported once (needsAttention
      // rir:align). Accepted rir:align → the lowest preset level at which the set matches its RIR; rir:match → RIR = what the
      // dose really leaves (max 5). Explicit %1RM given by the user with its own reason is not touched.
      const lightRows = exercise.sets.map((set, i) => ({ set, i })).filter(({ set }) => set.dropSet !== true && Number.isFinite(set.percent1RM) && previousPercents.has(set.percent1RM) && !text(set.percentReason) && (doseRirGap(set.percent1RM, set.reps, set.rirTarget) ?? 0) > 1);
      if (lightRows.length && Array.isArray(ctx.rirLight)) {
        const { set } = lightRows[0];
        // 718: the aligned level leaves no gap (RTS table, rounded gap <= 0, e.g. 8 reps RIR 2 → 75%), feasible at that RIR.
        const fitsGap = max => allowed.find(p => p > set.percent1RM && (doseRirGap(p, set.reps, set.rirTarget) ?? 0) <= max && doseFeasible(p, set.reps, set.rirTarget));
        const to = fitsGap(0) ?? fitsGap(1) ?? null;
        ctx.rirLight.push({ templateId, entryId, title: exercise.title, sets: lightRows.length, percent1RM: set.percent1RM, reps: set.reps, rir: set.rirTarget, realRir: set.rirTarget + doseRirGap(set.percent1RM, set.reps, set.rirTarget), toPercent: to });
        if (ctx.rirAlign === 'align' && to !== null) for (const row of lightRows) { const from = row.set.percent1RM; row.set.percent1RM = to; row.set.percentReason = `rir:align: %1RM ${from}→${to} (dawka zgodna z RIR ${row.set.rirTarget})`; }
        if (ctx.rirAlign === 'match') for (const row of lightRows) row.set.rirTarget = Math.min(5, row.set.rirTarget + doseRirGap(row.set.percent1RM, row.set.reps, row.set.rirTarget));
      }
      let filled = 0;
      for (const set of exercise.sets) if (Number.isFinite(set.percent1RM) && set.dropSet !== true && !text(set.percentReason) && previousPercents.has(set.percent1RM)) { set.percentReason = ('kontynuacja dawki z poprzedniego planu ' + (previousPlan.name ?? previousPlan.code ?? '')).trim().slice(0, 200); filled++; }
      if (filled) autoFixes.push({ code: 'percent_reason_filled', ...where, sets: filled, percent1RM: [...previousPercents], source: 'previous_plan' + (previousPlan.code ? ':' + previousPlan.code : '') });
      // 705: the preview requires percentReason when %1RM differs from the automatic choice; report it at compile time (all sets).
      exercise.sets.forEach((set, i) => {
        if (!Number.isFinite(set.percent1RM) || (section === 'warmup' && !text(raw.rampReason))) return; // 731: ramp-up rebuilt from C (normalizeRampUps)
        try { resolvePercent1RMSet({ reps: set.reps, rirTarget: set.rirTarget, percent1RM: set.percent1RM, percentReason: set.percentReason ?? (set.dropSet === true ? 'drop set' : undefined), requireReason: true, presetName }); }
        catch (error) { issues.push({ code: /percentReason/.test(error.message) ? 'percent_reason_missing' : 'percent1RM_invalid', ...where, set: i + 1, percent1RM: set.percent1RM, problem: String(error.message).slice(0, 240) }); }
      });
    }
    // Drop set rest: the rest BEFORE a drop row (previous row) and between consecutive drop rows must be 0–15 s.
    exercise.sets.forEach((set, i) => {
      if (set.dropSet !== true) return;
      if (i === 0) { issues.push({ code: 'technique_not_serializable', ...where, set: 1, problem: 'dropSet_without_preceding_work_set' }); return; }
      const previous = exercise.sets[i - 1];
      if (previous.restSeconds > 15) { autoFixes.push({ code: 'dropSet_rest', ...where, set: i, from: previous.restSeconds, to: 10 }); previous.restSeconds = 10; }
      // 709: compared like the validator — the previous set's RESOLVED %1RM (explicit, else auto reps + RIR in the preset
      // range), not only an explicit percent1RM. A drop set without its own load gets a deterministic one (autoFix); an
      // explicit user load that is not lower stays as given and is reported with both values and the highest allowed drop.
      const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(ctx.primaryGoal ?? '') ?? 'Gain Muscle';
      let check = dropSetLoadCheck(set, previous, { loadType, presetName });
      const explicitDrop = rows[i]?.ownLoad === true;
      if (check.lower !== true && !explicitDrop && loadType === 'smart-rm' && Number.isFinite(check.previousPercent1RM) && check.maxDropPercent1RM !== null) {
        let allowed = [];
        try { allowed = allowedPercents(presetName.toLowerCase()); } catch { allowed = []; }
        const below = allowed.filter(p => p < check.previousPercent1RM);
        const to = below.filter(p => p <= check.previousPercent1RM - 10).at(-1) ?? below.at(-1);
        set.percent1RM = to;
        autoFixes.push({ code: 'dropSet_load_set', ...where, set: i + 1, previousPercent1RM: check.previousPercent1RM, percent1RM: to, ...(replacedKg.has(i) ? { replacedWeight: replacedKg.get(i).weight, weightUnit: replacedKg.get(i).weightUnit, note: 'kg po seriach Smart RM nie da się zapisać w jednym ćwiczeniu; drop set w %1RM.' } : {}), rule: 'najwyższy dozwolony poziom presetu ≤ poprzednia seria − 10 pp' });
        check = dropSetLoadCheck(set, previous, { loadType, presetName });
      } else if (check.lower !== true && !explicitDrop && loadType === 'customize-manual' && Number.isFinite(previous.weight)) {
        const raw = previous.weight * 0.75, step = raw <= 10 ? 0.5 : 1;
        const to = Math.floor(raw / step) * step;
        if (to > 0 && to < previous.weight) { set.weight = to; set.weightUnit = previous.weightUnit ?? 'kg'; autoFixes.push({ code: 'dropSet_load_set', ...where, set: i + 1, previousWeight: previous.weight, weight: to, weightUnit: set.weightUnit, rule: 'ok. 25% mniej, w dół do kroku urządzenia' }); check = dropSetLoadCheck(set, previous, { loadType, presetName }); }
      }
      if (check.lower !== true) { const { lower: _l, kind: _k, presetName: _p, ...values } = check; issues.push({ code: 'technique_not_serializable', ...where, set: i + 1, problem: 'dropSet_load_not_lower', ...values, hint: dropSetHint(check) }); }
    });
    if (raw.superset !== undefined) {
      if (section !== 'main' || !isObj(raw.superset) || !text(raw.superset.group) || !/^[A-Za-z0-9._:-]{1,80}$/.test(raw.superset.setupKey ?? '')) issues.push({ code: 'superset_invalid', ...where, hint: 'superset: {group:"A", setupKey:"<potwierdzone ustawienie>"} tylko w sekcji main.' });
      else supersetGroups.set(raw.superset.group, [...(supersetGroups.get(raw.superset.group) ?? []), { exerciseId: entryId, setupKey: raw.superset.setupKey, transitionSec: raw.superset.transitionSec }]);
    }
    if (section === 'main') {
      mainByAction.set(exercise.actionLibraryId, entryId);
      putRef('a:' + exercise.actionLibraryId, entryId);
      for (const name of new Set([resolved.title, resolved.groupTitle, typeof raw.exercise === 'string' ? raw.exercise : null].filter(text))) putRef('t:' + norm(name), entryId);
    }
    const dosage = raw.dosage ?? (graded ? graded.to : timed ? `${exercise.sets.length}×${exercise.sets[0].durationSeconds} s` : `${exercise.sets.length}×${exercise.sets[0].reps}`);
    if (section === 'warmup') warmupItems.push({ raw, exercise, dosage });
    if (section === 'stretching') stretchItems.push({ raw, exercise, dosage });
    exercises.push(exercise);
  });
  normalizeRampUps({ exercises, warmupItems, autoFixes, templateId, ctx, input });
  const warmup = warmupItems.length
    ? { status: 'included', items: warmupItems.map(({ raw, exercise, dosage }) => {
      const target = mainByAction.get(exercise.actionLibraryId);
      return target && exercise.loadType !== 'bodyweight'
        ? { kind: 'ramp_up_set', activity: raw.activity ?? `Serie wstępne: ${exercise.title}`, dosage, executionRef: exercise.entryId, targetExerciseIds: [target] }
        : { kind: raw.kind ?? 'dynamic_mobility', activity: raw.activity ?? exercise.title, dosage, executionRef: exercise.entryId };
    }) }
    : text(input.warmupOmittedReason) ? { status: 'omitted_user_preference', omissionReason: input.warmupOmittedReason, items: [] } : null;
  const postWorkoutStretching = stretchItems.length
    ? { status: 'included', items: stretchItems.map(({ raw, exercise, dosage }) => ({ target: raw.target ?? exercise.title, method: raw.method ?? 'static', dosage, instructions: raw.instructions ?? 'Spokojny oddech, bez bólu.', executionRef: exercise.entryId })) }
    : text(input.stretchingOmittedReason) ? { status: 'omitted_user_preference', omissionReason: input.stretchingOmittedReason, items: [] } : null;
  // 709: a missing session rationale is written by the server from the compiled session itself (what it trains, how the
  // dose is set, goal) — descriptive only, no scientific claim; the preview still requires its own non-empty text.
  let rationale = text(input.rationale) ? input.rationale : null;
  if (!rationale) {
    const main = exercises.filter(e => e.section === 'main');
    if (main.length) {
      const muscles = [...new Set(main.map(e => MUSCLE_PL[movementPattern(e.title).muscle]).filter(Boolean))].slice(0, 6);
      const work = main.reduce((sum, e) => sum + e.sets.filter(set => set.dropSet !== true).length, 0);
      const rir = main.flatMap(e => e.sets.map(set => set.rirTarget)).filter(Number.isFinite);
      rationale = `Sesja ${input.title ?? templateId}: ${main.length} ćwiczeń głównych, ${work} serii roboczych${muscles.length ? ' (' + muscles.join(', ') + ')' : ''}${rir.length ? `, RIR ${Math.min(...rir)}–${Math.max(...rir)}` : ''}${ctx.primaryGoal ? '; cel cyklu: ' + String(ctx.primaryGoal).slice(0, 120) : ''}.${warmupItems.length ? ' Rozgrzewka przed częścią główną.' : ''}${stretchItems.length ? ' Rozciąganie po treningu.' : ''}`.slice(0, 600);
      autoFixes.push({ code: 'rationale_generated', templateId, note: 'Uzasadnienie sesji opisowe z planu; możesz je nadpisać polem rationale.' });
    } else issues.push({ code: 'rationale_missing', templateId, hint: 'Podaj rationale szablonu (uzasadnienie sesji, niepusty tekst); podgląd wymaga go w każdej sesji.' });
  }
  if (!warmup) issues.push({ code: 'warmup_missing', templateId, hint: 'Dodaj ćwiczenia section:"warmup" albo warmupOmittedReason (wyraźna preferencja użytkownika).' });
  if (!postWorkoutStretching) issues.push({ code: 'stretching_missing', templateId, hint: 'Dodaj ćwiczenia section:"stretching" albo stretchingOmittedReason (wyraźna preferencja użytkownika).' });
  const supersetBlocks = [...supersetGroups.entries()].map(([group, members]) => {
    if (members.length < 2 || members.length > 6) issues.push({ code: 'superset_invalid', templateId, group, problem: 'needs_2_or_3_members' }); // 745: 4-6 = circuit
    const transition = members[0]?.transitionSec;
    return { ...(Number.isSafeInteger(transition) ? { transitionRestSeconds: transition } : {}), members: members.map(({ exerciseId, setupKey }) => ({ exerciseId, setupKey })) };
  });
  const order = { warmup: 0, main: 1, stretching: 2 };
  exercises.sort((a, b) => order[a.section] - order[b.section]);
  const plan = { name: ctx.nameTag ? cycleBaseName({ goal: ctx.primaryGoal, tag: ctx.nameTag, title: input.title ?? templateId, language: ctx.nameLanguage }) : input.title ?? templateId, exercises, ...(warmup ? { warmup } : {}), ...(postWorkoutStretching ? { postWorkoutStretching } : {}), ...(supersetBlocks.length ? { supersetBlocks } : {}), ...(rationale ? { rationale } : {}) };
  return { template: { templateId, ...(Number.isSafeInteger(input.dayOffset) ? { dayOffset: input.dayOffset } : {}), plan }, issues, autoFixes, refs };
}

/** 740: week ranges of the user's own layout (e.g. 2+3), the deload week inside the last block; null = the default two-week blocks. */
function ownBlockRanges(input) {
  const total = input.totalWeeks, deloadWeek = input.deload?.week;
  const rows = (Array.isArray(input.blocks) ? input.blocks : []).filter(isObj).map(block => (Array.isArray(block.weeks) ? block.weeks : []).filter(week => week !== deloadWeek)).filter(weeks => weeks.length).map(weeks => [Math.min(...weeks), Math.max(...weeks)]).sort((a, b) => a[0] - b[0]);
  if (!rows.length) return null;
  if (Number.isSafeInteger(deloadWeek) && deloadWeek === rows.at(-1)[1] + 1) rows.at(-1)[1] = deloadWeek;
  const whole = rows[0][0] === 1 && rows.at(-1)[1] === total && rows.every((row, i) => !i || row[0] === rows[i - 1][1] + 1);
  const standard = rows.length === Math.ceil(total / 2) && rows.every(([from, to], i) => from === i * 2 + 1 && to === Math.min(i * 2 + 2, total));
  return whole && !standard ? rows : null;
}
function defaultOrganization(input) {
  const total = input.totalWeeks;
  const deloadWeek = input.deload?.week;
  // the user's own layout only with his recorded choice (organization.userCustomAuthorized + customStructureReason)
  const own = input.organization?.userCustomAuthorized === true ? ownBlockRanges(input) : null;
  const ranges = own ?? Array.from({ length: Math.ceil(total / 2) }, (_, i) => [i * 2 + 1, Math.min(i * 2 + 2, total)]);
  const blocks = ranges.map(([startWeek, endWeek], i) => {
    const texts = (input.blocks ?? []).filter(block => (block.weeks ?? []).some(week => week >= startWeek && week <= endWeek));
    const progression = texts.map(block => block.progression).filter(text).join(' ') || `Tygodnie ${startWeek}–${endWeek}: ${texts.map(block => `${block.blockId} (${(block.changes ?? []).length} zmian dawki)`).join(', ') || 'bez zmian'}${deloadWeek >= startWeek && deloadWeek <= endWeek ? `; deload w tygodniu ${deloadWeek}` : ''}.`;
    const rotation = texts.map(block => block.rotation).filter(text).join(' ') || 'Bez rotacji ćwiczeń, aby porównać dawki.';
    return { id: `B${i + 1}`, startWeek, endWeek, progression, rotation };
  });
  const organization = { blocks };
  if (Number.isSafeInteger(deloadWeek)) organization.deloadPolicy = { strategy: 'scheduled', week: deloadWeek, rationale: input.deload.rationale ?? 'Zaplanowane odciążenie po tygodniach rosnącej objętości.', adjustmentCriteria: input.deload.adjustmentCriteria ?? 'Przy spadku wykonania lub wyraźnym zmęczeniu deload można przesunąć wcześniej.' };
  else if (isObj(input.deload) && input.deload.strategy) organization.deloadPolicy = { strategy: input.deload.strategy, rationale: input.deload.rationale, adjustmentCriteria: input.deload.adjustmentCriteria };
  return organization;
}

/** 715: deload time of a timed set: −35% rounded to 5 s, at least 10 s (never longer than the working time). */
export function deloadSeconds(from) {
  if (!Number.isSafeInteger(from) || from < 1) return null;
  return Math.min(from, Math.max(10, Math.round(from * 0.65 / 5) * 5));
}
/** Deload reduction from (effective) templates: sets × setsFactor (min 1), RIR raised (never below the baseline), techniques removed. */
/**
 * 717 (eval 1.0.716: 4→2 but 3→2 and 5→3 in one deload session): one sets factor per session with one rounding — every
 * exercise gets floor(work sets × factor) (at least 1); a whole group of exercises with the same set count is rounded up only
 * while the session stays within round(all work sets × factor). Equal set counts always get equal deload counts.
 */
export function deloadSetCounts(workCounts, factor = 0.5) {
  const base = workCounts.map(work => Math.max(1, Math.floor(work * factor)));
  const target = Math.round(workCounts.reduce((sum, work) => sum + work, 0) * factor);
  let total = base.reduce((sum, value) => sum + value, 0);
  for (const count of [...new Set(workCounts)].sort((a, b) => b - a)) {
    const group = workCounts.map((work, i) => work === count ? i : -1).filter(i => i >= 0 && base[i] + 1 <= Math.ceil(workCounts[i] * factor) && base[i] + 1 < workCounts[i]);
    if (group.length && total + group.length <= target) { for (const i of group) base[i]++; total += group.length; }
  }
  return base;
}
function deloadChanges(templates, deload, goal = '') {
  const factor = Number.isFinite(deload.setsFactor) ? deload.setsFactor : 0.5;
  const rir = Number.isSafeInteger(deload.rir) ? deload.rir : 4;
  const changes = [];
  const counts = new Map();
  for (const template of templates) {
    const main = template.plan.exercises.filter(exercise => exercise.section === 'main' && exercise.sets?.length);
    deloadSetCounts(main.map(exercise => exercise.sets.filter(set => set.dropSet !== true).length), factor).forEach((value, i) => counts.set(template.templateId + ':' + main[i].entryId, value));
  }
  // 717: timed deload seconds — one value per category (core / dynamic) across the deload: the shortest computed one.
  const timedTo = new Map();
  for (const template of templates) for (const exercise of template.plan.exercises) {
    if (exercise.section !== 'main' || exercise.sets?.[0]?.unit !== 'sec') continue;
    const from = Math.min(...exercise.sets.map(set => set.durationSeconds).filter(Number.isSafeInteger));
    const ladderSec = Number.isSafeInteger(deload.timedSeconds) && ['bodyweight', undefined].includes(exercise.loadType) && (!deload.timedCoreOnly || movementPattern(exercise.title).muscle === 'core') ? deload.timedSeconds : null;
    const to = ladderSec ?? deloadSeconds(from);
    const key = movementPattern(exercise.title).muscle === 'core' ? 'core' : 'dynamic';
    if (Number.isSafeInteger(to) && !(timedTo.get(key) <= to)) timedTo.set(key, to);
  }
  // 732: the work load C goes down in the deload, so its ramp-up (warm-up entry of the same exercise) goes down by the same
  // ratio, each set rounded DOWN to the device step: every ramp set stays ≤ 90% of the lowered C (ratio kept, never raised).
  const scaleRampUp = (template, main, ratio) => {
    if (!(ratio > 0 && ratio < 1)) return;
    for (const ramp of template.plan.exercises) {
      if (ramp.section !== 'warmup' || ramp.actionLibraryId !== main.actionLibraryId || ramp.loadType !== 'customize-manual') continue;
      ramp.sets.forEach((set, i) => {
        if (!Number.isFinite(set.weight)) return;
        const raw = set.weight * ratio, step = raw <= 10 ? 0.5 : 1, kg = Math.floor(raw / step) * step;
        if (kg > 0 && kg < set.weight) changes.push({ templateId: template.templateId, exercise: ramp.entryId, setIndexes: [i + 1], weight: kg, weightUnit: set.weightUnit ?? 'kg' });
      });
    }
  };
  for (const template of templates) for (const exercise of template.plan.exercises) {
    if (exercise.section !== 'main' || !exercise.sets?.length) continue;
    const work = exercise.sets.filter(set => set.dropSet !== true).length;
    const planned = counts.get(template.templateId + ':' + exercise.entryId) ?? Math.max(1, Math.round(work * factor));
    // 745: a circuit stays a circuit in the deload (≥2 rounds); ordinary sets keep their count
    const sets = (template.plan.supersetBlocks ?? []).some(block => isCircuitBlock(block) && block.members.some(member => member.exerciseId === exercise.entryId)) ? deloadRounds(work, planned) : planned;
    const where = { templateId: template.templateId, exercise: exercise.entryId };
    changes.push({ ...where, technique: 'none' });
    changes.push({ ...where, sets });
    const reps = exercise.sets[0].unit === 'reps';
    if (reps) changes.push({ ...where, rir: Math.max(rir, ...exercise.sets.map(set => Number.isSafeInteger(set.rirTarget) ? set.rirTarget : 0)) });
    // 712 (live 1.0.711: deload main lifts stayed at 73% 1RM): loaded main work also gets lower intensity.
    // 714 (live 1.0.713: deload 70% ×10–12 at RIR 4, only 5 pp under B3): EVERY Smart RM rep exercise of the main part (also
    // one whose sets already had RIR ≥ 4) goes ~10 pp down — the highest preset level ≤ baseline − 10 (else the next lower
    // level) — and further down until reps + deload RIR are realistic at that %1RM (repsToFailureAt); if even the preset
    // minimum is not, reps go down (never up). Customize kg ×0.9 down to the device step.
    const smartRm = reps && exercise.loadType === 'smart-rm' && exercise.sets.every(set => set.unit === 'reps');
    if (reps && (smartRm || isLoadedMain(exercise))) {
      const work = exercise.sets.filter(set => set.dropSet !== true);
      if (exercise.loadType === 'smart-rm') {
        const preset = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle';
        const from = Math.min(...work.map(set => Number.isFinite(set.percent1RM) ? set.percent1RM : effectivePercent1RM({ ...set, rirTarget: set.rirTarget }, preset)?.percent1RM).filter(Number.isFinite));
        let allowed = [];
        try { allowed = allowedPercents(preset.toLowerCase()); } catch { allowed = []; }
        const deloadRir = Math.max(rir, ...exercise.sets.map(set => Number.isSafeInteger(set.rirTarget) ? set.rirTarget : 0));
        const maxReps = Math.max(...work.map(set => set.reps).filter(Number.isSafeInteger));
        const below = allowed.filter(p => p < from);
        let to = below.filter(p => p <= from - 10).at(-1) ?? below.at(-1);
        while (Number.isFinite(to) && !doseFeasible(to, maxReps, deloadRir) && below.some(p => p < to)) to = below.filter(p => p < to).at(-1);
        if (Number.isFinite(from) && Number.isFinite(to)) {
          changes.push({ ...where, percent1RM: to, percentReason: 'deload: %1RM ' + from + '→' + to });
          scaleRampUp(template, exercise, to / from);
          if (!doseFeasible(to, maxReps, deloadRir)) {
            let cap = Math.max(1, repsToFailureAt(to) - deloadRir);
            const fitsPreset = value => { try { validateReferenceClientRmLevel({ reps: value, presetName: preset }); return true; } catch { return false; } };
            while (cap > 1 && !fitsPreset(cap)) cap--;
            if (cap < maxReps && fitsPreset(cap)) changes.push({ ...where, reps: cap });
          }
        }
      } else if (exercise.loadType === 'customize-manual') {
        const from = Math.min(...work.map(set => set.weight).filter(Number.isFinite));
        const step = from * 0.9 <= 10 ? 0.5 : 1, to = Math.floor(from * 0.9 / step) * step;
        if (Number.isFinite(from) && to > 0 && to < from) { changes.push({ ...where, weight: to, weightUnit: work[0].weightUnit ?? 'kg' }); scaleRampUp(template, exercise, to / from); }
      }
    }
    // 707: one work set cannot lose a set — then the dose itself is lowered (reps or seconds ×0.7), never raised.
    if (sets >= work) {
      // 715 (invariant C: 8 reps ×0.7 = 5 left the Gain Muscle range → preset change → the server's own deload_policy
      // rejected it): Smart RM reps never go below the preset minimum (the %1RM drop already lowers the dose).
      if (reps) {
        const current = Math.min(...exercise.sets.map(set => set.reps));
        let value = Math.max(1, Math.floor(current * 0.7));
        if (exercise.loadType === 'smart-rm') { const preset = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle'; const fitsPreset = n => { try { validateReferenceClientRmLevel({ reps: n, presetName: preset }); return true; } catch { return false; } }; while (value < current && !fitsPreset(value)) value++; }
        if (value < current && !changes.some(change => change.exercise === where.exercise && change.reps !== undefined && change.reps <= value)) changes.push({ ...where, reps: value });
      }
    }
    // 714: profile duration ladder — the deload week takes its first rung (shorter, never longer than the baseline).
    // 715 (live 1.0.714: Bodyweight Bulgarian Split Squat 1×55 s in the deload = the full B3 time): EVERY timed main exercise
    // is shorter in the deload — the ladder rung where it applies, else −35% (5 s steps, at least 10 s), besides fewer sets.
    if (!reps) {
      const from = Math.min(...exercise.sets.map(set => set.durationSeconds).filter(Number.isSafeInteger));
      const to = timedTo.get(movementPattern(exercise.title).muscle === 'core' ? 'core' : 'dynamic');
      if (Number.isSafeInteger(from) && Number.isSafeInteger(to) && to < from) changes.push({ ...where, durationSec: to });
    }
  }
  return changes;
}
function uniqueBlockId(blocks, wanted) {
  let id = wanted.slice(0, 60), n = 2;
  while (blocks.some(block => block?.blockId === id)) id = (wanted.slice(0, 56) + '-' + n++);
  return id;
}
/** Plans of the given templates after applying one block's changes (the real expander, synthetic one-week cycle). */
function effectivePlans(templates, changes, startDate) {
  const args = { startDate: typeof startDate === 'string' ? startDate : '2000-01-03', totalWeeks: 1, sessionTemplates: templates, blocks: [{ blockId: 'x', weeks: [1], templateIds: templates.map(t => t.templateId), changes }],
    occurrences: templates.map((t, i) => ({ occurrenceId: 'o' + i, date: typeof startDate === 'string' ? startDate : '2000-01-03', sessionId: t.templateId + '.x' })) };
  const expanded = expandCycleTemplatesCollect(args);
  return (expanded.args?.sessions ?? []).map(session => ({ templateId: session.sessionId.slice(0, -2), plan: session.plan }));
}
/** 707: deload = baseline-week block changes (same reps/time/%1RM/rest as the week before) + the reduction on top. */
function deloadFromBaseline(templates, blocks, baselineWeek, deload, startDate, goal = '') {
  const baseline = blocks.find(block => (block?.weeks ?? []).includes(baselineWeek));
  const base = (baseline?.changes ?? []).filter(change => isObj(change) && (change.templateId === undefined || templates.some(t => t.templateId === change.templateId)));
  return [...clone(base), ...deloadChanges(base.length ? effectivePlans(templates, base, startDate) : templates, deload, goal)];
}
/**
 * 707: precheck of the scheduled deload, same direction rules as the preview guard (deload_policy): comparable main work
 * must be reduced (fewer sets, lower reps/seconds/%1RM/weight) and nothing may increase (sets, dose, %1RM, weight, RIR lower,
 * shorter rest, mode/preset change, added exercise). Advisory: the unchanged preview guard still runs.
 */
export function deloadPrecheck(args) {
  const week = args?.deload?.week, baselineWeek = args?.deload?.baselineWeek;
  if (!Number.isSafeInteger(week) || !Number.isSafeInteger(baselineWeek)) return [];
  const expanded = expandCycleTemplatesCollect(args);
  if (expanded.issues.length) return [];
  const plans = new Map((expanded.args.sessions ?? []).map(session => [session.sessionId, session.plan]));
  const start = Date.parse(args.startDate + 'T00:00:00Z');
  const byWeek = new Map();
  for (const row of expanded.args.occurrences ?? []) {
    const w = Math.floor((Date.parse(row.date + 'T00:00:00Z') - start) / 604800000) + 1;
    const template = row.sessionId.slice(0, row.sessionId.lastIndexOf('.'));
    byWeek.set(w + '|' + template, plans.get(row.sessionId));
  }
  let reduced = false;
  const increased = [];
  for (const template of new Set([...byWeek.keys()].map(key => key.split('|')[1]))) {
    const from = byWeek.get(baselineWeek + '|' + template), to = byWeek.get(week + '|' + template);
    if (!to) { if (from) reduced = true; continue; }
    if (!from) { increased.push({ templateId: template, problem: 'session_added' }); continue; }
    const fromMain = new Map(from.exercises.filter(e => e.section === 'main').map(e => [e.entryId, e]));
    // 739 (live: biceps/triceps split into alternating entries blocked the deload): sets are compared per exercise (sum of its entries).
    const totals = plan => { const map = new Map(); for (const e of plan.exercises) if (e.section === 'main') map.set(e.actionLibraryId ?? e.id, (map.get(e.actionLibraryId ?? e.id) ?? 0) + (e.sets?.length ?? 0)); return map; };
    const fromTotals = totals(from), toTotals = totals(to);
    for (const [key, count] of toTotals) { const before = fromTotals.get(key); if (before !== undefined && count < before) reduced = true; }
    for (const exercise of to.exercises.filter(e => e.section === 'main')) {
      const old = fromMain.get(exercise.entryId);
      const where = { templateId: template, exercise: exercise.entryId };
      if (!old) { increased.push({ ...where, problem: 'exercise_added' }); continue; }
      fromMain.delete(exercise.entryId);
      if (exercise.sets.length < old.sets.length) reduced = true;
      const exKey = exercise.actionLibraryId ?? exercise.id;
      if (exercise.sets.length > old.sets.length && (toTotals.get(exKey) ?? 0) > (fromTotals.get(old.actionLibraryId ?? old.id) ?? 0)) increased.push({ ...where, problem: 'more_sets', from: fromTotals.get(old.actionLibraryId ?? old.id), to: toTotals.get(exKey) });
      if ((exercise.smartRmPresetName ?? null) !== (old.smartRmPresetName ?? null)) increased.push({ ...where, problem: 'preset_changed' });
      exercise.sets.slice(0, old.sets.length).forEach((set, i) => {
        const prev = old.sets[i];
        const amount = set.unit === 'sec' ? 'durationSeconds' : 'reps';
        const cmp = (field, problem, lowerIsReduced = true) => {
          if (!Number.isFinite(set[field]) || !Number.isFinite(prev[field]) || set[field] === prev[field]) return;
          if ((set[field] < prev[field]) === lowerIsReduced) reduced = true; else increased.push({ ...where, set: i + 1, problem, from: prev[field], to: set[field] });
        };
        cmp(amount, amount === 'reps' ? 'reps_higher' : 'seconds_longer');
        cmp('percent1RM', 'percent1RM_higher');
        cmp('weight', 'weight_higher');
        if (Number.isFinite(set.restSeconds) && Number.isFinite(prev.restSeconds) && set.restSeconds < prev.restSeconds) increased.push({ ...where, set: i + 1, problem: 'rest_shorter', from: prev.restSeconds, to: set.restSeconds });
        if (Number.isFinite(set.rirTarget) !== Number.isFinite(prev.rirTarget)) increased.push({ ...where, set: i + 1, problem: 'rir_presence_changed' });
        else if (set.rirTarget < prev.rirTarget) increased.push({ ...where, set: i + 1, problem: 'rir_lower', from: prev.rirTarget, to: set.rirTarget });
        if ((set.mode ?? 1) !== (prev.mode ?? 1)) increased.push({ ...where, set: i + 1, problem: 'mode_changed' });
      });
    }
    if (fromMain.size) reduced = true;
  }
  if (reduced && !increased.length) return [];
  return [{ code: 'deload_policy', problem: increased.length ? 'deload_increases_work' : 'deload_not_reduced', week, baselineWeek, ...(increased.length ? { increased: increased.slice(0, 8), increasedCount: increased.length } : {}),
    hint: 'Deload (tydzień ' + week + ') musi mieć mniej pracy niż tydzień ' + baselineWeek + ' (mniej serii lub niższe powtórzenia/czas/%1RM) i nic większego: powtórzenia ≤ tydzień bazowy, RIR nie niższy, przerwy nie krótsze, bez zmiany trybu/presetu. Popraw zmiany bloku deloadu albo usuń je (serwer wygeneruje redukcję).' }];
}

// ---------- 711: block progression (live 1.0.710: main lifts identical in B1–B3, only the core times grew) ----------
// 717: isolation patterns whose rests may be shortened (not below 60 s) before a progression is held by the time limit.
const ISOLATION_PATTERNS = new Set(['chest_isolation', 'lateral_delt', 'rear_delt', 'biceps', 'triceps', 'forearm', 'calves', 'knee_flexion', 'knee_extension']);
/** 718: training order rank of a main exercise: multi-joint 1, isolation 2, core 3 (stretching after everything). */
export function trainingOrderRank(title) {
  const { pattern } = movementPattern(title);
  return pattern === 'core' ? 3 : ISOLATION_PATTERNS.has(pattern) ? 2 : 1;
}
const DOSE_FIELDS = ['sets', 'reps', 'percent1RM', 'rir', 'weight', 'setsFactor'];
const isLoadedMain = exercise => exercise?.section === 'main' && exercise.sets?.[0]?.unit === 'reps' && ['smart-rm', 'customize-manual'].includes(exercise.loadType) && !exercise.sets.some(set => set.dropSet !== true && set.rirTarget >= 4);
// 714/716: reps-to-failure and dose feasibility live in training-cycle-prescription.mjs (shared with the lever rule).
export { repsToFailureAt, doseFeasible, doseRirGap, doseTooLight };
/**
 * One progression step set relative to the template dose (step = cumulative steps from the template).
 * 714 (live 1.0.713: 66% ×8 → 70% → 73% ×9 → 75% ×10 with RIR 1, 12 reps at 75% 1RM): ONE main lever per step. While RIR
 * is above 1 the step lowers RIR by 1 (the lever the preview gate counts) and raises %1RM one preset level only when the
 * reps at the new RIR stay realistic for that %1RM (repsToFailureAt); reps stay. Once RIR is 1, %1RM stays and reps rise
 * by 1 (preset range, realistic at that %1RM), else +1 set once. 'cheap' (session over maxSessionMinutes): no reps/sets;
 * with RIR at 1 only a realistic %1RM level.
 */
function progressionChange(templateId, exercise, step, goal, mode = 'full', fixedSets = false, careful = false) {
  const work = exercise.sets.map((set, i) => ({ set, i })).filter(({ set }) => set.dropSet !== true);
  if (!work.length || step < 1) return null;
  const base = work[0].set, hasDrop = work.length !== exercise.sets.length;
  const change = { templateId, exercise: exercise.entryId, ...(hasDrop ? { setIndexes: work.map(({ i }) => i + 1) } : {}) };
  const preset = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal ?? '') ?? 'Gain Muscle';
  let allowed = [];
  try { allowed = exercise.loadType === 'smart-rm' ? allowedPercents(preset.toLowerCase()) : []; } catch { allowed = []; }
  const fits = value => { if (exercise.loadType !== 'smart-rm') return value <= 30; try { validateReferenceClientRmLevel({ reps: value, presetName: preset }); return true; } catch { return false; } };
  const state = { percent: exercise.loadType === 'smart-rm' && Number.isFinite(base.percent1RM) ? base.percent1RM : null, rir: Number.isSafeInteger(base.rirTarget) ? base.rirTarget : null, reps: Number.isSafeInteger(base.reps) ? base.reps : null, sets: work.length };
  // 745: a careful version because of pain grows only by repetitions, at the same reserve and never a heavier load
  if (careful) {
    const levels = state.percent === null ? [null] : allowed.filter(value => value <= state.percent).reverse();
    for (let up = state.reps === null ? 0 : Math.min(3, step); up > 0; up--) for (const percent of levels) if (fits(state.reps + up) && (percent === null || state.rir === null || doseFeasible(percent, state.reps + up, state.rir)))
      return { change: { ...change, reps: state.reps + up, ...(percent !== null && percent !== state.percent ? { percent1RM: percent, percentReason: 'ostrożnie z powodu bólu: więcej powtórzeń, nie więcej ciężaru' } : {}) }, what: `${state.reps}→${state.reps + up} powt., ten sam zapas` };
    if (!fixedSets && mode !== 'cheap' && work.length < 5) return { change: { ...change, sets: exercise.sets.length + 1 }, what: `${work.length}→${work.length + 1} serie, ten sam zapas` };
    return null;
  }
  const nextPercent = () => { if (state.percent === null) return null; const to = allowed[allowed.indexOf(state.percent) + 1]; return Number.isFinite(to) && to - state.percent <= 5 ? to : null; };
  // 715 (live 1.0.714: GB main lifts and every isolation flat at RIR 1 / top of the realistic reps): when reps and the extra
  // set are used up (or the session is at its time limit), the load lever: one %1RM level up with 1–2 reps fewer, realistic
  // at that %1RM (doseFeasible) and inside the preset — never a higher %1RM and more reps together.
  // 745: a reduction adds no sets, so its main lifts go on by load; an automatic %1RM is first read from the same table
  const reduction = isBodyCompositionGoal(goal);
  const loadLever = () => {
    if (reduction && state.percent === null && allowed.length && state.reps !== null) state.percent = effectivePercent1RM({ unit: 'reps', reps: state.reps, rirTarget: state.rir }, preset)?.percent1RM ?? null;
    const to = nextPercent();
    if (to === null || state.reps === null) return false;
    const floor = ISOLATION_PATTERNS.has(movementPattern(exercise.title).pattern) ? DOSE_RULES.minReps : 1; // 745
    for (const drop of [1, 2]) if (state.reps - drop >= Math.max(reduction ? Math.max(floor, Math.min(5, base.reps)) : floor, base.reps - (reduction ? 3 : 2)) && fits(state.reps - drop) && doseFeasible(to, state.reps - drop, state.rir)) { state.percent = to; state.reps -= drop; return true; }
    return false;
  };
  for (let k = 0; k < step; k++) {
    if (state.rir !== null && state.rir > 1) {
      // 718 (eval 1.0.717: rir:align 75%×8 RIR 2, then prog RIR 2→1 at the same %1RM = a new RIR gap): the same RTS table
      // (doseRirGap) — a lower RIR whose %1RM cannot follow would leave the set lighter than stated; then another lever.
      const before = { ...state }, gapBefore = state.percent !== null ? doseRirGap(state.percent, state.reps, state.rir) : null;
      state.rir -= 1;
      const to = nextPercent();
      if (to !== null && doseFeasible(to, state.reps, state.rir)) state.percent = to;
      const gapAfter = state.percent !== null ? doseRirGap(state.percent, state.reps, state.rir) : null;
      if (gapBefore === null || gapAfter === null || gapAfter <= Math.max(0, gapBefore)) continue;
      Object.assign(state, before);
    }
    if (mode === 'cheap') { const to = nextPercent(); if (to !== null && doseFeasible(to, state.reps, state.rir)) { state.percent = to; continue; } if (loadLever()) continue; break; }
    if (state.reps !== null && fits(state.reps + 1) && doseFeasible(state.percent, state.reps + 1, state.rir)) { state.reps += 1; continue; }
    if (!hasDrop && !fixedSets && state.sets === work.length) { state.sets += 1; continue; }
    if (loadLever()) continue;
    break;
  }
  const what = [];
  if (state.percent !== null && state.percent !== base.percent1RM) { change.percent1RM = state.percent; change.percentReason = `progresja bloku: %1RM ${base.percent1RM}→${state.percent}`; what.push(`%1RM ${base.percent1RM}→${state.percent}`); }
  if (state.rir !== null && state.rir !== base.rirTarget) { change.rir = state.rir; what.push(`RIR ${base.rirTarget}→${state.rir}`); }
  if (state.reps !== null && state.reps !== base.reps) { change.reps = state.reps; what.push(`powt. ${base.reps}→${state.reps}`); }
  if (state.sets !== work.length) { change.sets = state.sets; what.push(`serie ${work.length}→${state.sets}`); }
  // A %1RM rise alone (same reps) is not a counted lever: without RIR, reps, sets or the load lever (%1RM up, reps down) no step.
  return change.rir !== undefined || change.reps !== undefined || change.sets !== undefined || (change.percent1RM !== undefined && state.percent > base.percent1RM) ? { change, what: what.join(', ') } : null;
}
/** Changes of one accepted progression suggestion (prog:<blockId>): loaded main exercises without an explicit dose change in that block. */
export function progressionChangesFor(templates, block, step, goal, modes = new Map(), { timedLadder = null, timedStep = null, restOk = new Set(), settled = new Set(), careful = null, mild = null } = {}) {
  const isCareful = (template, row) => carefulEntry(careful, template.templateId, row.entryId);
  const changes = [], examples = [], held = [], heldRows = [], restKept = [], noAddedSets = isBodyCompositionGoal(goal); // 745: a reduction keeps its sets
  for (const template of templates) {
    if (Array.isArray(block.templateIds) && !block.templateIds.includes(template.templateId)) continue;
    const mode = modes.get(template.templateId + '.' + block.blockId) ?? 'full';
    if (mode === 'skip') continue;
    // 717: 'trim'/'trim2' = full progression with isolation rests shortened (−15 s, then to 60 s; never below 60 s, never the
    // 0–15 s rest before a drop row); 'cheap' keeps the 60 s rests and only time-free levers.
    const lever = mode === 'cheap' ? 'cheap' : 'full';
    for (const exercise of mode === 'full' ? [] : template.plan?.exercises ?? []) {
      if (exercise.section !== 'main' || !ISOLATION_PATTERNS.has(movementPattern(exercise.title).pattern) || exercise.sets?.[0]?.unit !== 'reps') continue;
      if ((block.changes ?? []).some(change => isObj(change) && (change.templateId === undefined || change.templateId === template.templateId) && change.exercise === exercise.entryId && change.restSec !== undefined)) continue;
      const byRest = new Map();
      // 718: rests of isolation sets at RIR ≤1 (high intensity) are not shortened silently — only after rest:<template>.
      const hard = exercise.sets.some(set => set.dropSet !== true && Number.isFinite(set.rirTarget) && set.rirTarget <= 1);
      if (hard && !restOk.has(template.templateId)) { if (exercise.sets.some(set => set.restSeconds > 60)) restKept.push({ templateId: template.templateId, title: exercise.title }); continue; }
      exercise.sets.forEach((set, i) => {
        if (!(set.restSeconds > 60) || exercise.sets[i + 1]?.dropSet === true) return;
        const to = mode === 'trim' ? Math.max(60, set.restSeconds - 15) : 60;
        byRest.set(to, [...(byRest.get(to) ?? []), i + 1]);
      });
      for (const [restSec, setIndexes] of byRest) changes.push({ templateId: template.templateId, exercise: exercise.entryId, setIndexes, restSec });
    }
    // 745: a set for the whole pair or for nobody (then the next lever): both members must get it from this step
    const fixedRounds = new Set();
    for (const group of template.plan?.supersetBlocks ?? []) {
      const members = (group.members ?? []).map(member => (template.plan.exercises ?? []).find(row => row.entryId === member.exerciseId)).filter(Boolean);
      const dosed = row => (block.changes ?? []).some(change => isObj(change) && (change.templateId === undefined || change.templateId === template.templateId) && (change.exercise === undefined || change.exercise === row.entryId) && DOSE_FIELDS.some(field => change[field] !== undefined));
      if (isCircuit(group) || noAddedSets || !members.every(row => isLoadedMain(row) && !settled.has([block.blockId, template.templateId, row.entryId].join('|')) && !dosed(row) && progressionChange(template.templateId, row, step, goal, lever, false, isCareful(template, row))?.change.sets === row.sets.length + 1)) members.forEach(row => fixedRounds.add(row.entryId));
    }
    for (const exercise of template.plan?.exercises ?? []) {
      const explicit = (block.changes ?? []).some(change => isObj(change) && (change.templateId === undefined || change.templateId === template.templateId) && change.exercise === exercise.entryId && [...DOSE_FIELDS, 'durationSec'].some(field => change[field] !== undefined));
      // 714: timed main bodyweight work (planks) without a profile ladder: +5 s per step (at most +15 s), not in 'cheap'.
      if (exercise.section === 'main' && exercise.sets?.[0]?.unit === 'sec' && ['bodyweight', undefined].includes(exercise.loadType) && !explicit && !(Array.isArray(timedLadder) && timedLadder.length >= 2 && (!timedLadder.core || movementPattern(exercise.title).muscle === 'core')) && lever === 'full') {
        const from = Math.min(...exercise.sets.map(set => set.durationSeconds).filter(Number.isSafeInteger));
        // 715: the step per block is personal (timedStepFrom: goal, level, core isometric vs dynamic timed work).
        const per = timedStepOf(timedStep, exercise);
        if (Number.isSafeInteger(from) && from < 600) { const to = from + Math.min(3 * per, per * step); changes.push({ templateId: template.templateId, exercise: exercise.entryId, durationSec: to }); if (examples.length < 2) examples.push(`${exercise.title} ${from}→${to} s`); }
        continue;
      }
      if (!isLoadedMain(exercise)) continue;
      if (explicit || settled.has([block.blockId, template.templateId, exercise.entryId].join('|'))) continue; // 745: isolations are decided in dose-defaults (own progress or hold:isolation)
      const fixedSets = noAddedSets || fixedRounds.has(exercise.entryId) || carefulEntry(mild, template.templateId, exercise.entryId), gentle = isCareful(template, exercise), out = progressionChange(template.templateId, exercise, step, goal, lever, fixedSets, gentle);
      // 715: every loaded main exercise that an accepted prog leaves unchanged is explained (needsAttention.progressionHeld).
      // (also when the step gives the same dose as the previous step: unchanged against the previous block)
      const prev = out && step > 1 ? progressionChange(template.templateId, exercise, step - 1, goal, lever, fixedSets, gentle) : null;
      const same = prev && ['percent1RM', 'rir', 'reps', 'sets'].every(key => prev.change[key] === out.change[key]);
      if (!out || same) { held.push(`${template.templateId}.${block.blockId} ${exercise.title}${mode === 'cheap' ? ' (limit czasu)' : ''}`); heldRows.push({ templateId: template.templateId, blockId: block.blockId, entryId: exercise.entryId, actionLibraryId: exercise.actionLibraryId, title: exercise.title, timeLimited: mode === 'cheap' }); }
      if (!out) continue;
      changes.push(Object.defineProperty(out.change, 'auto', { value: !gentle, enumerable: false }));
      if (examples.length < 2 && !examples.some(row => row.endsWith(out.what))) examples.push(`${exercise.title} ${out.what}`);
    }
  }
  return { changes, examples, held, heldRows, restKept };
}
/**
 * 712 (live 1.0.711: after prog:B2 the B3 accessories went back 70 → 66 %1RM): block changes stay relative to the template,
 * but a loaded main exercise WITHOUT an explicit dose change in a working block whose dose would only go down against the
 * previous working block inherits that previous dose (cumulative, block by block). Explicit changes are never touched.
 */
function loadLevelUp(exercise, percent, reps, rir, goal) {
  const preset = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle', floor = ISOLATION_PATTERNS.has(movementPattern(exercise.title).pattern) ? DOSE_RULES.minReps : 1;
  let levels = []; try { levels = allowedPercents(preset.toLowerCase()).filter(p => p > percent && p <= percent + DOSE_RULES.stepMaxPp); } catch { return null; }
  if (exercise.loadType !== 'smart-rm' || !Number.isSafeInteger(reps) || !levels.length) return null;
  for (const down of DOSE_RULES.stepRepsDown) if (reps - down >= floor && doseFeasible(levels[0], reps - down, rir)) { try { validateReferenceClientRmLevel({ reps: reps - down, presetName: preset }); return { percent: levels[0], reps: reps - down }; } catch { /* outside the preset */ } }
  // 745: main lifts of a reduction go on below 8 repetitions in the strength preset (never under 5)
  if (floor === 1 && isBodyCompositionGoal(goal)) for (const down of DOSE_RULES.stepRepsDown) if (reps - down >= 5 && reps - down < 8 && doseFeasible(levels[0], reps - down, rir)) return { percent: levels[0], reps: reps - down, preset: 'Strength' };
  return null;
}
/**
 * 745: for the first block equal to the one before it: ready block lists with one more lever, best first: a heavier load with 1-2 repetitions
 * fewer (main lifts from 8 down to 5, isolations not under 8), 15 s less rest of isolations (never under 60 s), one repetition more at the same
 * realistic dose, 5 s more of timed work. The change stays in the later blocks that have the same dose. A dose stated by the user is never touched.
 */
export function furtherProgress(input, args, equal, careful = null) {
  const own = (Array.isArray(input.blocks) ? input.blocks : []).filter(isObj), at = own.findIndex(block => equal.some(id => id === block.blockId || String(id).startsWith(block.blockId + '-'))); if (at < 0) return [];
  const goal = input.goal ?? args.intakeAnswers?.primaryGoal ?? '', plans = new Map((expandCycleTemplatesCollect(args).args?.sessions ?? []).map(session => [session.sessionId, session.plan])), id = own[at].blockId, out = [];
  const lowest = (exercise, isolation) => isolation ? DOSE_RULES.minReps : 5;
  // an explicit change replaces the usual progress of this exercise in the block, so it carries the whole dose the block already has
  const doseOf = exercise => { const first = exercise.sets[0], same = field => exercise.sets.every(set => set[field] === first[field]); return { sets: exercise.sets.length, ...(Number.isSafeInteger(first.reps) && same('reps') ? { reps: first.reps } : {}), ...(Number.isSafeInteger(first.rirTarget) && same('rirTarget') ? { rir: first.rirTarget } : {}), ...(same('restSeconds') && Number.isSafeInteger(first.restSeconds) ? { restSec: first.restSeconds } : {}), ...(Number.isFinite(first.percent1RM) && same('percent1RM') ? { percent1RM: first.percent1RM, percentReason: 'jak w poprzednim bloku' } : {}), ...(Number.isFinite(first.weight) && same('weight') ? { weight: first.weight, ...(first.weightUnit ? { weightUnit: first.weightUnit } : {}) } : {}) }; };
  const levers = {
    load: (exercise, isolation) => { const set = exercise.sets[0], preset = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle', percent = effectivePercent1RM(set, preset)?.percent1RM; if (exercise.loadType !== 'smart-rm' || !Number.isFinite(percent) || !Number.isSafeInteger(set.reps)) return null;
      const level = allowedPercents(preset.toLowerCase()).find(value => value > percent && value <= percent + DOSE_RULES.stepMaxPp); if (!level) return null;
      for (const down of [1, 2]) { const reps = set.reps - down; if (reps < lowest(exercise, isolation) || !doseFeasible(level, reps, set.rirTarget)) continue; const to = [preset, ...(preset === 'Gain Muscle' ? ['Strength'] : [])].find(name => { try { validateReferenceClientRmLevel({ reps, presetName: name }); return true; } catch { return false; } }); if (to) return { reps, percent1RM: level, percentReason: `progresja bloku: %1RM ${percent}→${level}`, preset: to }; }
      return null; },
    rest: (exercise, isolation) => { const rest = exercise.sets[0].restSeconds; return isolation && rest > 60 ? { restSec: Math.max(60, rest - 15) } : null; },
    reps: exercise => { const set = exercise.sets[0], preset = exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle', percent = exercise.loadType === 'smart-rm' ? effectivePercent1RM(set, preset)?.percent1RM : null; if (!Number.isSafeInteger(set.reps) || set.reps >= 20 || (Number.isFinite(percent) && !doseFeasible(percent, set.reps + 1, set.rirTarget))) return null; if (exercise.loadType === 'smart-rm') { try { validateReferenceClientRmLevel({ reps: set.reps + 1, presetName: preset }); } catch { return null; } } return { reps: set.reps + 1, ...(Number.isFinite(percent) ? { percent1RM: percent, percentReason: 'ten sam ciężar, jedno powtórzenie więcej' } : {}) }; },
    time: exercise => Number.isSafeInteger(exercise.sets[0].durationSeconds) && exercise.sets[0].durationSeconds < 90 ? { durationSec: exercise.sets[0].durationSeconds + 5 } : null
  };
  for (const [name, lever] of Object.entries(levers)) {
    const changes = [];
    for (const template of args.sessionTemplates ?? []) {
      const plan = plans.get(template.templateId + '.' + id); if (!plan) continue;
      const inBlock = new Set((plan.supersetBlocks ?? []).filter(isCircuit).flatMap(group => (group.members ?? []).map(member => member.exerciseId)));
      for (const exercise of plan.exercises) {
        if ((exercise.section ?? 'main') !== 'main' || !exercise.sets?.length || exercise.sets.some(set => set.dropSet === true) || inBlock.has(exercise.entryId) || ((name === 'load' || name === 'rest') && carefulEntry(careful, template.templateId, exercise.entryId)) || (exercise.sets[0].unit === 'sec') !== (name === 'time')) continue;
        if ((own[at].changes ?? []).some(change => isObj(change) && !change.further && (change.templateId === undefined || change.templateId === template.templateId) && (change.exercise === undefined || change.exercise === exercise.entryId) && ['reps', 'percent1RM', 'restSec', 'durationSec', 'sets', 'rir', 'weight'].some(field => change[field] !== undefined))) continue;
        const change = lever(exercise, ISOLATION_PATTERNS.has(movementPattern(exercise.title).pattern)); if (change) changes.push(Object.defineProperty({ templateId: template.templateId, exercise: exercise.entryId, ...doseOf(exercise), ...change }, 'further', { value: true, enumerable: false }));
      }
    }
    if (!changes.length) continue;
    out.push(input.blocks.map(block => own.indexOf(block) < at || !isObj(block) ? block : { ...block, changes: [...(block.changes ?? []), ...changes.filter(change => !block.templateIds?.length || block.templateIds.includes(change.templateId))] }));
  }
  return out;
}
/** Work sets of every main exercise in the working blocks: "block|template|entry" → count (circuits and drop sets left out). */
function workSetsOf(templates, blocks, input) {
  const out = new Map(), deloadWeek = isObj(input.deload) ? input.deload.week : undefined;
  for (const block of blocks) {
    if (!Array.isArray(block?.weeks) || !block.weeks.some(week => week !== deloadWeek)) continue;
    for (const { templateId, plan } of effectivePlans(templates.filter(t => !Array.isArray(block.templateIds) || block.templateIds.includes(t.templateId)), (block.changes ?? []).filter(isObj), input.startDate)) {
      const ring = new Set((plan.supersetBlocks ?? []).filter(isCircuit).flatMap(group => (group.members ?? []).map(member => member.exerciseId)));
      for (const exercise of plan.exercises) if ((exercise.section ?? 'main') === 'main' && !ring.has(exercise.entryId) && !exercise.sets.some(set => set.dropSet === true)) out.set([block.blockId, templateId, exercise.entryId].join('|'), exercise.sets.length);
    }
  }
  return out;
}
/** 745: pain changes the exercises and how hard they are, never the weekly sets of a muscle: the counts of the same plan without the pain. */
function keepUsualSets(templates, blocks, input, ctx) {
  const { usualInput, ...rest } = ctx;
  let usual = null; try { usual = compileBuildCycle({ ...usualInput, acceptSuggestions: input.acceptSuggestions }, { ...rest, carefulEntries: null, overrideAuthorizes: undefined, recordOverride: undefined, appliedOut: undefined }).workSets; } catch { return; }
  if (!usual) return;
  for (const [key, count] of workSetsOf(templates, blocks, input)) {
    const wanted = usual.get(key), [blockId, templateId, entry] = key.split('|'); if (!wanted || wanted === count || ctx.setHeirs?.has(templateId + '|' + entry)) continue;
    const block = blocks.find(row => row.blockId === blockId); block.changes = [...(block.changes ?? []), { templateId, exercise: Number(entry), sets: wanted }];
  }
}
function inheritWorkingDoses(templates, blocks, input, autoFixes, goalText = input.goal ?? '') {
  const extraSet = isBodyCompositionGoal(goalText) ? 0 : 1; // 745: a reduction gets no added sets
  const deloadWeek = isObj(input.deload) ? input.deload.week : undefined;
  const working = blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.some(week => week !== deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
  const goal = input.goal ?? '';
  const percentOf = (exercise, set) => exercise.loadType === 'smart-rm' ? effectivePercent1RM(set, exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle')?.percent1RM : set.percent1RM;
  for (let index = 1; index < working.length; index++) {
    const prevBlock = working[index - 1], block = working[index];
    const scope = templates.filter(t => (!Array.isArray(block.templateIds) || block.templateIds.includes(t.templateId)) && (!Array.isArray(prevBlock.templateIds) || prevBlock.templateIds.includes(t.templateId)));
    if (!scope.length) continue;
    const before = effectivePlans(scope, (prevBlock.changes ?? []).filter(isObj), input.startDate), now = effectivePlans(scope, (block.changes ?? []).filter(isObj), input.startDate);
    const added = [], names = [];
    for (const { templateId, plan } of now) {
      const old = new Map((before.find(row => row.templateId === templateId)?.plan.exercises ?? []).filter(isLoadedMain).map(e => [e.entryId, e]));
      for (const exercise of plan.exercises.filter(isLoadedMain)) {
        const was = old.get(exercise.entryId);
        if (!was || (block.changes ?? []).some(change => isObj(change) && (change.templateId === undefined || change.templateId === templateId) && change.exercise === exercise.entryId && DOSE_FIELDS.some(field => change[field] !== undefined))) continue;
        const work = list => list.filter(set => set.dropSet !== true);
        const a = work(was.sets), b = work(exercise.sets);
        let down = b.length < a.length, up = b.length > a.length;
        b.slice(0, a.length).forEach((set, i) => {
          for (const [x, y, more] of [[a[i].reps, set.reps, true], [percentOf(was, a[i]), percentOf(exercise, set), true], [a[i].weight, set.weight, true], [a[i].rirTarget, set.rirTarget, false]]) {
            if (!Number.isFinite(x) || !Number.isFinite(y) || x === y) continue;
            if ((y > x) === more) up = true; else down = true;
          }
        });
        if (!down || up) continue;
        const first = a[0], hasDrop = was.sets.length !== a.length;
        const change = { templateId, exercise: exercise.entryId, ...(hasDrop ? { setIndexes: was.sets.map((set, i) => set.dropSet !== true ? i + 1 : 0).filter(Boolean) } : { sets: a.length }) };
        if (Number.isSafeInteger(first.reps)) change.reps = first.reps;
        if (Number.isSafeInteger(first.rirTarget)) change.rir = first.rirTarget;
        if (Number.isFinite(first.percent1RM)) { change.percent1RM = first.percent1RM; change.percentReason = ('dawka z bloku ' + prevBlock.blockId + ' (bez zmiany w ' + block.blockId + ')').slice(0, 200); }
        if (Number.isFinite(first.weight)) { change.weight = first.weight; if (first.weightUnit) change.weightUnit = first.weightUnit; }
        added.push(change);
        if (names.length < 3) names.push(exercise.title);
      }
    }
    // 720 (live 1.0.717: B2 77% ×8 → B3 75% ×9): server progression (accepted prog:<block>) never lowers the %1RM of a loaded
    // main exercise against the previous working block. Server progression (auto) keeps the previous %1RM when the
    // reps stay realistic at that RIR; otherwise the previous reps and %1RM with one more set (the lever moves to volume).
    const monotone = [], monotoneChanges = [];
    for (const { templateId, plan } of now) {
      const old = new Map((before.find(row => row.templateId === templateId)?.plan.exercises ?? []).filter(isLoadedMain).map(e => [e.entryId, e]));
      for (const exercise of plan.exercises.filter(isLoadedMain)) {
        const was = old.get(exercise.entryId);
        if (!was || added.some(row => row.templateId === templateId && row.exercise === exercise.entryId) || was.sets.some(set => set.dropSet === true) || exercise.sets.some(set => set.dropSet === true)) continue;
        const own = (block.changes ?? []).filter(change => isObj(change) && (change.templateId === undefined || change.templateId === templateId) && change.exercise === exercise.entryId && DOSE_FIELDS.some(field => change[field] !== undefined));
        // only where the server's own progression (accepted prog:<block>) set the dose; a silent user block keeps its template
        if (!own.length || own.some(change => change.auto !== true)) continue;
        const p0 = percentOf(was, was.sets[0]), p1 = percentOf(exercise, exercise.sets[0]);
        if (!Number.isFinite(p0) || !Number.isFinite(p1) || p1 >= p0) continue;
        const reps = exercise.sets[0].reps, rir = exercise.sets[0].rirTarget;
        const keepReps = Number.isSafeInteger(reps) && doseFeasible(p0, reps, rir) !== false;
        // 745: a reduction moves the load instead of adding a set: one level up with 1–2 reps fewer
        const up = keepReps || extraSet ? null : loadLevelUp(exercise, p0, was.sets[0].reps, rir, goalText);
        const change = up ? { templateId, exercise: exercise.entryId, percent1RM: up.percent, reps: up.reps, ...(up.preset ? { preset: up.preset } : {}), percentReason: `progresja bloku: %1RM ${p0}→${up.percent}` } : { templateId, exercise: exercise.entryId, percent1RM: p0, percentReason: ('%1RM jak w bloku ' + prevBlock.blockId + ' (bez spadku dawki)').slice(0, 200), ...(keepReps ? {} : { reps: was.sets[0].reps, sets: Math.max(exercise.sets.length, was.sets.length + extraSet) }) };
        block.changes = (block.changes ?? []).filter(row => !own.includes(row));
        const merged = Object.assign({}, ...own, change);
        monotoneChanges.push(merged);
        monotone.push(exercise.title);
      }
    }
    if (monotoneChanges.length) block.changes = [...(block.changes ?? []), ...monotoneChanges];
    if (monotone.length) autoFixes.push({ code: 'percent_monotone', blockId: block.blockId, from: prevBlock.blockId, exercises: monotone.length, examples: monotone.slice(0, 2), note: '%1RM nie spada między blokami roboczymi; gdy powtórzenia przy tym %1RM nierealne, ' + (extraSet ? 'dźwignią jest +1 seria.' : 'ciężar rośnie o poziom przy 1–2 powt. mniej (redukcja bez dodatkowych serii).') });
    if (!added.length) continue;
    block.changes = [...(block.changes ?? []), ...added];
    autoFixes.push({ code: 'dose_inherited', blockId: block.blockId, from: prevBlock.blockId, exercises: added.length, examples: names.slice(0, 2), note: 'zamiast powrotu do dawki szablonu; inną podaj jawnie' });
  }
}
/** 713: exercise rows in the shape of the preview cycle projection (prescriptionSummary) for compareWeeklyPrescriptions. */
function prescriptionRow(exercise, goal = '') {
  // 716: the preset the preview resolves (named, else the goal preset — as checkPlanDraft) and the resolved %1RM of each
  // Smart RM reps set within that preset, so the shared load lever (%1RM up, fewer realistic reps) is counted here too.
  const preset = exercise.loadType === 'smart-rm' ? exercise.smartRmPresetName ?? inferSmartRmPresetName(goal ?? '') ?? 'Gain Muscle' : exercise.smartRmPresetName;
  const percentOf = set => { if (exercise.loadType !== 'smart-rm' || set.unit !== 'reps') return undefined; try { validateReferenceClientRmLevel({ reps: set.reps, presetName: preset }); } catch { return undefined; } const value = effectivePercent1RM(set, preset)?.percent1RM; return Number.isFinite(value) ? value : undefined; };
  return { catalogId: exercise.actionLibraryId, entryId: exercise.entryId, section: exercise.section ?? 'main', actionLibraryId: exercise.actionLibraryId, loadType: exercise.loadType, unilateralPrescription: 'unknown',
    ...(preset ? { machinePreset: preset } : {}), localPrescribedSets: exercise.sets.length,
    sets: exercise.sets.map((set, index) => ({ localSetIndex: index + 1, unit: set.unit, amount: set.unit === 'reps' ? set.reps : set.durationSeconds, side: 'unknown', mode: set.mode, restSeconds: set.restSeconds,
      ...(set.rirTarget === undefined ? {} : { rirTarget: set.rirTarget }), ...(percentOf(set) === undefined ? {} : { percent1RM: percentOf(set) }), ...(exercise.loadType === 'customize-manual' ? { prescribedLoad: { value: set.weight, unit: set.weightUnit } } : {}) })) };
}
/** Levers of one exercise between two block plans, by the preview gate's own comparison and lever functions. */
export function prescriptionLevers(was, now, goal = '') {
  const comparison = compareWeeklyPrescriptions([{ date: 'a', occurrenceId: 'a', exercisePrescriptions: [prescriptionRow(was, goal)] }], [{ date: 'b', occurrenceId: 'b', exercisePrescriptions: [prescriptionRow({ ...now, entryId: was.entryId }, goal)] }]);
  return comparison.exercises.reduce((all, row) => new Set([...all, ...prescriptionProgressionLevers(row)]), new Set());
}
/**
 * 713: build_cycle precheck of the preview block-transition gate: consecutive working blocks (the deload week excluded)
 * whose main exercises show no counted lever at all. Same comparison and lever functions as the gate.
 */
const keptByUser = (args, block) => (args?.organization?.blocks ?? []).some(row => row?.progressionOverrideUserAuthorized === true && block.weeks.some(week => week >= row.startWeek && week <= row.endWeek));
export function blockTransitionPrecheck(args) {
  const expanded = expandCycleTemplatesCollect(args);
  if (expanded.issues?.length) return [];
  const deloadWeek = args?.deload?.week ?? args?.organization?.deloadPolicy?.week;
  const plans = new Map((expanded.args?.sessions ?? []).map(session => [session.sessionId, session.plan]));
  const blocks = (args?.blocks ?? []).filter(block => Array.isArray(block?.weeks) && block.weeks.some(week => week !== deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
  const out = [];
  for (let index = 1; index < blocks.length; index++) {
    let compared = 0, levers = new Set();
    for (const template of args.sessionTemplates ?? []) {
      const now = plans.get(template.templateId + '.' + blocks[index].blockId), before = plans.get(template.templateId + '.' + blocks[index - 1].blockId);
      if (!now || !before) continue;
      const old = new Map(before.exercises.filter(e => (e.section ?? 'main') === 'main').map(e => [e.entryId, e]));
      for (const exercise of now.exercises.filter(e => (e.section ?? 'main') === 'main')) {
        const was = old.get(exercise.entryId); if (!was) continue;
        compared++;
        levers = new Set([...levers, ...prescriptionLevers(was, exercise, args?.intakeAnswers?.primaryGoal ?? '')]);
      }
    }
    // 745: the user keeps this block's dose on purpose (the same recorded permission the preview reads)
    if (keptByUser(args, blocks[index])) continue;
    if (compared && !levers.size) out.push({ code: 'block_progression_none', blockId: blocks[index].blockId, vs: blocks[index - 1].blockId, exercises: compared,
      hint: `${blocks[index].blockId} vs ${blocks[index - 1].blockId}: brak dźwigni, którą liczy podgląd (powtórzenia, serie, niższy RIR, krótsza przerwa, tryb, kg Customize, %1RM w górę z mniej powtórzeniami). Sam %1RM w Smart RM (bez mniejszej liczby powtórzeń) się nie liczy. Przyjmij prog:${blocks[index].blockId} (acceptSuggestions) albo dodaj zmianę w blocks[].changes.` });
  }
  return out;
}
const HELD_TEXT_NOTE = 'Dawka bez progresu, bo opis bloku mówi o utrzymaniu: siła i mięśnie będą rosły wolniej albo wcale. Powiedz to jednym zdaniem i zapytaj, czy użytkownik tego chce. Powrót do progresu: acceptSuggestions ["prog:<blok>"].';
const HELD_NOTE = 'Dawka bez progresu na życzenie użytkownika: utrzymuje formę, ale siła i mięśnie będą rosły wolniej albo wcale. Powiedz to jednym zdaniem. Powrót do progresu: acceptSuggestions ["prog:<blok>"].';
const PROGRESS_CLAIM = /RIR|%|1RM|cię[żz]|obci[ąa][żz]|progres|intensyf/i;
const HOLD_REASON = /utrzym|bez zmian|ta sama dawk|bazow\w* dawk|powt[óo]rz|adaptac|porówn|start\w* od|od daw(ek|ki)/i;
/**
 * 711: working blocks whose loaded main exercises (reps, Smart RM/Customize, not ramp-up sets) do not progress against the
 * previous working block (no more sets/reps/%1RM/kg, no lower RIR), and a continuation whose first block repeats the last
 * working dose of the previous plan without a stated reason to hold it. Advisory: proposals are accepted only by the user.
 */
export function progressionReview(args, { goal = '', inputBlocks = [], previousMain = [] } = {}) {
  const expanded = expandCycleTemplatesCollect(args);
  if (expanded.issues?.length) return { flat: [], continuation: null };
  const deloadWeek = args?.deload?.week ?? args?.organization?.deloadPolicy?.week;
  const plans = new Map((expanded.args?.sessions ?? []).map(session => [session.sessionId, session.plan]));
  const blocks = (args?.blocks ?? []).filter(block => Array.isArray(block?.weeks) && block.weeks.length && !block.weeks.includes(deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
  const presetOf = exercise => exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle';
  const doseOf = exercise => exercise.sets.filter(set => set.dropSet !== true).map(set => ({ reps: set.reps, percent: exercise.loadType === 'smart-rm' ? effectivePercent1RM(set, presetOf(exercise))?.percent1RM : set.percent1RM, weight: set.weight, rir: set.rirTarget }));
  const up = (a, b) => Number.isFinite(a) && Number.isFinite(b) && b > a;
  // 713: the same lever rule as the preview block-transition gate (a Smart RM %1RM rise alone does not count; 716: with fewer
  // realistic reps it is the shared load lever).
  // 715: the load lever of prog (one %1RM level up, 1–2 reps fewer, realistic) is progress of that exercise here (advisory
  // review); the block gate itself still needs a counted lever somewhere in the block (blockTransitionPrecheck).
  const loadUp = (was, exercise) => { const a = doseOf(was), b = doseOf(exercise); return a.length && b.length === a.length && b.every((set, i) => up(a[i].percent, set.percent) && set.reps < a[i].reps && a[i].reps - set.reps <= 2 && doseFeasible(set.percent, set.reps, set.rir)); };
  const progressed = (was, exercise) => prescriptionLevers(was, exercise, goal).size > 0 || (exercise.loadType === 'smart-rm' && loadUp(was, exercise));
  const claimOf = id => { const raw = (Array.isArray(inputBlocks) ? inputBlocks : []).find(block => block?.blockId === id)?.progression; return typeof raw === 'string' ? raw : ''; };
  const flat = [];
  blocks.forEach((block, index) => {
    if (!index) return;
    // 712 (live 1.0.711: B2 = main lifts unchanged, only two accessories RIR 2→1 — not reported): the block is flat when the
    // primary lift of any template (its first loaded main exercise) or most loaded main exercises do not progress.
    let compared = 0, movedCount = 0, primaryFlat = 0;
    for (const template of args.sessionTemplates ?? []) {
      const now = plans.get(template.templateId + '.' + block.blockId), before = plans.get(template.templateId + '.' + blocks[index - 1].blockId);
      if (!now || !before) continue;
      const old = new Map(before.exercises.filter(isLoadedMain).map(e => [e.entryId, e]));
      let first = true;
      for (const exercise of now.exercises.filter(isLoadedMain)) {
        const was = old.get(exercise.entryId); if (!was) continue;
        compared++;
        const moved = progressed(was, exercise);
        if (moved) movedCount++; else if (first) primaryFlat++;
        first = false;
      }
    }
    if (compared && (primaryFlat || movedCount * 2 < compared)) { const claim = claimOf(block.blockId); flat.push({ blockId: block.blockId, vs: blocks[index - 1].blockId, index, exercises: compared, flatExercises: compared - movedCount, ...(PROGRESS_CLAIM.test(claim) ? { claimed: claim.slice(0, 120) } : {}) }); }
  });
  let continuation = null;
  const first = blocks[0];
  if (first && Array.isArray(previousMain) && previousMain.length && !HOLD_REASON.test(claimOf(first.blockId))) {
    let compared = 0, moved = false;
    const names = new Set();
    for (const baseline of previousMain) {
      const plan = plans.get(baseline.templateId + '.' + first.blockId);
      if (!plan || !Array.isArray(baseline.main)) continue;
      for (const exercise of plan.exercises.filter(isLoadedMain)) {
        const rows = baseline.main.filter(row => row.actionLibraryId === exercise.actionLibraryId);
        const was = rows.find(row => Number.isFinite(row.percent1RM)) ?? rows.at(-1);
        if (!was || !Number.isSafeInteger(was.reps)) continue;
        const dose = doseOf(exercise);
        compared++; names.add(baseline.name ?? baseline.code ?? baseline.templateId);
        if (dose.length > was.sets || up(was.reps, dose[0]?.reps) || up(was.percent1RM, dose[0]?.percent)) moved = true;
      }
    }
    if (compared && !moved) continuation = { blockId: first.blockId, exercises: compared, previous: [...names].slice(0, 4) };
  }
  return { flat, continuation };
}

const UNSUPPORTED_CYCLE_FIELDS = ['recoveryContext'];
/** 726: the cycle tag of this build (same seed as the template names). */
export function currentCycleTag(input, ctx = {}) { return cycleTag([input?.startDate, input?.goal ?? ctx.primaryGoal ?? '', ...(Array.isArray(input?.templates) ? input.templates : []).map(t => t?.templateId)].join('|')); }
export function compileBuildCycle(input, ctx = {}) {
  const issues = [], autoFixes = [];
  if (!isObj(input)) return { args: null, issues: [{ code: 'build_input_invalid', problem: 'not_object' }], autoFixes };
  if (typeof input.startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) issues.push({ code: 'build_input_invalid', problem: 'startDate' });
  if (!Number.isSafeInteger(input.totalWeeks) || input.totalWeeks < 1 || input.totalWeeks > 52) issues.push({ code: 'build_input_invalid', problem: 'totalWeeks' });
  const templates = [], refsByTemplate = new Map();
  const preferredActionIds = new Set(ctx.preferredActionIds instanceof Set ? ctx.preferredActionIds : []);
  // 720: variants of the matched previous working programs resolve ambiguous names even without the saved-template cache.
  if (ctx.previousIds instanceof Set) for (const id of ctx.previousIds) preferredActionIds.add(id);
  const preferredSource = new Map([...preferredActionIds].map(id => [id, 'previous_plan']));
  for (const raw of Array.isArray(input.templates) ? input.templates : []) for (const row of Array.isArray(raw?.exercises) ? raw.exercises : []) {
    if (Number.isSafeInteger(row?.exercise) && !preferredSource.has(row.exercise)) { preferredActionIds.add(row.exercise); preferredSource.set(row.exercise, 'same_input_actionLibraryId'); }
  }
  const pinnedPreset = new Map();
  // 707: balance suggestions accepted by the user (acceptSuggestions: ["add_set:<templateId>:<entryId>"]).
  // 710: "add_set:T:E:2" = a second extra set of the same exercise (push:pull deficit larger than the pull exercises).
  const extraSets = new Map(), extraApplied = new Map(), extraAt = new Map();
  if (ctx.appliedOut) for (const key of Object.keys(ctx.appliedOut)) delete ctx.appliedOut[key];
  for (const id of Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : []) {
    const hit = typeof id === 'string' ? /^add_set:([A-Za-z0-9._-]{1,60}):(\d{1,9})(?::([2-3]))?$/.exec(id) : null;
    if (hit) extraSets.set(hit[1] + ':' + hit[2], Math.max(extraSets.get(hit[1] + ':' + hit[2]) ?? 0, Number(hit[3] ?? 1)));
  }
  // 745: a set accepted for one member of a superset is a round of the whole pair
  const paired = pairExtraSets(extraSets, input.templates, ctx.splitSupersets instanceof Set ? ctx.splitSupersets : new Set());
  if (paired.added.length) autoFixes.push({ code: 'superset_round_added', partners: paired.added, note: 'Dodana seria w superserii obejmuje oba ćwiczenia (cała runda).' });
  for (const key of paired.refused) { autoFixes.push({ code: 'suggestion_not_applied', suggestion: 'add_set:' + key, reason: 'obwód: liczbę rund zmienia się dla całego obwodu' }); extraApplied.set(key, 0); }
  // 711: accepted progression proposals ("prog:<blockId>") add block changes after the templates are compiled.
  const progAccepted = new Set((Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : []).map(id => typeof id === 'string' ? /^prog:([A-Za-z0-9._-]{1,60})$/.exec(id)?.[1] : null).filter(Boolean));
  // 717: rir:align / rir:match (one grouped proposal for continuation doses too light for their RIR); rirLight collects them.
  const accepted717 = Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : [];
  const rirLight = [], rirAlign = accepted717.includes('rir:align') ? 'align' : accepted717.includes('rir:match') ? 'match' : null;
  // 726: cycle naming scheme (goal label, 4-character cycle tag, session title; week label per block at expansion).
  // keepTitles:true keeps the bare titles (user wish); language: pl/en (default GM_COACH_LANGUAGE, else pl).
  const naming = input.keepTitles === true || !Array.isArray(input.templates) ? {} : { nameTag: currentCycleTag(input, ctx), nameLanguage: resolveNameLanguage(input.language, ctx.nameLanguage) };
  (Array.isArray(input.templates) ? input.templates : []).forEach((raw, index) => {
    if (!isObj(raw) || !ID.test(raw.templateId ?? '')) { issues.push({ code: 'build_template_invalid', index, problem: 'templateId' }); return; }
    const out = compileTemplate(raw, index, { ...ctx, ...naming, preferredActionIds, preferredSource, primaryGoal: input.goal ?? ctx.primaryGoal, rampOmittedReason: text(input.rampOmittedReason) ? input.rampOmittedReason : null, extraSets, extraApplied, extraAt, rirLight, rirAlign });
    (raw.exercises ?? []).forEach((row, i) => { if (isObj(row) && row.preset) pinnedPreset.set(raw.templateId + '|' + (Number.isSafeInteger(row.entryId) ? row.entryId : (index + 1) * 100 + i + 1), row.preset); });
    issues.push(...out.issues); autoFixes.push(...out.autoFixes);
    templates.push(out.template); refsByTemplate.set(raw.templateId, out.refs);
  });
  if (!templates.length) issues.push({ code: 'build_template_invalid', problem: 'templates_missing' });
  // 733: an accepted add_set is bound to templateId:entryId; a target that no longer exists is reported, never moved to another position.
  for (const key of extraSets.keys()) if (!extraApplied.has(key)) autoFixes.push({ code: 'suggestion_target_missing', suggestion: 'add_set:' + key, note: 'Ćwiczenie o tym entryId nie istnieje już w szablonie; seria nie została dodana nigdzie indziej. Cofnij: rejectSuggestions.' });
  const blocks = (Array.isArray(input.blocks) ? input.blocks : []).map(block => {
    const { progression: _p, rotation: _r, ...rest } = block ?? {};
    // 707: change.exercise = entryId, ref, actionLibraryId or unique title. Without templateId the change is bound to
    // every template of the block that contains that exercise (no exercise_not_in_template for the other templates).
    const changes = (Array.isArray(block?.changes) ? block.changes : []).flatMap(change => {
      if (!isObj(change) || change.exercise === undefined) return [change];
      const owners = change.templateId ? [change.templateId] : (Array.isArray(block?.templateIds) ? block.templateIds : [...refsByTemplate.keys()]);
      const hits = [], ambiguousIn = [];
      for (const owner of owners) {
        const refs = refsByTemplate.get(owner);
        if (!refs) continue;
        const value = change.exercise;
        const id = Number.isSafeInteger(value) ? refs.get('e:' + value) ?? refs.get('a:' + value)
          : typeof value === 'string' ? refs.get('r:' + value) ?? (/^\d+$/.test(value.trim()) ? refs.get('e:' + Number(value)) ?? refs.get('a:' + Number(value)) : undefined) ?? refs.get('t:' + norm(value)) : undefined;
        if (id === -1) ambiguousIn.push(owner); else if (Number.isSafeInteger(id)) hits.push({ templateId: owner, entryId: id });
      }
      if (ambiguousIn.length) { issues.push({ code: 'cycle_block_change_invalid', blockId: block.blockId, problem: 'exercise_ref_ambiguous', exercise: change.exercise, templateIds: ambiguousIn, hint: 'Ta nazwa/ID wskazuje kilka ćwiczeń szablonu: podaj entryId.' }); return [change]; }
      if (!hits.length) { issues.push({ code: 'cycle_block_change_invalid', blockId: block.blockId, problem: 'exercise_ref_unknown', exercise: change.exercise, ...(change.templateId ? { templateId: change.templateId } : {}), hint: 'exercise: entryId, ref, actionLibraryId albo nazwa ćwiczenia z sekcji main tego szablonu.' }); return [change]; }
      if (change.templateId) return [{ ...change, exercise: hits[0].entryId }];
      if (hits.length > 1 || hits[0].entryId !== change.exercise) autoFixes.push({ code: 'change_exercise_bound', blockId: block.blockId, exercise: change.exercise, to: hits.map(hit => hit.templateId + ':' + hit.entryId) });
      return hits.map(hit => ({ ...change, templateId: hit.templateId, exercise: hit.entryId }));
    });
    // Drop-set rows added by a block change: the rest of the row BEFORE the drop row must be 0–15 s (real validator rule).
    const extra = [];
    for (const change of changes) {
      if (!isObj(change) || change.technique !== 'dropSet' || !Array.isArray(change.setIndexes) || !Number.isSafeInteger(change.exercise)) continue;
      for (const index of change.setIndexes) {
        if (index < 2) continue;
        const already = changes.some(other => isObj(other) && other.exercise === change.exercise && (other.templateId ?? null) === (change.templateId ?? null) && Array.isArray(other.setIndexes) && other.setIndexes.includes(index - 1) && Number.isFinite(other.restSec) && other.restSec <= 15);
        if (already || change.setIndexes.includes(index - 1)) continue;
        extra.push({ ...(change.templateId ? { templateId: change.templateId } : {}), exercise: change.exercise, setIndexes: [index - 1], restSec: 10 });
        autoFixes.push({ code: 'dropSet_rest', blockId: block?.blockId, templateId: change.templateId, exercise: change.exercise, set: index - 1, to: 10 });
      }
    }
    // 706: {setsFactor} in a block change is expanded into explicit per-exercise set counts (work sets × factor, min 1).
    const expanded = [];
    for (const change of [...changes, ...extra]) {
      if (!isObj(change) || change.setsFactor === undefined) { expanded.push(change); continue; }
      const { setsFactor, ...other } = change;
      if (!Number.isFinite(setsFactor) || setsFactor < 0.2 || setsFactor > 1) { issues.push({ code: 'cycle_block_change_invalid', blockId: block?.blockId, problem: 'setsFactor_range', setsFactor, hint: 'setsFactor 0.2–1 (np. 0.5 = połowa serii roboczych) albo jawne sets per ćwiczenie; deload można też opisać polem deload {week, setsFactor, rir} — serwer wygeneruje blok.' }); continue; }
      const scope = templates.filter(t => (other.templateId ? t.templateId === other.templateId : !Array.isArray(block?.templateIds) || block.templateIds.includes(t.templateId)));
      let count = 0;
      for (const template of scope) for (const exercise of template.plan.exercises) {
        if (exercise.section !== 'main' || (Number.isSafeInteger(other.exercise) && exercise.entryId !== other.exercise)) continue;
        const work = exercise.sets.filter(set => set.dropSet !== true).length;
        const { rir, ...rest } = other;
        expanded.push({ ...rest, templateId: template.templateId, exercise: exercise.entryId, sets: Math.max(1, Math.round(work * setsFactor)), ...(rir !== undefined && exercise.sets[0]?.unit === 'reps' ? { rir } : {}) });
        count++;
      }
      autoFixes.push({ code: 'setsFactor_expanded', blockId: block?.blockId, setsFactor, changes: count });
    }
    return { ...rest, changes: expanded };
  });
  // 707: accepted balance suggestions (+1 work set) also raise explicit block set counts of that exercise.
  if (extraSets.size) for (const block of blocks) {
    // 744: set numbers of a block change keep pointing at the same sets (e.g. the drop set) after a set was added before them
    block.changes = (block.changes ?? []).map(change => {
      const added = isObj(change) && change.templateId && Array.isArray(change.setIndexes) && change.sets === undefined ? extraAt.get(change.templateId + ':' + change.exercise) : null;
      return added ? { ...change, setIndexes: change.setIndexes.map(index => index > added.at ? index + added.count : index) } : change;
    });
    if (input.deload && (block.weeks ?? []).includes(input.deload.week)) continue;
    for (const change of block.changes ?? []) if (isObj(change) && Number.isSafeInteger(change.sets) && change.templateId && extraApplied.get(change.templateId + ':' + change.exercise) > 0) change.sets += extraApplied.get(change.templateId + ':' + change.exercise);
  }
  // 717 (eval 1.0.716: Bodyweight Bulgarian Split Squat 45/45/45 s in calls 1 and 3, 45/50/55 s only after prog:* in call 4):
  // with a profile duration ladder for core work, the other timed main bodyweight work (dynamic) rises by its personal step
  // per working block from the first call — the result never depends on the call number. Explicit durationSec wins.
  // 745: a block whose progress the user refused repeats the block before; the next one goes on from there
  const held = heldBlocks(input), stepsTo = (list, index) => list.slice(1, index + 1).filter(block => !held.strong.has(block.blockId)).length;
  if (Array.isArray(ctx.timedLadder) && ctx.timedLadder.length >= 2 && ctx.timedLadder.core) {
    const deloadWeek = isObj(input.deload) ? input.deload.week : undefined;
    const working = blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.some(week => week !== deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
    let count = 0;
    for (const template of templates) for (const exercise of template.plan.exercises) {
      if (exercise.section !== 'main' || exercise.sets?.[0]?.unit !== 'sec' || !['bodyweight', undefined].includes(exercise.loadType) || movementPattern(exercise.title).muscle === 'core') continue;
      if (blocks.some(block => (block.changes ?? []).some(change => isObj(change) && (change.templateId === undefined || change.templateId === template.templateId) && change.exercise === exercise.entryId && change.durationSec !== undefined))) continue;
      const startSec = Math.min(...exercise.sets.map(set => set.durationSeconds).filter(Number.isSafeInteger));
      if (!Number.isSafeInteger(startSec) || startSec >= 600) continue;
      const per = timedStepOf(ctx.timedStep, exercise);
      working.forEach((block, index) => { if (index && (!Array.isArray(block.templateIds) || block.templateIds.includes(template.templateId))) block.changes = [...(block.changes ?? []), { templateId: template.templateId, exercise: exercise.entryId, durationSec: startSec + Math.min(3 * per, per * stepsTo(working, index)) }]; });
      count++;
    }
    if (count) autoFixes.push({ code: 'timed_progression_dynamic', exercises: count, note: 'Ćwiczenia dynamiczne na czas: +krok osobisty na blok od 1. wywołania (jak core wg profilu). Inną wartość podaj jawnie (durationSec).' });
  }
  // 745: pairs split because of the machine setup are ordinary sets, so they are not reduced as a superset
  if (ctx.splitSupersets instanceof Set) for (const { templateId, plan } of templates) if (plan.supersetBlocks) { plan.supersetBlocks = plan.supersetBlocks.filter(block => !ctx.splitSupersets.has(templateId + ':' + block.members.map(member => member.exerciseId).join('+'))); if (!plan.supersetBlocks.length) delete plan.supersetBlocks; }
  // 745: default doses in one place, before an accepted prog:<block> (which then moves only the exercises left without a dose change)
  const doseGoal = input.goal ?? ctx.primaryGoal ?? '';
  const givenSets = givenSetCounts(blocks), aligned = []; // before the server adds its own changes
  const alignRounds = () => aligned.push(...alignSupersetRounds({ templates, blocks, given: givenSets, effectivePlans: (scope, changes) => effectivePlans(scope, changes, input.startDate) }));
  const doses = applyDoseDefaults({ input, templates, blocks, goal: doseGoal, ctx: { ...ctx, heldBlocks: held.strong }, helpers: { movementPattern, isIsolation: title => { const found = movementPattern(title); return ISOLATION_PATTERNS.has(found.pattern) || found.side === 'core' || found.pattern === 'other' && /\b(?:hip )?(?:abduction|adduction)\b/i.test(title); }, effectivePlans: (scope, changes) => effectivePlans(scope, changes, input.startDate), strengthGoal: goalClass(doseGoal) === 'strength' } });
  autoFixes.push(...doses.autoFixes);
  if (progAccepted.size) {
    // 712 (live 1.0.711: prog:B3 ignored without a message): a block that also holds the deload week is still a working
    // block (the deload week is split off later); an accepted prog:* that changes nothing is reported with the reason.
    const working = blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.some(week => !(input.deload && week === input.deload.week))).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
    for (const id of progAccepted) if (!working.some(block => block.blockId === id)) autoFixes.push({ code: 'suggestion_not_applied', suggestion: 'prog:' + id, reason: blocks.some(block => block?.blockId === id) ? 'blok bez tygodni roboczych (tylko deload)' : 'nie ma bloku ' + id });
    const offset = working[0] && progAccepted.has(working[0].blockId) ? 1 : 0;
    working.forEach((block, index) => {
      if (!progAccepted.has(block.blockId)) return;
      const step = Math.max(1, stepsTo(working, index) + offset);
      const restOk = new Set((Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : []).map(id => typeof id === 'string' ? /^rest:([A-Za-z0-9._-]{1,60})$/.exec(id)?.[1] : null).filter(Boolean));
      const { changes, held, heldRows, restKept } = progressionChangesFor(templates, block, step, input.goal ?? ctx.primaryGoal ?? '', ctx.progModes instanceof Map ? ctx.progModes : new Map(), { timedLadder: ctx.timedLadder, timedStep: ctx.timedStep, restOk, settled: doses.settled, careful: ctx.carefulEntries, mild: ctx.mildEntries });
      if (restKept.length) autoFixes.push(Object.defineProperty({ code: 'isolation_rest_kept', blockId: block.blockId, templates: [...new Set(restKept.map(row => row.templateId))] }, 'rows', { value: restKept, enumerable: false }));
      block.changes = [...(block.changes ?? []), ...changes];
      // the list goes to needsAttention.progressionHeld only (non-enumerable: not repeated in autoFixes of the result)
      if (held.length) autoFixes.push(Object.defineProperties({ code: 'progression_held', suggestion: 'prog:' + block.blockId, exercises: held.length }, { held: { value: held, enumerable: false }, heldRows: { value: heldRows, enumerable: false } }));
      autoFixes.push(changes.length ? { code: 'suggestion_accepted', suggestion: 'prog:' + block.blockId, step, changes: changes.length } : { code: 'suggestion_not_applied', suggestion: 'prog:' + block.blockId, reason: 'brak ćwiczeń głównych z obciążeniem bez jawnej zmiany dawki w tym bloku albo dawka u górnej granicy presetu' });
    });
  }
  // 714 (live 1.0.713: planks/side plank 45 s in B1–B3 and in the deload although the profile says "30→40→45 s w blokach,
  // deload krócej"): a duration ladder from the profile sets the seconds of timed main bodyweight work per working block
  // (block i → ladder[i], last value afterwards) where no block gives durationSec for that exercise; the deload week gets
  // the first rung. Without a ladder an accepted prog:<block> also lengthens timed main work (+5 s per step, see below).
  const ladder = Array.isArray(ctx.timedLadder) && ctx.timedLadder.length >= 2 ? ctx.timedLadder : null;
  if (ladder) {
    const deloadWeek = isObj(input.deload) ? input.deload.week : undefined;
    const working = blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.some(week => week !== deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
    let count = 0;
    const capped = [], top = Math.max(...ladder);
    for (const template of templates) for (const exercise of template.plan.exercises) {
      if (exercise.section !== 'main' || exercise.sets?.[0]?.unit !== 'sec' || !['bodyweight', undefined].includes(exercise.loadType)) continue;
      if (ladder.core && movementPattern(exercise.title).muscle !== 'core') continue;
      const explicit = blocks.some(block => (block.changes ?? []).some(change => isObj(change) && (change.templateId === undefined || change.templateId === template.templateId) && change.exercise === exercise.entryId && change.durationSec !== undefined));
      if (explicit) continue;
      // 714: continuation never goes below the previous plan — a template time already ≥ the first rung starts there and
      // rises +5 s per block; the ladder applies only where its rungs are higher.
      const startSec = Math.min(...exercise.sets.map(set => set.durationSeconds).filter(Number.isSafeInteger));
      // 727 (live 1.0.726: plank 50→60→70 s, obliques 45→55 s against the profile "30→40→45 s"): the template time came from
      // the previous plan (inherited above the first rung) and rose +step per block without limit. The profile ladder's last
      // rung is the upper bound; only an explicit durationSec in blocks.changes (user's choice) goes above it.

      working.forEach((block, index) => {
        if (Array.isArray(block.templateIds) && !block.templateIds.includes(template.templateId)) return;
        const wanted = startSec > ladder[0] ? startSec + timedStepOf(ctx.timedStep, exercise) * stepsTo(working, index) : Math.max(startSec, ladder[Math.min(stepsTo(working, index), ladder.length - 1)]);
        const durationSec = Math.min(wanted, top);
        if (durationSec < wanted) capped.push(`${template.templateId}.${block.blockId} ${exercise.title} ${wanted}→${durationSec} s`);
        block.changes = [...(block.changes ?? []), { templateId: template.templateId, exercise: exercise.entryId, durationSec }];
      });
      count++;
    }
    if (count) autoFixes.push({ code: 'timed_progression_from_profile', exercises: count, ladder, deloadSeconds: ladder[0], ...(capped.length ? { cappedCount: capped.length, cappedExample: capped[0] } : {}), note: `Czas ćwiczeń na czas wg profilu (blok po bloku, najwyżej ${top} s — górna granica drabinki); deload: pierwszy szczebel. Inną wartość podaj jawnie (durationSec w blocks.changes) tylko na wyraźne życzenie użytkownika.` });
  }
  inheritWorkingDoses(templates, blocks, input, autoFixes, doseGoal);
  if (ctx.usualInput) keepUsualSets(templates, blocks, input, ctx);
  const workSets = workSetsOf(templates, blocks, input);
  alignRounds(); // before the deload, which is counted from the working block
  const deload = isObj(input.deload) ? (ladder ? { ...input.deload, timedSeconds: ladder[0], timedCoreOnly: ladder.core === true } : input.deload) : null;
  const deloadSettings = deload ? { setsFactor: deload.setsFactor ?? 0.5, rir: deload.rir ?? 4 } : null;
  const baselineWeek = deload ? deload.baselineWeek ?? deload.week - 1 : null;
  if (deload && Number.isSafeInteger(deload.week) && deload.generate !== false && !blocks.some(block => (block.weeks ?? []).includes(deload.week))) {
    // 739 (live: deload_increases_work session_added + same_day_twice in week 6): the generated deload block had no templateIds,
    // so it expanded ALL templates although the baseline block used its own subset. Deload = the same sessions as the baseline week.
    const baselineBlock = blocks.find(block => (block?.weeks ?? []).includes(baselineWeek));
    const baselineIds = Array.isArray(baselineBlock?.templateIds) && baselineBlock.templateIds.length ? [...baselineBlock.templateIds] : null;
    const scope = baselineIds ? templates.filter(t => baselineIds.includes(t.templateId)) : templates;
    blocks.push({ blockId: uniqueBlockId(blocks, 'deload'), weeks: [deload.week], ...(baselineIds ? { templateIds: baselineIds } : {}), changes: deloadFromBaseline(scope, blocks, baselineWeek, deload, input.startDate, input.goal ?? ctx.primaryGoal ?? '') });
    autoFixes.push({ code: 'deload_block_generated', week: deload.week, baselineWeek, ...deloadSettings });
  } else if (deload && Number.isSafeInteger(deload.week)) {
    const own = blocks.find(block => (block.weeks ?? []).includes(deload.week));
    const working = (own?.weeks ?? []).filter(week => week !== deload.week);
    if (own && working.length) {
      // 707: the deload week shares a block with working weeks — the same prescription cannot be both. Split it into its
      // own reduced block (baseline dose of the previous week, fewer sets, higher RIR, no techniques; reps never higher).
      if (deload.generate === false) issues.push({ code: 'deload_policy', problem: 'deload_week_shares_block', blockId: own.blockId, week: deload.week, hint: 'Tydzień deloadu jest w bloku z tygodniami roboczymi, a generate=false. Wydziel osobny blok z weeks [' + deload.week + '] i redukcją (mniej serii, wyższy RIR) albo usuń generate=false — serwer wydzieli go sam.' });
      else {
        own.weeks = working;
        const id = uniqueBlockId(blocks, own.blockId + '-deload');
        blocks.push({ blockId: id, weeks: [deload.week], ...(Array.isArray(own.templateIds) ? { templateIds: own.templateIds } : {}), changes: deloadFromBaseline(templates.filter(t => !Array.isArray(own.templateIds) || own.templateIds.includes(t.templateId)), blocks, baselineWeek, deload, input.startDate, input.goal ?? ctx.primaryGoal ?? '') });
        autoFixes.push({ code: 'deload_block_split', fromBlock: own.blockId, blockId: id, week: deload.week, baselineWeek, ...deloadSettings });
      }
    } else if (own && !(own.changes ?? []).length && deload.generate !== false) {
      // 706: a user-declared deload block WITHOUT changes still gets the default reduction; explicit changes stay untouched.
      own.changes = deloadFromBaseline(templates.filter(t => !Array.isArray(own.templateIds) || own.templateIds.includes(t.templateId)), blocks, baselineWeek, deload, input.startDate, input.goal ?? ctx.primaryGoal ?? '');
      autoFixes.push({ code: 'deload_block_filled', blockId: own.blockId, week: deload.week, ...deloadSettings, note: 'Pusty blok deloadu dostał domyślną redukcję; własne zmiany w blocks.changes nie są nadpisywane.' });
    }
  }
  alignRounds(); // the deload rounds each exercise on its own
  if (aligned.length) autoFixes.push({ code: 'superset_rounds_aligned', count: aligned.length, rows: aligned.slice(0, 6), note: 'Oba ćwiczenia superserii mają tyle samo serii w każdym bloku.' });
  // 706: rep changes in blocks.changes that leave the template preset range get a fitting preset (like preset_for_reps in
  // templates) unless the user pinned a preset (template preset or preset in the change) — then the issue stays visible.
  for (const block of blocks) {
    const scope = templates.filter(t => !Array.isArray(block.templateIds) || block.templateIds.includes(t.templateId));
    const added = [];
    for (const template of scope) for (const exercise of template.plan.exercises) {
      if (exercise.loadType !== 'smart-rm' || exercise.sets[0]?.unit !== 'reps') continue;
      const mine = (block.changes ?? []).filter(change => isObj(change) && (change.templateId === undefined || change.templateId === template.templateId) && (change.exercise === undefined || change.exercise === exercise.entryId));
      if (!mine.some(change => change.reps !== undefined) || mine.some(change => change.preset !== undefined) || pinnedPreset.has(template.templateId + '|' + exercise.entryId)) continue;
      const reps = exercise.sets.map(set => set.reps);
      let count = reps.length;
      for (const change of mine) {
        if (change.sets !== undefined) { count = change.sets; while (reps.length < count) reps.push(reps.at(-1)); reps.length = count; }
        const indexes = change.setIndexes ?? reps.map((_, i) => i + 1);
        if (change.reps !== undefined) for (const i of indexes) if (i >= 1 && i <= reps.length) reps[i - 1] = change.reps;
      }
      const current = exercise.smartRmPresetName ?? inferSmartRmPresetName(input.goal ?? ctx.primaryGoal ?? '') ?? 'Gain Muscle';
      const fits = name => { const rules = getReferenceClientRmPresetRules(name); return rules && reps.every(r => r >= rules.minReps && r <= rules.maxReps); };
      if (fits(current)) continue;
      const fit = ['Gain Muscle', 'Strength', 'Stamina'].find(fits);
      if (!fit) continue;
      added.push({ templateId: template.templateId, exercise: exercise.entryId, preset: fit });
      autoFixes.push({ code: 'preset_for_reps', blockId: block.blockId, templateId: template.templateId, exercise: exercise.entryId, reps: [...new Set(reps)], from: current, to: fit });
    }
    if (added.length) block.changes = [...(block.changes ?? []), ...added];
  }
  // 721: a partial organization (e.g. only scheduleExceptions) is completed with the default blocks/deload policy.
  let organization = isObj(input.organization) ? { ...defaultOrganization(input), ...clone(input.organization) } : defaultOrganization(input);
  if (deload && Number.isSafeInteger(deload.week) && isObj(organization.deloadPolicy) && organization.deloadPolicy.strategy === 'scheduled' && organization.deloadPolicy.week !== deload.week) {
    autoFixes.push({ code: 'deload_policy_week', from: organization.deloadPolicy.week, to: deload.week });
    organization = { ...organization, deloadPolicy: { ...organization.deloadPolicy, week: deload.week } };
  }
  const args = { ...(input.profile ? { profile: input.profile } : {}), startDate: input.startDate, totalWeeks: input.totalWeeks, organization, sessionTemplates: templates, blocks };
  // 745: a block kept on purpose and really equal to the one before gets the permission of the user in the organization; the preview then
  // accepts it and names it. A held block with its own changes needs none.
  if (Array.isArray(organization.blocks) && held.all.size && !issues.length) {
    const check = { ...args, ...(deload && Number.isSafeInteger(deload.week) ? { deload: { week: deload.week } } : {}), intakeAnswers: { primaryGoal: input.goal ?? ctx.primaryGoal ?? '' } }, working = blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.some(week => week !== deload?.week)), equal = blockTransitionPrecheck(check).map(issue => issue.blockId).filter(id => held.all.has(id)), rows = working.filter(block => equal.includes(block.blockId) || (working.length === 1 && held.all.has(block.blockId)));
    if (rows.length) {
      const weeks = new Set(rows.flatMap(block => block.weeks)), flat = working.every(block => rows.includes(block) || block === working[0]), byUser = rows.every(block => held.strong.has(block.blockId)), reason = byUser ? 'Użytkownik świadomie wybrał utrzymanie dawki bez progresu w tym bloku.' : 'Blok opisany w planie jako utrzymanie dawki.';
      organization = { ...organization, blocks: organization.blocks.map(row => { const own = Array.from({ length: row.endWeek - row.startWeek + 1 }, (_, i) => row.startWeek + i).filter(week => week !== deload?.week); return own.some(week => weeks.has(week)) || (flat && !own.length) ? { ...row, unchangedDoseReason: row.unchangedDoseReason ?? reason, progressionOverrideUserAuthorized: true } : row; }) };
      args.organization = organization;
      autoFixes.push({ code: 'progress_held_by_user', blocks: rows.map(block => block.blockId), note: byUser ? HELD_NOTE : HELD_TEXT_NOTE });
    }
  }
  if (deload && Number.isSafeInteger(deload.week)) args.deload = { week: deload.week, baselineWeek: deload.baselineWeek ?? deload.week - 1 };
  if (input.goal) args.intakeAnswers = { ...(isObj(input.intakeAnswers) ? input.intakeAnswers : {}), primaryGoal: input.goal };
  else if (isObj(input.intakeAnswers)) args.intakeAnswers = clone(input.intakeAnswers);
  for (const key of ['sharedEvidence', 'sharedDecisionEvidence']) if (input[key] !== undefined) args[key] = clone(input[key]);
  // 725 (live 1.0.724: target:'plan' on a shared decision → preview_rejected, then remove:true broke the draft — 3 rounds):
  // a scalar target/sessionId becomes targets:[{sessionId,target}] and null fields are absent, instead of a rejection.
  if (Array.isArray(args.sharedDecisionEvidence)) args.sharedDecisionEvidence = args.sharedDecisionEvidence.map((item, decisionIndex) => {
    if (!isObj(item)) return item;
    const out = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null));
    if (Object.hasOwn(out, 'target') || Object.hasOwn(out, 'sessionId')) {
      const { target, sessionId, ...rest } = out;
      const scalar = typeof target === 'string' && target ? [{ sessionId: typeof sessionId === 'string' && sessionId ? sessionId : '*', target }] : [];
      const targets = Array.isArray(rest.targets) && rest.targets.length ? rest.targets : scalar;
      autoFixes.push({ code: 'shared_decision_target_normalized', decisionIndex, category: item.category, ...(scalar.length ? { target: scalar[0] } : {}) });
      return targets.length ? { ...rest, targets } : rest;
    }
    return out;
  });
  // 707: preference reviews in either shape (cycle-level without scopeDigest, or scoped copies with scopeDigest) and under
  // either name are normalized to one cycle-level review per field (the last one of a field wins).
  const reviewRows = [...(Array.isArray(input.cyclePreferenceReviews) ? input.cyclePreferenceReviews : []), ...(Array.isArray(input.preferenceReviews) ? input.preferenceReviews : [])];
  if (input.cyclePreferenceReviews !== undefined || input.preferenceReviews !== undefined) {
    const byField = new Map();
    for (const row of reviewRows) {
      if (!isObj(row)) { issues.push({ code: 'preference_review_invalid', problem: 'not_object' }); continue; }
      const { scopeDigest: _s, ...rest } = row;
      byField.set(rest.field, Object.fromEntries(Object.entries(rest).filter(([key]) => ['field', 'decision', 'rationale', 'userConfirmed'].includes(key))));
    }
    args.cyclePreferenceReviews = [...byField.values()];
    if (input.preferenceReviews !== undefined || reviewRows.some(row => isObj(row) && row.scopeDigest !== undefined)) autoFixes.push({ code: 'preference_reviews_normalized', reviews: args.cyclePreferenceReviews.length });
  }
  // 707: build_cycle never reads recovery (recoveryContext is not accepted here), so recovery_context is always the
  // default "declined" declaration. With the server-resolved binding (ctx.recoveryValue = status=declined;contextDigest=…)
  // the exact value and reviewedValue are written here, instead of a science_decision_mismatch round trip.
  if (typeof ctx.recoveryValue === 'string' && Array.isArray(args.sharedDecisionEvidence)) args.sharedDecisionEvidence = args.sharedDecisionEvidence.map(item => {
    if (!isObj(item) || item.category !== 'recovery_context') return item;
    const value = ctx.recoveryValue;
    const assessments = Array.isArray(item.sourceAssessments) ? item.sourceAssessments.map(row => isObj(row) ? { ...row, reviewedValue: value } : row) : item.sourceAssessments;
    if (item.value !== value || (Array.isArray(item.sourceAssessments) && item.sourceAssessments.some(row => isObj(row) && row.reviewedValue !== undefined && row.reviewedValue !== value))) autoFixes.push({ code: 'recovery_context_declined_bound', ...(item.value !== undefined ? { from: String(item.value).slice(0, 60) } : {}) });
    // 720 (live 1.0.717: "missing" ×3 when given by category only): status is bound together with targets.
    return { ...item, status: item.status ?? 'applied', targets: Array.isArray(item.targets) && item.targets.length ? item.targets : [{ sessionId: '*', target: 'plan' }], value, ...(assessments ? { sourceAssessments: assessments } : {}) };
  });
  // 705: fields the cycle preview does not accept are rejected here (first call), not later in the preview.
  for (const key of UNSUPPORTED_CYCLE_FIELDS) if (input[key] !== undefined) issues.push({ code: 'build_field_unsupported', field: key, hint: 'Podgląd cyklu nie przyjmuje tego pola; usuń je (null w patchu). maxSessionMinutes jest sprawdzane tylko lokalnie (time_budget).' });
  // Movement-pattern targets: {sessionId:'*', target:'pattern:<name>'} expands to explicit exercise:<entryId> targets of every
  // main exercise with that pattern in every session that contains it; each expanded target is still checked by the gate.
  if (Array.isArray(args.sharedDecisionEvidence)) {
    const sessionsOf = templateId => blocks.filter(block => !Array.isArray(block.templateIds) || block.templateIds.includes(templateId)).map(block => templateId + '.' + block.blockId);
    args.sharedDecisionEvidence = args.sharedDecisionEvidence.map((item, index) => {
      if (!isObj(item) || !Array.isArray(item.targets) || !item.targets.some(t => typeof t?.target === 'string' && t.target.startsWith('pattern:'))) return item;
      const targets = [];
      for (const target of item.targets) {
        if (typeof target?.target !== 'string' || !target.target.startsWith('pattern:')) { targets.push(target); continue; }
        const name = target.target.slice(8);
        for (const template of templates) for (const exercise of template.plan.exercises) {
          if (exercise.section !== 'main' || movementPattern(exercise.title).pattern !== name) continue;
          for (const sessionId of sessionsOf(template.templateId)) targets.push({ sessionId, target: 'exercise:' + exercise.entryId });
        }
      }
      if (!targets.length) issues.push({ code: 'shared_decision_invalid', decisionIndex: index, problem: 'pattern_without_exercises', targets: item.targets });
      return { ...item, targets };
    });
  }
  // 707: deload precheck before the preview (same direction rules as the preview deload_policy guard). An explicit user
  // deload stays as given (no autoFix over it): the conflict is reported here, or recorded when userOverride names it.
  if (!issues.length && args.deload && isObj(args.organization?.deloadPolicy) && args.organization.deloadPolicy.strategy === 'scheduled') {
    const found = deloadPrecheck(args);
    if (found.length && typeof ctx.overrideAuthorizes === 'function' && ctx.overrideAuthorizes('deload_policy') === true) {
      ctx.recordOverride?.('deload_policy', 'build_cycle precheck: ' + found.map(row => row.problem).join(', '));
      autoFixes.push({ code: 'deload_policy_overridden_by_user', problems: found.map(row => row.problem) });
    }
    else issues.push(...found);
  }
  // 707: one exercise_ambiguous issue per query (all places listed) instead of one per template occurrence.
  const grouped = new Map();
  const merged = [];
  for (const issue of issues) {
    if (issue.code !== 'exercise_ambiguous') { merged.push(issue); continue; }
    const key = String(issue.query);
    const where = issue.templateId + ':' + issue.exercise;
    if (grouped.has(key)) { grouped.get(key).where.push(where); continue; }
    const { templateId: _t, exercise: _e, ...rest } = issue;
    const row = { ...rest, where: [where], hint: 'Podaj exercise = actionLibraryId wariantu (recommended albo inny; lista: verbose:true) we wszystkich miejscach where.' };
    grouped.set(key, row); merged.push(row);
  }
  // 744: rests of 0 s corrected in the expanded plan (the same expansion makes the preview, the tables and the write)
  { const seen = new Map(); for (const row of (() => { try { return expandCycleTemplatesCollect(args).restFixes ?? []; } catch { return []; } })()) { const key = row.templateId + ':' + row.entryId + ':' + JSON.stringify(row.sets), hit = seen.get(key); if (hit) hit.blocks.push(row.blockId); else seen.set(key, { exercise: row.templateId + ':' + row.entryId + ' ' + row.title, blocks: [row.blockId], sets: row.sets.map(set => set.set), to: row.sets[0].to }); }
    if (seen.size) autoFixes.push({ code: 'zero_rest_fixed', count: seen.size, rows: [...seen.values()].slice(0, 12), note: 'Przerwa 0 s jest możliwa tylko tuż przed drop setem albo w superserii; wpisano zwykłą przerwę ćwiczenia.' }); }
  // 744: one row for all exercises whose unit the catalog does not settle
  const unsure = autoFixes.filter(fix => fix.code === 'catalog_unit_unconfirmed');
  if (unsure.length) { for (const fix of unsure) autoFixes.splice(autoFixes.indexOf(fix), 1); autoFixes.push({ code: 'catalog_unit_unconfirmed', exercises: [...new Set(unsure.map(fix => fix.title))].slice(0, 12), note: 'Ostrzeżenie przed zapisem: katalog nie podaje, czy te ćwiczenia idą na czas, czy na powtórzenia. Sekundy zostały. Gdy odczyt ich nie potwierdzi, zapis planu zatrzyma się na tym szablonie; bezpieczniej wybrać inne ćwiczenie. Powiedz to użytkownikowi.' }); }
  // 717: accepted holiday moves (move:<sessionId>:<date>) → explicit occurrences with the moved dates.
  let outArgs = args;
  if (!merged.length && accepted717.some(id => /^(move|skip):/.test(id))) {
    const moved = applyHolidayMoves(args, accepted717, { preferredWeekdays: ctx.preferredWeekdays });
    outArgs = moved.args;
    autoFixes.push(...moved.notApplied, ...moved.applied.map(id => ({ code: 'suggestion_accepted', suggestion: id })),
      ...(moved.skipped ?? []).map(row => ({ code: 'holiday_skipped_by_user', sessionId: row.sessionId, date: row.date, week: row.week, holiday: row.holiday, note: `Sesja ${row.sessionId} (${row.date}, ${row.holiday ?? 'święto'}) POMINIĘTA na życzenie użytkownika — wycięta z harmonogramu, bez przesunięcia; tydzień ${row.week} ma jawny wyjątek frequency (scheduleExceptions), bez userOverride.` })));
  }
  // 745: no load above the machine; a plan without one stays exactly as it was
  const limited = limitPlan(outArgs, ctx, doseGoal); outArgs = limited.args;
  if (limited.rows.length) autoFixes.push({ code: 'machine_limit', exercises: limited.rows.length, rows: limited.rows.slice(0, 8), note: 'Ciężar ponad limit maszyny zastąpiono innym bodźcem. Powiedz to użytkownikowi jednym zdaniem.' });
  return { args: outArgs, nearLimit: limited.near, issues: merged, autoFixes, rirLight: rirLight.filter(row => !doses.corrected.has(row.templateId + '|' + row.entryId)), returnWeek: doses.returnWeek, isoTimeSessions: doses.timeSessions, settled: doses.settled, workSets };
}

// ---------- science skeleton ----------
const targetKind = target => typeof target !== 'string' ? null : target === 'plan' ? 'plan' : target.startsWith('pattern:') ? 'exercise:*' : target.split(':')[0] + ':*';
/**
 * 708: a skeleton row counts as provided only when a decision of the same category and status has a target of the same
 * kind (plan vs exercise:* …) and — for REVIEW rows — its own value (text ≤300). Same step as missing, never later.
 */
export function markScienceCoverage(skeleton, provided = []) {
  const items = (Array.isArray(provided) ? provided : []).filter(isObj);
  for (const row of skeleton) {
    const kind = row.targets?.[0]?.target;
    const same = items.filter(item => item.category === row.category && item.status === row.status);
    const targeted = same.filter(item => Array.isArray(item.targets) && item.targets.some(t => targetKind(t?.target) === kind));
    const valued = row.value === 'REVIEW' ? targeted.filter(item => text(item.value) && item.value.trim().length <= 300) : targeted;
    row.provided = valued.length > 0;
    if (row.provided) delete row.problem;
    else row.problem = !same.length ? 'missing' : !targeted.length ? 'target_' + kind : 'value_required';
  }
  return skeleton.filter(row => !row.provided).map(row => `${row.category}:${row.status}`);
}
// 708: decision values the server can derive deterministically from the compiled plan (REVIEW rows only, target plan).
const NUTRITION_EXAMPLE = 'Brak danych o żywieniu w planie; bez zaleceń dietetycznych.';
// 745: allergies and the kind of diet first, so a long note never loses them when it is shortened.
const DIET_FACT = /alerg|nietoler|uczul|celiak|allerg|intoler|coeliac|celiac|weg[ea]|vega|vege|bezglut|bezlakt|bez (?:glutenu|laktozy|nabiału|orzech)|gluten|lactose|halal|koszer|kosher|diet/i;
function nutritionNote(value, max) {
  if (!text(value)) return null;
  const parts = value.split(/(?<=[.;!?\n])\s+/).map(part => part.trim()).filter(Boolean);
  return clipWords([...parts.filter(part => DIET_FACT.test(part)), ...parts.filter(part => !DIET_FACT.test(part))].join(' '), max).replace(/[.;,\s]+$/, '');
}
/** 740: known nutrition data of the profile/interview → the value is written from them (live: "Brak danych" next to 3500 kcal). */
function nutritionValue(profileData, intake) {
  const data = { ...(isObj(profileData) ? profileData : {}), ...(isObj(intake) ? intake : {}) };
  const balance = { surplus: 'nadwyżka', deficit: 'deficyt', maintenance: 'utrzymanie' }[data.energyBalance] ?? null;
  const facts = [Number.isFinite(data.averageCaloriesKcal) ? 'ok. ' + data.averageCaloriesKcal + ' kcal/dzień' : null, balance ? 'bilans: ' + balance : null, nutritionNote(data.nutritionContext, 160)].filter(Boolean);
  return facts.length ? 'Żywienie z profilu: ' + facts.join(', ') + '; dawka treningu bez zmian, bez zaleceń dietetycznych.' : null;
}
export function deriveDecisionValue(category, args, input = {}) {
  const templates = args?.sessionTemplates ?? [];
  const exercises = templates.flatMap(t => t.plan?.exercises ?? []);
  const main = exercises.filter(e => (e.section ?? 'main') === 'main');
  const sets = main.flatMap(e => e.sets ?? []);
  const work = sets.filter(set => set.dropSet !== true);
  const range = values => { const list = values.filter(Number.isFinite); return list.length ? (Math.min(...list) === Math.max(...list) ? String(list[0]) : Math.min(...list) + '–' + Math.max(...list)) : '-'; };
  const count = section => exercises.filter(e => e.section === section).length;
  const timed = main.filter(e => e.sets?.[0]?.unit === 'sec');
  const deload = args?.deload ?? null;
  const out = {
    frequency: () => `${templates.length} szablony sesji tygodniowo (${templates.map(t => t.templateId).join(', ')}), ${args.totalWeeks} tyg. od ${args.startDate}.`,
    weekly_volume: () => `${work.length} serii roboczych/tydz. w ${templates.length} sesjach (${main.length} ćwiczeń głównych); progresja i deload w blokach.`,
    rest_intervals: () => `Przerwy w części głównej ${range(work.map(set => set.restSeconds))} s.`,
    exercise_order: () => `Kolejność w sesji: rozgrzewka (${count('warmup')}), ćwiczenia główne (${main.length}) w kolejności szablonu, rozciąganie (${count('stretching')}).`,
    intensity_load: () => `RIR ${range(work.map(set => set.rirTarget))}; obciążenie: ${[...new Set(main.map(e => e.loadType))].join(', ')}.`,
    warmup: () => `Rozgrzewka: ${count('warmup')} ćwiczeń w ${templates.length} szablonach.`,
    post_workout_stretching: () => `Rozciąganie po treningu: ${count('stretching')} ćwiczeń w ${templates.length} szablonach.`,
    stretching_mobility: () => `Mobilność i rozciąganie: ${count('warmup') + count('stretching')} ćwiczeń rozgrzewki i rozciągania.`,
    timed_exercise: () => timed.length ? `Ćwiczenia na czas: ${timed.length} (${range(timed.flatMap(e => e.sets.map(set => set.durationSeconds)))} s).` : 'Ćwiczenia główne na czas: brak.',
    recovery_deload: () => deload ? `Deload w tygodniu ${deload.week} (baza: tydzień ${deload.baselineWeek}), setsFactor ${input.deload?.setsFactor ?? 0.5}, RIR ${input.deload?.rir ?? 4}.` : 'Bez zaplanowanego deloadu.',
    progression_rotation: () => `${(args.blocks ?? []).length} bloków (${(args.blocks ?? []).map(b => b.blockId).join(', ')}); zmiany dawki w blocks.changes; rotacja: ${(input.blocks ?? []).map(b => b?.rotation).filter(text).join(' ').slice(0, 120) || 'bez rotacji ćwiczeń'}.`,
    resistance_modes: () => `Tryby oporu w części głównej: ${[...new Set(sets.map(set => set.mode ?? 1))].join(', ')}.`
  }[category];
  return out ? out().slice(0, 300) : null;
}
/** Every category of the whole cycle with requiredStatus, wildcard targets and value preview; nothing is approved. */
/** 745: a plan without a warm-up, stretching or timed sets: the gate accepts only not_applicable here (it was drafted as applied and rejected). */
const absentPart = (plan, binding) => binding.target === 'plan' && (binding.category === 'timed_exercise' ? binding.researchCategories?.length === 0 : ({ warmup: plan.warmup, post_workout_stretching: plan.postWorkoutStretching })[binding.category]?.status === 'omitted_user_preference');
export function buildScienceSkeleton(args, { preflight = plan => plan.exercises, recoveryContext = null, provided = [], library = null, nutritionKnown = null } = {}) {
  const expanded = expandCycleTemplatesCollect(args);
  const sessions = Array.isArray(expanded.args?.sessions) ? expanded.args.sessions : [];
  const rows = new Map();
  const nutritionProvided = (Array.isArray(provided) ? provided : []).some(item => isObj(item) && item.category === 'nutrition_context' && (item.status === 'applied' || (item.status === undefined && Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0)));
  for (const session of sessions) {
    let bindings = [];
    try { const exercises = preflight(session.plan); bindings = deriveExpectedEvidenceBindings(exercises, session.plan.warmup, session.plan.postWorkoutStretching, normalizeSupersetBlocks(session.plan.supersetBlocks, exercises), recoveryContext ?? args.recoveryContext ?? null); } catch (error) {
      rows.set('error:' + session.sessionId, { error: String(error.message).slice(0, 200), sessionId: session.sessionId });
      // 710: the drop set is a decision of the plan even while its load still needs a fix — reported in the FIRST result.
      if ((session.plan.exercises ?? []).some(e => (e.sets ?? []).some(set => set?.dropSet === true))) {
        const row = rows.get('intensity_techniques|plan|applied') ?? { category: 'intensity_techniques', target: 'plan', status: 'applied', sessions: new Set(), values: new Set() };
        row.sessions.add(session.sessionId); rows.set('intensity_techniques|plan|applied', row);
      }
      continue;
    }
    for (const binding of bindings) {
      const kind = binding.target === 'plan' ? 'plan' : binding.target.split(':')[0] + ':*';
      // 739 (live: missing contained nutrition_context:applied with no calorie data): unknown nutrition context = not_applicable.
      const status = binding.category === 'nutrition_context' && nutritionKnown === false && !nutritionProvided ? 'not_applicable' : absentPart(session.plan, binding) ? 'not_applicable' : binding.requiredStatus ?? 'applied';
      const key = `${binding.category}|${kind}|${status}`;
      const row = rows.get(key) ?? { category: binding.category, target: kind, status, sessions: new Set(), values: new Set() };
      row.sessions.add(session.sessionId);
      if (typeof binding.value === 'string' && row.values.size < 4) row.values.add(binding.value.slice(0, 120));
      if (typeof binding.value !== 'string') row.needsValue = true;
      rows.set(key, row);
    }
  }
  const allSessions = sessions.map(session => session.sessionId);
  const skeleton = [], errors = [];
  for (const row of rows.values()) {
    if (row.error) { errors.push(row); continue; }
    const everywhere = row.sessions.size === allSessions.length;
    // 708: sessions covering a whole block are written as the block wildcard *.<blockId> (shorter, same expansion).
    const blockOf = id => id.slice(id.lastIndexOf('.') + 1);
    const wholeBlocks = [...new Set([...row.sessions].map(blockOf))].filter(block => allSessions.filter(id => blockOf(id) === block).every(id => row.sessions.has(id)));
    const targets = everywhere || row.target !== 'plan' ? [{ sessionId: '*', target: row.target }] : [...wholeBlocks.map(block => ({ sessionId: '*.' + block, target: 'plan' })), ...[...row.sessions].filter(id => !wholeBlocks.includes(blockOf(id))).map(sessionId => ({ sessionId, target: 'plan' }))];
    const applied = row.status === 'applied';
    skeleton.push({ category: row.category, status: row.status, requiredStatus: row.status === 'applied' ? undefined : row.status, targets,
      ...(row.needsValue ? { value: 'REVIEW', valueNote: 'Wartość decyzji (≤300 znaków) wpisujesz Ty — serwer jej nie wylicza dla tej kategorii.' } : row.values.size ? { valuePreview: [...row.values].slice(0, 2), valueFilledByServer: true } : {}),
      ...(applied ? {} : { relationship: 'not_applicable', evidenceIds: [], supportingExcerpts: [], sourceAssessments: [] }), provided: false });
  }
  skeleton.sort((a, b) => a.category.localeCompare(b.category));
  const missing = markScienceCoverage(skeleton, provided);
  const appliedCategories = [...new Set(skeleton.filter(row => row.status === 'applied').map(row => row.category))];
  const patterns = {};
  for (const template of args.sessionTemplates ?? []) for (const exercise of template.plan?.exercises ?? []) if (exercise.section === 'main') { const name = movementPattern(exercise.title).pattern; (patterns[name] ??= []).push(exercise.entryId); }
  return { categories: skeleton.length, missing, skeleton, movementPatterns: patterns, patternTargetsHint: 'Dla exercise_selection/exercise_dose możesz użyć targets [{sessionId:"*", target:"pattern:<wzorzec>"}] — serwer rozwinie na ćwiczenia wzorca, bramka sprawdza każde.', errors: errors.slice(0, 5), errorCount: errors.length, sessionCount: sessions.length,
    appliedTemplate: { relationship: 'direct|indirect|guideline', evidenceIds: ['eN'], supportingExcerpts: [{ evidenceId: 'eN', excerpt: 'dosłowny cytat ≥5 słów' }], sourceAssessments: [{ evidenceId: 'eN', direction: 'supports|qualifies', interventionMatch: 'direct|partial', outcomeMatch: 'direct|partial', populationMatch: 'direct|partial', limitations: '…', rationale: '…' }], reasoning: '…' },
    howTo: 'Każdy wiersz skeleton = jedna pozycja sharedDecisionEvidence {category, status, targets, [value gdy REVIEW], …}. applied: uzupełnij pola wg appliedTemplate; pozostałe statusy są gotowe (dodaj tylko reasoning).',
    librarySources: library ? librarySourcesFor(appliedCategories, library) : undefined,
    libraryDigest: library?.digest,
    rules: ['value i sourceAssessments[].reviewedValue uzupełnia serwer (nie wpisuj).', 'not_used/not_applicable: relationship=not_applicable, puste evidenceIds/supportingExcerpts/sourceAssessments.', 'partial w dowolnym *Match ⇒ direction=qualifies i relationship=indirect albo guideline.', 'Cytat ≥5 słów, dosłowny z abstraktu; ≤25 unikalnych słów na źródło w całym planie.', 'Źródło biblioteki jest użyteczne dopiero, gdy jego PMID wróci w świeżym wyszukiwaniu tej kategorii (researchCalls); tytuł/rok/URL kopiuj dokładnie z batcha.'] };
}

// ---------- coaching quality (warnings, not blocks unless gross) ----------
const VOLUME_RANGES = { hypertrophy: [10, 20], strength: [6, 15], endurance: [6, 16] };
// 718 (eval 1.0.717: front delts "5 sets" with 8 pressing sets ignored; 6/10 sets for maximal hypertrophy called enough):
// indirect sets count fractionally (presses → front delts and triceps 0.5, rows/pulldowns → biceps 0.5) and the volume_low
// threshold depends on the goal (hypertrophy ~0.8 × the lower bound, strength/endurance 0.6 ×).
const INDIRECT_SETS = { horizontal_push: { shoulders_front: 0.5, triceps: 0.5 }, vertical_push: { triceps: 0.5 }, horizontal_pull: { biceps: 0.5 }, vertical_pull: { biceps: 0.5 } };
export const VOLUME_LOW_FACTOR = { hypertrophy: 0.8, strength: 0.6, endurance: 0.6 };
export function volumeLowThreshold(goalKey = 'hypertrophy') { return Math.round((VOLUME_RANGES[goalKey] ?? VOLUME_RANGES.hypertrophy)[0] * (VOLUME_LOW_FACTOR[goalKey] ?? 0.6) * 10) / 10; }
// 710: priorities given in Polish (or as "priorytet …" in the goal) were never matched with the muscle keys.
const PRIORITY_WORDS = [[/klat|pier|chest|pec/i, 'chest'], [/plec|grzbiet|back|lat(?!er)/i, 'back'], [/bark\w* (?:bok|środ)|boczn|side|lateral/i, 'shoulders_side'], [/bark\w* (?:prz|front)|przedni|front/i, 'shoulders_front'], [/bark\w* (?:ty|rear)|tyln|rear/i, 'shoulders_rear'], [/bic|dwugł/i, 'biceps'], [/tric|trójgł/i, 'triceps'], [/brzuch|core|abs|korpus/i, 'core'], [/czworo|uda prz|quad/i, 'quads'], [/pośl|glut/i, 'glutes_hamstrings'], [/dwugłow\w* ud|tył ud|hamstr/i, 'hamstrings'], [/łyd|calf|calves/i, 'calves']];
export function normalizePriorities(priorities = [], goal = '') {
  const words = [...(Array.isArray(priorities) ? priorities : []).map(String), ...[...String(goal ?? '').matchAll(/priorytet\w*[:\s]+([^;,.]{2,40})/gi)].map(hit => hit[1])];
  const out = [];
  for (const word of words) {
    const hamstrings = /dwugłow\w* ud|tył ud|hamstr/i.test(word);
    const hit = hamstrings ? 'hamstrings' : PRIORITY_WORDS.find(([pattern]) => pattern.test(word))?.[1];
    const key = hit ?? (/^[a-z_]+$/.test(word) ? word : null);
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}
/** 745: the exercises the user asked for: the priority muscles and what the preferences name as wanted; used when the time limit takes isolations out. */
export function askedFor(input, profileData) {
  const sources = [profileData, input?.intakeAnswers].filter(isObj), liked = sources.flatMap(row => String(row.exercisePreferences ?? '').split(/[.;,\n]|(?<!\p{L})(?:ale|but)(?!\p{L})/u)).filter(part => /lubi|ulubion|chc[ęeę]|zależy|zalezy|musz[ąea]|konieczn|priorytet|koniecznie|like|love|want|favou?rite|must|keep/i.test(part) && !/(?<!\p{L})(?:nie|bez|no|not|never|don't|without|avoid|unika\p{L}*)(?!\p{L})/iu.test(part));
  const muscles = new Set(normalizePriorities([...(Array.isArray(input?.priorities) ? input.priorities : []), ...sources.filter(row => !['none', 'unsure', 'decline'].includes(row.priorityAreasStatus)).flatMap(row => Array.isArray(row.priorityAreas) ? row.priorityAreas : []), ...liked], input?.goal ?? '')), named = liked.join(' ').toLowerCase();
  return title => muscles.has(movementPattern(title).muscle) || (title.length > 5 && named.includes(title.toLowerCase()));
}
export function coachingQuality(args, { goal = 'hypertrophy', priorities = [], inputBlocks, previousMain } = {}) {
  priorities = normalizePriorities(priorities, goal);
  const expanded = expandCycleTemplatesCollect(args);
  const sessions = new Map((expanded.args?.sessions ?? []).map(session => [session.sessionId, session.plan]));
  const weeks = new Map();
  for (const occurrence of expanded.args?.occurrences ?? []) {
    const week = Math.floor((Date.parse(occurrence.date) - Date.parse(args.startDate)) / (7 * 86400000)) + 1;
    const plan = sessions.get(occurrence.sessionId);
    if (!plan) continue;
    const bucket = weeks.get(week) ?? { muscles: {}, push: 0, pull: 0, upper: 0, lower: 0, sets: 0, rir: [] };
    for (const exercise of plan.exercises ?? []) {
      if ((exercise.section ?? 'main') !== 'main') continue;
      const { muscle, side, pattern } = movementPattern(exercise.title);
      const work = (exercise.sets ?? []).filter(set => set.dropSet !== true);
      bucket.muscles[muscle] = (bucket.muscles[muscle] ?? 0) + work.length;
      for (const [other, share] of Object.entries(INDIRECT_SETS[pattern] ?? {})) bucket.muscles[other] = (bucket.muscles[other] ?? 0) + work.length * share;
      bucket.sets += work.length;
      if (side === 'push') bucket.push += work.length;
      if (side === 'pull') bucket.pull += work.length;
      if (side === 'push' || side === 'pull') bucket.upper += work.length;
      if (side === 'lower') bucket.lower += work.length;
      for (const set of work) if (Number.isFinite(set.rirTarget)) bucket.rir.push(set.rirTarget);
    }
    weeks.set(week, bucket);
  }
  const goalKey = /sił|strength/i.test(goal) ? 'strength' : /wytrzym|endurance/i.test(goal) ? 'endurance' : 'hypertrophy';
  const [low, high] = VOLUME_RANGES[goalKey];
  const deloadWeek = args.deload?.week ?? args.organization?.deloadPolicy?.week;
  const warnings = [];
  const working = [...weeks.entries()].filter(([week]) => week !== deloadWeek).sort((a, b) => a[0] - b[0]);
  const peak = working.reduce((best, entry) => !best || entry[1].sets > best[1].sets ? entry : best, null);
  if (peak) {
    for (const [muscle, sets] of Object.entries(peak[1].muscles)) {
      if (['other', 'core'].includes(muscle)) continue;
      const floor = volumeLowThreshold(goalKey);
      if (sets < floor) warnings.push({ code: 'volume_low', muscle, week: peak[0], sets, range: [low, high], threshold: floor, fix: `Dodaj ${Math.ceil(floor - sets)}+ serii tygodniowo dla ${muscle} albo uzasadnij niską objętość.` });
      if (sets > high * 1.25) warnings.push({ code: 'volume_high', muscle, week: peak[0], sets, range: [low, high], fix: `Zmniejsz o ${sets - Math.floor(high * 1.25)} serii tygodniowo dla ${muscle}.` });
    }
    const { push, pull, upper, lower } = peak[1];
    if (pull && (push / pull > 1.5 || push / pull < 0.67)) warnings.push({ code: 'push_pull_balance', week: peak[0], push, pull, fix: 'Wyrównaj serie pchające i ciągnące (stosunek 0,67–1,5).' });
    // 720 (live 1.0.717: push:pull 40:27 ≈ 1,5 with warnings=[]): above 1,3 → advisory with +1-set proposals for pulling.
    else if (pull && push / pull > 1.3) warnings.push({ code: 'pull_push_ratio', severity: 'info', week: peak[0], push, pull, fix: 'Dodaj serie ciągnące (cel push:pull ≤1,3).' });
    if (lower && (upper / lower > 2.5 || upper / lower < 0.5)) warnings.push({ code: 'upper_lower_balance', week: peak[0], upper, lower, fix: 'Wyrównaj objętość góra/dół lub potwierdź priorytet użytkownika.' });
    for (const muscle of priorities) {
      const mean = Object.values(peak[1].muscles).reduce((a, b) => a + b, 0) / Math.max(1, Object.keys(peak[1].muscles).length);
      if ((peak[1].muscles[muscle] ?? 0) < mean) warnings.push({ code: 'priority_underdosed', muscle, sets: peak[1].muscles[muscle] ?? 0, mean: Math.round(mean), fix: `Priorytet ${muscle}: daj mu co najmniej średnią liczbę serii.` });
    }
  }
  const blockSignatures = (args.blocks ?? []).map(block => ({ blockId: block.blockId, weeks: block.weeks, changes: (block.changes ?? []).length }));
  const stagnant = blockSignatures.filter((block, i) => i > 0 && block.changes === 0 && !(block.weeks ?? []).includes(deloadWeek));
  if (stagnant.length) warnings.push({ code: 'progression_missing', blocks: stagnant.map(block => block.blockId), fix: 'Dodaj zmianę dawki (serie, powtórzenia, RIR, czas) w każdym kolejnym bloku roboczym.' });
  // 711: main lifts without progression (also when only core times change) and a continuation that repeats the previous plan.
  const review = progressionReview(args, { goal, inputBlocks, previousMain });
  const flat = review.flat.filter(row => !stagnant.some(block => block.blockId === row.blockId));
  if (flat.length) warnings.push({ code: 'progression_flat', blocks: flat.map(row => row.blockId), ...(flat.some(row => row.claimed) ? { claimed: flat.filter(row => row.claimed).map(row => row.blockId + ': ' + row.claimed.slice(0, 70)) } : {}), fix: 'Główne ćwiczenia bez progresji' + (flat.some(row => row.claimed) ? ' (opis bloku ją deklaruje)' : '') + ': prog:<blok> albo własna zmiana.' });
  if (review.continuation) warnings.push({ code: 'continuation_flat', blocks: [review.continuation.blockId], previous: review.continuation.previous, fix: 'Blok 1 = ostatnia dawka poprzedniego planu: dodaj progres albo uzasadnij utrzymanie w progression.' });
  let gross = false;
  if (Number.isSafeInteger(deloadWeek) && weeks.has(deloadWeek) && working.length) {
    const baseline = weeks.get(args.deload?.baselineWeek ?? deloadWeek - 1) ?? working.at(-1)[1];
    const deload = weeks.get(deloadWeek);
    const ratio = baseline.sets ? deload.sets / baseline.sets : 1;
    const rirUp = deload.rir.length && baseline.rir.length && Math.min(...deload.rir) > Math.max(...baseline.rir);
    if (ratio > 1) { gross = true; warnings.push({ code: 'deload_not_reducing', severity: 'gross', ratio: Math.round(ratio * 100) / 100, fix: 'Deload ma więcej serii niż tydzień bazowy — zmniejsz serie (≤60%).' }); }
    else if (ratio > 0.6 && !rirUp) warnings.push({ code: 'deload_weak', ratio: Math.round(ratio * 100) / 100, fix: 'Deload: ≤60% serii tygodnia bazowego albo wyraźnie wyższy RIR.' });
  }
  return { goal: goalKey, setsPerMuscleRange: [low, high], peakWeek: peak?.[0] ?? null, peakWeekSetsByMuscle: peak?.[1].muscles ?? {}, warnings, gross,
    note: 'Kontrola trenerska serwera: ostrzeżenia z gotowymi poprawkami; blokuje tylko rażące błędy (gross). Zakresy objętości to orientacyjne wartości z literatury przeglądowej, nie zgoda naukowa.' };
}

/**
 * 709: block changes are relative to the TEMPLATE, not to the previous block — a change left out of a later block silently
 * returns to the template dose (plank 45 → 40 s). Consecutive WORKING blocks (deload excluded) are compared per template
 * exercise: a dose that only goes down (fewer sets, fewer reps/seconds, lower %1RM/kg, higher RIR) is reported. Not blocking.
 */
export function blockDoseRegressions(args) {
  const expanded = expandCycleTemplatesCollect(args);
  if (expanded.issues?.length) return [];
  const deloadWeek = args?.deload?.week ?? args?.organization?.deloadPolicy?.week;
  const plans = new Map((expanded.args?.sessions ?? []).map(session => [session.sessionId, session.plan]));
  const blocks = (args?.blocks ?? []).filter(block => Array.isArray(block?.weeks) && block.weeks.length && !block.weeks.includes(deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
  const out = [];
  for (const template of args?.sessionTemplates ?? []) {
    let prev = null;
    for (const block of blocks) {
      const plan = plans.get(template.templateId + '.' + block.blockId);
      if (!plan) continue;
      if (prev) {
        const before = new Map(prev.plan.exercises.filter(e => e.section === 'main').map(e => [e.entryId, e]));
        for (const exercise of plan.exercises.filter(e => e.section === 'main')) {
          const old = before.get(exercise.entryId);
          if (!old) continue;
          const down = [], up = [];
          const cmp = (label, a, b, higherIsMore = true) => { if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return; ((b > a) === higherIsMore ? up : down).push(label + ' ' + a + '→' + b); };
          const work = list => list.filter(set => set.dropSet !== true);
          cmp('serie', work(old.sets).length, work(exercise.sets).length);
          // Smart RM: the resolved %1RM (explicit or auto reps + RIR) — fewer reps at a higher automatic %1RM is not a regression.
          const percentOf = (e, set) => e.loadType === 'smart-rm' ? effectivePercent1RM(set, e.smartRmPresetName ?? inferSmartRmPresetName(args?.intakeAnswers?.primaryGoal ?? '') ?? 'Gain Muscle')?.percent1RM : set.percent1RM;
          work(exercise.sets).slice(0, work(old.sets).length).forEach((set, i) => {
            const was = work(old.sets)[i];
            cmp('powt.', was.reps, set.reps); cmp('s', was.durationSeconds, set.durationSeconds); cmp('%1RM', percentOf(old, was), percentOf(exercise, set)); cmp('kg', was.weight, set.weight); cmp('RIR', was.rirTarget, set.rirTarget, false);
          });
          if (down.length && !up.length) out.push({ templateId: template.templateId, exercise: exercise.entryId, title: exercise.title, from: prev.block.blockId, to: block.blockId, change: [...new Set(down)].slice(0, 3).join(', ') });
        }
      }
      prev = { block, plan };
    }
  }
  return out;
}

/**
 * 707: balance warnings (push/pull, priority or low-volume muscles) never block. They come back as needs_attention with
 * concrete +1-work-set proposals the user can accept with one field (acceptSuggestions); nothing changes without that.
 */
const SUGGEST_ORDER = ['horizontal_pull', 'vertical_pull', 'rear_delt', 'biceps', 'horizontal_push', 'vertical_push', 'chest_isolation', 'lateral_delt', 'triceps'];
export function balanceSuggestions(args, quality, accepted = []) {
  if (!quality || !Array.isArray(quality.warnings)) return [];
  const done = new Set(accepted);
  const main = [];
  for (const template of args?.sessionTemplates ?? []) for (const exercise of template.plan?.exercises ?? []) {
    if (exercise.section !== 'main' || !exercise.sets?.length) continue;
    const group = (template.plan.supersetBlocks ?? []).find(row => (row.members ?? []).some(member => member.exerciseId === exercise.entryId)); // 745
    if (group && isCircuit(group)) continue; // rounds of a circuit belong to the circuit logic
    main.push({ pair: Boolean(group), templateId: template.templateId, exercise: exercise.entryId, title: exercise.title, sets: exercise.sets.filter(set => set.dropSet !== true).length - (done.has(`add_set:${template.templateId}:${exercise.entryId}`) ? 1 : 0), ...movementPattern(exercise.title) });
  }
  const out = [];
  const take = (code, deficit, rows, reason) => {
    const sorted = [...rows].sort((a, b) => (SUGGEST_ORDER.indexOf(a.pattern) + 1 || 99) - (SUGGEST_ORDER.indexOf(b.pattern) + 1 || 99) || a.sets - b.sets);
    let left = Math.max(1, deficit);
    // 710: a deficit larger than the available exercises (live: push:pull 38:18, 6 pull exercises) → a second extra set
    // of the same exercises (id suffix :2), so accepting everything actually reaches the target ratio.
    for (const step of [1, 2]) for (const row of sorted) {
      if (left <= 0 || out.length >= 12) break;
      const first = `add_set:${row.templateId}:${row.exercise}`;
      const id = step === 1 ? first : first + ':2';
      if (done.has(id) || out.some(item => item.id === id)) continue;
      if (step === 2 && !done.has(first) && !out.some(item => item.id === first)) continue;
      const from = row.sets + (step === 2 && done.has(first) ? 1 : step - 1);
      out.push({ id, code, templateId: row.templateId, exercise: row.exercise, title: row.title, proposal: `+1 seria robocza: ${row.title} (${row.templateId}, ${from}→${from + 1}${row.pair ? '; cała runda superserii, więc także drugie ćwiczenie' : ''})`, reason });
      left--;
    }
  };
  const rank = { priority_underdosed: 0, push_pull_balance: 1, pull_push_ratio: 1, volume_low: 2 };
  for (const warning of [...quality.warnings].filter(row => row.code in rank).sort((a, b) => rank[a.code] - rank[b.code])) {
    if (warning.code === 'push_pull_balance') {
      if (warning.push / warning.pull > 1.5) take('push_pull_balance', Math.ceil(warning.push / 1.5 - warning.pull), main.filter(row => row.side === 'pull'), `push:pull ${warning.push}:${warning.pull} tygodniowo`);
      else take('push_pull_balance', Math.ceil(warning.pull * 0.67 - warning.push), main.filter(row => row.side === 'push'), `push:pull ${warning.push}:${warning.pull} tygodniowo`);
    }
    if (warning.code === 'pull_push_ratio') take('pull_push_ratio', Math.ceil(warning.push / 1.3 - warning.pull), main.filter(row => row.side === 'pull'), `push:pull ${warning.push}:${warning.pull} tygodniowo (cel ≤1,3)`);
    if (warning.code === 'priority_underdosed') take('priority_underdosed', warning.mean - warning.sets, main.filter(row => row.muscle === warning.muscle), `priorytet ${warning.muscle}: ${warning.sets} serii/tydz. (średnia ${warning.mean})`);
    if (warning.code === 'volume_low') take('volume_low', Math.ceil((warning.threshold ?? warning.range[0] * 0.6) - warning.sets), main.filter(row => row.muscle === warning.muscle), `${warning.muscle}: ${warning.sets} serii/tydz.`);
  }
  return out;
}

// ---------- 720: shared source normalization ----------
export function normalizeSharedSources(sources, decisions, batches = []) {
  const fixes = [];
  let list = sources.map(source => isObj(source) ? { ...source } : source);
  const byBatch = new Map((Array.isArray(batches) ? batches : []).filter(isObj).map(batch => [batch.batchId, batch]));
  const dropped = [];
  for (const source of list) {
    if (!isObj(source) || !Array.isArray(source.researchBatchIds) || source.researchBatchIds.length < 2) continue;
    const pmid = String(source.researchSourceId ?? '').replace('pubmed:', '');
    const cats = Array.isArray(source.coveredCategories) ? source.coveredCategories : [];
    const confirms = batchId => { const batch = byBatch.get(batchId); if (!batch) return null; const hit = (batch.sources ?? []).find(row => String(row.pmid) === pmid); return !!hit && cats.some(category => (hit.matchedCategories ?? []).includes(category)); };
    const verdicts = source.researchBatchIds.map(id => [id, confirms(id)]);
    if (verdicts.some(([, ok]) => ok === true) && verdicts.some(([, ok]) => ok === false)) { source.researchBatchIds = verdicts.filter(([, ok]) => ok !== false).map(([id]) => id); dropped.push(...verdicts.filter(([, ok]) => ok === false).map(([id]) => source.id + ':' + String(id).slice(0, 8))); }
  }
  if (dropped.length) fixes.push({ code: 'batch_id_dropped', sources: dropped.slice(0, 12), note: 'Batch nie potwierdzał żadnej z coveredCategories źródła; usunięty z researchBatchIds (inny batch potwierdza).' });
  const decisionList = Array.isArray(decisions) ? decisions.filter(isObj) : [];
  const refsOf = decision => [...(decision.evidenceIds ?? []), ...(decision.supportingExcerpts ?? []).map(row => row?.evidenceId), ...(decision.sourceAssessments ?? []).map(row => row?.evidenceId)].filter(text);
  const cited = new Set(decisionList.flatMap(refsOf));
  if (list.length > 12) {
    const unused = list.filter(source => isObj(source) && !cited.has(source.id));
    const remove = new Set(unused.slice(0, list.length - 12));
    if (remove.size) { list = list.filter(source => !remove.has(source)); fixes.push({ code: 'sources_unused_dropped', ids: [...remove].map(source => source.id), note: 'Więcej niż 12 źródeł: usunięte źródła, których nie cytuje żadna decyzja.' }); }
  }
  let outDecisions = null;
  const valid = id => typeof id === 'string' && /^e(?:[1-9]|1[0-2])$/.test(id);
  // 739 (live: ids "ecc", "del" → shared_evidence_invalid field:id): any short id outside e1–e12 is renumbered too.
  const renamable = id => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,40}$/.test(id);
  if (list.length <= 12 && list.some(source => isObj(source) && !valid(source.id) && renamable(source.id))) {
    const taken = new Set(list.filter(source => isObj(source) && valid(source.id)).map(source => source.id));
    const rename = new Map();
    let n = 1;
    for (const source of list) {
      if (!isObj(source) || valid(source.id) || !renamable(source.id) || rename.has(source.id)) continue;
      while (taken.has('e' + n)) n++;
      rename.set(source.id, 'e' + n); taken.add('e' + n);
    }
    list = list.map(source => isObj(source) && rename.has(source.id) ? { ...source, id: rename.get(source.id) } : source);
    const swap = id => rename.get(id) ?? id;
    outDecisions = (Array.isArray(decisions) ? decisions : []).map(decision => !isObj(decision) ? decision : { ...decision, ...(Array.isArray(decision.evidenceIds) ? { evidenceIds: decision.evidenceIds.map(swap) } : {}), ...(Array.isArray(decision.supportingExcerpts) ? { supportingExcerpts: decision.supportingExcerpts.map(row => isObj(row) ? { ...row, evidenceId: swap(row.evidenceId) } : row) } : {}), ...(Array.isArray(decision.sourceAssessments) ? { sourceAssessments: decision.sourceAssessments.map(row => isObj(row) ? { ...row, evidenceId: swap(row.evidenceId) } : row) } : {}) });
    fixes.push({ code: 'evidence_ids_renumbered', ids: Object.fromEntries(rename), note: 'ID źródeł poza e1–e12 przenumerowane (liczy się tylko liczba źródeł ≤12); odwołania w decyzjach przepisane.' });
  }
  return { sources: list, decisions: outDecisions, fixes };
}

// ---------- sharedEvidence precheck (705) ----------
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVIDENCE_TEXT = { supports: 240, title: 240, publicationDate: 40, finding: 1000, population: 500, limitations: 800 };
/**
 * Collects EVERY structural sharedEvidence problem (and, with verifyCategory, every category not confirmed in a fresh
 * research batch) in one pass. Advisory only: it never approves anything; the unchanged gate runs again in the preview.
 */
export function precheckSharedEvidence(sources, { decisions = [], verifyCategory = null } = {}) {
  const issues = [];
  const add = (index, field, problem) => issues.push({ code: 'shared_evidence_invalid', source: index + 1, ...(field ? { field } : {}), problem });
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 12) return [{ code: 'shared_evidence_invalid', problem: 'sharedEvidence musi mieć 1–12 źródeł.' }];
  const ids = new Map();
  sources.forEach((source, index) => {
    if (!isObj(source)) { add(index, null, 'źródło musi być obiektem'); return; }
    const before = issues.length;
    if (typeof source.id !== 'string' || !/^e(?:[1-9]|1[0-2])$/.test(source.id)) add(index, 'id', 'format e1–e12');
    else if (ids.has(source.id)) add(index, 'id', 'powtórzone ID ' + source.id);
    else ids.set(source.id, index);
    if (typeof source.researchSourceId !== 'string' || !/^pubmed:\d{1,12}$/.test(source.researchSourceId)) add(index, 'researchSourceId', 'format pubmed:<PMID>');
    const batches = source.researchBatchIds;
    if (!Array.isArray(batches) || batches.length < 1 || batches.length > 8) add(index, 'researchBatchIds', '1–8 batchId (UUID) z gm_coach_search_training_research');
    else if (batches.some(id => typeof id !== 'string' || !UUID4.test(id.trim()))) add(index, 'researchBatchIds', 'każdy batchId musi być UUID zwróconym przez wyszukiwanie');
    else if (new Set(batches).size !== batches.length) add(index, 'researchBatchIds', 'powtórzone batchId');
    const cats = source.coveredCategories;
    if (!Array.isArray(cats) || cats.length < 1 || cats.length > TRAINING_EVIDENCE_CATEGORIES.length) add(index, 'coveredCategories', 'od 1 do ' + TRAINING_EVIDENCE_CATEGORIES.length + ' kategorii');
    else { const bad = cats.filter(cat => !TRAINING_EVIDENCE_CATEGORIES.includes(cat)); if (bad.length) add(index, 'coveredCategories', 'nieobsługiwane: ' + bad.slice(0, 5).join(', ')); }
    for (const [field, max] of Object.entries(EVIDENCE_TEXT)) if (typeof source[field] !== 'string' || !source[field].trim() || source[field].trim().length > max) add(index, field, 'niepusty tekst do ' + max + ' znaków');
    let url = null;
    try { url = new URL(source.url); } catch { /* reported below */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password) add(index, 'url', 'adres HTTPS bez danych logowania');
    if (issues.length === before) {
      // Cross-check with the real normalizer so the precheck can never report OK for a source the gate rejects.
      try { normalizeTrainingEvidence('precheck', [source]); } catch (error) { add(index, null, String(error.message).slice(0, 240)); }
    }
    if (issues.length === before && typeof verifyCategory === 'function') {
      for (const category of [...new Set(cats)]) {
        let verdict = false;
        try { verdict = verifyCategory(source, category); } catch { verdict = false; }
        const confirmed = verdict === true || (isObj(verdict) && verdict.valid === true);
        if (confirmed) continue;
        // 706: the same reasons the real gate uses (title/year/url mismatch, PMID or category not in batch, expired batch).
        const reasons = isObj(verdict) && Array.isArray(verdict.reasons) ? [...new Set(verdict.reasons.map(row => row?.reason).filter(text))] : [];
        const expected = isObj(verdict) && isObj(verdict.expected) ? verdict.expected : null;
        const metadata = reasons.some(reason => /^(title|year|url)_mismatch$/.test(reason));
        issues.push({ code: 'evidence_not_in_fresh_batch', source: index + 1, id: source.id, category, ...(reasons.length ? { reasons } : {}), ...(metadata && expected ? { expected } : {}),
          problem: metadata
            ? 'Metadane źródła różnią się od rekordu PubMed w batchu (np. skrócony tytuł): skopiuj title/publicationDate/url dokładnie z expected albo z wyniku wyszukiwania. Bramka sprawdza je dla każdej kategorii.'
            : 'Źródło nie jest potwierdzone w świeżym wyszukiwaniu tej kategorii: dodaj batchId wyszukiwania kategorii, które zwróciło ten PMID, albo usuń kategorię z coveredCategories.' });
      }
      // 710: like the gate — every listed batch must confirm at least one covered category (live 1.0.709: one more call).
      if (batches.length > 1) for (const batchId of batches) {
        const confirms = [...new Set(cats)].some(category => { try { const verdict = verifyCategory({ ...source, researchBatchIds: [batchId] }, category); return verdict === true || (isObj(verdict) && verdict.valid === true); } catch { return false; } });
        if (!confirms) issues.push({ code: 'evidence_not_in_fresh_batch', source: index + 1, id: source.id, category: null, batchId, problem: 'Ten batch nie potwierdza żadnej z coveredCategories tego źródła: usuń go z researchBatchIds (bramka odrzuca takie źródło).' });
      }
    }
  });
  (Array.isArray(decisions) ? decisions : []).forEach((decision, index) => {
    if (!isObj(decision)) return;
    const used = [...(Array.isArray(decision.evidenceIds) ? decision.evidenceIds : []), ...(Array.isArray(decision.supportingExcerpts) ? decision.supportingExcerpts.map(row => row?.evidenceId) : []), ...(Array.isArray(decision.sourceAssessments) ? decision.sourceAssessments.map(row => row?.evidenceId) : [])];
    const unknown = [...new Set(used.filter(id => typeof id === 'string' && !ids.has(id)))];
    if (unknown.length) issues.push({ code: 'shared_decision_invalid', decisionIndex: index, category: decision.category, problem: 'evidenceId bez źródła w sharedEvidence: ' + unknown.join(', ') });
    // 711: every quote of the wrong length at once (the gate stops at the first one; live 1.0.710: 4 words).
    (Array.isArray(decision.supportingExcerpts) ? decision.supportingExcerpts : []).forEach((row, excerptIndex) => {
      if (!isObj(row) || typeof row.excerpt !== 'string') return;
      const words = countExcerptWords(row.excerpt);
      if (words < EXCERPT_MIN_WORDS || words > EXCERPT_MAX_WORDS) issues.push({ code: 'excerpt_length_invalid', decisionIndex: index, category: decision.category, excerpt: excerptIndex + 1, evidenceId: row.evidenceId, words, problem: `Cytat musi mieć ${EXCERPT_MIN_WORDS}–${EXCERPT_MAX_WORDS} słów (ma ${words}): weź dłuższy dosłowny fragment tego samego zdania abstraktu, bez parafrazy.` });
    });
  });
  return issues;
}

// ---------- draft store for compact inputs ----------
// 707: evidence/decision/review arrays in a patch are MERGED (by id / category+targets / field); {..., remove:true} drops an
// item; replace:true in the patch replaces whole arrays as before.
const targetsKey = item => JSON.stringify((Array.isArray(item?.targets) ? item.targets : []).map(t => (t?.sessionId ?? '') + '|' + (t?.target ?? '')).sort());
const ARRAY_KEYS = {
  sharedEvidence: (a, b) => a?.id !== undefined && a.id === b?.id,
  sharedDecisionEvidence: (a, b) => a?.category === b?.category && targetsKey(a) === targetsKey(b),
  cyclePreferenceReviews: (a, b) => a?.field !== undefined && a.field === b?.field,
  preferenceReviews: (a, b) => a?.field !== undefined && a.field === b?.field
};
function mergeItems(current, incoming, same, key) {
  const merged = [...current];
  for (const item of incoming) {
    let index = merged.findIndex(row => same(row, item));
    // A single decision of a category corrected with other targets/status still replaces that one decision.
    if (index < 0 && key === 'sharedDecisionEvidence' && isObj(item) && merged.filter(row => row?.category === item.category).length === 1 && incoming.filter(row => row?.category === item.category).length === 1) index = merged.findIndex(row => row?.category === item.category);
    if (isObj(item) && item.remove === true) { if (index >= 0) merged.splice(index, 1); continue; }
    // 710: a source patched by id keeps its other fields (live: the second partial patch lost researchSourceId/title/url).
    if (index < 0) merged.push(item);
    else merged[index] = key === 'sharedEvidence' && isObj(item) && isObj(merged[index]) ? Object.fromEntries(Object.entries({ ...merged[index], ...item }).filter(([, field]) => field !== null)) : item;
  }
  return merged;
}
// 726 (plan session 1.0.725: mode "Eccentric"/"Chain" reached the preview as text → GM_COACH_INVALID_SET_DOSE): names of the
// reference client resistance modes (program-payload REFERENCE_CLIENT_RESISTANCE_MODE_NAMES 1 Standard, 2 Chain, 3 Eccentric),
// any case, PL or EN, are normalized to their codes before compile. Anything else stays as given (the validator reports it).
const STRETCH_ALIAS = /^stretch(es)?$/i;
const MODE_CODES = { standard: 1, normal: 1, normalny: 1, standardowy: 1, 'stały': 1, staly: 1, chain: 2, 'łańcuch': 2, lancuch: 2, 'łańcuchowy': 2, lancuchowy: 2, eccentric: 3, ekscentryczny: 3, 'ekscentryk': 3, negative: 3, negatywny: 3 };
export function resistanceModeCode(mode) {
  if (Number.isSafeInteger(mode)) return mode;
  if (typeof mode !== 'string') return mode;
  const key = mode.trim().toLowerCase().replace(/\s*mode$/, '').replace(/^tryb\s+/, '');
  if (/^\d+$/.test(key)) return Number(key);
  return MODE_CODES[key] ?? mode;
}
export function normalizeResistanceModeNames(input) {
  if (!isObj(input)) return input;
  // 745: "stretch" (older skill text) is the section "stretching"
  if (Array.isArray(input.templates) && input.templates.some(t => t?.exercises?.some?.(e => STRETCH_ALIAS.test(e?.section ?? '')))) input = { ...input, templates: input.templates.map(t => Array.isArray(t?.exercises) ? { ...t, exercises: t.exercises.map(e => isObj(e) && STRETCH_ALIAS.test(e.section ?? '') ? { ...e, section: 'stretching' } : e) } : t) };
  const fixRow = row => isObj(row) && row.mode !== undefined && resistanceModeCode(row.mode) !== row.mode ? { ...row, mode: resistanceModeCode(row.mode) } : row;
  const fixExercise = e => { if (!isObj(e)) return e; const out = fixRow(e); return Array.isArray(out.rows) ? { ...out, rows: out.rows.map(fixRow) } : out; };
  return { ...input,
    ...(Array.isArray(input.templates) ? { templates: input.templates.map(t => isObj(t) && Array.isArray(t.exercises) ? { ...t, exercises: t.exercises.map(fixExercise) } : t) } : {}),
    ...(Array.isArray(input.blocks) ? { blocks: input.blocks.map(b => isObj(b) && Array.isArray(b.changes) ? { ...b, changes: b.changes.map(fixRow) } : b) } : {}) };
}
/** 726: accepted suggestions are stored in the draft; rejectSuggestions / "undo:<id>" removes them again (never kept as fields). */
/**
 * 745: a refused progress (rejectSuggestions prog:<block>, or prog:* for all) is the user's decision to keep the dose: stored as hold:prog:<block>
 * (hold:prog = every block). The later of hold:prog:<block> and prog:<block> counts. A block text that plainly says the dose is kept holds it too,
 * but only the progress of the main lifts; without either the server progresses equal blocks itself.
 */
const HOLD_BLOCK = /^\s*(?:utrzyman|utrzymuj|bez zmian\s*[.!]?\s*$|maintenance\b|maintain\b|hold\b)|utrzym\p{L}*\s+(?:t[aeę]\p{L}*\s+sam\p{L}*\s+)?(?:dawk|ciężar|obciąż|poziom|objętoś)|(?:dawk\p{L}*|ciężar\p{L}*|obciążen\p{L}*)\s+bez\s+zmian|t[ae] sam\p{L}* (?:dawk|ciężar)|bez\s+progres|no progress|same dose/iu;
/** The same text also speaks of growing ("keep the form and add load"): no hold. "bez progresu", "no progress" are not growth. */
const GROWS = /wzros|wzrast|rosn|rośn|więcej|dołóż|dokład|dodaj|dodat|zwiększ|podnie|podnos|podbi|ciężej|(?<!bez\s)(?<!no\s)progres|increas|\badd(?:s|ing)?\b|\bmore\b|grow|heavier|\braise\b|\+\s*\d/iu, HOLD_SECONDS = /^\s*hold\s+\d/iu;
const keepsDose = text => HOLD_BLOCK.test(text) && !GROWS.test(text) && !HOLD_SECONDS.test(text);
export function heldBlocks(input) {
  const own = (Array.isArray(input?.blocks) ? input.blocks : []).filter(block => typeof block?.blockId === 'string'), ids = Array.isArray(input?.acceptSuggestions) ? input.acceptSuggestions : [], strong = new Set(), soft = new Set();
  for (const { blockId, progression } of own) {
    if (ids.includes('prog:' + blockId)) continue;
    if (ids.includes('hold:prog') || ids.includes('hold:prog:' + blockId)) strong.add(blockId); else if (keepsDose(String(progression ?? ''))) soft.add(blockId);
  }
  return { strong, all: new Set([...strong, ...soft]) };
}
export function applySuggestionRejections(input) {
  if (!isObj(input)) return input;
  const accepted = Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : [];
  const undo = new Set([...(Array.isArray(input.rejectSuggestions) ? input.rejectSuggestions : []), ...accepted.filter(id => typeof id === 'string' && id.startsWith('undo:')).map(id => id.slice(5))]);
  const { rejectSuggestions: _r, ...rest } = input;
  const later = id => { const block = /^hold:prog:(.+)$/.exec(id)?.[1], other = block ? 'prog:' + block : /^prog:/.test(id) ? 'hold:' + id : null; return !(other && accepted.lastIndexOf(other) > accepted.lastIndexOf(id)) && !(id === 'hold:prog' && accepted.some((row, i) => /^prog:/.test(row) && i > accepted.lastIndexOf(id))); };
  if (!undo.size && _r === undefined && accepted.every(later)) return input;
  const all = undo.has('prog:*') || undo.has('prog'), holds = all ? ['hold:prog'] : [...undo].filter(id => /^prog:/.test(id)).map(id => 'hold:' + id);
  const kept = accepted.filter(id => typeof id === 'string' && !id.startsWith('undo:') && !undo.has(id) && later(id) && !(all && /^(?:hold:)?prog:/.test(id)));
  return { ...rest, acceptSuggestions: [...new Set([...kept, ...holds])] };
}
/**
 * 733 (live 1.0.732: a partial exercises list in a template patch replaced the whole list; the positional entryIds shifted
 * and accepted add_set proposals landed on other exercises). Exercises of a stored template get a stable entryId (their
 * positional id at the time they were stored), and a template patch is merged by entryId (or ref):
 *  - items with entryId/ref of a stored exercise patch that exercise ({entryId, remove:true} removes it), others stay;
 *    new items without a key are appended with a fresh entryId;
 *  - a list without keys is a full replacement only when it is not shorter than the stored one (or replaceExercises:true);
 *    entryIds are carried over by exercise + section, so proposals bound to an entryId stay on the same exercise;
 *  - a shorter list without keys is rejected (BuildPatchError) with the stored entryIds and an example.
 */
export class BuildPatchError extends Error { constructor(message, details) { super(message); this.code = 'build_patch_exercises_partial'; this.details = details; } }
const exerciseKey = row => norm(typeof row?.exercise === 'number' ? String(row.exercise) : String(row?.exercise ?? '')) + '|' + (row?.section ?? 'main');
export function mergeTemplateExercises(stored, tIndex, patch, notes = []) {
  const old = stored.exercises.map((row, i) => isObj(row) && !Number.isSafeInteger(row.entryId) ? { ...row, entryId: (tIndex + 1) * 100 + i + 1 } : row);
  const incoming = patch.exercises;
  let next = Math.max(0, ...old.map(row => Number.isSafeInteger(row?.entryId) ? row.entryId : 0)) + 1;
  const byEntry = item => isObj(item) && Number.isSafeInteger(item.entryId) ? old.findIndex(row => row?.entryId === item.entryId) : -1;
  const byRef = item => isObj(item) && typeof item.ref === 'string' ? old.findIndex(row => row?.ref === item.ref) : -1;
  const keyed = incoming.filter(item => byEntry(item) >= 0 || byRef(item) >= 0 || (isObj(item) && item.remove === true));
  if (patch.replaceExercises !== true && keyed.length) {
    const out = [...old];
    for (const item of incoming) {
      if (!isObj(item)) { out.push(item); continue; }
      const at = byEntry(item) >= 0 ? byEntry(item) : byRef(item);
      const target = at >= 0 ? out.indexOf(old[at]) : -1;
      if (item.remove === true) { if (target >= 0) out.splice(target, 1); continue; }
      if (target >= 0) out[target] = Object.fromEntries(Object.entries({ ...out[target], ...item, entryId: old[at].entryId }).filter(([, field]) => field !== null));
      else out.push({ ...item, entryId: Number.isSafeInteger(item.entryId) ? item.entryId : next++ });
    }
    return out;
  }
  // A list without warm-up/stretching items replaces only the sections it contains (the server-added sections stay).
  const sectionOf = row => row?.section ?? 'main';
  const given = new Set(incoming.filter(isObj).map(sectionOf));
  // 744 (live 1.0.742: one warm-up exercise in a patch replaced the whole warm-up without a word): a warm-up/stretching exercise
  // the template already has changes only itself; ramp-up sets of a main lift stay; anything really removed is reported.
  const mainKeys = new Set(old.filter(row => isObj(row) && sectionOf(row) === 'main').map(row => exerciseKey(row).split('|')[0])), nameOf = row => exerciseKey(row).split('|')[0];
  const incomingKeys = new Set(incoming.filter(isObj).map(exerciseKey));
  const partial = section => section !== 'main' && patch.replaceExercises !== true && incoming.filter(row => sectionOf(row) === section).length < old.filter(row => sectionOf(row) === section).length
    && incoming.filter(row => sectionOf(row) === section).every(row => old.some(other => isObj(other) && exerciseKey(other) === exerciseKey(row)));
  const stays = row => !given.has(sectionOf(row)) || (sectionOf(row) !== 'main' && !incomingKeys.has(exerciseKey(row)) && (partial(sectionOf(row)) || (sectionOf(row) === 'warmup' && mainKeys.has(nameOf(row)) && Number.isFinite(row.weight ?? row.rows?.[0]?.weight))));
  const kept = patch.replaceExercises === true ? [] : old.filter(row => isObj(row) && stays(row));
  const oldIn = old.filter(row => !kept.includes(row));
  const oldKeys = new Set(oldIn.filter(isObj).map(exerciseKey));
  // a shorter list made only of exercises already in the template = an edit of some of them (the 732 bug), not a new list
  if (patch.replaceExercises !== true && incoming.length < oldIn.length && incoming.every(item => isObj(item) && oldKeys.has(exerciseKey(item)))) {
    const list = old.filter(isObj).map(row => ({ entryId: row.entryId, exercise: row.exercise, section: row.section ?? 'main' }));
    const total = oldIn.length;
    throw new BuildPatchError(`Szablon ${stored.templateId}: lista exercises ma ${incoming.length} z ${total} ćwiczeń tych sekcji i nie wskazuje entryId — nic nie zmieniono (częściowa lista zastąpiłaby cały szablon i przesunęła przyjęte propozycje). Popraw jedno ćwiczenie po entryId, np. templates:[{templateId:"${stored.templateId}", exercises:[{entryId:${list.find(r => r.section === 'main')?.entryId ?? list[0]?.entryId}, sets:4}]}]; usuń: {entryId:N, remove:true}; całą nową listę: replaceExercises:true.`, { templateId: stored.templateId, given: incoming.length, stored: old.length, exercises: list });
  }
  const used = new Set(kept.map(row => row.entryId));
  const out0 = incoming.map(item => {
    if (!isObj(item) || Number.isSafeInteger(item.entryId)) { if (isObj(item)) used.add(item.entryId); return item; }
    const match = oldIn.find(row => isObj(row) && !used.has(row.entryId) && exerciseKey(row) === exerciseKey(item));
    if (match) { used.add(match.entryId); return { ...item, entryId: match.entryId }; }
    return item;
  });
  const gone = patch.replaceExercises === true ? [] : oldIn.filter(row => isObj(row) && sectionOf(row) !== 'main' && !used.has(row.entryId));
  if (gone.length) notes.push({ code: 'section_exercises_replaced', templateId: stored.templateId, removed: gone.map(row => ({ entryId: row.entryId, exercise: row.exercise, section: sectionOf(row) })), note: 'Ta lista zastąpiła całą sekcję. Powiedz użytkownikowi, co wypadło. Zmiana jednego ćwiczenia: {entryId:N, exercise:<nowe>}; dodanie: {entryId:<nowy numer>, exercise, section}.' });
  const order = { warmup: 0, main: 1, stretching: 2 };
  const out = [...kept, ...out0].map((row, i) => [row, i]).sort(([x, i], [y, j]) => (order[sectionOf(x)] ?? 1) - (order[sectionOf(y)] ?? 1) || i - j).map(([row]) => row);
  return out.map(item => isObj(item) && !Number.isSafeInteger(item.entryId) ? { ...item, entryId: (() => { while (used.has(next)) next++; used.add(next); return next++; })() } : item);
}
export function mergeBuildPatch(base, patch, notes = []) {
  const out = clone(base);
  const replace = patch?.replace === true;
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === 'cycleDraftRef' || key === 'replace') continue;
    // 745: the answers about one description add up; a reported warning symptom stays until it is examined
    if (!replace && key === 'movementReview' && isObj(value) && isObj(out[key])) {
      const same = value.textDigest === undefined || out[key].textDigest === undefined || value.textDigest === out[key].textDigest;
      out[key] = same ? { ...out[key], ...clone(value), ...(isObj(out[key].avoid) && isObj(value.avoid) ? { avoid: { ...out[key].avoid, ...clone(value.avoid) } } : {}) } : { ...(out[key].source ? { source: out[key].source } : {}), ...clone(value) };
      continue;
    }
    if (value === null) { delete out[key]; continue; }
    if (!replace && ARRAY_KEYS[key] && Array.isArray(value) && Array.isArray(out[key])) { out[key] = mergeItems(out[key], clone(value), ARRAY_KEYS[key], key); continue; }
    if (!replace && key === 'acceptSuggestions' && Array.isArray(value) && Array.isArray(out[key])) { out[key] = [...new Set([...out[key], ...value])]; continue; }
    if (!replace && (key === 'templates' || key === 'blocks') && Array.isArray(value) && Array.isArray(out[key])) {
      const idKey = key === 'templates' ? 'templateId' : 'blockId';
      const merged = [...out[key]];
      for (const item of value) {
        const index = merged.findIndex(row => row?.[idKey] === item?.[idKey]);
        if (index < 0) merged.push(item);
        else if (Object.keys(item).length === 1) merged.splice(index, 1);
        else {
          const next = key === 'templates' && Array.isArray(item.exercises) && Array.isArray(merged[index]?.exercises) ? { ...item, exercises: mergeTemplateExercises(merged[index], index, item, notes) } : item;
          const { replaceExercises: _re, ...rest } = next;
          merged[index] = Object.fromEntries(Object.entries({ ...merged[index], ...rest }).filter(([, field]) => field !== null));
        }
      }
      out[key] = merged;
    } else out[key] = clone(value);
  }
  return out;
}

function bounded(result, max = BUILD_RESULT_MAX_BYTES) {
  if (result?.painPlan) max += Buffer.byteLength(JSON.stringify(result.painPlan), 'utf8') + 20; // 745: what was changed because of pain is never cut
  if (result?.previousPlanComparison) max += Buffer.byteLength(JSON.stringify(result.previousPlanComparison), 'utf8') + 30;
  if (result?.timeFit) max += Buffer.byteLength(JSON.stringify(result.timeFit), 'utf8') + 20;
  let out = result;
  const size = () => Buffer.byteLength(JSON.stringify(out), 'utf8');
  // 716: whole preview sessions are no longer dropped first (lost tables and their min); see the last resort below.
  const trims = [['librarySources', 8], ['issues', 20], ['librarySources', 4], ['issues', 8], ['autoFixes', 20], ['skeleton', 60]];
  for (const [key, keep] of trims) {
    if (size() <= max) break;
    const holder = key === 'skeleton' || key === 'librarySources' ? out.scienceSkeleton : out;
    const field = key === 'skeleton' ? 'skeleton' : key;
    if (holder && Array.isArray(holder[field]) && holder[field].length > keep) {
      const omitted = holder[field].length - keep;
      const copy = { ...holder, [field]: holder[field].slice(0, keep), [field + 'Omitted']: omitted };
      out = holder === out ? copy : { ...out, scienceSkeleton: copy };
    }
  }
  // 739: rotation details (737) before any table: the summary (planTypeSummary.rotation) names every swap block by block.
  if (size() > max && isObj(out.exerciseRotation)) { const { applied: _a, skipped: _s, ...rest } = out.exerciseRotation; out = { ...out, exerciseRotation: { ...rest, ...(Array.isArray(_a) ? { applied: _a.slice(0, 2), appliedCount: out.exerciseRotation.appliedCount ?? _a.length } : {}), detailsNote: 'Pełna lista zamian: verbose:true.' } }; }
  if (size() > max && isObj(out.planTypeSummary) && typeof out.planTypeSummary.rotation === 'string' && isObj(out.exerciseRotation) && typeof out.exerciseRotation.summary === 'string') out = { ...out, exerciseRotation: (({ summary: _x, ...rest }) => rest)(out.exerciseRotation) };
  // 745: the reasons of the isolation progress are shortened before the science skeleton, which the next call needs
  if (size() > max && Array.isArray(out.autoFixesNew)) out = { ...out, autoFixesNew: out.autoFixesNew.map(fix => fix.code === 'isolation_progress' && fix.held?.length > 1 ? { ...fix, held: [fix.held[0], `+${fix.held.length - 1} (verbose:true)`] } : fix) };
  if (size() > max && out.scienceSkeleton) out = { ...out, scienceSkeleton: { ...out.scienceSkeleton, skeleton: out.scienceSkeleton.skeleton?.map(({ category, status, targets }) => ({ category, status, targets })) } };
  // 706: hard cap — keep the essentials (status, issues, missing, research calls); the rest is available with verbose:true.
  if (size() > max && out.scienceSkeleton) out = { ...out, scienceSkeleton: { digest: out.scienceSkeleton.digest, missing: out.scienceSkeleton.missing, truncated: true, note: 'Pełny scienceSkeleton: verbose:true.' } };
  for (const [field, keep] of [['issuesUnchangedBrief', 15], ['issues', 12], ['autoFixes', 8], ['issueGroups', 8]]) {
    if (size() <= max) break;
    if (Array.isArray(out[field]) && out[field].length > keep) out = { ...out, [field]: out[field].slice(0, keep), [field + 'Omitted']: out[field].length - keep };
  }
  // 716: the preview tables are the product — before any table is shrunk, new autoFixes keep only the results of accepted proposals (prog:*, add_set:*; the
  // rest stays counted in autoFixCounts; full list: verbose:true), then 2 others are dropped too.
  // 718: proposals stay (id + proposal); their reasons go first (the proposal text names the problem).
  if (size() > max && isObj(out.needsAttention) && Array.isArray(out.needsAttention.suggestions)) out = { ...out, needsAttention: { ...out.needsAttention, suggestions: out.needsAttention.suggestions.map(({ reason: _r, ...row }) => row) } };
  // 739: a user-chosen "no rotation" note and the science-skip note go before autoFixes (both are repeated elsewhere).
  if (size() > max && out.techniqueProposal) out = { ...out, techniqueProposal: { id: out.techniqueProposal.id, options: out.techniqueProposal.options.map(row => row.id) } };
  if (size() > max && out.exerciseRotation?.kept === 'user') out = (({ exerciseRotation: _e, ...rest }) => rest)(out);
  if (size() > max && isObj(out.planTypeSummary) && /^ćwiczenia bez rotacji \(powód: /.test(out.planTypeSummary.rotation ?? '')) out = { ...out, planTypeSummary: (({ rotation: _r, ...rest }) => rest)(out.planTypeSummary) };
  // 740: the long legend goes before results are cut (the technique offer now always stays)
  if (size() > max && typeof out.previewTablesNote === 'string' && out.previewTablesNote.length > 200) out = { ...out, previewTablesNote: 'Wiersz: sekcja|ćwiczenie|serie×dawka|RIR %1RM|przerwa|tryb[|kg]; bez kg = Smart RM; ' + (/1s SS/.test(out.previewTablesNote) ? '1s SS = od razu dalej; ' : '') + 'dalsze bloki: zmienione wiersze vs (puste lub brakujące końcowe pole = jak w vs); min = czas wg Speediance. Pełne: fullTables:true.' };
  // 742: the balance question is optional (skills/coach/SKILL.md asks for it anyway): it goes before results are cut
  if (size() > max && isObj(out.planTypeSummary) && out.planTypeSummary.balance) out = { ...out, planTypeSummary: (({ balance: _b, ...rest }) => rest)(out.planTypeSummary) };
  // 745: isolation progress (or why there is none) stays as one short row; long instructions of optional questions are shortened before it
  if (size() > max && isObj(out.needsAttention)) out = { ...out, needsAttention: { ...out.needsAttention, ...(typeof out.needsAttention.instruction === 'string' ? { instruction: 'Nie blokuje. Pokaż propozycje razem z podglądem; tylko wybrane przez użytkownika: cycleDraftRef + acceptSuggestions:["<id>"].' } : {}), ...(typeof out.needsAttention.holidaysNote === 'string' ? { holidaysNote: 'Zapytaj: przesunąć czy pominąć (acceptSuggestions:["<key>"])? Nie blokuje.' } : {}) } };
  for (const keepOthers of [2, 0]) {
    if (size() <= max || !Array.isArray(out.autoFixesNew)) break;
    const kept = fix => typeof fix?.suggestion === 'string' || ['isolation_progress', 'machine_limit', 'progress_held_by_user'].includes(fix?.code); // results of accepted proposals (prog:*, add_set:*) always stay
    const prog = out.autoFixesNew.filter(kept).map(({ note, ...fix }) => fix.code === 'isolation_progress' || note === undefined ? fix : { ...fix, note }), others = out.autoFixesNew.filter(fix => !kept(fix));
    if (others.length <= keepOthers) continue;
    out = { ...out, autoFixesNew: [...prog, ...others.slice(0, keepOthers)], autoFixesNewOmitted: (out.autoFixesNewOmitted ?? 0) + others.length - keepOthers };
  }
  if (size() > max && Array.isArray(out.autoFixesNew)) out = { ...out, autoFixesNew: out.autoFixesNew.map(fix => fix.code === 'isolation_progress' ? { code: fix.code, exercises: fix.exercises, ...(fix.rows ? { rows: fix.rows.slice(0, 2) } : {}), ...(fix.held ? { held: fix.held.slice(0, 1) } : {}) } : fix) };
  // 707: last resort — shrink secondary blocks and say where the full data is (never drops status/issues/refs).
  // 716: warnings stay objects (code, muscle, blocks) — only the fix texts go.
  // 745: the long fix texts first, the claimed progression only when that is not enough
  if (size() > max && Array.isArray(out.coachingQuality?.warnings)) out = { ...out, coachingQuality: { ...out.coachingQuality, warnings: out.coachingQuality.warnings.map(row => isObj(row) ? (({ fix: _f, ...rest }) => rest)(row) : row) } };
  if (size() > max && out.coachingQuality) out = { ...out, coachingQuality: { gross: out.coachingQuality.gross, warnings: (out.coachingQuality.warnings ?? []).map(row => typeof row === 'string' ? row : Object.fromEntries(Object.entries({ code: row.code, muscle: row.muscle, blocks: row.blocks }).filter(([, v]) => v !== undefined))) } };
  if (size() > max && Array.isArray(out.issueGroups)) { const { issueGroups: _g, ...rest } = out; out = rest; }
  if (size() > max && isObj(out.previewResult)) out = { ...out, previewResult: Object.fromEntries(Object.entries(out.previewResult).filter(([key]) => /preference|status|guard/i.test(key))) };
  // 739: before the tables shrink — rotation details to a count (planTypeSummary.rotation keeps the swaps) and shorter notes.
  if (size() > max && isObj(out.exerciseRotation)) { const { applied: _a, skipped: _s, summary: _m, ...rest } = out.exerciseRotation; out = { ...out, exerciseRotation: { ...rest, ...(Array.isArray(_a) ? { applied: _a.slice(0, 1), appliedCount: out.exerciseRotation.appliedCount ?? _a.length } : {}), detailsNote: 'verbose:true' } }; }
  if (size() > max && isObj(out.needsAttention) && typeof out.needsAttention.timedDosesNote === 'string') out = { ...out, needsAttention: (({ timedDosesNote: _t, ...rest }) => rest)(out.needsAttention) };
  if (size() > max && Array.isArray(out.previewTables)) out = { ...out, previewTables: out.previewTables.map(row => row.rows ? { sessionId: row.sessionId, min: row.min, rows: row.rows } : { sessionId: row.sessionId, min: row.min, vs: row.vs, changedCount: row.changed?.length ?? 0 }) };
  if (size() > max) out = { ...out, truncated: true, fullResult: 'verbose:true' };
  return out;
}

// 706: ready gm_coach_search_training_research calls for applied categories not yet confirmed in a fresh batch. Library
// sources are usable only when the PMID comes back in such a batch for that category (the gate is unchanged).
const CATEGORY_CONTEXT = { warmup: 'warm-up', warmup_element: 'warm-up', post_workout_stretching: 'stretching', post_workout_stretching_item: 'stretching', stretching_mobility: 'stretching', timed_exercise: 'isometric', recovery_context: 'recovery', recovery_deload: 'deload', nutrition_context: 'protein', resistance_modes: 'eccentric', set_resistance_mode: 'eccentric', intensity_techniques: 'drop' };
export function researchCallsFor(categories, goal = '') {
  const goalWord = /sił|strength/i.test(goal) ? 'strength' : /wytrzym|endurance/i.test(goal) ? 'endurance' : 'hypertrophy';
  const list = [...new Set(categories)].filter(category => TRAINING_EVIDENCE_CATEGORIES.includes(category)).sort();
  const calls = [];
  for (let i = 0; i < list.length; i += 16) calls.push({ tool: 'gm_coach_search_training_research', arguments: { queries: list.slice(i, i + 16).map(category => ({ category, query: CATEGORY_CONTEXT[category] ?? goalWord })), maxResultsPerQuery: 3, output_view: 'compact' } });
  return calls;
}

/**
 * 710: the sharedEvidence format up front (live 1.0.709: two rounds of 60 field errors). With fresh research batches the
 * sources are pre-filled (researchSourceId, researchBatchIds only of batches where the PMID came back under a covered
 * category, title/publicationDate/url exactly from the batch, coveredCategories) — the model adds only its assessment.
 */
export const SOURCE_FORMAT = 'sharedEvidence[]: {id:"e1…e12", researchSourceId:"pubmed:<PMID>" (= sources[].id batcha), researchBatchIds:[batchId, w którym PMID wrócił pod KAŻDĄ z coveredCategories], title, publicationDate (= year), url — dokładnie z batcha, coveredCategories:[= matchedCategories tego PMID], supports ≤240, finding ≤1000, population ≤500, limitations ≤800 zn.}. Poprawka po id scala pola.';
export function sourceTemplateFor(categories, batches = []) {
  const wanted = new Set(categories);
  const byPmid = new Map();
  for (const batch of Array.isArray(batches) ? batches : []) for (const source of Array.isArray(batch?.sources) ? batch.sources : []) {
    const cats = (Array.isArray(source?.matchedCategories) ? source.matchedCategories : []).filter(category => wanted.has(category));
    if (!cats.length || !/^\d{1,12}$/.test(String(source.pmid ?? ''))) continue;
    const row = byPmid.get(source.pmid) ?? { researchSourceId: 'pubmed:' + source.pmid, researchBatchIds: [], title: source.title, publicationDate: String(source.year ?? source.publicationDate ?? ''), url: source.url, coveredCategories: [] };
    if (!row.researchBatchIds.includes(batch.batchId)) row.researchBatchIds.push(batch.batchId);
    for (const category of cats) if (!row.coveredCategories.includes(category)) row.coveredCategories.push(category);
    byPmid.set(source.pmid, row);
  }
  // Greedy cover of the wanted categories, at most 12 sources.
  const prefill = [], left = new Set(wanted), pool = [...byPmid.values()].filter(row => row.researchBatchIds.length <= 8 && typeof row.title === 'string' && typeof row.url === 'string');
  while (prefill.length < 12 && left.size) {
    pool.sort((a, b) => b.coveredCategories.filter(c => left.has(c)).length - a.coveredCategories.filter(c => left.has(c)).length);
    const next = pool.shift();
    if (!next || !next.coveredCategories.some(c => left.has(c))) break;
    for (const category of next.coveredCategories) left.delete(category);
    prefill.push({ id: 'e' + (prefill.length + 1), ...next, coveredCategories: next.coveredCategories.sort() });
  }
  return { sourceFormat: SOURCE_FORMAT, ...(prefill.length ? { sourcePrefill: prefill, sourcePrefillNote: 'Gotowe z batchy wyszukiwania: dopisz supports, finding, population, limitations (po przeczytaniu abstraktu) i usuń kategorie, których źródło nie wspiera.' + (left.size ? ' Bez źródła: ' + [...left].join(', ') + '.' : '') } : {}) };
}

/**
 * Compact preview projection: one row per exercise with set summary (the full preview stays server-side). 707: without
 * verbose, the first session of each template is listed in full and later blocks only with rows that changed against the
 * previous block of the same template (full tables: verbose:true or speediance_read_training_cycle_pages).
 */
// 713 (live 1.0.712: the 90-min limit could not be checked from the tables): every session carries min = the time_budget
// estimate, rows show kg where known (Customize weight; otherwise "poprz." = kg of that exercise in the previous plan).
/** 714: duration ladder from the stored profile text, e.g. "30→40→45 s" or "30->40->45 s" (2–6 rungs, 5–600 s, not falling). */
/**
 * 715: personal step of timed work per working block, from the goal (profile primaryGoal + cycle goal) and the level:
 * endurance/core-endurance goal 10 s (core isometric) / 5 s (dynamic timed work, e.g. split squat on time), strength or
 * hypertrophy 5 s, a beginner at most 5 s. Returned with its source for the timed dose summary.
 */
export function timedStepFrom(profileData, goal = '') {
  const textOf = value => typeof value === 'string' ? value : '';
  const goalText = [textOf(profileData?.primaryGoal), textOf(goal)].join(' ');
  const level = textOf(profileData?.experienceLevel);
  const enduranceGoal = /wytrzyma|endurance|kondycj|stamina/iu.test(goalText);
  const coreEndurance = /wytrzyma|endurance/iu.test(textOf(profileData?.exercisePreferences));
  const endurance = enduranceGoal || coreEndurance;
  const beginner = /początkuj|beginner|novice|nowicjusz/iu.test(level);
  let core = endurance && !beginner ? 10 : 5, dynamic = 5;
  // A duration ladder in the profile is the person's own pace: its last rise is the step where it applies.
  const ladder = timedLadderFrom(profileData);
  if (ladder) { const rise = Math.max(5, ladder.at(-1) - ladder.at(-2)); if (ladder.core) core = rise; else { core = rise; dynamic = rise; } }
  return { core, dynamic, ...(ladder ? { ladderStep: true } : {}), source: `cel: ${enduranceGoal ? 'wytrzymałość' : /si[łl]a|strength/iu.test(goalText) ? 'siła' : 'hipertrofia'}${coreEndurance && !enduranceGoal ? ' (core: wytrzymałość wg preferencji)' : ''}${level ? ', poziom: ' + level : ''}` };
}
function timedStepOf(timedStep, exercise) {
  if (!isObj(timedStep)) return 5;
  return movementPattern(exercise.title).muscle === 'core' ? timedStep.core : timedStep.dynamic;
}
/**
 * 715: per timed main exercise of each template the seconds per block and in the deload with the source of the decision
 * (previous plan/template, profile ladder, personal step, deload rule) — shown in the build result (timedDoses).
 */
export function timedDoseSummary(args, { ladder = null, timedStep = null, deloadWeek = null } = {}) {
  const expanded = expandCycleTemplatesCollect(args);
  if (expanded.issues?.length || !Array.isArray(args?.blocks)) return [];
  const plans = new Map((expanded.args?.sessions ?? []).map(session => [session.sessionId, session.plan]));
  const blocks = args.blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.length).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
  const out = [];
  for (const template of args.sessionTemplates ?? []) for (const exercise of template.plan?.exercises ?? []) {
    if (exercise.section !== 'main' || exercise.sets?.[0]?.unit !== 'sec') continue;
    const parts = [];
    for (const block of blocks) {
      const plan = plans.get(template.templateId + '.' + block.blockId);
      const row = plan?.exercises.find(e => e.entryId === exercise.entryId);
      if (!row) continue;
      parts.push({ deload: block.weeks.includes(deloadWeek), sets: row.sets.length, sec: Math.min(...row.sets.map(set => set.durationSeconds)) });
    }
    const core = movementPattern(exercise.title).muscle === 'core';
    const onLadder = Array.isArray(ladder) && (!ladder.core || core);
    const work = parts.filter(part => !part.deload), del = parts.find(part => part.deload);
    // 727 (live 1.0.726: "DB1 Bodyweight Plank: × s"): a template with no session in any block has no seconds to show.
    if (!work.length && !del) continue;
    out.push(`${template.templateId} ${exercise.title}: ${[...new Set(work.map(part => part.sets))].join('/')}×${work.map(part => part.sec).join('/')} s${del ? `, deload ${del.sets}×${del.sec} s` : ''} (${core ? 'core' : 'dyn.'} +${timedStepOf(timedStep, exercise)}${onLadder ? ', profil ' + ladder.join('→') : ''})`);
  }
  return out;
}
export function timedLadderFrom(profileData) {
  const texts = [];
  const walk = (value, depth = 0) => { if (depth > 4 || texts.length > 200) return; if (typeof value === 'string') texts.push(value); else if (Array.isArray(value)) value.forEach(item => walk(item, depth + 1)); else if (isObj(value)) Object.entries(value).forEach(([key, item]) => { if (key !== 'strengthAnchors') walk(item, depth + 1); }); };
  walk(profileData);
  for (const text of texts) {
    const match = /(\d{1,3})(?:\s*s)?(?:\s*(?:→|->)\s*\d{1,3}(?:\s*s)?){1,5}(?=\s*(?:s\b|sek|sec))/u.exec(text) ?? /(\d{1,3})\s*s(?:\s*(?:→|->)\s*\d{1,3}\s*s){1,5}/u.exec(text);
    if (!match) continue;
    const rungs = match[0].split(/→|->/u).map(part => parseInt(part, 10));
    if (rungs.length >= 2 && rungs.every(value => value >= 5 && value <= 600) && rungs.every((value, i) => i === 0 || value >= rungs[i - 1])) {
      // A ladder written about core work (brzuch, plank, skośne…) applies to core exercises only.
      if (/brzuch|core|plank|desk|skośn|abs\b/iu.test(text)) rungs.core = true;
      return rungs;
    }
  }
  return null;
}
/** 714: 1RM per exercise group from stored strength anchors (kg only). */
export function oneRepMaxesFrom(profileData) {
  const map = new Map();
  for (const anchor of Array.isArray(profileData?.strengthAnchors) ? profileData.strengthAnchors : []) {
    if (!isObj(anchor) || !Number.isSafeInteger(anchor.groupId) || !(anchor.oneRepMax > 0) || (anchor.unit ?? 'kg') !== 'kg') continue;
    if (!(map.get(anchor.groupId) >= anchor.oneRepMax)) map.set(anchor.groupId, anchor.oneRepMax);
  }
  return map;
}
/** 717: full tables ≤12 KB — a warm-up/stretching row equal to the same row of the template's previous session is "=" (lossless). */
// 735 (live 1.0.734: the user never saw the plan before the write): before any consent question the whole plan goes into the chat.
/** 742: a plan that differs from a finished cycle with the same tag is a new cycle: it gets the next free tag (names only; the training is unchanged). */
export function retagChangedCycle(args, completed, digest) {
  const base = cycleTagOfArgs(args);
  if (!base || !Array.isArray(completed) || !completed.some(row => row?.cycleTag === base)) return null;
  let tag = base;
  for (let n = 1; n <= 200; n++) { const same = completed.filter(row => row.cycleTag === tag); if (!same.length || same.some(row => row.planDigest === digest)) break; tag = cycleTag(base + ':' + n); }
  if (tag === base) return null;
  const rename = holder => isObj(holder?.plan) && typeof holder.plan.name === 'string' ? { ...holder, plan: { ...holder.plan, name: holder.plan.name.replace(' ' + base + ' · ', ' ' + tag + ' · ') } } : holder;
  return { args: { ...args, ...(Array.isArray(args.sessionTemplates) ? { sessionTemplates: args.sessionTemplates.map(rename) } : {}) }, from: base, tag };
}
const hasSupersets = args => (args?.sessionTemplates ?? []).some(t => t?.plan?.supersetBlocks?.length);
const REST_LEGEND = 'Superseria: „1s SS” = od razu następne ćwiczenie, „60s po rundzie” = przerwa po rundzie (tak się zapisze).';
export const FULL_PLAN_BEFORE_CONSENT = 'Przed zgodą wklej PEŁNY plan w tabelach Markdown: każda sesja i blok, serie wstępne, rozgrzewka, ćwiczenia, rozciąganie (fullTables:true).';
export function fullTablesOf(sessions) {
  const last = new Map();
  return sessions.map(session => {
    const template = session.sessionId.slice(0, session.sessionId.lastIndexOf('.'));
    const previous = last.get(template);
    last.set(template, session);
    return previous ? { ...session, rows: session.rows.map((row, i) => /^[ws]\|/.test(row) && previous.rows[i] === row ? '=' : row) } : session;
  });
}
/** 742: entryId → "1s SS" (go straight to the next exercise) or "60s po rundzie". */
export function supersetRestLabels(plan) {
  const out = new Map();
  for (const block of Array.isArray(plan?.supersetBlocks) ? plan.supersetBlocks : []) { const { transition, recovery } = supersetRests(block, plan.exercises ?? []), members = block?.members ?? []; if (members.length > 1) members.forEach((member, i) => out.set(member.exerciseId, i === members.length - 1 ? recovery + 's po rundzie' : transition + 's SS')); }
  return out;
}
/** 733: warm-up positions that are ramp-up sets of a main exercise (same catalog variant, loaded rep sets). */
export function rampPositions(plan) {
  const list = plan?.exercises ?? [], main = new Set(list.filter(e => (e.section ?? 'main') === 'main').map(e => e.actionLibraryId));
  const refs = new Set((plan?.warmup?.items ?? []).filter(item => item?.kind === 'ramp_up_set').map(item => item.executionRef));
  return new Set(list.filter(e => e.section === 'warmup' && (refs.has(e.entryId) || (main.has(e.actionLibraryId) && e.loadType !== 'bodyweight' && e.sets?.[0]?.unit === 'reps'))));
}
export function compactPreviewTables(previewArgs, { verbose = false, previousMain = [], oneRepMaxes = new Map(), estimated = new Map() } = {}) {
  const expanded = expandCycleTemplatesCollect(previewArgs);
  // 715 (live 1.0.714: "Smart RM" in every work row although the previous plan had kg): previous rows per template+exercise
  // with reps, %1RM and kg. Same reps (and %1RM) → "poprz. X kg"; a Smart RM row with %1RM and kg gives a 1RM estimate
  // (kg ÷ %1RM) for the new %1RM ("~X kg szac. poprz."); else 1RM from the profile ("~X kg szac. 1RM"); ramp-up rows (lighter
  // kg, no %1RM) are never the source of a work row.
  const previousRows = new Map();
  for (const baseline of Array.isArray(previousMain) ? previousMain : []) for (const row of Array.isArray(baseline?.main) ? baseline.main : []) {
    const kg = parseFloat(row?.load);
    if (!Number.isFinite(kg) || !/kg/.test(row.load)) continue;
    const key = baseline.templateId + ':' + row.actionLibraryId;
    previousRows.set(key, [...(previousRows.get(key) ?? []), { reps: row.reps, percent1RM: row.percent1RM, kg }]);
    // 718: kg of the same exercise in another template (an exercise added by add_ex/move_ex) when this template has none.
    previousRows.set('*:' + row.actionLibraryId, [...(previousRows.get('*:' + row.actionLibraryId) ?? []), { reps: row.reps, percent1RM: row.percent1RM, kg }]);
  }
  const step = kg => kg <= 10 ? 0.5 : 1;
  const roundKg = kg => Math.round(kg / step(kg)) * step(kg);
  // 714 (live 1.0.713: no kg in any table, also fullTables): explicit kg; else kg of the previous plan (poprz.); else for Smart RM
  // an estimate 1RM × %1RM when the profile knows the 1RM ("~X kg szac."), otherwise "Smart RM" (the machine sets the load).
  const kgOf = (templateId, exercise, set) => {
    if (Number.isFinite(set?.weight)) return `|${set.weight}${set.weightUnit ?? 'kg'}${estimated.has(templateId + '|' + exercise.entryId) ? ' Customize, szacunek' : ''}`;
    if (set?.unit !== 'reps') return '';
    const percent = percentOf(exercise, set);
    const expected = estimated.get(templateId + '|' + exercise.entryId);
    if (expected > 0 && Number.isFinite(percent)) return `|~${floorKg(expected * percent / 100)}kg szacunek`;
    const rows = previousRows.get(templateId + ':' + exercise.actionLibraryId) ?? previousRows.get('*:' + exercise.actionLibraryId) ?? [];
    const smart = exercise.loadType === 'smart-rm';
    const same = rows.filter(row => row.reps === set.reps && (smart ? row.percent1RM === percent : !Number.isFinite(row.percent1RM)));
    if (same.length) return `|=${Math.max(...same.map(row => row.kg))}kg`;
    if (!smart) { const manual = rows.filter(row => !Number.isFinite(row.percent1RM)).sort((a, b) => b.kg - a.kg)[0]; return manual && exercise.loadType === 'customize-manual' ? `|=${manual.kg}kg` : ''; }
    const anchor = rows.filter(row => Number.isFinite(row.percent1RM) && row.percent1RM > 0).sort((a, b) => b.kg - a.kg)[0];
    if (anchor && Number.isFinite(percent)) return `|~${roundKg(anchor.kg * 100 / anchor.percent1RM * percent / 100)}kg`;
    // previous kg without a %1RM (Customize / unknown dose): the heaviest one, as before 715
    if (rows.length) return `|=${Math.max(...rows.map(row => row.kg))}kg`;
    const oneRepMax = typeof oneRepMaxes === 'function' ? oneRepMaxes(exercise) : oneRepMaxes instanceof Map ? oneRepMaxes.get(exercise.id) : undefined;
    // 716: outside verbose a row without a kg column means Smart RM (said once in previewTablesNote) — ~9 B per row.
    return Number.isFinite(oneRepMax) && Number.isFinite(percent) ? `|~${roundKg(oneRepMax * percent / 100)}kg 1RM` : verbose ? '|Smart RM' : '';
  };
  // 712: Smart RM rows show the %1RM also when it is automatic (reps + RIR in the preset), e.g. "75%1RM".
  const goal = previewArgs?.intakeAnswers?.primaryGoal ?? '';
  const percentOf = (exercise, set) => Number.isFinite(set?.percent1RM) ? set.percent1RM : exercise.loadType === 'smart-rm' && set?.unit === 'reps' ? effectivePercent1RM(set, exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle')?.percent1RM : undefined;
  // 733: a loaded warm-up position of a main exercise (ramp) is shown as "Serie wstępne: <ćwiczenie>" (also separate in Smart RM).
  let rampIds = new Set();
  // 742: rests of superset members as they are written (short transition, then the rest after the round)
  let restIn = new Map();
  const restOf = (exercise, set) => { const own = restIn.get(exercise.entryId); return own ? own + '' : seriesLabel((exercise.sets?.length ? exercise.sets : [set]).map(row => row.restSeconds ?? '-')) + 's'; };
  // 744: different rests and modes inside one exercise are visible (60/60/60/0/60s, m1/1/1/1/3)
  const modeOf = exercise => 'm' + seriesLabel((exercise.sets?.length ? exercise.sets : [{}]).map(set => set.mode ?? 1));
  const label = exercise => rampIds.has(exercise) ? 'Serie wstępne: ' + exercise.title : exercise.title;
  const rowOf = (exercise, templateId) => {
    const first = exercise.sets?.[0] ?? {};
    const percent = percentOf(exercise, first);
    const dose = first.unit === 'sec' ? `${first.durationSeconds}s` : `${first.reps}`;
    // 717: graded ramp-up rows show every step (reps and kg), e.g. 3×8/5/3|…|26/40/53kg.
    const steps = exercise.section === 'warmup' && first.unit === 'reps' && (exercise.sets ?? []).some(set => set.weight !== first.weight) && exercise.sets.every(set => Number.isFinite(set.weight));
    if (steps) return `w|${label(exercise)}|${exercise.sets.length}×${exercise.sets.map(set => set.reps).join('/')}|RIR ${first.rirTarget ?? '-'}|${restOf(exercise, first)}|${modeOf(exercise)}|${exercise.sets.map(set => set.weight).join('/')}${first.weightUnit ?? 'kg'}`;
    const mixed = (exercise.sets ?? []).some(set => JSON.stringify([set.reps, set.durationSeconds, set.rirTarget, set.percent1RM]) !== JSON.stringify([first.reps, first.durationSeconds, first.rirTarget, first.percent1RM]));
    return `${exercise.section?.[0] ?? 'm'}|${label(exercise)}|${exercise.sets?.length ?? 0}×${dose}${mixed ? '*' : ''}|RIR ${first.rirTarget ?? '-'}${Number.isFinite(percent) ? ' ' + percent + '%1RM' : ''}|${restOf(exercise, first)}|${modeOf(exercise)}${exercise.sets?.some(set => set.dropSet) ? '|drop' : ''}${kgOf(templateId, exercise, first)}`;
  };
  const sessions = (expanded.args?.sessions ?? []).map(session => { const templateId = session.sessionId.slice(0, session.sessionId.lastIndexOf('.')); return { sessionId: session.sessionId, min: Math.ceil(sessionWorkSeconds(session.plan) / 60), rows: (rampIds = rampPositions(session.plan), restIn = supersetRestLabels(session.plan), (session.plan.exercises ?? []).map(exercise => rowOf(exercise, templateId))) }; });
  if (verbose) return sessions;
  const last = new Map(), bases = new Set(baseTemplatesOf(previewArgs?.sessionTemplates ?? []).map(t => t.templateId));
  return sessions.map(session => {
    // 740: a rotated copy (GA-r2) is compared with the previous session of its base template
    const own = session.sessionId.slice(0, session.sessionId.lastIndexOf('.')), stem = own.replace(/-r\d+(?:-\d+)?$/, ''), template = bases.has(stem) ? stem : own;
    const previous = last.get(template);
    last.set(template, session);
    if (!previous || session.rows.length !== previous.rows.length) return session;
    // 716: a changed row of the same exercise keeps only the columns that differ (empty column = as in vs) — lossless.
    const changed = session.rows.map((row, i) => [row, previous.rows[i]]).filter(([row, was]) => row !== was).map(([row, was]) => { const a = row.split('|'), b = typeof was === 'string' ? was.split('|') : []; return a.length === b.length && a[1] === b[1] ? a.map((value, i) => i < 2 || value !== b[i] ? value : '').join('|').replace(/\|+$/, '') : row; });
    return { sessionId: session.sessionId, min: session.min, vs: previous.sessionId, changed, ...(session.rows.length !== previous.rows.length ? { rowCount: session.rows.length } : {}) };
  });
}

/**
 * 708: templates without warm-up/stretching (and without an omission reason) get them from the server: first from the
 * previous plan of that template (leading/trailing catalog "recovery" exercises of the saved program with the largest
 * overlap of main exercises), otherwise catalog defaults. Added to the stored draft input (reported once as autoFix).
 */
const WARMUP_TITLE = /dynamic|warm|circle|rotation|mobility|swing|march|jack|activation/i;
const STRETCH_TITLE = /stretch/i;
const DELOAD_NAME = /deload|odci[aą][zż]|roztrenow|regenerac/i;
const isRecoveryRow = row => row?.status === 'resolved' && String(row.kind ?? '').toLowerCase() === 'recovery';
function previousSectionItems(program, resolve) {
  const rows = (Array.isArray(program?.exercises) ? program.exercises : []).map(e => ({ e, row: Number.isSafeInteger(e?.actionLibraryId) ? resolve(e.actionLibraryId) : null }));
  let head = 0; while (head < rows.length && isRecoveryRow(rows[head].row)) head++;
  let tail = rows.length; while (tail > head && isRecoveryRow(rows[tail - 1].row)) tail--;
  const toItem = ({ e }, section) => {
    const sets = Array.isArray(e.sets) ? e.sets : [];
    const sided = sets.some(set => set?.side === 1 || set?.side === 2);
    const used = sided ? sets.filter(set => set?.side !== 2) : sets;
    const first = used[0];
    const amount = Number(first?.rawWorkValue);
    if (!first || !Number.isSafeInteger(amount) || amount < 1) return null;
    const timedUnit = /sec|time|second|dur/i.test(String(first.unit ?? ''));
    if (!timedUnit && !/rep/i.test(String(first.unit ?? ''))) return null; // unknown unit: never guessed
    const rest = Number.isSafeInteger(first.restSeconds) && first.restSeconds >= 0 && first.restSeconds <= 600 ? first.restSeconds : 10;
    return { exercise: e.actionLibraryId, section, sets: used.length, ...(timedUnit ? { durationSec: amount } : { reps: amount }), restSec: rest, mode: 1, ...(sided ? { unilateral: 'paired-symmetric' } : {}) };
  };
  // 709: work volume of the main part (sets × amount) and section dose — a deload template of the same exercises has less.
  const volume = list => list.reduce((sum, { e }) => sum + (Array.isArray(e.sets) ? e.sets.reduce((acc, set) => acc + (Number.isFinite(Number(set?.rawWorkValue)) ? Number(set.rawWorkValue) : 0), 0) : 0), 0);
  const setCount = list => list.reduce((sum, { e }) => sum + (Array.isArray(e.sets) ? e.sets.length : 0), 0);
  // 711: main doses of the previous working program (sets, reps, %1RM from the saved display) — continuation reasons/progression.
  const mainDoses = rows.slice(head, tail).map(({ e }) => {
    const sets = (Array.isArray(e.sets) ? e.sets : []).filter(set => set?.side !== 2);
    const first = sets[0];
    const percent = /(\d{1,3})% 1RM/.exec(String(first?.displayLoad ?? ''));
    // 715 (live 1.0.714: no kg in the tables): the Smart RM display is "Gain Muscle · 66% 1RM · 66 kg" — kg is its last part.
    const load = /(?:^|·)\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(kg|lb)\s*$/i.exec(String(first?.displayLoad ?? ''));
    // 720: rest, time and sides of the previous work row too — a dose the chat omits is inherited (not 90 s / rir_missing).
    const timedRow = /sec|time|second|dur/i.test(String(first?.unit ?? '')) && Number.isSafeInteger(Number(first?.rawWorkValue));
    return { actionLibraryId: e.actionLibraryId, sets: sets.length, ...(/rep/i.test(String(first?.unit ?? '')) && Number.isSafeInteger(Number(first?.rawWorkValue)) ? { reps: Number(first.rawWorkValue) } : {}),
      ...(timedRow ? { durationSec: Number(first.rawWorkValue) } : {}), ...(Number.isSafeInteger(first?.restSeconds) && first.restSeconds >= 0 && first.restSeconds <= 600 ? { restSec: first.restSeconds } : {}), ...((e.sets ?? []).some(set => set?.side === 1 || set?.side === 2) ? { unilateral: 'paired-symmetric' } : {}), ...(percent ? { percent1RM: Number(percent[1]) } : {}), ...(load ? { load: load[1].replace(',', '.') + ' ' + load[2].toLowerCase() } : {}) };
  }).filter(row => Number.isSafeInteger(row.actionLibraryId));
  return { mainDoses, mainSets: setCount(rows.slice(head, tail)), mainVolume: volume(rows.slice(head, tail)), sectionVolume: volume([...rows.slice(0, head), ...rows.slice(tail)]), deloadName: DELOAD_NAME.test(String(program?.name ?? '')), main: new Set(rows.slice(head, tail).map(({ e }) => e.actionLibraryId)), warmup: rows.slice(0, head).map(r => toItem(r, 'warmup')).filter(Boolean), stretching: rows.slice(tail).map(r => toItem(r, 'stretching')).filter(Boolean) };
}
/** 719: goal class from free text (profile primaryGoal or build goal); null = unknown. */
export const GOAL_PRESETS = { strength: 'Siła', hypertrophy: 'Hipertrofia', endurance: 'Wytrzymałość siłowa', mixed: 'Siła i hipertrofia' };
const PLAN_TYPE_NAMES = { strength: 'siłowy', hypertrophy: 'hipertroficzny', endurance: 'wytrzymałościowy', mixed: 'mieszany' };
export function goalClass(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/wytrzyma|endurance|kondycj|stamina/iu.test(value)) return 'endurance';
  const strength = /sił|sil[aey]\b|strength|1rm|power/iu.test(value), hyper = /hipertrof|hypertroph|mas[ay] mięś|muscle|rozbud|sylwetk/iu.test(value);
  if (/mieszan|mixed|ogóln|general/iu.test(value) || (strength && hyper)) return 'mixed';
  return strength ? 'strength' : hyper ? 'hypertrophy' : null;
}
const median = values => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const range = values => values.length ? (Math.min(...values) === Math.max(...values) ? String(values[0]) : Math.min(...values) + '–' + Math.max(...values)) : null;

/**
 * 719 (audit point 12): what kind of plan this is, how it works and why — derived only from the compiled plan (main work
 * sets: reps/time, %1RM, RIR, sets per week, blocks, deload) and the given goal/profile/previous plan. No invented facts.
 */
// 736 (live 1.0.735: "sesje/tydz.: 6" and an old previous plan "ABC GM1 W5"): sessions per week come from the weekly
// template set of a working block (blocks[].templateIds), not from all session templates (deload/alternate variants);
// previous plans are named newest first (calendar rank 0 = newest), not in template order.
// ---------- 737: exercise rotation between working blocks ----------
// Live 1.0.736: a saved hypertrophy cycle had identical exercises in every block (only dose changed) although the
// organization declared rotation: the server copied the same templates to each block; exerciseRotation was only text.
// User rule (1.0.737): rotation is the default for EVERY exercise — main lifts, accessories, warm-up and stretching — while
// progress is kept. Each next working block gets its own template copy with a close variant:
//  740: what counts as a good replacement is in exercise-rotation.mjs (family, region, load kind, sides, category, equipment
//  of the plan, user exclusions). Variants of one catalog group are only other coach videos, never a rotation. Smart RM %1RM is
//  relative to the new exercise's own RM, so the dose and the block progression carry over; kg need both 1RM.
// Deload repeats the exercises of the preceding block. Opt-out: exerciseRotation {all|anchors|accessories|warmup|stretching:"kept", reason}.
export const ACCESSORY_PATTERNS = new Set(['biceps', 'triceps', 'forearm', 'lateral_delt', 'rear_delt', 'core', 'calves', 'chest_isolation', 'knee_extension', 'knee_flexion']);
export const ROTATED_PATTERNS = ACCESSORY_PATTERNS; // 737 compatibility name
const ROTATABLE_LOAD = new Set(['smart-rm', 'profile-auto', 'bodyweight', 'customize-manual']);
const TEMPLATE_ID = /^[A-Za-z0-9._-]{1,60}$/;
const ROTATION_PARTS = ['anchors', 'accessories', 'warmup', 'stretching'];
export function rotationPreference(input) {
  const own = isObj(input?.exerciseRotation) ? input.exerciseRotation : {};
  const accepted = Array.isArray(input?.acceptSuggestions) && input.acceptSuggestions.some(id => id === 'rotation:all' || id === 'rotation:accessories');
  const parts = Object.fromEntries(ROTATION_PARTS.map(part => [part, accepted || ((own[part] ?? own.all) !== 'kept')]));
  const rotate = ROTATION_PARTS.some(part => parts[part]);
  return { rotate, parts, kept: ROTATION_PARTS.filter(part => !parts[part]), reason: text(own.reason) ? own.reason : null };
}
const partOf = exercise => exercise.section === 'warmup' ? 'warmup' : exercise.section === 'stretching' ? 'stretching' : ACCESSORY_PATTERNS.has(movementPattern(exercise.title).pattern) ? 'accessories' : 'anchors';
const kgOf740 = set => set?.weight !== undefined || set?.weightKg !== undefined;
/**
 * 737/740: rotated copy of the compiled plan. The rules of a replacement live in exercise-rotation.mjs; here: which positions
 * rotate, one choice per block (zero repeats in a session), ramp-up rows and kg follow the new 1RM, side fields follow the
 * new exercise. `reverted` (Map "template|entryId" → reason) = positions the preview refused: they keep their exercise.
 */
export function applyAccessoryRotation(args, { resolveExercise = null, preference = rotationPreference({}), exclusions = [], oneRepMaxOf: oneRm = () => null, preferredIds = null, reverted = new Map(), banned = null, goal = '', pins = null, customizeLoads = false, avoidKeys = null, extraAccessories = [] } = {}) {
  const parts = preference.parts ?? Object.fromEntries(ROTATION_PARTS.map(part => [part, preference.rotate !== false]));
  const report = { applied: [], skipped: [], blocks: [], loads: [], pins: [] };
  if (!isObj(args) || !Array.isArray(args.sessionTemplates) || !Array.isArray(args.blocks) || !ROTATION_PARTS.some(part => parts[part])) return { args, report: { ...report, disabled: true } };
  const catalog = typeof resolveExercise?.rows === 'function' ? resolveExercise.rows() : [];
  if (!catalog.length) return { args, report: { ...report, unavailable: 'catalog' } };
  const byVariant = new Map(catalog.map(row => [row.actionLibraryId, row]));
  const deloadWeek = args.deload?.week ?? args.organization?.deloadPolicy?.week;
  const allIds = args.sessionTemplates.map(t => t.templateId);
  const sorted = args.blocks.map((block, index) => ({ block, index, start: Math.min(...(Array.isArray(block?.weeks) && block.weeks.length ? block.weeks : [99])) })).sort((x, y) => x.start - y.start);
  const isDeload = block => Array.isArray(block?.weeks) && block.weeks.length > 0 && block.weeks.every(week => week === deloadWeek);
  const working = sorted.filter(row => !isDeload(row.block));
  if (working.length < 2) return { args, report: { ...report, unavailable: 'single_working_block' } };
  const out = JSON.parse(JSON.stringify(args));
  const locked = new Set();
  for (const block of out.blocks) for (const change of block.changes ?? []) if (isObj(change) && change.weight !== undefined) locked.add((change.templateId ?? '*') + '|' + change.exercise);
  const inSuperset = (template, entryId) => (template.plan.supersetBlocks ?? []).some(group => (group?.members ?? []).some(member => member?.exerciseId === entryId));
  // equipment of the whole plan: the user has it and the preview already checked it
  const planAccessories = new Set([...extraAccessories, ...args.sessionTemplates.flatMap(t => (t.plan?.exercises ?? []).flatMap(e => byVariant.get(e.actionLibraryId)?.requiredAccessoryIds ?? []))]);
  const candidateRows = new Map(ROTATION_PARTS.map(part => [part, null]));
  const sectionOf = exercise => exercise.section === 'warmup' || exercise.section === 'stretching' ? exercise.section : 'main';
  const candidatesFor = section => {
    if (!candidateRows.get(section)) candidateRows.set(section, catalog.filter(row => !isReadGatedRow(row) && Array.isArray(row.requiredAccessoryIds)).map(row => ({ row, traits: exerciseTraits(row, section) })).filter(item => item.traits.family));
    return candidateRows.get(section);
  };
  const rmOf = row => { const hit = oneRm({ id: row.id, actionLibraryId: row.actionLibraryId, title: row.title, groupTitle: row.groupTitle }); return hit?.value > 0 ? hit : null; };
  const rampRowsOf = (template, exercise) => template.plan.exercises.filter(other => other.entryId !== exercise.entryId && other.section === 'warmup' && other.actionLibraryId === exercise.actionLibraryId);
  /** null = moves with its lift; {skip} = stays; otherwise {ramps: [...]} */
  const rotatable = (template, exercise) => {
    const part = partOf(exercise);
    if (sectionOf(exercise) !== 'main' && template.plan.exercises.some(other => other.entryId !== exercise.entryId && other.section === 'main' && other.actionLibraryId === exercise.actionLibraryId)) return null;
    if (!parts[part]) return { skip: 'preferencja: bez rotacji (' + part + ')' };
    const back = reverted.get(template.templateId + '|' + exercise.entryId);
    if (back) return { skip: 'podgląd odrzucił zamiennik: ' + back, rejected: true };
    if (exercise.unilateralPrescription === 'explicit-sides') return { skip: 'serie rozpisane osobno na strony' };
    if (sectionOf(exercise) !== 'main') return (exercise.sets ?? []).some(kgOf740) ? { skip: 'pozycja z kg' } : { ramps: [] };
    if (!ROTATABLE_LOAD.has(exercise.loadType)) return { skip: 'nieznany typ obciążenia' };
    if (template.plan.exercises.some(other => other.entryId !== exercise.entryId && other.section === 'main' && other.actionLibraryId === exercise.actionLibraryId)) return { skip: 'to samo ćwiczenie kilka razy w sesji' };
    const kg = (exercise.sets ?? []).some(kgOf740);
    if (kg && (locked.has('*|' + exercise.entryId) || locked.has(template.templateId + '|' + exercise.entryId))) return { skip: 'progresja bloku w kg' };
    if (kg && !(exercise.sets.every(set => (set.weightUnit ?? 'kg') === 'kg' && Number.isFinite(set.weight)) && rmOf(byVariant.get(exercise.actionLibraryId) ?? exercise))) return { skip: 'dawka w kg, a 1RM tego ćwiczenia nieznane (nie ma z czego przeliczyć nowego ciężaru)' };
    return { ramps: rampRowsOf(template, exercise), kg, superset: !!exercise.superset || inSuperset(template, exercise.entryId) };
  };
  const roundKg = kg => { const step = kg <= 10 ? 0.5 : 1; return Math.floor(kg / step + 1e-9) * step; };
  /** ramp-up rows of the new lift: from its own 1RM (table 731); without it 85% of the old ramp (same implement only), marked as an estimate */
  const moveRamps = (copy, ramps, exercise, sameImplement, rm) => {
    if (!ramps.length) return null;
    if (!rm && !sameImplement) {
      // another implement and no 1RM: the old kg say nothing about the new exercise → no kg ramp (never the only warm-up: checked before)
      const drop = new Set(ramps.map(ramp => ramp.entryId));
      copy.plan.exercises = copy.plan.exercises.filter(e => !drop.has(e.entryId));
      if (Array.isArray(copy.plan.warmup?.items)) copy.plan.warmup.items = copy.plan.warmup.items.filter(item => !drop.has(item?.executionRef));
      return 'bez serii wstępnych w kg: 1RM nowego ćwiczenia nieznane (podaj oneRepMaxes albo odczytaj statystyki)';
    }
    const first = exercise.sets.find(set => set.dropSet !== true) ?? exercise.sets[0];
    const percent = Number.isFinite(first?.percent1RM) ? first.percent1RM : exercise.loadType === 'smart-rm' ? effectivePercent1RM(first, exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle')?.percent1RM ?? null : null;
    const workKg = Number.isFinite(first?.weight) ? first.weight : rm && Number.isFinite(percent) ? rm.value * percent / 100 : null;
    const kind = rampKind(goal);
    const steps = workKg > 0 ? rampSteps(workKg, kind === 'none' ? 'hypertrophy' : kind, percent) : null;
    for (const source of ramps) {
      const ramp = copy.plan.exercises.find(e => e.entryId === source.entryId); if (!ramp) continue;
      if (ramps.length === 1 && steps?.length) ramp.sets = steps.map(step => ({ ...source.sets[0], reps: step.reps, weight: step.weight, weightUnit: 'kg' }));
      else ramp.sets = source.sets.map(set => Number.isFinite(set.weight) ? { ...set, weight: roundKg(set.weight * 0.85) } : set);
      const item = (copy.plan.warmup?.items ?? []).find(row => isObj(row) && row.executionRef === ramp.entryId);
      if (item && typeof item.dosage === 'string') item.dosage = `${ramp.sets.map(set => set.reps).join('/')} powt. × ${ramp.sets.map(set => set.weight).join('/')} kg`;
    }
    return ramps.length === 1 && steps?.length ? 'serie wstępne z 1RM nowego ćwiczenia' + (rm?.estimate ? ' (szacunek)' : '') : 'serie wstępne: szacunek (85% rampy poprzedniego ćwiczenia, bo 1RM nowego nieznane)';
  };
  const toCustomize = new Map(); // 742: cloneId → positions without a trustworthy 1RM: fixed kg from the cautious estimate
  const rampMoved = new Map(); // 742: cloneId → Map(ramp entryId → { was, now }) for the block/deload changes of ramp-up rows
  const dropped = new Map(); // cloneId → ramp-up rows without a kg basis for the new exercise
  const clones = new Map(), blockTemplates = new Map(), history = new Map(), skippedOnce = new Set();
  const skip = (template, exercise, reason, extra = {}) => { const key = template.templateId + '|' + exercise.entryId; if (skippedOnce.has(key)) return; skippedOnce.add(key); report.skipped.push({ templateId: template.templateId, exercise: exercise.title, entryId: exercise.entryId, reason, ...extra }); };
  working.forEach((row, k) => {
    const ids = Array.isArray(row.block.templateIds) && row.block.templateIds.length ? row.block.templateIds : allIds;
    if (k === 0) { blockTemplates.set(row.index, ids); report.blocks.push({ blockId: row.block.blockId, templates: ids, rotated: 0 }); return; }
    const mapped = [], weekKeys = new Map(), blockId = row.block.blockId;
    let rotated = 0;
    for (const id of ids) for (const e of out.sessionTemplates.find(t => t.templateId === id)?.plan.exercises ?? []) if (sectionOf(e) === 'main') { const key = titleKey(e.title); weekKeys.set(key, [...(weekKeys.get(key) ?? []), id]); }
    for (const id of ids) {
      const template = out.sessionTemplates.find(t => t.templateId === id);
      if (!template) { mapped.push(id); continue; }
      const copy = JSON.parse(JSON.stringify(template));
      const usedIds = new Set(copy.plan.exercises.map(e => e.actionLibraryId)), usedKeys = new Set(copy.plan.exercises.map(e => titleKey(e.title)));
      const swaps = [], customized = [];
      for (const exercise of [...copy.plan.exercises]) {
        const original = template.plan.exercises.find(e => e.entryId === exercise.entryId);
        const rule = rotatable(template, original);
        if (!rule) continue;
        if (rule.skip) { skip(template, original, rule.skip, rule.rejected ? { rejected: true } : {}); continue; }
        const section = sectionOf(original), own = byVariant.get(original.actionLibraryId), slot = id + '|' + original.entryId, past = history.get(slot) ?? [];
        if (!own) { skip(template, original, 'ćwiczenia nie ma w katalogu konta'); continue; }
        const traits = exerciseTraits({ ...own, groupTitle: own.groupTitle ?? original.title }, section);
        // the plan asks for work "per side": only an exercise the catalog confirms as one-sided can carry it
        if (original.unilateralPrescription === 'paired-symmetric' && traits.unilateral === null) { skip(template, original, 'katalog nie potwierdza pracy na stronę'); continue; }
        // 742: a 1RM that the replaced exercise cannot explain (default of a never-performed exercise) is not a known 1RM
        const sourceRm = section === 'main' ? rmOf(own) : null;
        const lowOnAccount = (candidate, candidateTraits) => { const hit = sourceRm ? rmOf(candidate) : null; return Boolean(hit) && !statedOneRm(hit) && implausiblyLow(traits, candidateTraits, sourceRm.value, hit.value); };
        const ban = banned?.get(slot), pickAny = list => pickReplacement({ original: own, originalTraits: traits, section, candidates: ban ? list.filter(item => !ban.has(item.row.actionLibraryId)) : list, usedIds, usedKeys, weekKeys: new Set([...weekKeys].filter(([, list]) => list.some(other => other !== id)).map(([key]) => key)), history: past, exclusions, allowedAccessories: planAccessories,
          knownOneRm: candidate => !!rmOf(candidate) && !lowOnAccount(candidate, exerciseTraits(candidate, section)), timed: (original.sets ?? []).some(set => set.unit === 'sec'), unreliable: (candidate, candidateTraits) => lowOnAccount(candidate, candidateTraits) && !relatedOneRepMax(traits, candidateTraits, sourceRm.value), ...(sourceRm ? { knownWeight: 35 } : {}), hasRamp: rule.ramps.length > 0 && !rule.kg, sameSetup: rule.superset, preferredIds });
        // 745: a refreshed plan does not go back to the previous one in its later blocks, as long as another exercise fits
        const pickFrom = list => { if (!avoidKeys?.size) return pickAny(list); const fresh = pickAny(list.filter(item => !avoidKeys.has(item.traits.key))); return fresh.row ? fresh : pickAny(list); };
        // 742: the choice of the last preview of this draft is kept while its inputs are the same (all rules are still checked)
        const pin = pins?.get?.(slot + '|' + blockId), pinned = pin && pin.from === original.actionLibraryId ? pin : null;
        let choice = pinned?.returned ? { returned: true } : pinned?.to ? pickFrom(candidatesFor(section).filter(item => item.row.actionLibraryId === pinned.to)) : pinned?.reason ? { reason: pinned.reason } : null;
        if (!choice || (pinned?.to && !choice.row)) choice = pickFrom(candidatesFor(section));
        report.pins.push({ slot: slot + '|' + blockId, from: original.actionLibraryId, ...(choice.returned ? { returned: true } : choice.row ? { to: choice.row.actionLibraryId } : { reason: choice.reason }) });
        if (choice.returned) { history.set(slot, [...past, traits.key]); continue; }
        const pick = choice.row, trusted = pick && !lowOnAccount(pick, choice.traits) ? rmOf(pick) : null;
        const related = pick && !trusted && section === 'main' && sourceRm ? relatedOneRepMax(traits, choice.traits, sourceRm.value) : null;
        const rm = trusted ?? (related ? { value: related.value, estimate: true, source: ESTIMATE_SOURCE, related: true } : null);
        if (pick && rule.kg && !trusted) { skip(template, original, 'dawka w kg, a 1RM zamiennika nieznane'); continue; }
        if (!pick) {
          // no other exercise: another resistance mode of the same isolation, only when this session already uses (and justifies) such modes
          const modes = new Set(template.plan.exercises.flatMap(e => (e.sets ?? []).map(set => set.mode ?? 1)).filter(mode => mode === 2 || mode === 3));
          const mode = [...modes].sort((x, y) => y - x)[(k - 1) % Math.max(1, modes.size)];
          if (section === 'main' && partOf(original) === 'accessories' && original.loadType === 'smart-rm' && traits.loaded === true && mode && original.sets.every(set => (set.mode ?? 1) === 1 && set.dropSet !== true)) {
            for (const set of exercise.sets) set.mode = mode;
            swaps.push({ part: partOf(original), from: original.title, to: original.title + ' (tryb ' + (mode === 3 ? 'Eccentric' : 'Chain') + ')', entryId: original.entryId, why: 'brak innego dobrego ćwiczenia; zmiana: tryb oporu', mode });
          } else skip(template, original, choice.reason);
          continue;
        }
        const sameImplement = choice.traits.implement === traits.implement;
        if (rule.ramps.length && !rm && !sameImplement && copy.plan.exercises.filter(e => e.section === 'warmup').length <= rule.ramps.length) { skip(template, original, 'jedyna rozgrzewka to serie w kg, a 1RM zamiennika nieznane'); continue; }
        history.set(slot, [...past, choice.traits.key]);
        usedIds.add(pick.actionLibraryId); usedKeys.add(choice.traits.key);
        const weekKey = choice.traits.key; if (section === 'main') weekKeys.set(weekKey, [...(weekKeys.get(weekKey) ?? []), id]);
        const fromTitle = original.title, toTitle = pick.groupTitle ?? pick.title;
        const moveTo = target => Object.assign(target, { id: pick.id, actionLibraryId: pick.actionLibraryId, title: toTitle });
        moveTo(exercise);
        for (const ramp of rule.ramps) { const target = copy.plan.exercises.find(e => e.entryId === ramp.entryId); if (target) moveTo(target); }
        // sides follow the new exercise: never "per side" fields on a two-sided one
        if (choice.traits.unilateral !== true) { delete exercise.unilateralPrescription; delete exercise.sideTransitionSeconds; delete exercise.sideTransitionRationale; }
        else if (exercise.sideTransitionSeconds !== undefined) exercise.sideTransitionRationale = 'Zmiana strony.';
        if (rule.kg) { const from = rmOf(own); for (const set of exercise.sets) set.weight = roundKg(set.weight / from.value * rm.value); }
        for (const set of exercise.sets) if (typeof set.percentReason === 'string' && /^kontynuacja dawki/.test(set.percentReason)) set.percentReason = ('rotacja: ten sam %1RM co w ' + fromTitle).slice(0, 200);
        const rampNote = moveRamps(copy, rule.ramps, exercise, sameImplement, rm);
        for (const item of copy.plan.warmup?.items ?? []) if (isObj(item) && typeof item.activity === 'string' && (item.executionRef === exercise.entryId || rule.ramps.some(ramp => ramp.entryId === item.executionRef))) item.activity = item.activity.split(fromTitle).join(toTitle);
        for (const item of copy.plan.postWorkoutStretching?.items ?? []) if (isObj(item) && item.executionRef === exercise.entryId && item.target === fromTitle) item.target = toTitle;
        const resisted = section === 'main' && exercise.loadType !== 'bodyweight';
        // 742: a new exercise never inherits the 1RM of another one
        delete exercise.percentLoad;
        if (customizeLoads && rm?.related && exercise.loadType === 'smart-rm') customized.push({ entryId: exercise.entryId, value: rm.value });
        if (resisted) report.loads.push({ exercise: toTitle, known: !!rm, ...(rm ? { oneRepMax: rm.value, source: rm.source, ...(rm.estimate ? { estimate: true } : {}), ...(rm.related ? { related: true, from: fromTitle, why: related.why } : {}) } : {}) });
        swaps.push({ part: partOf(original), from: fromTitle, to: toTitle, entryId: exercise.entryId, why: choice.why, ...(resisted ? { ...(rm?.related && exercise.loadType === 'smart-rm' ? { expected: rm.value, ...(rmOf(pick) ? { account: rmOf(pick).value } : {}), ...(customizeLoads ? { customize: rm.value } : {}) } : resisted && !rm && exercise.loadType === 'smart-rm' ? { unknown: true } : {}), load: rule.kg ? 'kg przeliczone z 1RM' + (rm.estimate ? ' (szacunek)' : '') : rm?.related ? (customizeLoads ? 'Customize' : 'Smart RM') + ', szacunek z ' + fromTitle : rm ? 'Smart RM, 1RM znane' + (rm.estimate ? ' (szacunek)' : '') : 'Smart RM, 1RM nieznane: kg dobierze maszyna' } : {}), ...(rampNote ? { ramp: rampNote } : {}) });
      }
      if (!swaps.length) { mapped.push(id); continue; }
      let cloneId = id + '-r' + (k + 1); for (let n = 2; allIds.includes(cloneId) || out.sessionTemplates.some(t => t.templateId === cloneId); n++) cloneId = id + '-r' + (k + 1) + '-' + n;
      if (!TEMPLATE_ID.test(cloneId)) { mapped.push(id); continue; }
      copy.templateId = cloneId;
      const left = new Set(copy.plan.exercises.map(e => e.entryId)), gone = template.plan.exercises.map(e => e.entryId).filter(entry => !left.has(entry));
      if (gone.length) dropped.set(cloneId, new Set(gone));
      const movedRamps = new Map(copy.plan.exercises.filter(e => e.section === 'warmup' && e.sets?.some(kgOf740)).map(e => [e.entryId, { was: template.plan.exercises.find(x => x.entryId === e.entryId)?.sets ?? [], now: e.sets }]).filter(([, { was, now }]) => JSON.stringify(was) !== JSON.stringify(now)));
      if (movedRamps.size) rampMoved.set(cloneId, movedRamps);
      out.sessionTemplates.push(copy);
      if (customized.length) toCustomize.set(cloneId, customized);
      clones.set(id + '|' + row.index, cloneId);
      mapped.push(cloneId); rotated += swaps.length;
      for (const swap of swaps) report.applied.push({ blockId: row.block.blockId, templateId: id, cloneId, ...swap });
    }
    blockTemplates.set(row.index, mapped);
    report.blocks.push({ blockId: row.block.blockId, templates: mapped, rotated });
  });
  if (!report.applied.length) return { args, report };
  for (const row of sorted) {
    if (blockTemplates.has(row.index)) continue;
    const before = [...working].reverse().find(w => w.start <= row.start) ?? working[0];
    const ids = Array.isArray(row.block.templateIds) && row.block.templateIds.length ? row.block.templateIds : allIds;
    for (const id of ids) { const clone = clones.get(id + '|' + before.index); if (clone) clones.set(id + '|' + row.index, clone); }
  }
  out.blocks.forEach((block, index) => {
    const own = Array.isArray(args.blocks[index]?.templateIds) && args.blocks[index].templateIds.length ? args.blocks[index].templateIds : allIds;
    block.templateIds = own.map(id => clones.get(id + '|' + index) ?? id);
    for (const change of block.changes ?? []) if (isObj(change) && typeof change.templateId === 'string' && clones.has(change.templateId + '|' + index)) change.templateId = clones.get(change.templateId + '|' + index);
    // 742 (live 1.0.741: set_index_out_of_range, so a good replacement went back): a kg change of a ramp-up row is recomputed for the new ramp (same ratio, rounded down)
    if (Array.isArray(block.changes) && rampMoved.size) block.changes = block.changes.flatMap(change => { const moved = isObj(change) ? rampMoved.get(change.templateId)?.get(change.exercise) : null; if (!moved || !Array.isArray(change.setIndexes)) return [change]; return change.setIndexes.filter(i => i <= moved.now.length).map(i => { if (change.weight === undefined) return { ...change, setIndexes: [i] }; const ratio = change.weight / moved.was[i - 1]?.weight; return ratio > 0 && Number.isFinite(moved.now[i - 1]?.weight) ? { ...change, setIndexes: [i], weight: floorKg(moved.now[i - 1].weight * Math.min(1, ratio)) } : null; }).filter(next => next && !(next.weight !== undefined && !(next.weight > 0))); });
    // a block/deload change of a removed ramp-up row goes with it (the preview refuses a change of a missing exercise)
    if (Array.isArray(block.changes) && dropped.size) block.changes = block.changes.filter(change => !(isObj(change) && dropped.get(change.templateId)?.has(change.exercise)));
  });
  const blockIndex = new Map(out.blocks.map((block, index) => [block.blockId, index]));
  const retarget = sessionId => { if (typeof sessionId !== 'string') return sessionId; const dot = sessionId.lastIndexOf('.'); if (dot <= 0) return sessionId; const t = sessionId.slice(0, dot), bl = sessionId.slice(dot + 1); const clone = blockIndex.has(bl) ? clones.get(t + '|' + blockIndex.get(bl)) : null; return clone ? clone + '.' + bl : sessionId; };
  // 742 (live 1.0.741: one accepted move:<session>:<date> writes explicit occurrences; they kept the ids of the unrotated sessions, so the preview refused the whole rotation)
  if (Array.isArray(out.occurrences)) out.occurrences = out.occurrences.map(item => isObj(item) ? { ...item, sessionId: retarget(item.sessionId) } : item);
  if (Array.isArray(out.sharedDecisionEvidence)) for (const item of out.sharedDecisionEvidence) if (isObj(item) && Array.isArray(item.targets)) for (const target of item.targets) if (isObj(target)) target.sessionId = retarget(target.sessionId);
  // organization: the declared rotation equals what really happens
  if (isObj(out.organization) && Array.isArray(out.organization.blocks)) for (const orgBlock of out.organization.blocks) {
    if (!isObj(orgBlock)) continue;
    const inBlock = report.applied.filter(row => args.blocks.some(bl => bl.blockId === row.blockId && (bl.weeks ?? []).some(w => w >= orgBlock.startWeek && w <= orgBlock.endWeek)));
    if (!inBlock.length) continue;
    const has = part => inBlock.some(row => row.part === part);
    orgBlock.rotation = ('Rotacja ćwiczeń (progres zachowany: Smart RM %1RM względem RM nowego wariantu): ' + inBlock.slice(0, 4).map(row => row.from + ' → ' + row.to).join('; ')).slice(0, 600);
    orgBlock.exerciseRotation = { anchors: has('anchors') ? 'rotated' : 'kept', accessories: has('accessories') ? 'rotated' : 'kept', reason: orgBlock.rotation };
    if (has('warmup') || has('stretching') || orgBlock.sectionRotation !== undefined) orgBlock.sectionRotation = { warmup: has('warmup') ? 'rotated' : orgBlock.sectionRotation?.warmup ?? 'kept', stretching: has('stretching') ? 'rotated' : orgBlock.sectionRotation?.stretching ?? 'kept', reason: orgBlock.rotation };
  }
  if (toCustomize.size) { const kept = customizeEstimates(out, toCustomize); for (const row of report.applied) if (row.customize && !kept.has(row.cloneId + '|' + row.entryId)) { delete row.customize; row.load = 'Smart RM, szacunek z ' + row.from; } }
  return { args: out, report };
}
/**
 * 742: only when the user picks it (acceptSuggestions loads:customize; by default everything stays in Smart RM and the user adjusts
 * the first set): an exercise whose account 1RM is unknown or far too low is written in Customize with kg from the cautious estimate. Every block and the deload keep their own
 * sets, reps, RIR, rests, modes and drop sets; the kg of each set = estimate × its %1RM, rounded down to the device step.
 */
function customizeEstimates(args, wanted) {
  const done = new Set(), expanded = new Map((expandCycleTemplatesCollect(args).args?.sessions ?? []).map(session => [session.sessionId, session.plan]));
  for (const [templateId, rows] of wanted) for (const { entryId, value } of rows) {
    const template = args.sessionTemplates.find(t => t.templateId === templateId), exercise = template?.plan.exercises.find(e => e.entryId === entryId);
    const blocks = args.blocks.filter(block => (block.templateIds ?? []).includes(templateId));
    if (!exercise || !blocks.length || exercise.loadType !== 'smart-rm') continue;
    // a change of the whole block in %1RM or preset cannot be applied to fixed kg: the position stays in Smart RM
    if (blocks.some(block => (block.changes ?? []).some(change => isObj(change) && change.exercise === undefined && (change.templateId === undefined || change.templateId === templateId) && (change.percent1RM !== undefined || change.preset !== undefined)))) continue;
    const kgSets = blockId => { const own = expanded.get(templateId + '.' + blockId)?.exercises.find(e => e.entryId === entryId); if (!own) return null; let before = null;
      return own.sets.map(set => { const percent = effectivePercent1RM(set, own.smartRmPresetName ?? 'Gain Muscle')?.percent1RM; let weight = Number.isFinite(percent) ? floorKg(value * percent / 100) : NaN; if (set.dropSet === true && before !== null && weight >= before) weight = floorKg(before - (before > 10 ? 1 : 0.5)); before = weight; return { ...set, weight }; }); };
    const plans = blocks.map(block => ({ block, sets: kgSets(block.blockId) }));
    if (plans.some(({ sets }) => sets && (!sets.length || sets.some(set => set.unit !== 'reps' || !(set.weight >= 1))))) continue;
    const base = plans.find(row => row.sets)?.sets; if (!base) continue;
    const manual = ({ percent1RM: _p, percentReason: _r, ...set }) => ({ ...set, weightUnit: 'kg' });
    exercise.loadType = 'customize-manual'; exercise.staticLoadRequested = true; exercise.sets = base.map(manual);
    for (const key of ['smartRmPresetName', 'smartRmPresetId', 'trainingGoal', 'percentLoad']) delete exercise[key];
    for (const { block, sets } of plans) {
      if (!Array.isArray(block.changes) || !block.changes.length) continue;
      const mine = change => isObj(change) && change.templateId === templateId && change.exercise === entryId;
      const removed = block.changes.some(change => mine(change) && change.sets === 0);
      block.changes = block.changes.filter(change => !mine(change) || removed && change.sets === 0);
      if (!sets) continue;
      const where = { templateId, exercise: entryId };
      block.changes.push({ ...where, technique: 'none' }, { ...where, sets: sets.length });
      sets.forEach((set, i) => block.changes.push({ ...where, setIndexes: [i + 1], reps: set.reps, ...(Number.isSafeInteger(set.rirTarget) ? { rir: set.rirTarget } : {}), ...(Number.isSafeInteger(set.restSeconds) ? { restSec: set.restSeconds } : {}), resistanceMode: set.mode ?? 1, weight: set.weight, weightUnit: 'kg', ...(set.dropSet === true ? { technique: 'dropSet' } : {}) }));
    }
    done.add(templateId + '|' + entryId);
  }
  return done;
}
const swapKey = row => row.templateId + '|' + row.entryId;
/** 740: what the user sees and approves: every session with date, position, exercise, side work, every set. Same digest = same plan. */
export function planTableDigest(args) {
  const expanded = expandCycleTemplatesCollect(args).args ?? {};
  const sessions = (expanded.sessions ?? []).map(session => [session.sessionId, (session.plan?.exercises ?? []).map(e => [e.section ?? 'main', e.id ?? null, e.actionLibraryId ?? null, e.title ?? null, e.loadType ?? null, e.unilateralPrescription ?? null, e.sideTransitionSeconds ?? null, e.superset ?? null, e.smartRmPresetName ?? null,
    (e.sets ?? []).map(set => [set.unit, set.reps ?? null, set.durationSeconds ?? null, set.rirTarget ?? null, set.percent1RM ?? null, set.weight ?? null, set.weightUnit ?? null, set.mode ?? 1, set.restSeconds ?? null, set.dropSet === true, set.side ?? null])]), session.plan?.supersetBlocks ?? null, ...(session.plan?.supersetBlocks?.length ? [[...supersetRestLabels(session.plan)]] : [])]);
  const dates = (Array.isArray(expanded.occurrences) ? expanded.occurrences : []).map(row => [row.date ?? null, row.sessionId ?? null]).sort((a, b) => String(a).localeCompare(String(b)));
  return createHash('sha256').update(JSON.stringify({ sessions, dates })).digest('hex');
}
/**
 * 742: the plan of the tables against the payload that will really be sent (after sides, supersets and ramp merging). planTableDigest
 * compares two copies of the plan input, so a value changed by the serializer (superset rests) was invisible to it.
 * payloads: sessionId → actionLibraryList. Returns the differences (dose, %1RM, mode, rest); [] = the tables show what is saved.
 */
export function payloadDifferences(args, payloads) {
  const out = [], cells = value => String(value ?? '').split(',').map(cell => cell.trim());
  for (const session of expandCycleTemplatesCollect(args).args?.sessions ?? []) {
    const actions = payloads instanceof Map ? payloads.get(session.sessionId) : null;
    if (!Array.isArray(actions)) continue;
    const plan = session.plan, inBlock = new Map(), sent = new Map(), shown = new Map();
    for (const block of plan.supersetBlocks ?? []) { const rests = supersetRests(block, plan.exercises); (block.members ?? []).forEach((member, i, all) => inBlock.set(member.exerciseId, i === all.length - 1 ? rests.recovery : rests.transition)); }
    for (const action of actions) {
      const reps = cells(action.setsAndReps), rest = cells(action.breakTime2 ?? action.breakTime), mode = cells(action.sportMode), side = cells(action.leftRight), percent = action.percent1rmStr ? cells(action.percent1rmStr) : [];
      const list = sent.get(action.groupId + ':' + action.actionLibraryId) ?? sent.set(action.groupId + ':' + action.actionLibraryId, []).get(action.groupId + ':' + action.actionLibraryId);
      reps.forEach((value, i) => { if (side[i] === '1' && side[i + 1] === '2' && reps.length > i + 1) return; list.push({ work: Number(value), rest: Number(rest[i]), mode: Number(mode[i]), percent: percent.length ? Number(percent[i] ?? percent[0]) : null }); });
    }
    for (const e of plan.exercises ?? []) { const list = shown.get(e.id + ':' + e.actionLibraryId) ?? shown.set(e.id + ':' + e.actionLibraryId, []).get(e.id + ':' + e.actionLibraryId);
      const sets = e.unilateralPrescription === 'explicit-sides' ? (e.sets ?? []).filter(set => set.side === 2) : e.sets ?? [];
      for (const set of sets) list.push({ title: e.title, ramp: e.section === 'warmup', work: set.unit === 'sec' ? set.durationSeconds : set.reps, rest: inBlock.get(e.entryId) ?? (Number.isSafeInteger(set.restSeconds) ? set.restSeconds : null), mode: set.mode ?? 1, percent: Number.isFinite(set.percent1RM) ? set.percent1RM : null }); }
    for (const [key, rows] of shown) {
      let real = sent.get(key) ?? [], plan = rows;
      // ramp-up sets heavier than 90% of the work load are not written into a merged position: the work sets are compared from the end
      if (real.length < plan.length && plan.some(row => row.ramp) && real.length >= plan.filter(row => !row.ramp).length) plan = plan.slice(-real.length);
      if (real.length !== plan.length) { out.push({ sessionId: session.sessionId, exercise: rows[0].title, field: 'sets', shown: plan.length, sent: real.length }); continue; }
      for (const field of ['work', 'rest', 'mode', 'percent']) { const i = plan.findIndex((row, k) => row[field] !== null && row[field] !== undefined && row[field] !== real[k][field] && !(field === 'percent' && real[k].percent === null)); if (i >= 0) out.push({ sessionId: session.sessionId, exercise: rows[0].title, field, set: i + 1, shown: plan[i][field], sent: real[i][field] }); }
    }
  }
  return out;
}
/** Fields the tables need; science texts stay out of the stored preview record. */
const tableArgs = args => { const { sharedEvidence: _e, sharedDecisionEvidence: _d, cyclePreferenceReviews: _c, preferenceReviews: _p, ...rest } = args; return rest; };
const ROTATION_TRIALS = 14;
/**
 * 740: preview of the rotated plan; when it is refused only the guilty positions go back to their exercise (named in the
 * error, otherwise found by halving), with the real reason. rotate(reverted) → {args, report}; preview(args) → result.
 */
export async function previewRotated({ base, rotate, preview, maxTrials = ROTATION_TRIALS }) {
  const first = rotate(new Map());
  const plain = report => ({ args: base, report: { ...report, applied: [], blocks: [], loads: [] } });
  if (!first.report.applied.length) return { result: await preview(base), ...first, args: base, rejected: [] };
  const reasonOf = error => String(error?.message ?? error).split('\n[GM Coach 703]')[0].trim().slice(0, 400);
  let trials = 0, last = null;
  const attempt = async reverted => { trials++; const candidate = rotate(reverted); const result = await preview(candidate.args); last = { result, ...candidate }; return last; };
  let error;
  try { return { ...await attempt(new Map()), rejected: [] }; } catch (caught) { error = caught; }
  // one unit = one position (its replacements in all blocks)
  const units = [...new Set(first.report.applied.map(swapKey))].map(key => { const rows = first.report.applied.filter(row => swapKey(row) === key), titles = [...new Set(rows.map(row => row.to))]; return { ...rows[0], titles, to: titles.join(' / ') }; });
  // the plan itself refused (not the rotation): the error of the plain plan is the real one
  let baseResult = await preview(base), baseLast = true;
  const reasons = new Map(), message = reasonOf(error), accepted = new Set();
  let lastMessage = message;
  const revertedFor = keep => new Map(units.map(swapKey).filter(key => !keep.has(key)).map(key => [key, reasons.get(key) ?? message]));
  const named = units.filter(row => row.titles.some(title => title && message.includes(title)) || new RegExp('(?:entryId|exercise)[ =:]*' + row.entryId + '\\b').test(message));
  if (named.length && named.length < units.length) {
    for (const row of named) reasons.set(swapKey(row), message);
    const keep = new Set(units.filter(row => !named.includes(row)).map(swapKey));
    baseLast = false;
    try { const done = await attempt(revertedFor(keep)); return { ...done, rejected: named.map(row => ({ ...row, reason: message })) }; } catch (caught) { lastMessage = reasonOf(caught); for (const row of named) reasons.delete(swapKey(row)); }
  }
  const search = async list => {
    if (!list.length) return;
    if (trials >= maxTrials) { for (const row of list) reasons.set(swapKey(row), message + ' (limit prób podglądu)'); return; }
    baseLast = false;
    try { await attempt(revertedFor(new Set([...accepted, ...list.map(swapKey)]))); for (const row of list) accepted.add(swapKey(row)); return; }
    catch (caught) { lastMessage = reasonOf(caught); if (list.length === 1) { reasons.set(swapKey(list[0]), reasonOf(caught)); return; } }
    const half = Math.ceil(list.length / 2);
    await search(list.slice(0, half)); await search(list.slice(half));
  };
  const half = Math.ceil(units.length / 2);
  await search(units.slice(0, half)); await search(units.slice(half));
  const rejected = units.filter(row => !accepted.has(swapKey(row))).map(row => ({ ...row, reason: reasons.get(swapKey(row)) ?? message }));
  if (accepted.size && last) return { ...last, rejected };
  if (!baseLast) baseResult = await preview(base); // the stored preview is the plan that is shown
  return { result: baseResult, ...plain(first.report), rejected, allRejected: true, message: lastMessage };
}
/** 740: one row per position: exercise in every working block and why it fits (what the user reads). */
export function rotationTable(args, report) {
  const deloadWeek = args?.deload?.week ?? args?.organization?.deloadPolicy?.week;
  const blocks = (args?.blocks ?? []).filter(block => !(Array.isArray(block.weeks) && block.weeks.length && block.weeks.every(week => week === deloadWeek))).sort((a, b) => Math.min(...(a.weeks ?? [99])) - Math.min(...(b.weeks ?? [99])));
  const rows = [];
  for (const template of baseTemplatesOf(args?.sessionTemplates ?? [])) for (const e of template.plan?.exercises ?? []) {
    const own = report.applied.filter(row => row.templateId === template.templateId && row.entryId === e.entryId), stay = report.skipped.find(row => row.templateId === template.templateId && row.entryId === e.entryId);
    if (!own.length && !stay) continue; // ramp-up rows move with their lift
    const cells = blocks.map((block, k) => k === 0 ? e.title : own.find(row => row.blockId === block.blockId)?.to ?? e.title);
    const back = own.length && cells.at(-1) === e.title;
    rows.push([template.templateId, e.section?.[0] ?? 'm', ...cells, own.length ? [...new Set(own.map(row => row.why))].join(' / ') + (back ? '; potem powrót do ćwiczenia z ' + blocks[0].blockId : '') : 'zostaje: ' + stay.reason].join(' | '));
  }
  return { columns: ['sesja', 'sekcja', ...blocks.map(block => block.blockId), 'czemu'].join(' | '), rows };
}
/** 739: hypertrophy plan without any technique → clickable options (never forced; the user picks, science gate unchanged). */
export function techniqueProposal(args, goal = '') {
  if (!/hipertrof|hypertroph|mas[aę]|muscle/i.test(String(goal ?? ''))) return null;
  const templates = Array.isArray(args?.sessionTemplates) ? args.sessionTemplates : [];
  const main = templates.flatMap(t => (t?.plan?.exercises ?? []).filter(e => e?.section === 'main'));
  if (!main.length) return null;
  const sets = main.flatMap(e => e.sets ?? []);
  const percents = new Set(main.filter(e => e.loadType === 'smart-rm').flatMap(e => (e.sets ?? []).map(set => set.percent1RM)).filter(Number.isFinite));
  // 740 (live 1.0.739: Eccentric on the flyes alone switched the whole offer off): supersets/drop sets are the techniques;
  // a resistance mode, other %1RM levels or Customize only remove their own option.
  if (templates.some(t => (t?.plan?.supersetBlocks ?? []).length) || sets.some(set => set?.dropSet === true)) return null;
  const present = new Set([...(percents.size > 1 ? ['technique:smart-rm-percent'] : []), ...(main.some(e => e.loadType === 'customize-manual') ? ['technique:customize'] : []), ...(sets.some(set => Number.isSafeInteger(set?.mode) && set.mode !== 1) ? ['technique:resistance-mode'] : [])]);
  return { id: 'technique:offer', question: present.size ? 'Plan hipertrofii nie ma superserii ani drop setów. Dodać którąś technikę tam, gdzie pomoże?' : 'Plan hipertrofii nie ma żadnej techniki intensyfikującej. Dodać którąś tam, gdzie pomoże?', options: [
    { label: 'Superserie (para z tym samym ustawieniem wyciągu)', id: 'technique:superset' }, { label: 'Drop set w ostatniej serii akcesoriów', id: 'technique:dropset' },
    { label: 'Inny %1RM Smart RM między ćwiczeniami', id: 'technique:smart-rm-percent' }, { label: 'Customize z ciężarem dla głównych bojów', id: 'technique:customize' },
    { label: 'Tryb oporu (Eccentric/Chain) w wybranych ćwiczeniach', id: 'technique:resistance-mode' }, { label: 'Nie, zostaw bez technik', id: 'technique:none' }].filter(row => !present.has(row.id)) };
}
/** 739: split supersets whose members do not share a known physical setup (cable height, accessories, bench angle). */
export function unpairIncompatibleSupersets(args, setupOfId) {
  const fixes = [];
  for (const template of Array.isArray(args?.sessionTemplates) ? args.sessionTemplates : []) {
    const plan = template?.plan;
    if (!isObj(plan) || !Array.isArray(plan.supersetBlocks) || !plan.supersetBlocks.length) continue;
    const byEntry = new Map((plan.exercises ?? []).map(exercise => [exercise.entryId, exercise]));
    const keep = [];
    for (const block of plan.supersetBlocks) {
      const members = (block?.members ?? []).map(member => byEntry.get(member?.exerciseId)).filter(Boolean);
      let bad = null;
      for (let i = 0; i < members.length && !bad; i++) for (let j = i + 1; j < members.length && !bad; j++) {
        const a = members[i], b = members[j];
        const result = supersetPairCompatibility(setupOfId(a.id), setupOfId(b.id), { matA: a.loadType === 'bodyweight', matB: b.loadType === 'bodyweight' });
        if (result.status !== 'compatible') bad = { a: a.title, b: b.title, reason: result.reason };
      }
      if (!bad) { keep.push(block); continue; }
      for (const member of members) delete member.superset;
      fixes.push({ key: template.templateId + ':' + block.members.map(member => member.exerciseId).join('+'), code: 'superset_setup_unpaired', templateId: template.templateId, exercises: [bad.a, bad.b], reason: bad.reason, note: 'Superseria rozbita na serie osobne: ćwiczenia wymagają innego ustawienia (wysokość wyciągu/akcesoria/ławka) albo ustawienie jest nieznane.' });
    }
    plan.supersetBlocks = keep;
    if (!keep.length) delete plan.supersetBlocks;
  }
  return fixes;
}
/** 737: base templates only (rotation clones carry the same doses and would double weekly counts). */
function baseTemplatesOf(templates) {
  const ids = new Set(templates.map(t => t.templateId));
  return templates.filter(t => { const hit = /^(.*)-r\d+(?:-\d+)?$/.exec(t.templateId ?? ''); return !(hit && ids.has(hit[1])); });
}
export function rotationSummary(report, preference = { rotate: true }) {
  const keptNote = preference.kept?.length ? ' (bez rotacji: ' + preference.kept.join(', ') + (preference.reason ? ' — ' + String(preference.reason).slice(0, 80) : ' — brak uzasadnienia') + ')' : '';
  if (!preference.rotate) return 'ćwiczenia bez rotacji' + (preference.reason ? ' (powód: ' + String(preference.reason).slice(0, 80) + ')' : ' — brak uzasadnienia');
  if (!report?.applied?.length && report?.rejected) return 'rotacja odrzucona przez podgląd: plan bez rotacji (zob. exerciseRotation.note)';
  if (!report?.applied?.length) return (report?.unavailable === 'single_working_block' ? 'jeden blok roboczy: bez rotacji' : 'bez rotacji: brak pasującego wariantu w katalogu') + keptNote;
  const byBlock = new Map();
  for (const row of report.applied) byBlock.set(row.blockId, [...(byBlock.get(row.blockId) ?? []), row.from + ' → ' + row.to]);
  const count = n => n === 1 ? '1 zamiana' : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? n + ' zamiany' : n + ' zamian';
  const stays = [...new Set((report.skipped ?? []).filter(row => !/^preferencja/.test(row.reason)).map(row => row.exercise))];
  return 'rotacja ćwiczeń (progres zachowany przez %1RM): ' + [...byBlock].map(([block, list]) => block + ': ' + count(list.length) + ', np. ' + list.slice(0, 3).join('; ')).join('. ') + (stays.length ? '. Bez zmiany: ' + stays.slice(0, 4).join(', ') + (stays.length > 4 ? ' i ' + (stays.length - 4) + ' inne' : '') : '') + keptNote;
}
/** 740 (live: the same 24 dates and names four times, 8.7 KB): one list — templates with their dates — and options that point to it. */
export function calendarConflictOnce(calendar) {
  const conflicts = Array.isArray(calendar.conflicts) ? calendar.conflicts : [], groups = new Map();
  for (const row of conflicts) for (const r of row.reservations ?? []) { const key = r.code ?? r.name; if (!groups.has(key)) groups.set(key, { ...(r.code ? { code: r.code } : {}), name: r.name ?? r.code, dates: [] }); if (!groups.get(key).dates.includes(row.date)) groups.get(key).dates.push(row.date); }
  const dates = conflicts.map(row => row.date).sort();
  const options = (calendar.options ?? []).map(({ templates: _t, how, ...option }) => ({ ...option, ...(option.id === 'delete_conflicting_templates' ? { templatesIn: 'calendarConflict.templates', how: String(how ?? '').replace(/Szablony i daty, które znikną: .*?\. (?=Usunięcia NIE)/s, '') } : option.id === 'replace_reservations' ? { how: 'Szablony i historia zostają. Za wyraźną zgodą po ocenie: speediance_execute_training_cycle z replace_reservations=[{date, program_code}] dla KAŻDEJ daty z calendarConflict.templates (code × dates) i pozostałych dat starego planu; najpierw zapis nowych szablonów, potem podmiana dzień po dniu. Nie zwalniaj terminów przed zapisem.' } : how ? { how } : {}) }));
  return { days: conflicts.length, from: dates[0] ?? null, to: dates.at(-1) ?? null, templates: [...groups.values()], firstFreeStartDate: calendar.firstFreeStartDate ?? null, ...(calendar.sameWeekdaysStartDate ? { sameWeekdaysStartDate: calendar.sameWeekdaysStartDate } : {}), options,
    message: 'Kalendarz ma już rezerwacje w ' + conflicts.length + ' dniach cyklu (' + (dates[0] ?? '?') + ' – ' + (dates.at(-1) ?? '?') + '). Nic nie zapisano. Pokaż szablony z datami i zapytaj klikanymi opcjami.' };
}
/**
 * 742: exercises without a trustworthy 1RM of their own, with cautious kg and what to do in the first set. Speediance computes
 * the kg of Smart RM from its own 1RM after the save, so the check of the saved template is part of the instruction.
 */
/** 744: Smart RM exercises of the plan whose account 1RM a comparable exercise of the same plan contradicts. */
function lowLoadsInPlan(args, resolve, oneRm) {
  if (typeof resolve?.rows !== 'function') return [];
  const byId = new Map(resolve.rows().map(row => [row.actionLibraryId, row])), rows = new Map();
  for (const t of args?.sessionTemplates ?? []) for (const e of t.plan?.exercises ?? []) {
    const row = byId.get(e.actionLibraryId); if ((e.section ?? 'main') !== 'main' || !row || rows.has(e.actionLibraryId)) continue;
    const hit = oneRm({ id: row.id, actionLibraryId: row.actionLibraryId, title: row.title, groupTitle: row.groupTitle });
    if (hit?.value > 0) rows.set(e.actionLibraryId, { id: e.actionLibraryId, title: e.title, traits: exerciseTraits({ ...row, groupTitle: row.groupTitle ?? e.title }, 'main'), oneRm: hit.value, stated: statedOneRm(hit), smart: e.loadType === 'smart-rm' });
  }
  return lowAgainstPlan([...rows.values()]).filter(({ row }) => row.smart).map(({ row, source, estimate }) => ({ actionLibraryId: row.id, exercise: row.title, account: row.oneRm, expected: estimate.value, from: source.title }));
}
const estimatedPositions = report => new Map((report?.applied ?? []).filter(row => row.expected > 0).map(row => [row.cloneId + '|' + row.entryId, row.expected]));
/** Notes per session: replaced exercises that stay in Smart RM without a trustworthy account 1RM. */
export function sessionLoadNotes(args, report) {
  const rows = (report?.applied ?? []).filter(row => (row.expected > 0 || row.unknown) && !row.customize), low = report?.lowInPlan ?? [], out = {};
  const wrist = e => (e.section ?? 'main') === 'main' && e.loadType === 'smart-rm' && isForearmTitle(e.title); // 745
  if (!rows.length && !low.length && !(args?.sessionTemplates ?? []).some(t => (t.plan?.exercises ?? []).some(wrist))) return out;
  for (const session of expandCycleTemplatesCollect(args).args?.sessions ?? []) {
    const cloneId = session.sessionId.slice(0, session.sessionId.lastIndexOf('.')), notes = [];
    for (const row of rows.filter(item => item.cloneId === cloneId)) {
      const e = session.plan.exercises.find(x => x.entryId === row.entryId), percent = e ? effectivePercent1RM(e.sets?.[0], e.smartRmPresetName ?? 'Gain Muscle')?.percent1RM : null;
      if (!e || !Number.isFinite(percent)) continue;
      const kg = value => value > 0 ? floorKg(value * percent / 100) || null : null;
      notes.push({ actionLibraryId: e.actionLibraryId, exercise: e.title, x: kg(row.account), y: kg(row.expected) });
    }
    // 744: also an exercise of the original plan (or a "known" replacement) whose account 1RM another exercise of the plan contradicts
    for (const row of low) {
      const e = notes.some(note => note.actionLibraryId === row.actionLibraryId) ? null : session.plan.exercises.find(x => x.actionLibraryId === row.actionLibraryId && (x.section ?? 'main') === 'main' && x.loadType === 'smart-rm'), percent = e ? effectivePercent1RM(e.sets?.[0], e.smartRmPresetName ?? 'Gain Muscle')?.percent1RM : null;
      if (e && Number.isFinite(percent)) notes.push({ actionLibraryId: e.actionLibraryId, exercise: e.title, x: floorKg(row.account * percent / 100) || null, y: floorKg(row.expected * percent / 100) || null });
    }
    // 745: the first load of wrist work is always said: clearly lighter, extension lighter than flexion; kg only from the account 1RM
    for (const e of session.plan.exercises.filter(wrist)) {
      const light = /reverse|extension/i.test(e.title) ? 'extension' : 'flexion', known = notes.find(note => note.actionLibraryId === e.actionLibraryId);
      if (known) { known.light = light; continue; }
      const percent = effectivePercent1RM(e.sets?.[0], e.smartRmPresetName ?? 'Gain Muscle')?.percent1RM, rm = report?.wristRm?.get(e.actionLibraryId);
      notes.push({ actionLibraryId: e.actionLibraryId, exercise: e.title, x: rm > 0 && Number.isFinite(percent) ? floorKg(rm * percent / 100) || null : null, y: null, light });
    }
    if (notes.length) out[session.sessionId] = notes;
  }
  return out;
}
function newExerciseLoads(args, report, language) {
  const notes = [], seen = new Set();
  for (const list of Object.values(sessionLoadNotes(args, report))) for (const note of list) if (!seen.has(note.exercise)) { seen.add(note.exercise); notes.push(note); }
  const manual = report.applied.filter(row => row.customize).flatMap(row => { const e = args.sessionTemplates.find(t => t.templateId === row.cloneId)?.plan.exercises.find(x => x.entryId === row.entryId); return e ? [e.title + ': Customize ' + e.sets[0].weight + ' kg (szacunek)'] : []; });
  if (!notes.length && !manual.length) return {};
  return { firstSetLoads: { ...(notes.length ? { lines: loadNoteLines(notes, language), show: 'OBOWIĄZKOWO pokaż te uwagi użytkownikowi (krótko, w jego języku) razem z planem.', ...(notes.some(note => note.y) ? { option: { id: 'loads:customize', label: 'Wpisz te kg na stałe (Customize) zamiast Smart RM', default: false } } : {}) } : {}), ...(manual.length ? { customize: [...new Set(manual)], customizeNote: 'Customize wybrał użytkownik; po pierwszym treningu można wrócić do Smart RM.' } : {}) } };
}
/** 740: how the new exercises are loaded — said once, in plain words. */
function rotationLoads(report) {
  const unique = list => [...new Set(list)], names = list => list.slice(0, 5).join(', ') + (list.length > 5 ? ' i ' + (list.length - 5) + ' inne' : '');
  const known = unique(report.loads.filter(row => row.known).map(row => row.exercise + ' ~1RM ' + row.oneRepMax + ' kg' + (row.estimate ? ' (szacunek)' : ''))), unknown = unique(report.loads.filter(row => !row.known).map(row => row.exercise));
  const ramps = unique(report.applied.map(row => row.ramp).filter(Boolean));
  return [known.length ? 'Znane 1RM: ' + names(known) : null, unknown.length ? 'Bez znanego 1RM (Smart RM, kg dobierze maszyna; ten sam %1RM i RIR): ' + names(unknown) : null, ramps.length ? 'Serie wstępne: ' + ramps.join('; ') : null].filter(Boolean).join('. ');
}
function sessionsPerWeekOf(args, templates) {
  const blocks = (Array.isArray(args?.blocks) ? args.blocks : []).filter(block => Array.isArray(block?.templateIds) && block.templateIds.length);
  const deloadWeek = args?.deload?.week ?? args?.organization?.deloadPolicy?.week;
  const working = blocks.filter(block => !(Array.isArray(block.weeks) && block.weeks.length && block.weeks.every(week => week === deloadWeek)));
  const pool = working.length ? working : blocks;
  if (pool.length) return Math.max(...pool.map(block => new Set(block.templateIds).size));
  return templates.length;
}
function newestFirstPlans(rows) {
  return [...rows].map((row, index) => ({ row, index })).sort((a, b) => (Number.isSafeInteger(a.row?.rank) ? a.row.rank : Infinity) - (Number.isSafeInteger(b.row?.rank) ? b.row.rank : Infinity) || a.index - b.index).map(item => item.row);
}
/** 740: a long text is cut at a word with "…", never in the middle ("priorytet: górna część ;"). */
function clipWords(value, max) {
  const full = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (full.length <= max) return full;
  const cut = full.slice(0, max - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(max / 2))).replace(/[\s,;:.-]+$/, '') + '…';
}
/** 742 (the user had to ask for it): more weight on one part never removes the others. Sets of one session round of every template; a short question, never a block. */
export function balanceQuestion(args) {
  const n = { vertical: 0, horizontal: 0, upper: 0, rest: 0 };
  for (const t of baseTemplatesOf(args?.sessionTemplates ?? [])) for (const e of t.plan?.exercises ?? []) {
    if ((e.section ?? 'main') !== 'main') continue;
    const { pattern, muscle } = movementPattern(e.title), sets = (e.sets ?? []).filter(set => set.dropSet !== true).length;
    if (pattern === 'vertical_pull') n.vertical += sets; if (pattern === 'horizontal_pull') n.horizontal += sets;
    if (muscle === 'chest') n[/incline|low[- ]to[- ]high/i.test(e.title) ? 'upper' : 'rest'] += sets;
  }
  const out = [], pull = n.vertical + n.horizontal;
  if (pull >= 8 && Math.min(n.vertical, n.horizontal) < pull * 0.25) out.push('+2–3 serie ' + (n.vertical < n.horizontal ? 'ściągania z góry' : 'wiosłowania') + ' (pion ' + n.vertical + '/poziom ' + n.horizontal + ')?');
  if (n.upper + n.rest >= 8 && Math.min(n.upper, n.rest) < 2) out.push('+2–3 serie na ' + (n.rest < n.upper ? 'środek/dół' : 'górę') + ' klatki?');
  return out.length ? out.join(' ') : null;
}
export function planTypeSummary(args, context = {}) {
  const templates = baseTemplatesOf(Array.isArray(args?.sessionTemplates) ? args.sessionTemplates : []);
  const work = templates.flatMap(t => (t.plan?.exercises ?? []).filter(e => e.section === 'main').flatMap(e => (e.sets ?? []).filter(set => set.dropSet !== true)));
  if (!work.length) return null;
  const reps = work.filter(set => set.unit !== 'sec' && Number.isFinite(set.reps)).map(set => set.reps);
  const timedShare = work.filter(set => set.unit === 'sec').length / work.length;
  const pct = work.map(set => set.percent1RM).filter(Number.isFinite), rir = work.map(set => set.rirTarget).filter(Number.isFinite);
  const heavy = reps.filter(r => r <= 6).length / Math.max(1, reps.length), moderate = reps.filter(r => r >= 7 && r <= 15).length / Math.max(1, reps.length);
  const mid = median(reps);
  const type = timedShare >= 0.5 || (mid !== null && mid >= 15) ? 'endurance' : heavy >= 0.3 && moderate >= 0.3 ? 'mixed' : mid !== null && mid <= 6 ? 'strength' : 'hypertrophy';
  const blocks = Array.isArray(args.blocks) ? args.blocks.length : 0;
  const deloadWeek = args.deload?.week ?? args.organization?.deloadPolicy?.week;
  const how = [reps.length ? 'powt. ' + range([Math.min(...reps), Math.max(...reps)]) + ' (mediana ' + mid + ')' : null, timedShare > 0 ? Math.round(timedShare * 100) + '% serii na czas' : null,
    pct.length ? '%1RM ' + range([Math.min(...pct), Math.max(...pct)]) : null, rir.length ? 'RIR ' + range([Math.min(...rir), Math.max(...rir)]) : null,
    work.length + ' serii rob./tydz.', 'sesje/tydz.: ' + sessionsPerWeekOf(args, templates), blocks ? 'bloki: ' + blocks + (args.totalWeeks ? '/' + args.totalWeeks + ' tyg.' : '') : null, Number.isSafeInteger(deloadWeek) ? 'deload tydz. ' + deloadWeek : 'bez deloadu'].filter(Boolean).join('; ');
  const goal = goalClass(context.goal), profileGoal = goalClass(context.profileGoal);
  const why = [context.goal ? 'cel: ' + clipWords(context.goal, 160) : null, profileGoal && profileGoal !== goal ? 'w profilu: ' + PLAN_TYPE_NAMES[profileGoal] : null,
    context.previousPlans?.length ? 'kontynuacja poprzedniego planu (' + [...new Set(newestFirstPlans(context.previousPlans).map(row => row.name ?? row.code).filter(Boolean))].slice(0, 2).join(', ') + ')' : null,
    context.experienceLevel ? 'staż: ' + clipWords(context.experienceLevel, 40) : null, Number.isSafeInteger(context.maxSessionMinutes) ? 'limit ' + context.maxSessionMinutes + ' min/sesję' : null].filter(Boolean).join('; ');
  return { type: PLAN_TYPE_NAMES[type], how, why: why || 'brak celu i profilu: typ wynika z samych dawek planu', ...(typeof context.rotation === 'string' ? { rotation: context.rotation } : {}), ...(goal && goal !== type ? { mismatch: 'dawki planu (' + PLAN_TYPE_NAMES[type] + ') ≠ cel (' + PLAN_TYPE_NAMES[goal] + ')' } : {}) };
}

/**
 * 719 (audit point 13): the coach may propose a different goal — never applied automatically. One proposal at most, from
 * data only: the stored profile goal differs from the build goal; progression held in many exercises (levers exhausted →
 * change of stimulus); strength goal with a short session limit. Accepted by key goal:<preset> (acceptSuggestions).
 */
export function goalSuggestionFor({ goal, profileGoal, progressionHeld = 0, mainExercises = 0, maxSessionMinutes, accepted = [] } = {}) {
  if (accepted.some(id => /^goal:/.test(String(id)))) return null;
  const now = goalClass(goal), stored = goalClass(profileGoal);
  const make = (preset, reason) => preset === now ? null : { id: 'goal:' + preset, proposal: 'Zmień cel planu na: ' + GOAL_PRESETS[preset] + ' (plan zostanie przeliczony; profil bez zmian bez Twojej zgody)', reason };
  if (now && stored && now !== stored) return make(stored, 'cel w profilu (' + PLAN_TYPE_NAMES[stored] + ') różni się od celu tego planu (' + PLAN_TYPE_NAMES[now] + ')');
  if (progressionHeld >= Math.max(3, Math.ceil(mainExercises / 2)) && (now === 'hypertrophy' || now === 'strength')) {
    const other = now === 'hypertrophy' ? 'strength' : 'hypertrophy';
    return make(other, 'progres wstrzymany w ' + progressionHeld + ' ćwiczeniach (dźwignie wyczerpane): blok ' + PLAN_TYPE_NAMES[other] + ' to zmiana bodźca');
  }
  if (now === 'strength' && Number.isSafeInteger(maxSessionMinutes) && maxSessionMinutes <= 40) return make('mixed', 'limit ' + maxSessionMinutes + ' min mieści mało serii z długimi przerwami siłowymi');
  return null;
}

/**
 * 719: the coach does not just agree — explicit user choices that work against the goal get a short reason and a better
 * option (never changed here; the user decides). Only cheap, data-derived checks: doses ≠ goal, no deload in a long cycle.
 */
export function coachDisagreementFor(args, input = {}) {
  if (!args) return null;
  const rows = [];
  const summary = planTypeSummary(args, { goal: input.goal });
  if (summary?.mismatch) rows.push({ issue: summary.mismatch, better: 'dawki zgodne z celem (' + (input.goal ?? '').slice(0, 40) + ') albo zmiana celu' });
  const deloadWeek = args.deload?.week ?? args.organization?.deloadPolicy?.week;
  const declined = input.deload?.strategy === 'user-declined' || input.deload?.strategy === 'not-indicated';
  if (!Number.isSafeInteger(deloadWeek) && (args.totalWeeks ?? 0) >= 6 && declined) rows.push({ issue: 'cykl ' + args.totalWeeks + ' tyg. bez deloadu', better: 'deload w ostatnim tygodniu (ok. −40% serii)' });
  return rows.length ? { items: rows, options: ['zostań przy propozycji trenera', 'zrób po mojemu'], instruction: 'Powiedz wprost i uprzejmie (powód + lepsza opcja) jako klikane opcje; raz, bez powtarzania. Wybór użytkownika rozstrzyga; po nim zapisz odstępstwo.' } : null;
}

/** 719 (audit point 9): sections on by default; off only by an explicit opt-out (plan-level reason or profile no/decline). */
export function sectionOptOut(input, profileData) {
  const off = value => value === 'decline' || value === 'no';
  const reason = (field, pref) => text(input?.[field]) ? input[field] : off(profileData?.[pref]) ? 'profil: ' + pref + '=' + profileData[pref] : null;
  const warmup = reason('warmupOmittedReason', 'warmupPreference'), stretching = reason('stretchingOmittedReason', 'stretchingPreference');
  if (!isObj(input) || !Array.isArray(input.templates) || (!warmup && !stretching)) return input;
  const has = (t, section) => (t.exercises ?? []).some(e => isObj(e) && e.section === section);
  return { ...input, templates: input.templates.map(t => !isObj(t) ? t : { ...t, ...(warmup && !has(t, 'warmup') && !text(t.warmupOmittedReason) ? { warmupOmittedReason: warmup } : {}), ...(stretching && !has(t, 'stretching') && !text(t.stretchingOmittedReason) ? { stretchingOmittedReason: stretching } : {}) }) };
}

/** 719: one line on the warm-up decision (sections added, opted out, ramp-up sets graded or why none). */
export function warmupDecision(autoFixes = [], args = null) {
  const added = autoFixes.filter(fix => fix.code === 'sections_added');
  const graded = autoFixes.filter(fix => fix.code === 'warmup_ramp_graded');
  // 733: default ramp (table 731) — grouped or per template; no 1RM → named.
  const rampAdded = autoFixes.filter(fix => fix.code === 'warmup_ramp_added').flatMap(fix => fix.steps ?? [`${fix.templateId} ${fix.title}: ${fix.to}${fix.estimate ? ' (z szacowanego 1RM)' : ''}`]);
  const rampNo1rm = autoFixes.filter(fix => fix.code === 'warmup_ramp_needs_1rm').flatMap(fix => fix.steps ?? [`${fix.templateId} ${fix.title}`]);
  const omitted = (args?.sessionTemplates ?? []).filter(t => t.plan?.warmup?.status === 'omitted_user_preference').length;
  const parts = [added.length ? 'rozgrzewka/rozciąganie dodane domyślnie w ' + added.length + ' sesjach (' + [...new Set(added.flatMap(fix => [fix.warmup, fix.stretching]).filter(Boolean).map(s => String(s).replace(/^\d+ z /, '')))].join(', ') + ')' : null,
    omitted ? 'bez rozgrzewki na życzenie: ' + omitted + ' sesje' : null,
    rampAdded.length ? 'serie wstępne dodane (tabela 731, ≤90% C): ' + rampAdded.slice(0, 3).join('; ') + (rampNo1rm.length ? '; bez 1RM: ' + rampNo1rm.slice(0, 3).join('; ') : '') : rampNo1rm.length ? 'serie wstępne: brak 1RM dla ' + rampNo1rm.slice(0, 3).join('; ') + " (sprawdzono: oneRepMaxes → intakeAnswers.strengthAnchors → profil → statystyki konta; podaj np. oneRepMaxes:[{exercise:'<nazwa lub actionLibraryId>', oneRepMax:100, unit:'kg'}] z cycleDraftRef albo rampę w kg)" : graded.length ? 'serie wstępne z kg stopniowane: ' + graded.slice(0, 3).map(fix => fix.title + ' ' + fix.to).join('; ') : omitted && omitted === (args?.sessionTemplates ?? []).length ? null : 'serie wstępne z kg: brak (Smart RM dobiera kg; ciężki bój w Customize → 2–3 stopniowane)'].filter(Boolean);
  return parts.join('; ');
}

/** Saved programs before the plan with their parts and doses; deload programs marked. */
export function describePreviousPrograms(programs, resolve) {
  const previous = programs.map(program => ({ code: program?.code ?? null, name: typeof program?.name === 'string' ? program.name.slice(0, 80) : null, rank: Number.isSafeInteger(program?.rank) ? program.rank : null, ...previousSectionItems(program, resolve) }));
  // 709: a deload program of the same exercises (name or clearly less main work than its working twin) is never the source.
  for (const program of previous) program.deload = program.deloadName || previous.some(other => other !== program && !other.deloadName && other.main.size === program.main.size && [...program.main].every(id => other.main.has(id)) && (other.mainSets > program.mainSets || other.mainVolume > program.mainVolume * 1.15));
  return previous;
}
/** 745: for the ways without gm_coach_build_cycle: { plan, tags } from the raw read of the previous programs. */
export const previousPlanFrom = (read, resolve) => ({ plan: previousPlanOf(read, describePreviousPrograms(read?.programs ?? [], resolve)), tags: [...new Set((read?.programs ?? []).map(program => parseTemplateName(program?.name)?.cycleTag).filter(Boolean))] });
export async function addMissingSections(input, deps = {}) {
  const autoFixes = [];
  const resolve = deps.resolveExercise;
  if (!isObj(input) || !Array.isArray(input.templates) || typeof resolve !== 'function') return { input, autoFixes };
  const has = (t, section) => (Array.isArray(t.exercises) ? t.exercises : []).some(e => isObj(e) && e.section === section);
  const need = input.templates.map(t => isObj(t) ? { warmup: !has(t, 'warmup') && !text(t.warmupOmittedReason), stretching: !has(t, 'stretching') && !text(t.stretchingOmittedReason) } : {});
  let programs = [], history = null, previousRead = null;
  if (typeof deps.loadPreviousPrograms === 'function') { try { const read = await deps.loadPreviousPrograms({ startDate: input.startDate, profile: input.profile, excludeTags: [currentCycleTag(input)] }); previousRead = read ?? null; programs = read?.programs ?? []; history = read?.history ?? null; } catch { programs = []; } }
  const previous = describePreviousPrograms(programs, resolve);
  // 739: default warm-up/stretching never picks a read-gated (Pilates Loops, API 98) position.
  const recovery = (Array.isArray(resolve.recoveryRows) ? resolve.recoveryRows : []).filter(row => !isReadGatedRow(row)).filter(row => catalogUnit(row) !== 'reps'); // 744: the defaults are timed
  // 720 (live 1.0.717: the same 2+2 catalog rows in every session, arm circles before squats, "Abdominal Muscles Stretch" twice):
  // catalog defaults are chosen for the movement pattern of the day (lower / upper) and de-duplicated by title, not only by id.
  const LOWER_RECOVERY = /hip|leg|hamstring|glute|squat|ankle|quad|calf|lunge|knee|adductor|piriformis/i, UPPER_RECOVERY = /shoulder|thoracic|arm|chest|pec|\blat\b|wrist|scapul|neck|upper back|t-spine/i;
  const pick = (regex, avoid, prefer) => recovery.filter(row => regex.test(row.title ?? '') && !avoid.test(row.title ?? ''))
    .map((row, i) => ({ row, i, score: prefer && prefer.test(row.title ?? '') ? 0 : 1 })).sort((a, b) => a.score - b.score || a.i - b.i).map(item => item.row)
    .filter((row, i, all) => all.findIndex(o => o.actionLibraryId === row.actionLibraryId || norm(o.title) === norm(row.title)) === i).slice(0, 2);
  const defaultsCache = new Map();
  const defaultsFor = group => {
    if (!defaultsCache.has(group)) { const prefer = group === 'lower' ? LOWER_RECOVERY : UPPER_RECOVERY; defaultsCache.set(group, { warmup: pick(WARMUP_TITLE, STRETCH_TITLE, prefer).map(row => ({ exercise: row.actionLibraryId, section: 'warmup', sets: 1, durationSec: 45, restSec: 10, mode: 1 })), stretching: pick(STRETCH_TITLE, /$^/, prefer).map(row => ({ exercise: row.actionLibraryId, section: 'stretching', sets: 1, durationSec: 30, restSec: 10, mode: 1 })) }); }
    return defaultsCache.get(group);
  };
  // 720 (live 1.0.717: every main name had several catalog variants → no overlap → catalog_default sections, no carried
  // %1RM, 90 s rests): an ambiguous name counts as the variant the previous plan (or the cached saved templates) used.
  const previousIds = new Set(previous.flatMap(program => [...program.main]));
  const idOf = query => { let row; try { row = resolve(query); } catch { row = null; } if (row?.status === 'resolved') return { id: row.actionLibraryId, title: row.groupTitle ?? row.title ?? String(query) }; if (row?.status !== 'ambiguous') return null; const known = (row.all ?? row.candidates ?? []).filter(c => previousIds.has(c.actionLibraryId) || (deps.preferredActionIds instanceof Set && deps.preferredActionIds.has(c.actionLibraryId))); const ids = [...new Set(known.map(c => c.actionLibraryId))]; return ids.length === 1 ? { id: ids[0], title: known[0].groupTitle ?? known[0].title ?? String(query) } : null; };
  const sectionBaselines = [];
  // 745: a refreshed exercise still belongs to the session of the exercise it replaced
  const cameFrom = new Map((input.continuation?.applied?.swaps ?? []).filter(row => row.section === 'main').map(row => [row.templateId + '|' + row.entryId, row]));
  const templates = input.templates.map((t, index) => {
    if (!isObj(t)) return t;
    const mainRows = (t.exercises ?? []).filter(e => isObj(e) && (e.section ?? 'main') === 'main').map(e => { const from = cameFrom.get(t.templateId + '|' + e.entryId); return idOf(from && from.toId === e.exercise ? from.fromId : e.exercise); }).filter(Boolean);
    const mainIds = new Set(mainRows.map(row => row.id));
    const sides = mainRows.map(row => movementPattern(row.title).side);
    const dayGroup = sides.filter(side => side === 'lower').length * 2 > sides.length ? 'lower' : 'upper';
    let best = null, score = 0;
    // 709: the highest overlap among WORKING programs (deload only when nothing else matches); ties → more main work, then fuller sections.
    for (const pass of [false, true]) {
      for (const program of previous) {
        if (program.deload !== pass) continue;
        const overlap = [...mainIds].filter(id => program.main.has(id)).length;
        // 710: equal overlap → the newer program (rank from the calendar order) first, then more main work.
        const newer = program.rank !== null && best?.rank !== null && best ? program.rank < best.rank : null;
        if (overlap > score || (overlap === score && best && overlap > 0 && (newer === true || (newer === null && (program.mainSets > best.mainSets || (program.mainSets === best.mainSets && program.sectionVolume > best.sectionVolume)))))) { best = program; score = overlap; }
      }
      if (best && score >= Math.max(2, Math.ceil(mainIds.size * 0.4))) break;
      if (!pass) { best = null; score = 0; }
    }
    if (score < Math.max(2, Math.ceil(mainIds.size * 0.4))) best = null;
    if (best && !best.deload) sectionBaselines.push({ templateId: t.templateId, code: best.code, name: best.name, rank: best.rank, warmup: best.warmup, stretching: best.stretching, main: best.mainDoses });
    // 720 (live 1.0.717: no ramp-up sets when the chat sent names only): ramp-up rows (kg, no %1RM) that precede the work row
    // of the same exercise in the previous working program are added before that exercise when the chat gave no ramp-up of
    // its own; entryIds of the given exercises are frozen first, so accepted add_set/move_ex keys stay valid.
    let rampInserted = false;
    if (best && !best.deload) {
      const doses = best.mainDoses ?? [];
      const ramps = new Map();
      doses.forEach((row, i) => { const workRow = doses.slice(i + 1).find(other => other.actionLibraryId === row.actionLibraryId && Number.isFinite(other.percent1RM)); if (!Number.isFinite(row.percent1RM) && Number.isSafeInteger(row.reps) && workRow && !ramps.has(row.actionLibraryId)) { const kg = /kg/.test(String(row.load ?? '')) ? parseFloat(row.load) : null; const workKg = /kg/.test(String(workRow.load ?? '')) ? parseFloat(workRow.load) : null; const steps = workKg ? gradedRampUp(workKg) : null; if (kg || steps) ramps.set(row.actionLibraryId, { ...row, kg, steps }); } });
      if (ramps.size) {
        const list = (t.exercises ?? []).map((e, i) => isObj(e) && !Number.isSafeInteger(e.entryId) ? { ...e, entryId: (index + 1) * 100 + i + 1 } : e);
        const out = [], usedIds = new Set(list.filter(isObj).map(e => e.entryId)), added = [];
        let nextId = (index + 1) * 100 + 60;
        for (const e of list) {
          const hit = isObj(e) && (e.section ?? 'main') === 'main' ? idOf(e.exercise) : null;
          const ramp = hit ? ramps.get(hit.id) : null;
          const own = ramp && list.filter(o => isObj(o) && idOf(o.exercise)?.id === hit.id).length > 1;
          if (ramp && !own && !added.includes(hit.id)) {
            while (usedIds.has(nextId)) nextId++; usedIds.add(nextId);
            out.push(ramp.kg ? { exercise: e.exercise, entryId: nextId++, section: 'warmup', sets: ramp.sets, reps: ramp.reps, weight: ramp.kg, weightUnit: 'kg', loadType: 'customize-manual', restSec: ramp.restSec ?? 60, mode: 1 } : { exercise: e.exercise, entryId: nextId++, section: 'warmup', loadType: 'customize-manual', restSec: ramp.restSec ?? 60, mode: 1, rows: ramp.steps.map(step => ({ reps: step.reps, weight: step.weight, weightUnit: 'kg' })) });
            added.push(hit.id);
          }
          out.push(e);
        }
        if (added.length) { rampInserted = true; t = { ...t, exercises: out }; autoFixes.push({ code: 'ramp_up_from_previous_plan', templateId: t.templateId, exercises: added.length, source: 'previous_plan' + (best.code ? ':' + best.code : '') }); }
      }
    }
    if (!need[index].warmup && !need[index].stretching) return t;
    const used = new Set((t.exercises ?? []).filter(isObj).map(e => e.entryId).filter(Number.isSafeInteger));
    let next = (index + 1) * 100 + 80;
    const added = [], sources = {};
    for (const section of ['warmup', 'stretching']) {
      if (!need[index][section]) continue;
      const fromPrevious = best?.[section]?.length ? best[section] : null;
      const items = fromPrevious ?? defaultsFor(dayGroup)[section];
      if (!items.length) continue;
      sources[section] = fromPrevious ? 'previous_plan' + (best.code ? ':' + best.code : '') + (best.deload ? ':deload' : '') : 'catalog_default';
      for (const item of items) { while (used.has(next)) next++; used.add(next); added.push({ ...item, entryId: next++ }); }
    }
    if (!added.length) return t;
    autoFixes.push({ code: 'sections_added', templateId: t.templateId, ...Object.fromEntries(Object.entries(sources).map(([section, source]) => [section, added.filter(e => e.section === section).length + ' z ' + source])) });
    // 720: general warm-up first, then ramp-up sets and the main part (entryIds frozen, so reordering changes no keys).
    // (only after ramp-up rows were inserted — those templates are already frozen; others keep the input unchanged)
    if (!rampInserted) return { ...t, exercises: [...(t.exercises ?? []), ...added] };
    return { ...t, exercises: [...added.filter(e => e.section === 'warmup'), ...(t.exercises ?? []), ...added.filter(e => e.section !== 'warmup')] };
  });
  // 745: weekly work sets of the previous training (ramp-up rows, which have no %1RM next to a work row, are not counted) and a break before the start
  const volumePrograms = previous.map(program => {
    const setsByMuscle = {};
    for (const row of program.mainDoses) {
      if (!Number.isFinite(row.percent1RM) && program.mainDoses.some(other => other.actionLibraryId === row.actionLibraryId && Number.isFinite(other.percent1RM))) continue;
      const found = resolve(row.actionLibraryId), { muscle } = movementPattern(found?.groupTitle ?? found?.title); if (muscle !== 'other') setsByMuscle[muscle] = (setsByMuscle[muscle] ?? 0) + row.sets;
    }
    const name = parseTemplateName(program.name);
    return { code: program.code, deload: program.deload === true, cycle: name?.cycleTag ? name.cycleTag + '|' + (name.weekTo ?? '') : null, setsByMuscle };
  });
  const dosing = typeof deps.loadPreviousPrograms === 'function' ? { previousVolume: previousWeeklyVolume({ history, programs: volumePrograms }), trainingBreak: trainingBreakOf(history, input.startDate) } : {};
  return { input: autoFixes.length ? { ...input, templates } : input, autoFixes, sectionBaselines, previousIds, dosing, previousPlan: previousPlanOf(previousRead, previous) };
}

/**
 * 710: warm-up/stretching doses of the plan compared with the same exercises of the previous WORKING program (live
 * 1.0.709: 45 s → 30 s warm-up, 2 × 30 s per side → 1 × 25 s stretching went unreported). Also fewer section exercises.
 */
export function sectionDoseRegressions(args, sectionBaselines = []) {
  const out = [];
  for (const baseline of Array.isArray(sectionBaselines) ? sectionBaselines : []) {
    const template = (args?.sessionTemplates ?? []).find(t => t.templateId === baseline.templateId);
    if (!template) continue;
    for (const section of ['warmup', 'stretching']) {
      const was = baseline[section] ?? [];
      if (!was.length) continue;
      // 733: a server ramp (loaded warm-up of a main exercise) does not replace a mobility warm-up exercise of the previous plan
      const ramps = rampPositions(template.plan), wasIds = new Set(was.map(item => item.exercise));
      const now = (template.plan?.exercises ?? []).filter(e => e.section === section && (!ramps.has(e) || wasIds.has(e.actionLibraryId)));
      if (now.length < was.length) out.push({ templateId: template.templateId, exercise: section, title: section === 'warmup' ? 'rozgrzewka' : 'rozciąganie', from: 'poprzedni plan', to: 'plan', change: 'ćwiczenia ' + was.length + '→' + now.length });
      for (const exercise of now) {
        const old = was.find(item => item.exercise === exercise.actionLibraryId);
        if (!old) continue;
        const sets = exercise.sets ?? [];
        const amount = sets[0]?.unit === 'sec' ? sets[0]?.durationSeconds : sets[0]?.reps;
        const oldAmount = old.durationSec ?? old.reps;
        const sided = exercise.unilateralPrescription === 'paired-symmetric', oldSided = old.unilateral === 'paired-symmetric';
        const down = [];
        if (Number.isFinite(amount) && Number.isFinite(oldAmount) && amount < oldAmount) down.push((old.durationSec !== undefined ? 's ' : 'powt. ') + oldAmount + '→' + amount);
        if (sets.length < old.sets) down.push('serie ' + old.sets + '→' + sets.length);
        if (oldSided && !sided) down.push('na stronę → bez stron');
        if (down.length) out.push({ templateId: template.templateId, exercise: exercise.entryId, title: exercise.title, from: 'poprzedni plan', to: 'plan', change: down.join(', ') });
      }
    }
  }
  return out;
}

/** 711: percent_reason_missing reported once with a count (live 1.0.710: 91 entries in 4 groups). */
export function groupPercentReasonIssues(issues) {
  const rows = issues.filter(issue => issue?.code === 'percent_reason_missing');
  if (rows.length < 2) return issues;
  const at = issues.indexOf(rows[0]);
  const out = issues.filter(issue => issue?.code !== 'percent_reason_missing');
  out.splice(at, 0, { code: 'percent_reason_missing', count: rows.length, percent1RM: [...new Set(rows.map(row => row.percent1RM))].slice(0, 6), examples: rows.slice(0, 5).map(row => [row.templateId ?? row.sessionId, 'exercise:' + row.exercise, 'set:' + row.set].join(' ')),
    hint: 'Te serie mają ręczny %1RM inny niż automatyczny dobór presetu i inny niż w poprzednim planie. Podaj percentReason przy percent1RM (np. progresja, top set, prośba użytkownika) albo usuń percent1RM (serwer dobierze z presetu).' });
  return out;
}
/** 711: copy title/publicationDate/url and researchBatchIds (only batches where the PMID came back under a covered category). */
export function fillSourceMetadata(sources, batches = []) {
  const ids = [], fields = new Set();
  const out = sources.map(source => {
    if (!isObj(source) || typeof source.researchSourceId !== 'string') return source;
    const pmid = source.researchSourceId.replace(/^pubmed:/, '');
    const hits = (Array.isArray(batches) ? batches : []).flatMap(batch => (batch?.sources ?? []).filter(row => String(row?.pmid) === pmid).map(row => ({ batchId: batch.batchId, row })));
    if (!hits.length) return source;
    const cats = Array.isArray(source.coveredCategories) ? source.coveredCategories : null;
    const next = { ...source };
    const record = hits[0].row;
    for (const [field, value] of [['title', record.title], ['publicationDate', String(record.year ?? record.publicationDate ?? '')], ['url', record.url]]) if (!text(next[field]) && text(value)) { next[field] = value; fields.add(field); }
    if ((!Array.isArray(next.researchBatchIds) || !next.researchBatchIds.length) && cats) {
      const batchIds = [...new Set(hits.filter(hit => (hit.row.matchedCategories ?? []).some(category => cats.includes(category))).map(hit => hit.batchId))].slice(0, 8);
      if (batchIds.length) { next.researchBatchIds = batchIds; fields.add('researchBatchIds'); }
    }
    if (JSON.stringify(next) !== JSON.stringify(source)) ids.push(source.id);
    return next;
  });
  return { sources: out, ids, fields: [...fields] };
}

/** 713: a preview error read through build_cycle never sends the model to draft-only tools (speediance_prepare_training_cycle_draft, draftId, blockProgressionOverrides). */
export function buildCycleGuidance(message) {
  const at = message.indexOf(' Jeśli dawka celowo się nie zmienia');
  if (at < 0 || !/speediance_prepare_training_cycle_draft|blockProgressionOverrides/.test(message.slice(at))) return message;
  return message.slice(0, at) + ' W gm_coach_build_cycle: przyjmij prog:<blok> (acceptSuggestions) albo dodaj w blocks[].changes zmianę, którą liczy podgląd (powtórzenia, serie, niższy RIR, krótsza przerwa); sam %1RM w Smart RM bez spadku powtórzeń się nie liczy.';
}
/**
 * Orchestrator. deps: { resolveExercise, preview(args) -> result (throws guard errors), draftStore {save,peek},
 * preflight, library, primaryGoal, describeError(error) -> { code, message } }.
 */
// 717: move_ex / add_ex accepted by the user — applied to the compact templates before compiling (entryIds frozen first, so
// the other exercises keep their ids). move_ex:<from>:<entryId>:<to> moves one main exercise; add_ex:<to>:<actionLibraryId>:<sets>
// adds an exercise of the catalog with the dose of the same exercise elsewhere in the plan (else 12 reps, RIR 2).
export function applyExerciseSuggestions(input, resolve) {
  const ids = (Array.isArray(input?.acceptSuggestions) ? input.acceptSuggestions : []).filter(id => typeof id === 'string' && /^(move_ex|add_ex):/.test(id));
  if (!ids.length || !Array.isArray(input.templates)) return { input, applied: [], notApplied: [] };
  const templates = input.templates.map((t, ti) => isObj(t) ? { ...t, exercises: (Array.isArray(t.exercises) ? t.exercises : []).map((e, i) => isObj(e) && !Number.isSafeInteger(e.entryId) ? { ...e, entryId: (ti + 1) * 100 + i + 1 } : e) } : t);
  const find = id => templates.find(t => isObj(t) && t.templateId === id);
  const actionOf = e => { if (Number.isSafeInteger(e?.exercise) && typeof resolve !== 'function') return e.exercise; const r = typeof resolve === 'function' ? resolve(e?.exercise) : null; return r?.status === 'resolved' ? r.actionLibraryId : null; };
  // 718 (eval 1.0.717: shoulder press added after the crunch): the new entry goes by training order — after the last main
  // exercise of the same pattern, else after the last main exercise of the same or lower rank (multi-joint 1 < isolation 2
  // < core 3); never after core (unless core itself) and always before stretching.
  const titleOf = e => { if (typeof e?.exercise === 'string') return e.exercise; const r = typeof resolve === 'function' ? resolve(e?.exercise) : null; return r?.status === 'resolved' ? r.title : ''; };
  const insert = (t, entry) => {
    const used = new Set(t.exercises.map(e => e?.entryId)); let id = (templates.indexOf(t) + 1) * 100 + 60; while (used.has(id)) id++;
    const row = { ...entry, entryId: id };
    const title = titleOf(entry), rank = trainingOrderRank(title), pattern = movementPattern(title).pattern;
    const main = t.exercises.map((e, i) => ({ e, i })).filter(({ e }) => isObj(e) && (e.section ?? 'main') === 'main');
    const samePattern = pattern !== 'other' ? main.filter(({ e }) => movementPattern(titleOf(e)).pattern === pattern && trainingOrderRank(titleOf(e)) === rank) : [];
    const before = samePattern.length ? samePattern : main.filter(({ e }) => trainingOrderRank(titleOf(e)) <= rank);
    let at = before.length ? before.at(-1).i + 1 : main.length ? main[0].i : t.exercises.findIndex(e => e?.section === 'stretching');
    // supersets stay together: do not split a superset pair
    while (at > 0 && at < t.exercises.length && isObj(t.exercises[at]) && t.exercises[at].superset !== undefined && t.exercises[at].superset === t.exercises[at - 1]?.superset) at++;
    if (at < 0) t.exercises.push(row); else t.exercises.splice(at, 0, row);
    return id;
  };
  const applied = [], notApplied = [];
  for (const id of ids) {
    const move = /^move_ex:([A-Za-z0-9._-]+):(\d+):([A-Za-z0-9._-]+)$/.exec(id), add = /^add_ex:([A-Za-z0-9._-]+):(\d+):([1-4])$/.exec(id);
    if (move) {
      const from = find(move[1]), to = find(move[3]);
      const at = from ? from.exercises.findIndex(e => e?.entryId === Number(move[2]) && (e.section ?? 'main') === 'main') : -1;
      if (!from || !to || at < 0 || from === to) { notApplied.push({ code: 'suggestion_not_applied', suggestion: id, reason: 'nie ma takiego ćwiczenia/sesji' }); continue; }
      const [entry] = from.exercises.splice(at, 1);
      const { entryId: _e, superset: _s, ...rest } = entry;
      applied.push({ suggestion: id, entryId: insert(to, rest) });
    } else if (add) {
      const to = find(add[1]), action = Number(add[2]);
      const source = templates.flatMap(t => isObj(t) ? t.exercises : []).find(e => isObj(e) && (e.section ?? 'main') === 'main' && actionOf(e) === action && !Number.isFinite(e.weight));
      if (!to) { notApplied.push({ code: 'suggestion_not_applied', suggestion: id, reason: 'nie ma sesji ' + add[1] }); continue; }
      const { entryId: _e, superset: _s, rows: _r, sets: _n, technique: _t, ...dose } = source ?? { exercise: action, mode: 1 }; // 720: reps/rest/RIR filled at compile (previous plan, else by role)
      const reps = source && Array.isArray(source.rows) ? source.rows.find(r => r?.technique !== 'dropSet') ?? {} : {};
      applied.push({ suggestion: id, entryId: insert(to, { ...dose, ...reps, technique: undefined, sets: Number(add[3]) }) });
    }
  }
  return { input: { ...input, templates: templates.map(t => isObj(t) ? { ...t, exercises: t.exercises.map(e => isObj(e) ? Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) : e) } : t) }, applied, notApplied };
}
// 717: holiday move variants — a free day in the same cycle week (no other session, no holiday), checked against the
// sessions around it (no day directly next to a session of the same template); key move:<sessionId>:<date>.
const DAY_PL = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];
export function holidayMoveVariants(conflicts, occurrences, startDate) {
  const used = new Map((occurrences ?? []).map(row => [row.date, row.sessionId]));
  const dayMs = 86400000, start = Date.parse(startDate + 'T00:00:00Z');
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const holidayDates = new Set(conflicts.map(row => row.date));
  return conflicts.map(row => {
    const at = Date.parse(row.date + 'T00:00:00Z'), week = Math.floor((at - start) / (7 * dayMs));
    const template = row.sessionId.slice(0, row.sessionId.lastIndexOf('.'));
    const variants = [];
    for (const days of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
      const ms = at + days * dayMs, date = iso(ms);
      if (Math.floor((ms - start) / (7 * dayMs)) !== week || ms < start || used.has(date) || holidayDates.has(date) || holidayConflicts([{ date, sessionId: 'x' }]).length) continue;
      const near = [iso(ms - dayMs), iso(ms + dayMs)].map(d => used.get(d)).filter(id => id && id !== row.sessionId);
      if (near.some(id => id.slice(0, id.lastIndexOf('.')) === template)) continue;
      variants.push({ key: `move:${row.sessionId}:${date}`, date: `${date} (${DAY_PL[new Date(ms).getUTCDay()]})`, ...(near.length ? { next: near.join(',') } : { next: 'wolne obok' }) });
      if (variants.length >= 2) break;
    }
    // 721: skip variant — cut this session out of the schedule (no move); recorded as a user-authorized schedule exception.
    const skip = { key: `skip:${row.sessionId}:${row.date}` }; // 721/720: key only (meaning in holidaysNote) — size budget of call 1
    return { date: `${row.date} (${DAY_PL[new Date(at).getUTCDay()]})`, holiday: row.holiday, sessionId: row.sessionId, variants, skip };
  });
}
/** 717: accepted move:<sessionId>:<date> keys → occurrences with the moved dates (same cycle week, holiday occurrence of that session). */
export function applyHolidayMoves(args, accepted = [], { preferredWeekdays = null } = {}) {
  const moves = (Array.isArray(accepted) ? accepted : []).map(id => typeof id === 'string' ? /^move:([A-Za-z0-9._-]+):(\d{4}-\d{2}-\d{2})$/.exec(id) : null).filter(Boolean);
  const skips = (Array.isArray(accepted) ? accepted : []).map(id => typeof id === 'string' ? /^skip:([A-Za-z0-9._-]+):(\d{4}-\d{2}-\d{2})$/.exec(id) : null).filter(Boolean);
  if (!(moves.length || skips.length) || !args) return { args, applied: [], notApplied: [] };
  const expanded = expandCycleTemplatesCollect(args);
  if (expanded.issues?.length || !Array.isArray(expanded.args?.occurrences)) return { args, applied: [], notApplied: [...moves, ...skips].map(m => ({ code: 'suggestion_not_applied', suggestion: m[0], reason: 'harmonogram niedostępny' })) };
  const occurrences = expanded.args.occurrences.map(row => ({ occurrenceId: row.occurrenceId, date: row.date, sessionId: row.sessionId }));
  const conflicts = holidayConflicts(occurrences);
  const applied = [], notApplied = [], movedRows = [];
  for (const [id, sessionId, date] of moves) {
    const variants = holidayMoveVariants(conflicts, occurrences, args.startDate);
    const hit = variants.find(row => row.sessionId === sessionId && row.variants.some(v => v.key === id));
    const occurrence = hit && occurrences.find(row => row.sessionId === sessionId && row.date === hit.date.slice(0, 10));
    if (!occurrence) { notApplied.push({ code: 'suggestion_not_applied', suggestion: id, reason: 'data zajęta, święto albo inny tydzień cyklu' }); continue; }
    movedRows.push({ sessionId, from: occurrence.date, to: date }); occurrence.date = date; applied.push(id);
  }
  // 721: skip:<sessionId>:<date> — the holiday occurrence is cut from the schedule (not moved). The week's lower session
  // count is recorded as an explicit user-authorized organization.scheduleExceptions (frequency) entry, so
  // cycle_intake_conflict does not fire and nothing is marked userOverridden; the preview shows it as skippedByUser.
  const skipped = [];
  for (const [id, sessionId, date] of skips) {
    const index = occurrences.findIndex(row => row.sessionId === sessionId && row.date === date);
    if (index < 0 || !conflicts.some(row => row.sessionId === sessionId && row.date === date)) { notApplied.push({ code: 'suggestion_not_applied', suggestion: id, reason: 'to nie jest sesja w święto w harmonogramie' }); continue; }
    const week = Math.floor((Date.parse(date + 'T00:00:00Z') - Date.parse(args.startDate + 'T00:00:00Z')) / (7 * 86400000)) + 1;
    occurrences.splice(index, 1);
    skipped.push({ sessionId, date, week, holiday: conflicts.find(row => row.sessionId === sessionId && row.date === date)?.holiday });
    applied.push(id);
  }
  occurrences.sort((a, b) => a.date.localeCompare(b.date));
  let outArgs = applied.length ? { ...args, occurrences } : args;
  if (skipped.length) {
    const existing = Array.isArray(args.organization?.scheduleExceptions) ? args.organization.scheduleExceptions : [];
    const covered = new Set(existing.filter(e => Array.isArray(e?.dimensions) && e.dimensions.includes('frequency')).flatMap(e => e.weeks ?? []));
    const weeks = [...new Set(skipped.map(row => row.week))].filter(week => !covered.has(week));
    const entries = weeks.map(week => ({ weeks: [week], dimensions: ['frequency'], reason: 'Sesja pominięta w święto na życzenie użytkownika: ' + skipped.filter(row => row.week === week).map(row => `${row.date} ${row.holiday ?? 'święto'} ${row.sessionId}`).join(', '), userAuthorized: true }));
    if (entries.length) outArgs = { ...outArgs, organization: { ...(args.organization ?? {}), scheduleExceptions: [...existing, ...entries] } };
  }
  // 744 (live 1.0.742: an accepted move ended in cycle_intake_conflict): the accepted day is the user's own exception for that week.
  // Only the moved session is covered: when another session of the week is on a day outside the profile, the guard still asks.
  if (movedRows.length) {
    const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], dayOf = date => names[new Date(date + 'T00:00:00Z').getUTCDay()], weekOf = date => Math.floor((Date.parse(date + 'T00:00:00Z') - Date.parse(args.startDate + 'T00:00:00Z')) / (7 * 86400000)) + 1;
    const preferred = Array.isArray(preferredWeekdays) && preferredWeekdays.length ? new Set(preferredWeekdays) : null, off = date => !preferred || !preferred.has(dayOf(date));
    const existing = Array.isArray(outArgs.organization?.scheduleExceptions) ? outArgs.organization.scheduleExceptions : [], covered = new Set(existing.filter(e => Array.isArray(e?.dimensions) && e.dimensions.includes('weekdays')).flatMap(e => e.weeks ?? []));
    const entries = [];
    for (const week of new Set(movedRows.map(row => weekOf(row.to)))) {
      const own = movedRows.filter(row => weekOf(row.to) === week && off(row.to));
      if (!own.length || covered.has(week) || (preferred && occurrences.some(row => weekOf(row.date) === week && off(row.date) && !own.some(move => move.sessionId === row.sessionId && move.to === row.date)))) continue;
      entries.push({ weeks: [week], dimensions: ['weekdays'], reason: 'Sesja przeniesiona na życzenie użytkownika: ' + own.map(row => row.sessionId + ' ' + row.from + ' → ' + row.to).join(', '), userAuthorized: true });
    }
    if (entries.length) outArgs = { ...outArgs, organization: { ...(outArgs.organization ?? {}), scheduleExceptions: [...existing, ...entries] } };
  }
  return { args: outArgs, applied, notApplied, skipped };
}
const lastCalls = new WeakMap();
// 740: which plan the last preview of a draft really got (stores without annotate(); the server keeps it in the draft file).
const previewRecords = new WeakMap();
/** Server-side note of a draft; in the draft file when the store can, otherwise for this store object only. */
async function noteDraft(store, ref, key, value) {
  if (!store || typeof store !== 'object') return;
  if (typeof store.annotate === 'function') { try { if (await store.annotate(ref, key, value) === true) return; } catch { /* memory note below */ } }
  if (!previewRecords.has(store)) previewRecords.set(store, new Map());
  const map = previewRecords.get(store); map.set(ref + '|' + key, clone(value)); while (map.size > 64) map.delete(map.keys().next().value);
}
const tablesMismatch = (cycleDraftRef, cyclePreviewId, differences = null) => ({ ...(differences ? { payloadDifferences: differences.slice(0, 20) } : {}), tool: 'gm_coach_build_cycle', status: 'tables_mismatch', cycleDraftRef, cyclePreviewId, code: 'tables_preview_mismatch', message: 'Tabele nie zgadzają się z planem w podglądzie do zapisu, więc ich nie pokazano.', nextAction: differences ? 'Nie pytaj o zgodę na zapis. Do Speediance poszłyby inne wartości niż w tabelach (payloadDifferences: shown → sent). Wpisz w szkicu wartości, które mają obowiązywać (blocks[].changes albo templates po entryId), i zrób nowy podgląd; gdy różnica wraca, powiedz o niej użytkownikowi.' : 'Nie pytaj o zgodę na zapis. Zrób nowy podgląd (gm_coach_build_cycle z cycleDraftRef, bez fullTables), a potem pobierz tabele jeszcze raz.', scientificApproval: false, writeReady: false });
// 717: a session over maxSessionMinutes with an accepted prog:* — isolation rests −15 s, then 60 s, then only time-free levers, then no prog.
const PROG_MODE_NEXT = { full: 'trim', trim: 'trim2', trim2: 'cheap', cheap: 'skip' };
/**
 * 717 (eval 1.0.716: calls 5 and 6 = identical full tables): the same input again (same draft, same merged input, same
 * flags) returns a short "unchanged" result with the previous status (and preview id) instead of a full recomputation.
 */
export async function runBuildCycle(rawInput, deps = {}) {
  const holder = {};
  const store = isObj(deps.draftStore) || typeof deps.draftStore === 'object' ? deps.draftStore : null;
  const cache = store ? (lastCalls.get(store) ?? lastCalls.set(store, new Map()).get(store)) : null;
  // 726: session minutes use the catalog unilateral flag (isLeftRight) of every resolved exercise, filled after compile.
  const result = await withUnilateralLookup(new Map(), () => runBuildCycleOnce(rawInput, deps, holder, cache), { model: deps.timeModel });
  // only finished views (preview / full tables) are cached; steps of an open draft are always recomputed (compact anyway).
  if (cache && holder.key && typeof result?.cycleDraftRef === 'string' && !result.unchanged && ['preview', 'tables'].includes(result.status)) {
    cache.set(result.cycleDraftRef, { key: holder.key, status: result.status, cyclePreviewId: result.cyclePreviewId, expiresAt: result.expiresAt, nextAction: result.nextAction, ...(result.nextCall ? { nextCall: result.nextCall } : {}) });
    if (cache.size > 64) cache.delete(cache.keys().next().value);
  }
  // 745: with several accounts the next call needs the same profile (a draft opens only for its own profile)
  if (isObj(rawInput) && typeof rawInput.profile === 'string' && result?.nextCall?.tool === 'gm_coach_build_cycle' && isObj(result.nextCall.arguments) && result.nextCall.arguments.profile === undefined) return { ...result, nextCall: { ...result.nextCall, arguments: { profile: rawInput.profile, ...result.nextCall.arguments } } };
  return result;
}
/** 744: titles instead of the ids of removed exercises */
const namedNotes = (notes, resolve) => notes.map(note => ({ ...note, removed: note.removed.map(row => { let hit = null; try { hit = resolve?.(row.exercise); } catch { hit = null; } return { ...row, exercise: hit?.groupTitle ?? hit?.title ?? row.exercise }; }) }));
/** 745: training order rank of a compact entry (name or actionLibraryId). */
const rankOfEntry = (row, resolve) => { const found = typeof resolve === 'function' ? resolve(row?.exercise) : null; return trainingOrderRank(found?.status === 'resolved' ? found.title : typeof row?.exercise === 'string' ? row.exercise : ''); };
/** 745: longest session of each template, in minutes. */
const longestSeconds = args => { const out = new Map(); try { for (const session of expandCycleTemplatesCollect(args).args?.sessions ?? []) { const t = String(session.sessionId).slice(0, String(session.sessionId).lastIndexOf('.')); out.set(t, Math.max(out.get(t) ?? 0, sessionWorkSeconds(session.plan))); } } catch { /* the plan check names the error */ } return out; };
const longestSessions = args => { const out = new Map(); try { for (const session of expandCycleTemplatesCollect(args).args?.sessions ?? []) { const t = String(session.sessionId).slice(0, String(session.sessionId).lastIndexOf('.')); out.set(t, Math.max(out.get(t) ?? 0, Math.ceil(sessionWorkSeconds(session.plan) / 60))); } } catch { /* advisory */ } return out; };
async function runBuildCycleOnce(rawInput, deps = {}, holder = {}, cache = null) {
  // Prefetch: start catalog + science library while the interview is still running; nothing is compiled or approved.
  if (isObj(rawInput) && rawInput.prefetch === true) {
    const draft = deps.draftStore ? await deps.draftStore.save({ profile: rawInput.profile, goal: rawInput.goal, prefetchedAt: new Date().toISOString() }) : null;
    const library = deps.library ?? null;
    return bounded({ tool: 'gm_coach_build_cycle', status: 'prefetched', prefetchRef: draft?.cycleDraftRef ?? null, libraryDigest: library?.digest, librarySources: library ? librarySourcesFor(library.sources.flatMap(source => source.categories), library) : [],
      nextAction: 'Dokończ wywiad; potem gm_coach_build_cycle z pełnym zwartym planem (cycleDraftRef=prefetchRef scala cel/profil). Katalog konta jest już w pamięci podręcznej.', scientificApproval: false, writeReady: false });
  }
  let input = rawInput, previous = null; const mergeNotes = [];
  const continuation = isObj(rawInput) && typeof rawInput.cycleDraftRef === 'string' && !!deps.draftStore;
  if (continuation) {
    const base = await deps.draftStore.peek(rawInput.cycleDraftRef);
    const { _buildMeta, ...stored } = base ?? {};
    previous = isObj(_buildMeta) ? _buildMeta : null;
    // 740 (live 1.0.739: oneRepMaxes and exerciseRotation given NEXT TO patch were silently ignored): both are merged, patch wins.
    const { verbose: _v, fullTables: _t, refreshSources: _r, patch: inner, ...outer } = rawInput;
    const patch = isObj(inner) ? { ...outer, ...inner } : outer;
    const base745 = materializeForearms(stored, patch, previous?.forearms, { rankOf: row => rankOfEntry(row, deps.resolveExercise) });
    // 745: a new answer about the previous plan keeps what the server already changed, so it can be undone
    if (isObj(patch.continuation) && isObj(base745.continuation)) patch.continuation = { ...base745.continuation, ...patch.continuation, ...(base745.continuation.applied ? { applied: base745.continuation.applied } : {}) };
    try { input = normalizeResistanceModeNames(applySuggestionRejections(mergeBuildPatch(base745, patch, mergeNotes))); }
    catch (error) {
      if (!(error instanceof BuildPatchError)) throw error;
      return bounded({ tool: 'gm_coach_build_cycle', status: 'needs_fixes', cycleDraftRef: rawInput.cycleDraftRef, issueCount: 1, issues: [{ code: error.code, ...error.details, hint: error.message }], nextAction: error.message, scientificApproval: false, writeReady: false });
    }
  } else if (isObj(rawInput)) { const { verbose: _v, fullTables: _t, refreshSources: _r, ...rest } = rawInput; input = normalizeResistanceModeNames(applySuggestionRejections(rest)); }
  const verbose = isObj(rawInput) && rawInput.verbose === true;
  // 742: the previous plan, account 1RM and variants this draft was built from (read again only on refreshSources:true)
  const basis = createBuildBasis({ stored: previous?.basis ?? (continuation ? previewRecords.get(deps.draftStore)?.get(rawInput.cycleDraftRef + '|basis') ?? null : null), refresh: rawInput?.refreshSources === true });
  deps = basis.wrap(deps);
  let recoveryValue = null;
  if (typeof deps.recoveryBinding === 'function') { try { recoveryValue = await deps.recoveryBinding(input?.profile); } catch { recoveryValue = null; } }
  // 714: stored training profile (already consented for planning): a duration ladder for timed work ("30→40→45 s") and
  // strength anchors (1RM per exercise group) for the estimated kg in the tables. Unavailable → neither.
  let profileData = null;
  if (typeof deps.profileData === 'function') { try { profileData = await deps.profileData(input?.profile); } catch { profileData = null; } }
  const timedLadder = timedLadderFrom(profileData);
  const timedStep = timedStepFrom(profileData, input?.goal ?? '');
  let observedOneRepMaxes = null;
  if (typeof deps.observedOneRepMaxes === 'function') { try { observedOneRepMaxes = await deps.observedOneRepMaxes(input?.profile); } catch { observedOneRepMaxes = null; } }
  // 742: kg of the finished cycle still on the account = last estimate (a corrected plan keeps the loads of the first one)
  let savedCycle = [];
  if (typeof deps.savedCycleOneRepMaxes === 'function') { try { savedCycle = await deps.savedCycleOneRepMaxes(input?.profile) ?? []; } catch { savedCycle = []; } }
  let oneRepMaxLayersList = oneRepMaxLayers({ input, profileData, observed: observedOneRepMaxes, savedCycle });
  const oneRepMaxes = exercise => oneRepMaxOf({ oneRepMaxLayers: oneRepMaxLayersList }, exercise)?.value;
  // 712: accepted add_set proposals remember their base set count in the draft (idempotent after a templates resend).
  const preferredWeekdays = (profileData?.preferredWeekdaysStatus ?? 'specific') === 'specific' ? profileData?.preferredWeekdays : null;
  // 745: an explicit order of the user to train despite a warning symptom (userOverride) is recorded once and stays with this draft
  if (typeof deps.overrideAuthorizes === 'function' && deps.overrideAuthorizes('warning_symptom')) {
    const digest = symptomDigest(input, profileData); if (digest) { input = { ...input, movementReview: { ...(isObj(input.movementReview) ? input.movementReview : {}), textDigest: digest, symptomOverride: true } }; deps.recordOverride?.('warning_symptom', 'Trening mimo objawu alarmowego na wyraźne polecenie użytkownika; bez oceny lekarza stan zdrowia może się nagle pogorszyć.'); }
  }
  let injuryText = confirmedInjuryText(input, profileData); const restricted = movementExclusions(injuryText); // 745
  const compileCtx = { ...deps, ...(Array.isArray(preferredWeekdays) ? { preferredWeekdays } : {}), unitExclusions: [...rotationExclusions(profileData, input?.intakeAnswers), ...restricted], oneRepMaxLayers: oneRepMaxLayersList, experienceLevel: profileData?.experienceLevel ?? input?.intakeAnswers?.experienceLevel, ageYears: input?.intakeAnswers?.ageYears ?? profileData?.ageYears, machineLimits: machineLimitsOf({ ...profileData, ...(input?.intakeAnswers?.machineModel ? { machineModel: input.intakeAnswers.machineModel } : {}), ...(input?.intakeAnswers?.machineLimits ? { machineLimits: input.intakeAnswers.machineLimits } : {}) }, { aboveModel: typeof deps.overrideAuthorizes === 'function' && deps.overrideAuthorizes('machine_limit') === true }), verbose, timedStep, ...(timedLadder ? { timedLadder } : {}), ...(typeof recoveryValue === 'string' ? { recoveryValue } : {}), appliedBase: isObj(previous?.appliedSuggestions) ? previous.appliedSuggestions : {}, appliedOut: {} };
  // 719: an accepted goal:<preset> replaces the plan goal (never the stored profile); explicit section opt-out only.
  const goalKey = (Array.isArray(input?.acceptSuggestions) ? input.acceptSuggestions : []).map(id => /^goal:([a-z]+)$/.exec(String(id))?.[1]).filter(key => GOAL_PRESETS[key]).at(-1);
  const goalFix = goalKey && input.goal !== GOAL_PRESETS[goalKey] ? { code: 'suggestion_accepted', suggestion: 'goal:' + goalKey, from: input.goal ?? null, to: GOAL_PRESETS[goalKey] } : null;
  if (goalFix) input = { ...input, goal: GOAL_PRESETS[goalKey] };
  // 745: no goal in the plan → the goal the user already has in the profile
  const profileGoal = !text(input?.goal) && !text(input?.intakeAnswers?.primaryGoal) && !text(deps.primaryGoal) && text(profileData?.primaryGoal) ? profileData.primaryGoal.trim() : null;
  if (profileGoal) input = { ...input, goal: profileGoal };
  input = sectionOptOut(input, profileData);
  const sectioned = await addMissingSections(input, injuryText ? { ...deps, resolveExercise: resolverWithoutRestricted(deps.resolveExercise, injuryText) } : deps);
  input = sectioned.input;
  if (goalFix) sectioned.autoFixes.push(goalFix);
  if (profileGoal) sectioned.autoFixes.push({ code: 'goal_from_profile', to: profileGoal });
  sectioned.autoFixes.push(...namedNotes(mergeNotes, deps.resolveExercise)); // 744
  // 711: previous working plan per template — %1RM equal to it gets the continuation reason (percent_reason_filled).
  // 740: the previous plan is the last 1RM source (estimate), after the four existing ones.
  if (sectioned.sectionBaselines?.length) { oneRepMaxLayersList = oneRepMaxLayers({ input, profileData, observed: observedOneRepMaxes, previousMain: sectioned.sectionBaselines, savedCycle }); compileCtx.oneRepMaxLayers = oneRepMaxLayersList; }
  if (sectioned.sectionBaselines?.length) compileCtx.previousMain = new Map(sectioned.sectionBaselines.map(row => [row.templateId, row]));
  if (sectioned.previousIds?.size) compileCtx.previousIds = sectioned.previousIds;
  Object.assign(compileCtx, sectioned.dosing ?? {}); // 745
  // 745: a plan after a plan: one question before anything is built, then the answer really changes the plan
  const previousPlan = sectioned.previousPlan ?? null, tablesOnly = isObj(rawInput) && rawInput.fullTables === true;
  let continuationAsk = null; const continuationFixes = [];
  if (isObj(input?.continuation) && !continuation) input = { ...input, continuation: (({ applied: _a, ...rest }) => rest)(input.continuation) }; // only the server writes what it applied
  if (previousPlan && Array.isArray(input?.templates) && typeof deps.resolveExercise?.rows === 'function') {
    const { answer, problem } = continuationAnswer(input.continuation), rest = answer?.settings ?? {};
    if (!answer) continuationAsk = tablesOnly ? null : continuationQuestion({ plan: previousPlan, goal: profileData?.primaryGoal ?? input.goal, problem });
    else if (answer.change === 'settings' && !Object.values(rest).some(value => value !== undefined && value !== null)) continuationAsk = settingsQuestion();
    else {
      if (text(rest.goal) && input.goal !== rest.goal) input = { ...input, goal: rest.goal };
      if (Number.isSafeInteger(rest.sessionMinutes)) input = { ...input, maxSessionMinutes: rest.sessionMinutes };
      continuationFixes.push(...settingsIssues(answer, input));
      if (answer.applied?.key !== answerKey(answer)) {
        if (answer.applied) input = undoRefresh(input, answer.applied);
        const rmOf = row => oneRepMaxOf({ oneRepMaxLayers: oneRepMaxLayersList }, { id: row.id, actionLibraryId: row.actionLibraryId, title: row.title, groupTitle: row.groupTitle })?.value ?? null;
        const isAccessory = title => ACCESSORY_PATTERNS.has(movementPattern(title).pattern);
        let performance = [];
        // 745: asking for a continuation covers a limited read of the previous cycle (server instructions); a refusal works at once
        let facts = []; if (typeof deps.memoryFacts === 'function') { try { facts = await deps.memoryFacts(input.profile) ?? []; } catch { facts = []; } }
        const refused = historyRefused({ answer, profileData, intake: input.intakeAnswers, facts });
        if (!refused && typeof deps.previousPerformance === 'function') {
          const rows = previousPlan.recent.flatMap(program => program.mainDoses).map(dose => deps.resolveExercise(dose.actionLibraryId)).filter(row => row?.status === 'resolved');
          const ids = [...new Set([...rows].sort((a, b) => Number(isAccessory(a.groupTitle)) - Number(isAccessory(b.groupTitle))).map(row => row.id))].slice(0, 6);
          try { performance = await deps.previousPerformance({ profile: input.profile, ids, since: [...(previousPlan.history?.completed ?? [])].filter(row => previousPlan.programs.some(program => program.code === row.code))[0]?.date ?? previousPlan.history?.completed?.[0]?.date ?? null }) ?? []; } catch { performance = []; }
        }
        let owned = new Set(); if (typeof deps.ownedAccessoryIds === 'function' && answer.change !== 'same') { try { owned = new Set(await deps.ownedAccessoryIds(input.profile) ?? []); } catch { owned = new Set(); } }
        const done = refreshPlan(input, { answer: input.continuation, plan: previousPlan, resolve: deps.resolveExercise, performance, helpers: { owned, historyRefused: refused, isAccessory, rmOf, tooLow: implausiblyLow, noExtraSets: isBodyCompositionGoal(input.goal ?? ''), likes: [profileData?.exercisePreferences, input.intakeAnswers?.exercisePreferences],
          exclusions: [...rotationExclusions(profileData, input?.intakeAnswers), ...restricted], levelUp: (title, percent, reps, rir, preset) => loadLevelUp({ title, loadType: 'smart-rm', ...(preset ? { smartRmPresetName: preset } : {}) }, percent, reps, rir, input.goal ?? '') } });
        input = { ...done.input, continuation: { ...input.continuation, applied: done.applied } };
      }
      if (typeof deps.noteContinuation === 'function') await deps.noteContinuation({ profile: input.profile, startDate: input.startDate, change: answer.change });
      sectioned.autoFixes.push({ code: 'continuation_applied', change: answer.change, exercises: input.continuation.applied.swaps.length, doses: input.continuation.applied.doses.length });
    }
  }
  else if (!previousPlan && typeof deps.noteContinuation === 'function' && Array.isArray(input?.templates)) await deps.noteContinuation({ profile: input.profile, startDate: input.startDate, change: 'none' });
  // 711: sources given only by PMID (+ assessment) get title/publicationDate/url/researchBatchIds copied from fresh batches.
  if (Array.isArray(input?.sharedEvidence) && input.sharedEvidence.length && typeof deps.recentResearch === 'function') {
    let batches = [];
    try { batches = (await deps.recentResearch()) ?? []; } catch { batches = []; }
    const filled = fillSourceMetadata(input.sharedEvidence, batches);
    if (filled.ids.length) { input = { ...input, sharedEvidence: filled.sources }; sectioned.autoFixes.push({ code: 'source_metadata_filled', ids: filled.ids, fields: filled.fields }); }
  }
  holder.key = createHash('sha256').update(JSON.stringify({ input, verbose, fullTables: isObj(rawInput) && rawInput.fullTables === true, ...(rawInput?.refreshSources === true ? { refreshSources: Date.now() } : {}) })).digest('hex');
  const last = continuation && cache ? cache.get(rawInput.cycleDraftRef) : null;
  if (last && last.key === holder.key && (!last.expiresAt || Date.parse(last.expiresAt) > Date.now())) {
    return { tool: 'gm_coach_build_cycle', status: last.status, unchanged: true, cycleDraftRef: rawInput.cycleDraftRef, ...(last.cyclePreviewId ? { cyclePreviewId: last.cyclePreviewId, expiresAt: last.expiresAt } : {}),
      note: 'Wejście bez zmian od poprzedniego wywołania: wynik (tabele, propozycje, kroki) jak poprzednio — bez ponownego przeliczenia. Pełny wynik: verbose:true.', ...(last.nextCall ? { nextCall: last.nextCall } : {}), nextAction: last.nextAction ?? 'Pokaż użytkownikowi poprzedni wynik i zapytaj o wybór.', scientificApproval: false, writeReady: false };
  }
  // 717: accepted move_ex / add_ex change the compact templates (entryIds frozen) before compiling.
  const draftInput = input;
  // 720 (live 1.0.717: e13 rejected by label, a non-confirming batch, 13 sources after a merge): sources are normalized for
  // compiling only (the draft keeps the chat's ids): batches that confirm none of the covered categories are dropped when
  // another listed batch does (batch_id_dropped); above 12 sources those no decision cites are dropped; ids outside e1–e12
  // are renumbered to free eN with every decision reference rewritten (evidence_ids_renumbered).
  if (Array.isArray(input?.sharedEvidence) && input.sharedEvidence.length) {
    const norm720 = normalizeSharedSources(input.sharedEvidence, input.sharedDecisionEvidence, typeof deps.recentResearch === 'function' ? await Promise.resolve().then(() => deps.recentResearch()).catch(() => []) ?? [] : []);
    if (norm720.fixes.length) { input = { ...input, sharedEvidence: norm720.sources, ...(norm720.decisions ? { sharedDecisionEvidence: norm720.decisions } : {}) }; sectioned.autoFixes.push(...norm720.fixes); }
  }
  // 717: exercises added by an accepted add_ex/move_ex are not offered +1 sets again (no second proposal round).
  const exerciseMoves = applyExerciseSuggestions(input, deps.resolveExercise);
  input = exerciseMoves.input;
  // 726: accepted superset:<template>:<entryA>+<entryB> (pairs proposed from the catalog cable setup).
  const supersetMoves = applySupersetSuggestions(input);
  input = supersetMoves.input;
  sectioned.autoFixes.push(...supersetMoves.notApplied, ...supersetMoves.applied.map(row => ({ code: 'suggestion_accepted', suggestion: row.suggestion })));
  // 745: pain, prohibitions and illness: one question at most, then the exercises change for the same muscle and the dose gets careful
  const painAsked = !(isObj(rawInput) && rawInput.fullTables === true) && Array.isArray(draftInput?.templates) ? movementQuestion({ input: draftInput, templates: input.templates, profileData, resolve: deps.resolveExercise }) : null;
  const usualInput = input, adaptation = painAsked ? { report: null } : adaptToLimitations(input, { text: injuryText, resolve: deps.resolveExercise, exclusions: rotationExclusions(profileData, input?.intakeAnswers) });
  if (adaptation.input) { input = adaptation.input; injuryText = adaptation.text; }
  let painPlan = adaptation.report?.out ? { painPlan: adaptation.report.out } : {};
  if ((isObj(input?.movementReview) || isObj(input?.healthReading) || adaptation.report) && injuryText) input = { ...input, intakeAnswers: { ...(isObj(input.intakeAnswers) ? input.intakeAnswers : {}), injuryLimitations: injuryText } };
  // 745: circuits (template.circuit, circuit:<template>, circuits:"auto"); without a request only proposals
  let beforeCircuits = input, circuitFit = {}; const circuitContext = { mild: adaptation.report?.mildEntries ?? null, resolveExercise: deps.resolveExercise, profileData: injuryText ? { ...profileData, injuryLimitations: injuryText } : profileData };
  let circuits = applyCircuits(beforeCircuits, circuitContext);
  input = circuits.input;
  const addedEntries = new Set(exerciseMoves.applied.map(row => /^(?:add_ex:([^:]+)|move_ex:[^:]+:\d+:([^:]+))/.exec(row.suggestion)).map((m, i) => m ? (m[1] ?? m[2]) + ':' + exerciseMoves.applied[i].entryId : null).filter(Boolean));
  sectioned.autoFixes.push(...exerciseMoves.notApplied, ...exerciseMoves.applied.map(row => ({ code: 'suggestion_accepted', suggestion: row.suggestion, entryId: row.entryId })));
  // 745: names the user confirmed as pain-free travel with the plan (preview, write and every later check read this text)
  if (adaptation.report?.carefulEntries?.size || adaptation.report?.changes?.length) Object.assign(compileCtx, { carefulEntries: adaptation.report.carefulEntries, mildEntries: adaptation.report.mildEntries, usualInput: { ...usualInput, ...(isObj(input.intakeAnswers) ? { intakeAnswers: input.intakeAnswers } : {}) }, setHeirs: adaptation.report.heirs });
  let compiled = compileBuildCycle(input, compileCtx);
  let usedCtx = compileCtx;
  // 707: ambiguous variants with no basis yet → the server itself reads the previous cycle (saved templates of the
  // calendar before startDate, identity view only) and picks the variant used there for EVERY template, then recompiles.
  let previousPlanRead = null;
  if (compiled.issues.some(issue => issue.code === 'exercise_ambiguous') && typeof deps.loadPreviousVariants === 'function') {
    try { previousPlanRead = await deps.loadPreviousVariants({ startDate: input?.startDate, profile: input?.profile }); } catch (error) { previousPlanRead = { ids: new Set(), status: 'unavailable: ' + String(error?.message ?? error).slice(0, 120) }; }
    const ids = previousPlanRead?.ids instanceof Set ? previousPlanRead.ids : new Set();
    if (ids.size) { usedCtx = { ...compileCtx, preferredActionIds: new Set([...(deps.preferredActionIds instanceof Set ? deps.preferredActionIds : []), ...ids]) }; compiled = compileBuildCycle(input, usedCtx); }
  }
  // 745: the goal and pain/restrictions are settled before any research; the draft keeps everything sent so far
  if (!(isObj(rawInput) && rawInput.fullTables === true) && Array.isArray(draftInput?.templates)) {
    // 745: goal, interview and the previous plan in one round; the preview refuses an incomplete interview anyway, only later
    let interview = null; const painFirst = painAsked?.status === 'needs_answer' ? painAsked : null; // 745: a question about pain goes in the same round; a stop always stands alone
    if (typeof deps.interviewAudit === 'function' && (!painAsked || painFirst)) { try { interview = interviewQuestion(await deps.interviewAudit(input)); } catch { interview = null; } }
    const goalAsked = interview?.sections.includes('goal_focus') ? null : (compiled.args || (!text(input.goal) && typeof deps.profileData === 'function') ? goalQuestion({ goal: input.goal ?? input.intakeAnswers?.primaryGoal ?? deps.primaryGoal, args: compiled.args, undo: goalKey ? ['undo:goal:' + goalKey] : [] }) : null);
    const asked = painFirst && (interview || continuationAsk) ? joinQuestions([painFirst, interview, goalAsked, continuationAsk]) : painAsked ?? adaptation.report?.nothingLeft ?? (interview || continuationAsk ? joinQuestions([interview, goalAsked, continuationAsk]) : goalAsked);
    if (asked) {
      const saved = deps.draftStore ? await deps.draftStore.save({ ...draftInput, _buildMeta: { ...(previous ?? {}), basis: basis.snapshot() } }) : null;
      const own = { ...(typeof input.profile === 'string' ? { profile: input.profile } : {}), ...(saved ? { cycleDraftRef: saved.cycleDraftRef } : {}) };
      const bind = call => call ? { ...call, arguments: { ...own, ...call.arguments } } : call;
      return { tool: 'gm_coach_build_cycle', ...(saved ? { cycleDraftRef: saved.cycleDraftRef, cycleDraftRefExpiresAt: saved.expiresAt } : {}), ...withAskText(asked),
        ...(asked.question ? { question: { ...asked.question, ...(asked.question.options ? { options: asked.question.options.map(row => row.call ? { ...row, call: bind(row.call) } : row) } : {}) } } : {}), ...(asked.questions ? { questions: asked.questions.map(question => question.options ? { ...question, options: question.options.map(row => row.call ? { ...row, call: bind(row.call) } : row) } : question) } : {}), ...(asked.answerCall ? { answerCall: bind(asked.answerCall) } : {}), ...(asked.nextCall ? { nextCall: bind(asked.nextCall) } : {}), scientificApproval: false, writeReady: false };
    }
  }
  // 726: catalog unilateral flags (Speediance runs each set per side) before any time estimate of this call; the same
  // catalog detail gives each exercise's cable setup (arm position, accessories, bench angle) for superset pairing.
  const setupMap = new Map();
  if (compiled.args && typeof deps.unilateralLookup === 'function') {
    const lookup = currentUnilateralLookup();
    const ids = new Set();
    for (const holderOf of [...(compiled.args.sessionTemplates ?? []), ...(compiled.args.sessions ?? [])]) for (const exercise of holderOf?.plan?.exercises ?? []) if (Number.isSafeInteger(exercise?.id) && !lookup?.has(exercise.id)) ids.add(exercise.id);
    if (lookup && ids.size) { try { const found = await deps.unilateralLookup([...ids], input?.profile); if (found instanceof Map) for (const [id, row] of found) { const flag = typeof row === 'boolean' ? row : row?.isUnilateral; if (typeof flag === 'boolean') lookup.set(id, flag); if (row && typeof row === 'object' && row.setup) setupMap.set(id, row.setup); } } catch { /* unknown flags: title rule only */ } }
  }
  // 745: a circuit never pushes a session over the time limit: shorter first, then ordinary sets
  if (circuits.applied.length && compiled.args && Number.isSafeInteger(input?.maxSessionMinutes)) {
    const over = args => new Set((args ? checkPlanDraft(args, { primaryGoal: input?.goal, maxSessionMinutes: input.maxSessionMinutes }).issues : []).filter(issue => issue.code === 'time_budget').map(issue => String(issue.sessionId).slice(0, String(issue.sessionId).lastIndexOf('.'))));
    let late = over(compiled.args), tight = 0; const tooLong = () => circuits.applied.filter(row => late.has(row.templateId));
    while (tooLong().length && tight < 4) {
      const dropped = ++tight < 4 ? new Set() : new Set(tooLong().map(row => row.templateId).filter(id => !over(compileBuildCycle(beforeCircuits, usedCtx).args).has(id)));
      circuitFit = { tight: Math.min(tight, 3), dropped };
      circuits = applyCircuits(beforeCircuits, { ...circuitContext, ...circuitFit }); input = circuits.input;
      compiled = compileBuildCycle(input, usedCtx); late = over(compiled.args);
    }
  }
  // 739 (live on 1.0.736: supersets needing a cable height change): 736 compared only the declared setupKey labels.
  // Since 738 the preview checks the physical setup (assertSupersetSetupCompatibility) and rejects the whole plan; here the
  // build splits such pairs into separate sets before the preview (same physical rule), with an autoFix note.
  if (circuits.notes.length) compiled.autoFixes = [...(compiled.autoFixes ?? []), ...circuits.notes];
  if (compiled.args && setupMap.size && typeof unpairIncompatibleSupersets === 'function') {
    const unpaired = unpairIncompatibleSupersets(compiled.args, id => setupMap.get(id) ?? null);
    if (unpaired.length) {
      // 745: every later compile of this call knows the split, also for the dose of the second exercise
      usedCtx = { ...usedCtx, splitSupersets: new Set(unpaired.map(row => row.key)) };
      compiled = compileBuildCycle(input, usedCtx);
      sectioned.autoFixes.push(...unpaired.map(({ key: _k, ...row }) => row));
    }
  }
  // 745: without maxSessionMinutes the session time of the interview or the stored profile limits what the server adds. It never blocks a
  // plan here: only maxSessionMinutes is checked as an error below.
  const timeLimit = [input?.maxSessionMinutes, input?.intakeAnswers?.sessionMinutes, profileData?.sessionMinutes].find(Number.isSafeInteger) ?? null;
  // 744: the same flags for the preview and for the full tables of the stored preview (the minutes differed by 1–2)
  const fillSides = (args, stored = []) => {
    const lookup = currentUnilateralLookup(); if (!lookup) return;
    for (const [id, flag] of Array.isArray(stored) ? stored : []) lookup.set(id, flag);
    const rows = typeof deps.resolveExercise?.rows === 'function' ? new Map(deps.resolveExercise.rows().map(row => [row.id, row.unilateral])) : new Map();
    for (const t of args.sessionTemplates ?? []) for (const e of t.plan?.exercises ?? []) if (!lookup.has(e.id) && typeof rows.get(e.id) === 'boolean') lookup.set(e.id, rows.get(e.id));
  };
  // 745: one-sided exercises count both sides from the first check, not only after a rotation
  const overTime = (args, limit = timeLimit) => (args && fillSides(args), checkPlanDraft(args, { primaryGoal: input?.goal, maxSessionMinutes: limit }).issues.filter(issue => issue.code === 'time_budget'));
  // 745: the default isolation progress never costs the time limit: in a session over it only the load step stays
  if (compiled.args && timeLimit && compiled.isoTimeSessions?.size) {
    const over = overTime(compiled.args).filter(issue => compiled.isoTimeSessions.has(issue.sessionId)).map(issue => issue.sessionId);
    if (over.length) { usedCtx = { ...usedCtx, isoTimeOff: new Set(over) }; compiled = compileBuildCycle(input, usedCtx); }
  }
  // 745: still over maxSessionMinutes → the plan is shortened step by step (time-fit.mjs)
  let timeFit = {}, closedByTime = new Set(); const progDropped = [], budgetDropped = [];
  const templateOf = sessionId => String(sessionId).slice(0, String(sessionId).lastIndexOf('.')), limitText = Number.isSafeInteger(input?.maxSessionMinutes) ? '' : ', limit z profilu';
  // blocks the preview would refuse as equal (checked after the rotation of nothing: only the doses count)
  const equalBlocks = state => Boolean(state.args) && blockTransitionPrecheck(state.args).some(issue => issue.code === 'block_progression_none');
  // 745: nobody stated any progress and two working blocks would be identical: the preview refuses that, so the server sets the usual progress of
  // those blocks itself and says so. A block described as holding the dose, or hold:isolation, stays as it is.
  const mayProgress = Array.isArray(input.blocks) && !(input.acceptSuggestions ?? []).some(id => /^hold:isolation/.test(id)), autoProgress = [];
  // only the blocks that are equal, one after another: what the coach or the user stated elsewhere stays theirs
  for (let round = 0; compiled.args && mayProgress && round < input.blocks.length; round++) {
    const found = blockTransitionPrecheck(compiled.args).map(issue => input.blocks.find(block => block?.blockId === issue.blockId || String(issue.blockId).startsWith(block?.blockId + '-'))?.blockId).filter(Boolean).map(id => 'prog:' + id).filter(id => !(input.acceptSuggestions ?? []).includes(id)); if (!found.length) break;
    const accept = own => ({ ...own, acceptSuggestions: [...(own.acceptSuggestions ?? []), found[0]] });
    autoProgress.push(found[0]); beforeCircuits = accept(beforeCircuits); input = accept(input); compiled = compileBuildCycle(input, usedCtx);
  }
  if (autoProgress.length) {
    sectioned.autoFixes.push({ code: 'progress_set_by_server', blocks: autoProgress.map(id => id.slice(5)), note: 'Bloki byłyby identyczne, więc serwer ustawił zwykły progres. Inny progres: blocks[].changes; bez progresu: rejectSuggestions ["prog:<blok>"] (wszystkie: "prog:*").' });
  }
  const beforeFit = { input, circuits, beforeCircuits, usedCtx, compiled };
  for (const margin of [0, 2, 4, 6, 9, 12]) {
    if (margin) { ({ input, circuits, beforeCircuits, usedCtx, compiled } = beforeFit); timeFit = {}; closedByTime = new Set(); progDropped.length = 0; budgetDropped.length = 0; }
    if (margin && !Number.isSafeInteger(input?.maxSessionMinutes)) break;
  if (compiled.args && Number.isSafeInteger(input?.maxSessionMinutes) && Array.isArray(beforeCircuits.templates) && typeof deps.resolveExercise?.rows === 'function') {
    const quiet = { overrideAuthorizes: undefined, recordOverride: undefined, appliedOut: undefined }, usual = usedCtx.usualInput;
    const contextFor = twins => ({ ...usedCtx, ...(usual ? { usualInput: twins.reduce((own, change) => change(own), withEntryIds(usual)) } : {}) });
    const build = (next, twins) => { const own = applyCircuits(next, { ...circuitContext, ...circuitFit }), out = compileBuildCycle(own.input, { ...contextFor(twins), ...quiet }); if (out.args) fillSides(out.args); return { compiled: out, circuits: own }; };
    const problemsOf = state => state.compiled.issues.filter(issue => issue.code !== 'block_progression_none').length + (state.compiled.args ? checkPlanDraft(state.compiled.args, { primaryGoal: input?.goal }).issueCount : 0);
    // accepted progress and extra sets give way first (below), so only the plan without them decides whether anything is shortened
    const extras = (input.acceptSuggestions ?? []).filter(id => /^(?:prog|add_set):/.test(id)), plain = extras.length ? { ...beforeCircuits, acceptSuggestions: beforeCircuits.acceptSuggestions.filter(id => !extras.includes(id)) } : beforeCircuits;
    const start = extras.length ? build(plain, []) : { compiled, circuits };
    if (start.compiled.args && overTime(start.compiled.args, Math.max(1, input.maxSessionMinutes - margin)).length) {
      const fitted = fitToTime({ input: plain, state: start, build, secondsOf: longestSeconds, problemsOf, limit: Math.max(1, input.maxSessionMinutes - margin), resolve: deps.resolveExercise, rows: deps.resolveExercise.rows(), exclusions: [...rotationExclusions(profileData, input?.intakeAnswers), ...restricted], preference: [profileData?.supersetPreferences, input?.intakeAnswers?.supersetPreferences].filter(Boolean).join(' '), goal: input?.goal ?? deps.primaryGoal ?? '', wanted: askedFor(input, profileData) });
      if (fitted.notes.length) {
        beforeCircuits = extras.length ? { ...fitted.input, acceptSuggestions: [...(fitted.input.acceptSuggestions ?? []), ...extras.filter(id => !/^add_set:/.test(id) || fitted.input.templates.some(t => id.startsWith('add_set:' + t?.templateId + ':') && t.exercises.some(e => e?.entryId === Number(id.split(':')[2]))))] } : fitted.input;
        circuits = applyCircuits(beforeCircuits, { ...circuitContext, ...circuitFit }); input = circuits.input; usedCtx = contextFor(fitted.twins);
        compiled = compileBuildCycle(input, usedCtx); if (circuits.notes.length) compiled.autoFixes = [...(compiled.autoFixes ?? []), ...circuits.notes];
        closedByTime = fitted.closed; timeFit = { timeFit: timeFitText({ notes: fitted.notes, limit: input.maxSessionMinutes }) };
      }
    }
  }
  // 726: an accepted superset pair is the user's confirmation of that setup: remembered per profile (catalog variant ids).
  if (!margin && compiled.args && supersetMoves.applied.length && typeof deps.keepSupersetPairs === 'function') {
    const pairs = supersetMoves.applied.map(row => { const t = (compiled.args.sessionTemplates ?? []).find(x => x.templateId === row.templateId); const ids = row.entries.map(entry => t?.plan?.exercises?.find(e => e.entryId === entry)?.actionLibraryId); return ids.every(Number.isSafeInteger) ? ids : null; }).filter(Boolean);
    if (pairs.length) { try { await deps.keepSupersetPairs(pairs, input?.profile); } catch { /* memory is best effort */ } }
  }


  const dropAddSet = (id, issue) => { budgetDropped.push({ code: 'suggestion_not_applied', suggestion: id, reason: `time_budget: ${issue.sessionId} ok. ${issue.estimatedWorkMinutes} min > ${issue.maxSessionMinutes} min${limitText}` }); input = { ...input, acceptSuggestions: input.acceptSuggestions.filter(other => other !== id) }; compiled = compileBuildCycle(input, usedCtx); };
  const addSetOver = (over, only = () => true) => [...input.acceptSuggestions].reverse().map(id => { const [, t, entry] = /^add_set:([A-Za-z0-9._-]+):(\d+)/.exec(String(id)) ?? [], issue = t && over.filter(row => templateOf(row.sessionId) === t).at(-1); return issue && only(t, Number(entry)) ? { id, issue } : null; }).find(Boolean);
  // 745: main lifts go first: an accepted extra set of an isolation gives way before a session loses the whole progress step
  const isolationSet = (t, entry) => ISOLATION_PATTERNS.has(movementPattern(compiled.args?.sessionTemplates?.find(row => row.templateId === t)?.plan?.exercises?.find(row => row.entryId === entry)?.title ?? '').pattern);
  // 713: the time limit is hard also for accepted prog:* — a session over it gets only time-free levers (RIR −1, %1RM),
  // else no prog in that session (reported in notApplied with the time). Never needs_fixes because of prog.
  if (compiled.args && timeLimit && (input.acceptSuggestions ?? []).some(id => /^prog:/.test(id))) {
    const progModes = new Map();
    for (let round = 0; round < 24 && compiled.args; round++) {
      const over = overTime(compiled.args).filter(issue => (input.acceptSuggestions ?? []).includes('prog:' + String(issue.sessionId).slice(String(issue.sessionId).lastIndexOf('.') + 1)));
      const next = over.filter(issue => progModes.get(issue.sessionId) !== 'skip');
      if (!next.length) break;
      const extra = addSetOver(next.filter(issue => progModes.get(issue.sessionId) === 'cheap'), isolationSet); if (extra) { dropAddSet(extra.id, extra.issue); continue; }
      for (const issue of next) {
        const mode = PROG_MODE_NEXT[progModes.get(issue.sessionId) ?? 'full'] ?? 'skip';
        progModes.set(issue.sessionId, mode);
        if (mode === 'skip') progDropped.push({ code: 'suggestion_not_applied', suggestion: 'prog:' + String(issue.sessionId).slice(String(issue.sessionId).lastIndexOf('.') + 1), reason: `time_budget: ${issue.sessionId} ok. ${issue.estimatedWorkMinutes} min > ${issue.maxSessionMinutes} min${limitText} (prog pominięty w tej sesji)` });
      }
      usedCtx = { ...usedCtx, progModes };
      compiled = compileBuildCycle(input, usedCtx);
    }
    const trimmed = [...progModes].filter(([, mode]) => mode !== 'skip').map(([sessionId, mode]) => sessionId + (mode === 'cheap' ? ' (60 s + bez serii/powt.)' : mode === 'trim2' ? ' (60 s)' : ' (−15 s)'));
    if (trimmed.length) progDropped.push({ code: 'isolation_rest_shortened', sessions: trimmed, note: 'Limit czasu: przerwy izolacji skrócone (min. 60 s, bez przerw przed drop setem), zanim progresja została ograniczona.' });
  }
  // 712: an accepted add_set that pushes its session over maxSessionMinutes is not applied (last accepted first) and reported.
  if (compiled.args && timeLimit && Array.isArray(input.acceptSuggestions)) for (let round = 0; round < 16 && compiled.args; round++) {
    const hit = addSetOver(overTime(compiled.args)); if (!hit) break; dropAddSet(hit.id, hit.issue);
  }
    // the default progress of the isolations gives way here too, when the shortened plan still leaves no minute for it
    const late = compiled.args && Number.isSafeInteger(input?.maxSessionMinutes) ? overTime(compiled.args).map(issue => issue.sessionId) : [];
    if (late.some(id => compiled.isoTimeSessions?.has(id))) { usedCtx = { ...usedCtx, isoTimeOff: new Set([...(usedCtx.isoTimeOff ?? []), ...late]) }; compiled = compileBuildCycle(input, usedCtx); }
    if (compiled.args && Number.isSafeInteger(input?.maxSessionMinutes) && timeFit.timeFit && overTime(compiled.args).length) continue;
    // an accepted progress that no longer fits anywhere would leave equal blocks: the plan is shortened by a few minutes more
    const heldByTime = (usedCtx.isoTimeOff?.size > 0 && (beforeFit.input.acceptSuggestions ?? []).some(id => /^prog:/.test(id))) || progDropped.some(row => /^prog:/.test(row.suggestion ?? '') || row.code === 'isolation_rest_shortened') || compiled.autoFixes?.some(fix => fix.code === 'progression_held' && fix.heldRows?.some(row => row.timeLimited));
    if (!heldByTime || !equalBlocks(compiled)) break;
  }
  // 745: an accepted progress whose usual levers are used up (a reduction without added sets, only isolations after a restriction, a very short
  // session) still gets a real one: heavier with fewer repetitions, a shorter rest of isolations, a repetition more. The check itself is unchanged.
  const stated = (input.acceptSuggestions ?? []).some(id => /^prog:/.test(id));
  if (compiled.args && (stated || mayProgress)) for (let round = 0; round < 6 && equalBlocks(compiled); round++) {
    const next = furtherProgress(input, compiled.args, blockTransitionPrecheck(compiled.args).map(issue => issue.blockId), usedCtx.carefulEntries);
    let better = null;
    for (const blocks of next) {
      const trial = compileBuildCycle({ ...input, blocks }, { ...usedCtx, overrideAuthorizes: undefined, recordOverride: undefined, appliedOut: undefined });
      if (!trial.args || trial.issues.length > compiled.issues.length || (Number.isSafeInteger(input.maxSessionMinutes) && overTime(trial.args).length) || blockTransitionPrecheck(trial.args).length >= blockTransitionPrecheck(compiled.args).length) continue;
      better = blocks; break;
    }
    if (!better) break;
    input = { ...input, blocks: better }; compiled = compileBuildCycle(input, usedCtx);
    if (!stated && !round) sectioned.autoFixes.push({ code: 'progress_set_by_server', note: 'Bloki byłyby identyczne, więc serwer ustawił najmniejszy realny progres. Inny progres: blocks[].changes; bez progresu: rejectSuggestions ["prog:<blok>"] (wszystkie: "prog:*").' });
  }
  // 745: wrist flexion and extension by default; decided last, so accepted sets and progress keep their time
  const forearmHelpers = { rankOf: row => rankOfEntry(row, deps.resolveExercise), compile: next => compileBuildCycle(next, { ...usedCtx, overrideAuthorizes: undefined, recordOverride: undefined }), minutesOf: args => longestSessions(args),
    overLimit: args => new Set(overTime(args).map(issue => templateOf(issue.sessionId))), muscleOf: title => movementPattern(title).muscle };
  const forearmGoal = input?.goal ?? deps.primaryGoal ?? '';
  // 745: „almost the same” adds nothing the previous plan did not have
  const forearms = decideForearms({ closed: closedByTime, input: previousPlan && input.continuation?.change === 'same' ? { ...input, acceptSuggestions: [...(input.acceptSuggestions ?? []), 'hold:forearms'] } : input, compiled, goalFits: ['hypertrophy', 'strength'].includes(goalClass(forearmGoal)) || (goalClass(forearmGoal) === 'mixed' && /sił|strength|hipertrof|hypertroph|mięś|muscle/iu.test(forearmGoal)),
    catalogRows: typeof deps.resolveExercise?.rows === 'function' ? deps.resolveExercise.rows() : [], exclusions: usedCtx.unitExclusions ?? [], profileTexts: [profileData, input?.intakeAnswers], limit: timeLimit, preferredIds: usedCtx.preferredActionIds, careful: isCarefulStart(compileCtx), healed: Boolean(injuryText) && readLimitations(injuryText).recovered, helpers: forearmHelpers });
  if (forearms.pain) painPlan = { painPlan: { ...painPlan.painPlan, forearms: 'Domyślnych ćwiczeń przedramion nie dodaję, bo nadgarstek, łokieć lub przedramię jest zgłoszone jako bolące. Gdy przestanie boleć, powiedz „już nie boli”: wrócą, najpierw lżej. (movementReview.recovered:true)' } };
  if (forearms.rows.length) { input = addForearmRows(input, forearms.rows, forearmHelpers); compiled = forearms.compiled; }
  if (forearms.fix) compiled.autoFixes.push(forearms.fix);
  const appliedSuggestions = { ...compileCtx.appliedOut };
  compiled.autoFixes.push(...progDropped, ...budgetDropped);
  if (previousPlanRead) compiled.autoFixes.unshift({ code: 'previous_plan_variants_read', programCodes: previousPlanRead.codes?.length ?? 0, actionLibraryIds: previousPlanRead.ids?.size ?? 0, ...(previousPlanRead.status ? { status: previousPlanRead.status } : {}) });
  compiled.autoFixes.unshift(...sectioned.autoFixes);
  // 711: one grouped autoFix for continuation %1RM reasons (live: 91 sets).
  const reasonFixes = compiled.autoFixes.filter(fix => fix.code === 'percent_reason_filled');
  if (reasonFixes.length > 1) { const at = compiled.autoFixes.indexOf(reasonFixes[0]); compiled.autoFixes = compiled.autoFixes.filter(fix => fix.code !== 'percent_reason_filled'); compiled.autoFixes.splice(at, 0, { code: 'percent_reason_filled', sets: reasonFixes.reduce((sum, fix) => sum + fix.sets, 0), exercises: reasonFixes.length, percent1RM: [...new Set(reasonFixes.flatMap(fix => fix.percent1RM))], sources: [...new Set(reasonFixes.map(fix => fix.source))], note: '%1RM równe dawce tego ćwiczenia w poprzednim planie roboczym: percentReason = kontynuacja (możesz nadpisać).' }); }
  // 712: one grouped autoFix for continuation start doses (%1RM carried from the previous plan).
  const carriedFixes = compiled.autoFixes.filter(fix => fix.code === 'percent_from_previous_plan');
  if (carriedFixes.length > 1) { const at = compiled.autoFixes.indexOf(carriedFixes[0]); compiled.autoFixes = compiled.autoFixes.filter(fix => fix.code !== 'percent_from_previous_plan'); compiled.autoFixes.splice(at, 0, { ...carriedFixes[0], templateId: undefined, exercise: undefined, sets: carriedFixes.reduce((sum, fix) => sum + fix.sets, 0), exercises: carriedFixes.length, percent1RM: [...new Set(carriedFixes.map(fix => fix.percent1RM))], source: [...new Set(carriedFixes.map(fix => fix.source))].join(', ').slice(0, 200) }); }
  // 717: one grouped autoFix for graded ramp-ups.
  const rampFixes = compiled.autoFixes.filter(fix => fix.code === 'warmup_ramp_graded');
  for (const code of ['warmup_ramp_added', 'warmup_ramp_needs_1rm']) {
    const group = compiled.autoFixes.filter(fix => fix.code === code);
    if (group.length < 2) continue;
    const at = compiled.autoFixes.indexOf(group[0]);
    compiled.autoFixes = compiled.autoFixes.filter(fix => fix.code !== code);
    compiled.autoFixes.splice(at, 0, { code, templates: group.length, steps: group.slice(0, 6).map(fix => `${fix.templateId} ${fix.title}${fix.to ? ': ' + fix.to : ''}${fix.estimate ? ' (z szacowanego 1RM)' : ''}`), note: group[0].note });
  }
  if (rampFixes.length > 1) { const at = compiled.autoFixes.indexOf(rampFixes[0]); compiled.autoFixes = compiled.autoFixes.filter(fix => fix.code !== 'warmup_ramp_graded'); compiled.autoFixes.splice(at, 0, { code: 'warmup_ramp_graded', exercises: rampFixes.length, steps: rampFixes.slice(0, 4).map(fix => `${fix.templateId} ${fix.title}: ${fix.from} → ${fix.to}`), note: 'Serie wstępne z poprzedniego planu/serwera (1 krok) → 2–3 kroki ~40/60/80% kg roboczego; jawną rozgrzewkę podaj w rows.' }); }
  // 714: one grouped autoFix for server-filled RIR (ramp-up/stretching rep sets RIR 4, drop rows the RIR of their work set).
  // 720: one grouped row for the doses the server filled (fields from the previous plan / by role).
  const doseFixes = compiled.autoFixes.filter(fix => fix.code === 'dose_filled');
  if (doseFixes.length) {
    const at = compiled.autoFixes.indexOf(doseFixes[0]);
    const count = key => Object.fromEntries(['reps', 'durationSec', 'restSec', 'rir'].map(field => [field, doseFixes.filter(fix => (fix[key] ?? []).includes(field)).length]).filter(([, n]) => n));
    compiled.autoFixes = compiled.autoFixes.filter(fix => fix.code !== 'dose_filled');
    const prev = count('fromPrevious'), role = count('byRole');
    if (Object.keys(prev).length) compiled.autoFixes.splice(at, 0, { code: 'dose_from_previous_plan', exercises: doseFixes.filter(fix => fix.fromPrevious).length, fields: prev, note: 'jak w poprzednim planie; inne jawnie' });
    if (Object.keys(role).length) compiled.autoFixes.splice(at, 0, { code: 'dose_default_role', exercises: doseFixes.filter(fix => fix.byRole).length, fields: role, note: 'wg roli: wielostaw. RIR 2, 150/120 s; izolacje RIR 1, 75 s; core 1. szczebel/30 s; inne jawnie' });
  }
  const rirFixes = compiled.autoFixes.filter(fix => fix.code === 'rir_default_filled');
  if (rirFixes.length > 1) { const at = compiled.autoFixes.indexOf(rirFixes[0]); compiled.autoFixes = compiled.autoFixes.filter(fix => fix.code !== 'rir_default_filled'); compiled.autoFixes.splice(at, 0, { code: 'rir_default_filled', exercises: rirFixes.length, warmupSets: rirFixes.reduce((sum, fix) => sum + (fix.warmupSets ?? 0), 0), warmupRir: 4, dropSets: rirFixes.reduce((sum, fix) => sum + (fix.dropSets ?? 0), 0), titles: [...new Set(rirFixes.map(fix => fix.title))].slice(0, 8), note: 'Serie wstępne i rozciąganie na powtórzenia: RIR 4; drop set: RIR poprzedniej serii roboczej. Inną wartość podaj jawnie (rir).' }); }
  // 740 (live 1.0.739: fullTables showed the plan WITHOUT rotation while cyclePreviewId held the rotated one): one rotation
  // function for tables and preview; after a preview the tables come from exactly the previewed plan (digest checked).
  const rotationPref = rotationPreference(input), planGoal = input?.goal ?? deps.primaryGoal ?? '';
  const rotationOptions = { resolveExercise: deps.resolveExercise, preference: rotationPref, exclusions: [...rotationExclusions(profileData, input?.intakeAnswers), ...restricted], oneRepMaxOf: row => oneRepMaxOf({ oneRepMaxLayers: oneRepMaxLayersList }, row), goal: planGoal, customizeLoads: Array.isArray(input?.acceptSuggestions) && input.acceptSuggestions.includes('loads:customize'),
    ...(input.continuation?.applied && previousPlan && input.continuation.change !== 'same' ? { extraAccessories: input.continuation.applied.owned ?? [], avoidKeys: new Set(previousPlan.programs.flatMap(program => [...program.mainDoses.map(row => row.actionLibraryId), ...[...program.warmup, ...program.stretching].map(row => row.exercise)]).map(id => deps.resolveExercise(id)).filter(row => row?.status === 'resolved').map(row => titleKey(row.groupTitle ?? row.title))) } : {}),
    preferredIds: new Set([...(deps.preferredActionIds instanceof Set ? deps.preferredActionIds : []), ...(sectioned.previousIds ?? [])]) };
  // 742: what the choice of replacements depends on; the same key = the replacements of the last preview stay
  const pinKey = compiled.args ? createHash('sha256').update(JSON.stringify([rotationPref.parts, rotationOptions.exclusions.map(rule => rule.id), planGoal, oneRepMaxLayersList.slice(0, 3), (compiled.args.sessionTemplates ?? []).map(t => [t.templateId, (t.plan?.exercises ?? []).map(e => [e.entryId, e.actionLibraryId, e.section, e.loadType]), t.plan?.supersetBlocks ?? null]), (compiled.args.blocks ?? []).map(b => [b.blockId, b.weeks, b.templateIds ?? null])])).digest('hex') : null;
  const keptPins = basis.pins?.key === pinKey ? basis.pins : null;
  const banned = new Map(), slowSlots = new Map(); // 745: replacements that pushed a session over the time limit; kept for every later rotate of this call
  const rotateOnce = asked => {
    const reverted = new Map([...(keptPins?.reverted ?? []), ...slowSlots, ...asked]);
    const out = applyAccessoryRotation(compiled.args, { ...rotationOptions, reverted, banned, pins: keptPins ? new Map(keptPins.rows.map(row => [row.slot, row])) : null });
    out.args = applyReturnWeek(out.args, compiled.returnWeek); // 745: after the rotation, so the week is not a rotation block
    const limited = limitPlan(out.args, usedCtx, planGoal); out.args = limited.args; out.report.machineLimit = limited.rows; // 745: the replacements have their own 1RM
    // the minutes of the tables need the one-/two-sided flag of every new exercise
    if (out.report.applied.length) fillSides(out.args);
    return out;
  };
  const rotate = asked => {
    let out = rotateOnce(asked); if (!timeLimit || !out.report.applied.length) return out;
    const splitId = id => { const text = String(id), dot = text.lastIndexOf('.'); return [text.slice(0, dot), text.slice(dot)]; };
    const before = new Set(overTime(applyReturnWeek(compiled.args, compiled.returnWeek)).map(issue => issue.sessionId));
    // sessions that only the rotation made too long
    const late = () => { const own = new Map(out.report.applied.map(row => [row.cloneId, row.templateId])); return overTime(out.args).filter(issue => { const [t, block] = splitId(issue.sessionId); return own.has(t) && !before.has(own.get(t) + block); }); };
    for (let round = 0; round < 24; round += 1) {
      const [issue] = late(); if (!issue) break;
      const [cloneId] = splitId(issue.sessionId), swaps = out.report.applied.filter(row => row.cloneId === cloneId && !row.mode);
      const source = compiled.args.sessionTemplates.find(t => t.templateId === out.report.applied.find(row => row.cloneId === cloneId).templateId);
      // the position whose old exercise saves most minutes gets another replacement, after three tries its old exercise
      const minutesWithout = swap => { const trial = { ...out.args, sessionTemplates: out.args.sessionTemplates.map(t => t.templateId !== cloneId ? t : { ...t, plan: { ...t.plan, exercises: t.plan.exercises.map(e => e.entryId === swap.entryId ? source.plan.exercises.find(x => x.entryId === e.entryId) ?? e : e) } }) }; return overTime(trial).find(row => row.sessionId === issue.sessionId)?.estimatedWorkMinutes ?? 0; };
      const ranked = swaps.map(swap => ({ swap, minutes: minutesWithout(swap) })).sort((x, y) => x.minutes - y.minutes), worst = ranked[0]?.swap;
      const slotsOf = worst && round < 16 ? [worst] : out.report.applied.filter(row => row.cloneId === cloneId);
      for (const swap of slotsOf) {
        const slot = swap.templateId + '|' + swap.entryId, used = out.args.sessionTemplates.find(t => t.templateId === cloneId)?.plan.exercises.find(e => e.entryId === swap.entryId)?.actionLibraryId, list = banned.get(slot) ?? new Set();
        if (slotsOf.length === 1 && swap === worst && list.size < 3 && !list.has(used)) { list.add(used); banned.set(slot, list); }
        else slowSlots.set(slot, 'zamienniki wydłużały sesję ponad limit ' + timeLimit + ' min');
      }
      out = rotateOnce(asked);
    }
    out.report.timeKept = banned.size || slowSlots.size ? 'Zamienniki dobrano tak, by sesje mieściły się w ' + timeLimit + ' min.' : null;
    const rest = overTime(out.args); if (rest.length) out.report.overLimit = 'Ponad limit ' + timeLimit + ' min: ' + rest.map(issue => issue.sessionId + ' (ok. ' + issue.estimatedWorkMinutes + ' min)').join(', ') + '. Powiedz o tym użytkownikowi.';
    return out;
  };
  if (isObj(rawInput) && rawInput.fullTables === true && compiled.args && !compiled.issues.some(issue => /^(build_|exercise_|cycle_)/.test(issue.code))) {
    const changedNow = Object.keys(rawInput).some(key => !['cycleDraftRef', 'fullTables', 'verbose', 'profile'].includes(key));
    const record = continuation && !changedNow ? previous?.preview ?? previewRecords.get(deps.draftStore)?.get(rawInput.cycleDraftRef + '|preview') ?? null : null;
    let shown, status;
    if (record?.args) {
      shown = { args: record.args, report: record.report };
      fillSides(record.args, record.sides);
      const digest = planTableDigest(record.args);
      let stored = null; if (typeof deps.previewSource === 'function') { try { stored = await deps.previewSource(record.cyclePreviewId); } catch { stored = null; } }
      const storedDigest = stored ? planTableDigest(stored) : null;
      if (digest !== record.planDigest || (storedDigest !== null && storedDigest !== record.planDigest)) return tablesMismatch(rawInput.cycleDraftRef, record.cyclePreviewId);
      const expired = (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) || (typeof deps.previewSource === 'function' && !stored);
      status = expired ? { previewStatus: 'expired', matchesPreview: false, previewNote: 'Tabele = plan z ostatniego podglądu, ale podgląd wygasł: przed zgodą i zapisem zrób nowy (to samo cycleDraftRef bez fullTables) i pokaż tabele ponownie, jeśli planDigest się zmieni.' } : { previewStatus: 'current', cyclePreviewId: record.cyclePreviewId, matchesPreview: true };
    } else {
      shown = rotate(new Map());
      status = { previewStatus: 'none', matchesPreview: false, previewNote: 'Ta wersja planu nie ma jeszcze podglądu do zapisu: przed zgodą wywołaj gm_coach_build_cycle z cycleDraftRef (bez fullTables), potem pokaż tabele ponownie.' };
    }
    const table = shown.report?.applied?.length ? rotationTable(shown.args, shown.report) : null;
    return bounded({ tool: 'gm_coach_build_cycle', status: 'tables', ...(continuation ? { cycleDraftRef: rawInput.cycleDraftRef } : {}), planDigest: planTableDigest(shown.args), ...status, previewTables: fullTablesOf(compactPreviewTables(shown.args, { verbose: true, previousMain: sectioned.sectionBaselines, oneRepMaxes, estimated: estimatedPositions(shown.report) })), ...(table ? { rotationTable: table } : {}), note: 'Pełne tabele wszystkich sesji szkicu (bez nowego podglądu i zmian). Wklej je użytkownikowi w całości jako tabele Markdown (każda sesja, każdy wiersz) przed pytaniem o zgodę. Wiersz: sekcja|ćwiczenie|serie×dawka (*=serie różne)|RIR %1RM|przerwa|tryb[|kg: =X poprz. plan, ~X szacunek, Smart RM = maszyna]; "=" = wiersz rozgrzewki/rozciągania jak w poprzedniej sesji szablonu; dawka na stronę. min = szacowany czas wg wzoru Speediance (jak w aplikacji: 2,7 s/powt. + przerwa i 10 s na serię, 10 s na ćwiczenie, jednostronne ×2 strony). ' + SMART_RM_LEGEND + (hasSupersets(shown.args) ? ' ' + REST_LEGEND : ''), scientificApproval: false, writeReady: false }, BUILD_VERBOSE_MAX_BYTES);
  }
  // 706: an explicit userOverride naming science_gate skips the science steps here; the preview records the override.
  const scienceSkipped = typeof deps.overrideAuthorizes === 'function' && deps.overrideAuthorizes('science_gate') === true;
  if (!scienceSkipped && compiled.args && Array.isArray(input.sharedEvidence) && typeof deps.precheckEvidence === 'function') {
    compiled.issues.push(...deps.precheckEvidence(input.sharedEvidence, input.sharedDecisionEvidence));
  }
  compiled.issues.push(...continuationFixes);
  const check = compiled.args ? checkPlanDraft(compiled.args, { primaryGoal: input?.goal, maxSessionMinutes: input?.maxSessionMinutes }) : { issues: [], issueGroups: [], warnings: [] };
  const issues = groupPercentReasonIssues([...compiled.issues, ...check.issues.filter(issue => !compiled.issues.some(other => JSON.stringify(other) === JSON.stringify(issue)))]);
  const qualityOpts = { goal: input.goal ?? deps.primaryGoal ?? '', priorities: input.priorities ?? [], inputBlocks: input.blocks, previousMain: sectioned.sectionBaselines };
  const issueKey = issue => JSON.stringify(issue);
  // 707: quality is also computed next to a deload precheck finding (structure is complete then).
  let quality = compiled.args && !compiled.issues.some(issue => issue.code !== 'deload_policy') ? coachingQuality(compiled.args, qualityOpts) : null;
  // 706: a gross coaching-quality block yields only to an explicit userOverride with code coaching_quality (recorded).
  if (quality?.gross && typeof deps.overrideAuthorizes === 'function' && deps.overrideAuthorizes('coaching_quality')) {
    deps.recordOverride?.('coaching_quality', quality.warnings.filter(row => row.severity === 'gross').map(row => row.code + ': ' + row.fix).join(' '));
    quality = { ...quality, gross: false, grossOverriddenByUser: true, warnings: quality.warnings.map(row => row.severity === 'gross' ? { ...row, acceptedByUser: true } : row) };
  }
  // 707: balance warnings → needs_attention with ready +1-set proposals (accepted only by the user via acceptSuggestions).
  // 708: ALL remaining proposals at once — proposals are applied virtually and the quality recomputed until the balance
  // warnings are gone or nothing more can be proposed; what stays weak after all of them is shown as info.
  const BALANCE = new Set(['push_pull_balance', 'pull_push_ratio', 'priority_underdosed', 'volume_low']);
  const suggestions = [], budgetBlocked = [], supersetOffers = [];
  let balanceLeft = [], balanceFix = null;
  if (quality && !quality.gross) {
    const accepted = Array.isArray(input.acceptSuggestions) ? [...input.acceptSuggestions] : [];
    let simArgs = compiled.args, simQuality = quality;
    const simCtx = { ...usedCtx, overrideAuthorizes: undefined, recordOverride: undefined, appliedOut: undefined };
    // 712: progression proposals first (live 1.0.711: none were returned although B3 was flat), then balance in the rest.
    const progSuggestions = [];
    // 711: progression proposals per flat working block (prog:<blockId>), simulated like an acceptance.
    const accepted711 = new Set(accepted);
    const heldNow = heldBlocks(input).all, progBlocks = [...new Set(quality.warnings.filter(row => row.code === 'progression_flat' || row.code === 'continuation_flat' || row.code === 'progression_missing').flatMap(row => row.blocks ?? []))];
    for (const blockId of progBlocks) {
      const id = 'prog:' + blockId;
      if (accepted711.has(id) || heldNow.has(blockId) || progSuggestions.length >= 8) continue; // 745: a refused progress is not offered again
      const sim = compileBuildCycle({ ...input, acceptSuggestions: [...accepted, id] }, simCtx);
      const hit = sim.autoFixes.find(fix => fix.code === 'suggestion_accepted' && fix.suggestion === id);
      if (!sim.args || !hit?.changes) continue;
      const block = sim.args.blocks.find(row => row.blockId === blockId);
      const { examples } = progressionChangesFor(compiled.args.sessionTemplates, { ...block, changes: (compiled.args.blocks.find(row => row.blockId === blockId)?.changes ?? []) }, hit.step, qualityOpts.goal, undefined, { settled: compiled.settled, careful: compileCtx.carefulEntries });
      const flatRow = quality.warnings.find(row => (row.blocks ?? []).includes(blockId) && row.code !== 'progression_missing');
      progSuggestions.push({ id, code: flatRow?.code ?? 'progression_missing', proposal: `${blockId}: progresja ${hit.changes} ćwiczeń głównych (np. ${examples.join('; ')})`, reason: flatRow?.code === 'continuation_flat' ? 'dawka jak w poprzednim planie' : 'bez progresji vs poprzedni blok' + ((quality.warnings.find(row => row.code === 'progression_flat')?.claimed ?? []).some(text => text.startsWith(blockId + ':')) ? ' (opis deklaruje progres)' : '') });
    }
    suggestions.push(...progSuggestions);
    // 712: balance proposals that would push a session over maxSessionMinutes are not offered (reported in balanceFix).
    const limit = Number.isSafeInteger(input.maxSessionMinutes) ? input.maxSessionMinutes : null;
    // 718: +1-set proposals keep a time margin in their session (≈ limit −8%) before more volume is offered.
    const overOf = args => new Set(limit ? checkPlanDraft(args, { primaryGoal: input?.goal, maxSessionMinutes: Math.floor(limit * 0.92) }).issues.filter(issue => issue.code === 'time_budget').map(issue => templateOf(issue.sessionId)) : []);
    // prog:* proposals do not take the 16 balance slots (acceptSuggestions holds up to 24 ids).
    const cap = 16 + progSuggestions.length;
    for (let round = 0; round < 6 && suggestions.length < cap; round++) {
      const fresh = balanceSuggestions(simArgs, simQuality, [...accepted, ...suggestions.filter(row => row.id.startsWith('add_set:')).map(row => row.id)]).filter(row => !suggestions.some(other => other.id === row.id) && !budgetBlocked.some(other => other.id === row.id) && !addedEntries.has(row.templateId + ':' + row.exercise));
      if (!fresh.length) break;
      const take = fresh.slice(0, cap - suggestions.length);
      suggestions.push(...take);
      let sim = compileBuildCycle({ ...input, acceptSuggestions: [...accepted, ...suggestions.filter(row => row.id.startsWith('add_set:')).map(row => row.id)] }, simCtx);
      if (!sim.args) break;
      const over = overOf(sim.args);
      const blocked = take.filter(row => over.has(row.templateId));
      if (blocked.length) {
        budgetBlocked.push(...blocked);
        suggestions.splice(0, suggestions.length, ...suggestions.filter(row => !blocked.includes(row)));
        sim = compileBuildCycle({ ...input, acceptSuggestions: [...accepted, ...suggestions.filter(row => row.id.startsWith('add_set:')).map(row => row.id)] }, simCtx);
        if (!sim.args) break;
      }
      simArgs = sim.args;
      simQuality = coachingQuality(sim.args, qualityOpts);
    }
    balanceLeft = (simQuality?.warnings ?? []).filter(row => BALANCE.has(row.code)).map(row => row.code + (row.muscle ? ':' + row.muscle : '') + (row.push !== undefined ? ` ${row.push}:${row.pull}` : row.sets !== undefined ? ` ${row.sets}` : ''));
    // 712 (live 1.0.711: push:pull 38:24 stayed after all proposals): when the +1-set proposals cannot close the push:pull
    // gap (time limit or no more pull exercises) the result says how many sets to move or which push exercise to swap.
    const pp = (simQuality?.warnings ?? []).find(row => row.code === 'push_pull_balance' && row.push / row.pull > 1.5);
    if (pp) {
      const move = Math.ceil((pp.push - 1.5 * pp.pull) / 2.5);
      const pushRows = (simArgs?.sessionTemplates ?? []).flatMap(t => (t.plan?.exercises ?? []).filter(e => e.section === 'main' && movementPattern(e.title).side === 'push').map(e => ({ templateId: t.templateId, entryId: e.entryId, title: e.title, sets: e.sets.filter(set => set.dropSet !== true).length, pattern: movementPattern(e.title).pattern })));
      const swap = pushRows.filter(row => ['chest_isolation', 'triceps', 'lateral_delt'].includes(row.pattern)).sort((a, b) => b.sets - a.sets)[0] ?? pushRows.sort((a, b) => b.sets - a.sets)[0];
      balanceFix = `push:pull ${pp.push}:${pp.pull}${budgetBlocked.length ? ' (więcej serii > maxSessionMinutes)' : ''}: przenieś ~${move} ${move === 1 ? 'serię' : move < 5 ? 'serie' : 'serii'} z pchających na ciągnące${swap ? ` (np. ${swap.title} ${swap.templateId} −${Math.min(move, Math.max(1, swap.sets - 1))}) albo zamień ${swap.title} na ciągnące` : ''}; jawnie w templates.`;
    }
  }
  // 717: ready proposals instead of info-only lines: rir:align (continuation doses too light for their RIR), move_ex (an
  // exercise whose progression is held by the time limit → a session with spare time) and add_ex (volume still low after the
  // +1-set proposals → the same exercise in a session with spare time). Each is simulated; minutes before→after are given.
  if (quality && !quality.gross && compiled.args) {
    const accepted = Array.isArray(draftInput.acceptSuggestions) ? draftInput.acceptSuggestions : [];
    const minutesOf = args => { const out = new Map(); try { for (const session of expandCycleTemplatesCollect(args).args?.sessions ?? []) { const t = templateOf(session.sessionId); out.set(t, Math.max(out.get(t) ?? 0, Math.ceil(sessionWorkSeconds(session.plan) / 60))); } } catch { /* advisory */ } return out; };
    const limit = Number.isSafeInteger(input.maxSessionMinutes) ? input.maxSessionMinutes : null;
    const base = minutesOf(compiled.args);
    const simCtx = { ...usedCtx, overrideAuthorizes: undefined, recordOverride: undefined, appliedOut: undefined };
    const sim = id => { const moved = applyExerciseSuggestions({ ...draftInput, acceptSuggestions: [...accepted, id] }, deps.resolveExercise); if (moved.notApplied.length) return null; const c = compileBuildCycle(addForearmRows(moved.input, forearms.rows, forearmHelpers), simCtx); return c.args && !c.issues.length ? minutesOf(c.args) : null; };
    // 718: a proposal that adds volume must leave its target session with a margin (≈ limit −8%, e.g. ≤82 of 90 min) and no
    // other session over the limit.
    const margin = limit ? Math.floor(limit * 0.92) : null;
    const fits = (m, target) => m && (!limit || ([...m.values()].every(v => v <= limit) && (!target || (m.get(target) ?? 0) <= margin)));
    const mainOf = t => (t.plan?.exercises ?? []).filter(e => e.section === 'main');
    const groupOf = t => { const sides = mainOf(t).map(e => movementPattern(e.title).side); return sides.filter(x => x === 'lower').length * 2 > sides.length ? 'lower' : 'upper'; };
    const templates717 = compiled.args.sessionTemplates ?? [];
    // 726: supersets from the catalog cable setup for sessions over (or within 3 min of) the time limit, by the profile rule
    // (mat + cable, or cable + cable at the same height and accessories); unknown setup = a question, never a guess.
    if (limit) {
      const tight = new Set([...base].filter(([, minutes]) => minutes > limit - 3).map(([t]) => t));
      if (tight.size) {
        let confirmedPairs = new Set();
        try { confirmedPairs = typeof deps.confirmedSupersetPairs === 'function' ? (await deps.confirmedSupersetPairs(input?.profile)) ?? new Set() : new Set(); } catch { /* none */ }
        const proposed = proposeSupersets(compiled.args, { setupOf: exercise => setupMap.get(exercise.id) ?? null, templateIds: tight, preference: profileData?.supersetPreferences, confirmedPairs, keepApart: (a, b) => goalClass(input?.goal ?? deps.primaryGoal ?? '') === 'strength' && [a, b].every(exercise => exercise.sets[0]?.unit === 'reps' && trainingOrderRank(exercise.title) === 1) });
        // a separate list (needsAttention.supersets): options for the user, not a new round of balance/progression proposals
        // 739: only physically compatible pairs are offered (the preview rejects pairs with an unknown/different setup).
        for (const row of proposed.suggestions.filter(row => !accepted.includes(row.id) && !/potwierdzona wcześniej/.test(row.reason ?? ''))) { const t = row.id.split(':')[1]; supersetOffers.push({ ...row, proposal: row.proposal + ` (≈−${row.savedMinutes} min; ${t} ${base.get(t)} min, limit ${limit})` }); }
      }
    }
    // 718 (eval 1.0.717: shoulder press proposed for the lower-body DA): only sessions of the same part (upper/lower; core any).
    const targetsFor = (sourceTemplate, actionLibraryId, side) => templates717.filter(t => t.templateId !== sourceTemplate && !mainOf(t).some(e => e.actionLibraryId === actionLibraryId) && (side === 'core' || side === 'other' || groupOf(t) === (side === 'lower' ? 'lower' : 'upper')))
      .sort((a, b) => ((groupOf(a) === (side === 'lower' ? 'lower' : 'upper')) ? 0 : 1) - ((groupOf(b) === (side === 'lower' ? 'lower' : 'upper')) ? 0 : 1) || (base.get(a.templateId) ?? 0) - (base.get(b.templateId) ?? 0));
    const light = compiled.rirLight ?? [];
    if (light.length && !accepted.some(id => /^rir:/.test(id))) {
      const ex = light[0];
      suggestions.push({ id: 'rir:align', code: 'rir_dose_light', proposal: `${light.length} ćwiczeń: %1RM kontynuacji lżejszy niż deklarowany RIR (np. ${ex.title} ${ex.percent1RM}%×${ex.reps} przy RIR ${ex.rir} ≈ realnie RIR ${ex.realRir})${ex.toPercent ? ` → %1RM ${ex.percent1RM}→${ex.toPercent} (poziom presetu)` : ''}; alternatywa rir:match = RIR zgodny z dawką`, reason: 'spójność %1RM–RIR (tabela RTS); start z poprzedniego planu bez cichej zmiany' });
    }
    const heldRows = compiled.autoFixes.filter(fix => fix.code === 'progression_held').flatMap(fix => fix.heldRows ?? []).filter(row => row.timeLimited);
    for (const row of heldRows.filter((r, i, all) => all.findIndex(o => o.templateId === r.templateId && o.entryId === r.entryId) === i).slice(0, 3)) {
      for (const target of targetsFor(row.templateId, row.actionLibraryId, movementPattern(row.title).side)) {
        const id = `move_ex:${row.templateId}:${row.entryId}:${target.templateId}`;
        if (accepted.includes(id) || suggestions.some(other => other.id === id)) break;
        const after = sim(id);
        if (!fits(after, target.templateId)) continue;
        suggestions.push({ id, code: 'progression_held_time', proposal: `Przenieś ${row.title} z ${row.templateId} do ${target.templateId}: ${row.templateId} ${base.get(row.templateId)}→${after.get(row.templateId)} min, ${target.templateId} ${base.get(target.templateId)}→${after.get(target.templateId)} min (limit ${limit ?? '-'})`, reason: `progresja ${row.templateId}.${row.blockId} wstrzymana limitem czasu, a ${target.templateId} ma zapas` });
        break;
      }
    }
    // 720 (live 1.0.717: GB 90 min of 90, DA/DB 45–54 min, no move proposed): the longest session at its margin with another
    // session ≥20 min shorter → move_ex of one main exercise (core first, then isolation) to a session of the same part.
    if (limit && base.size > 1 && !suggestions.some(row => /^move_ex:/.test(row.id))) {
      const [hiT, hi] = [...base.entries()].reduce((a, b) => b[1] > a[1] ? b : a);
      const lo = Math.min(...base.values());
      if (hi >= margin && hi - lo >= 20) {
        const src = templates717.find(t => t.templateId === hiT);
        const rank720 = row => row.mp.side === 'core' ? 0 : ISOLATION_PATTERNS.has(row.mp.pattern) ? 1 : 2;
        const cands = (src ? mainOf(src) : []).map(e => ({ e, mp: movementPattern(e.title) })).sort((a, b) => rank720(a) - rank720(b));
        let done720 = false;
        for (const { e, mp } of cands) {
          for (const target of targetsFor(hiT, e.actionLibraryId, mp.side)) {
            const id = `move_ex:${hiT}:${e.entryId}:${target.templateId}`;
            if (accepted.includes(id)) { done720 = true; break; }
            const after = sim(id);
            if (!after || !((after.get(hiT) ?? hi) < hi) || !fits(after, target.templateId)) continue;
            suggestions.push({ id, code: 'session_time_imbalance', proposal: `Przenieś ${e.title} z ${hiT} do ${target.templateId}: ${hiT} ${hi}→${after.get(hiT)} min, ${target.templateId} ${base.get(target.templateId)}→${after.get(target.templateId)} min (limit ${limit})`, reason: `${hiT} na granicy limitu, a najkrótsza sesja ma ${lo} min` });
            done720 = true; break;
          }
          if (done720) break;
        }
      }
    }
    const lows = balanceLeft.map(text => /^volume_low:([a-z_]+) ([\d.]+)$/.exec(text)).filter(Boolean);
    const floor718 = volumeLowThreshold(quality.goal);
    const solved = new Set();
    for (const [textRow, muscle, sets] of lows) {
      const rows = templates717.flatMap(t => mainOf(t).filter(e => movementPattern(e.title).muscle === muscle && e.sets?.[0]?.unit === 'reps').map(e => ({ templateId: t.templateId, actionLibraryId: e.actionLibraryId, title: e.title })));
      const add = Math.min(3, Math.max(2, Math.ceil(floor718 - Number(sets))));
      let done = false;
      for (const row of rows) {
        for (const target of targetsFor(row.templateId, row.actionLibraryId, movementPattern(row.title).side)) {
          const id = `add_ex:${target.templateId}:${row.actionLibraryId}:${add}`;
          if (accepted.includes(id) || suggestions.some(other => other.id === id)) { done = true; break; }
          const after = sim(id);
          if (!fits(after, target.templateId)) continue;
          suggestions.push({ id, code: 'volume_low', proposal: `+${row.title} ${add} serie w ${target.templateId} (${MUSCLE_PL[muscle] ?? muscle} ${sets}→${Number(sets) + add} serii/tydz.; ${target.templateId} ${base.get(target.templateId)}→${after.get(target.templateId)} min)`, reason: `${muscle}: ${sets} serii/tydz., w sesji z zapasem czasu` });
          done = true; break;
        }
        if (done) break;
      }
      if (done) solved.add(textRow);
    }
    balanceLeft = balanceLeft.filter(text => !solved.has(text));
    // 718 (eval 1.0.717: quads 8–9 sets/week from squats only): no knee-extension isolation while quads are under the lower
    // bound → one catalog isolation (leg extension) in a lower-body session with spare time.
    const quads = Number(quality.peakWeekSetsByMuscle?.quads ?? NaN);
    const hasExtension = templates717.some(t => mainOf(t).some(e => movementPattern(e.title).pattern === 'knee_extension'));
    if (Number.isFinite(quads) && quads > 0 && quads < (quality.setsPerMuscleRange?.[0] ?? 10) && !hasExtension && typeof deps.resolveExercise === 'function') {
      let ext = null;
      for (const name of ['Leg Extension', 'Seated Leg Extension', 'Single Leg Extension', 'Single-Leg Extension']) {
        let found; try { found = deps.resolveExercise(name); } catch { found = null; }
        const rows = found?.status === 'resolved' ? [found] : [...(found?.all ?? []), ...(found?.candidates ?? [])];
        ext = rows.find(row => Number.isSafeInteger(row?.actionLibraryId) && /leg extension/i.test(row.title ?? '')) ?? null;
        if (ext) break;
      }
      const add = Math.min(3, Math.max(2, Math.ceil((quality.setsPerMuscleRange?.[0] ?? 10) - quads)));
      for (const target of ext ? targetsFor(null, ext.actionLibraryId, 'lower') : []) {
        const id = `add_ex:${target.templateId}:${ext.actionLibraryId}:${add}`;
        if (accepted.includes(id)) break;
        const after = sim(id);
        if (!fits(after, target.templateId)) continue;
        suggestions.push({ id, code: 'quads_isolation', proposal: `+${ext.title} ${add} serie w ${target.templateId} (czworogłowe ${quads}→${quads + add} serii/tydz., bez izolacji; ${target.templateId} ${base.get(target.templateId)}→${after.get(target.templateId)} min)`, reason: 'czworogłowe tylko z przysiadów, poniżej dolnej granicy' });
        break;
      }
    }
  }
  // 718: rests of RIR ≤1 isolations kept by an accepted prog:* in a session at its time limit → a proposal, never silent.
  // In the SAME round as the other proposals (all at once): the state after accepting ALL of them is simulated; sessions
  // over maxSessionMinutes with RIR ≤1 isolations resting > 60 s get rest:<template>.
  const accepted718 = Array.isArray(draftInput.acceptSuggestions) ? draftInput.acceptSuggestions : [];
  if (compiled.args && !quality?.gross && suggestions.some(row => /^prog:/.test(row.id)) && Number.isSafeInteger(input.maxSessionMinutes)) {
    const simCtx = { ...usedCtx, overrideAuthorizes: undefined, recordOverride: undefined, appliedOut: undefined };
    const moved = applyExerciseSuggestions({ ...draftInput, acceptSuggestions: [...accepted718, ...suggestions.map(row => row.id)] }, deps.resolveExercise);
    const all = compileBuildCycle(moved.input, simCtx);
    const over = all.args ? new Set(checkPlanDraft(all.args, { primaryGoal: input?.goal, maxSessionMinutes: input.maxSessionMinutes }).issues.filter(issue => issue.code === 'time_budget').map(issue => templateOf(issue.sessionId))) : new Set();
    for (const t of compiled.args.sessionTemplates ?? []) {
      const hard = (t.plan?.exercises ?? []).filter(e => e.section === 'main' && ISOLATION_PATTERNS.has(movementPattern(e.title).pattern) && e.sets?.some(set => set.dropSet !== true && set.rirTarget <= 1) && e.sets.some(set => set.restSeconds > 60));
      if (!over.has(t.templateId) || !hard.length || accepted718.includes('rest:' + t.templateId)) continue;
      suggestions.push({ id: 'rest:' + t.templateId, code: 'rest_high_intensity', proposal: `Po przyjęciu propozycji ${t.templateId} przekroczy limit ${input.maxSessionMinutes} min: skróć przerwy izolacji przy RIR ≤1 (−15 s, min. 60 s; np. ${hard.slice(0, 2).map(e => e.title).join(', ')}); bez zgody ich progresja zostanie wstrzymana`, reason: 'wysoka intensywność (RIR ≤1): krótsza przerwa tylko za zgodą' });
    }
  }
  if (compiled.args && !quality?.gross) {
    const kept = compiled.autoFixes.filter(fix => fix.code === 'isolation_rest_kept').flatMap(fix => fix.rows ?? []);
    const timeHeld = new Set(compiled.autoFixes.filter(fix => fix.code === 'progression_held').flatMap(fix => fix.heldRows ?? []).filter(row => row.timeLimited).map(row => row.templateId));
    const trimmedTemplates = new Set(progDropped.filter(fix => fix.code === 'isolation_rest_shortened').flatMap(fix => fix.sessions ?? []).map(text => templateOf(String(text).split(' ')[0])));
    for (const templateId of [...new Set(kept.map(row => row.templateId))]) {
      const id = 'rest:' + templateId;
      if (accepted718.includes(id) || suggestions.some(row => row.id === id) || !(timeHeld.has(templateId) || trimmedTemplates.has(templateId))) continue;
      const titles = [...new Set(kept.filter(row => row.templateId === templateId).map(row => row.title))];
      suggestions.push({ id, code: 'rest_high_intensity', proposal: `Skróć przerwy izolacji przy RIR ≤1 w ${templateId} (−15 s, min. 60 s; np. ${titles.slice(0, 2).join(', ')}), aby progresja zmieściła się w limicie czasu`, reason: 'wysoka intensywność (RIR ≤1): krótsza przerwa tylko za zgodą' });
    }
  }
  // 718 (eval 1.0.717: after accepting all proposals a new add_ex appeared): "all proposals at once" — once a class of
  // proposals (prog, add_set, add_ex/move_ex, rir, rest) was accepted, no NEW proposal of that class is offered; what is
  // left is info only.
  const classOf = id => { const head = String(id).split(':')[0]; return head === 'move_ex' ? 'add_ex' : head; };
  const acceptedClasses = new Set(accepted718.map(classOf));
  const laterRound = suggestions.filter(row => acceptedClasses.has(classOf(row.id)));
  if (laterRound.length) { suggestions.splice(0, suggestions.length, ...suggestions.filter(row => !laterRound.includes(row))); balanceLeft.push(...laterRound.map(row => 'po przyjęciu: ' + row.proposal.slice(0, 120))); }
  // 709: dose regressions between consecutive working blocks (changes are relative to the template) → needsAttention.
  const regressions = compiled.args && !compiled.issues.some(issue => /^(build_|exercise_|cycle_)/.test(issue.code)) ? [...sectionDoseRegressions(compiled.args, sectioned.sectionBaselines), ...blockDoseRegressions(compiled.args)] : [];
  const regressionOut = regressions.length ? { regressions: regressions.slice(0, 8).map(row => `${row.templateId}:${row.exercise} ${row.title} ${row.from}→${row.to}: ${row.change}`), ...(regressions.length > 8 ? { regressionsOmitted: regressions.length - 8 } : {}),
    regressionNote: 'Zmiany bloku są względem szablonu, nie poprzedniego bloku: brak zmiany w bloku = powrót do dawki szablonu. Jeśli to niezamierzone, powtórz w późniejszym bloku zmianę z wcześniejszego (np. ta sama wartość durationSec/reps/sets). Nie blokuje.' } : {};
  // 712: accepted proposals that were not applied (with the reason) and sessions on Polish holidays — never blocking.
  const notApplied = compiled.autoFixes.filter(fix => fix.code === 'suggestion_not_applied').map(fix => `${fix.suggestion}: ${fix.reason}`);
  let holidays = [];
  let holidayVariants = [];
  if (compiled.args && !compiled.issues.some(issue => /^(build_|exercise_|cycle_)/.test(issue.code))) { try { const occ = (Array.isArray(compiled.args.occurrences) && compiled.args.occurrences.length ? compiled.args.occurrences : expandCycleTemplatesCollect(compiled.args).args?.occurrences) ?? []; holidays = holidayConflicts(occ); holidayVariants = holidayMoveVariants(holidays, occ, compiled.args.startDate); } catch { holidays = []; } }
  let timedDoses = [];
  if (compiled.args && !compiled.issues.some(issue => /^(build_|exercise_|cycle_)/.test(issue.code))) { try { timedDoses = timedDoseSummary(compiled.args, { ladder: timedLadder, timedStep, deloadWeek: input?.deload?.week ?? null }); } catch { timedDoses = []; } }
  const progressionHeld = compiled.autoFixes.filter(fix => fix.code === 'progression_held').flatMap(fix => fix.held);
  const mainExercises = (compiled.args?.sessionTemplates ?? []).reduce((sum, t) => sum + (t.plan?.exercises ?? []).filter(e => e.section === 'main').length, 0);
  const goalSuggestion = compiled.args ? goalSuggestionFor({ goal: input?.goal, profileGoal: profileData?.primaryGoal, progressionHeld: new Set(compiled.autoFixes.filter(fix => fix.code === 'progression_held').flatMap(fix => fix.heldRows ?? []).filter(row => !row.timeLimited).map(row => row.templateId + ':' + row.entryId)).size, mainExercises, maxSessionMinutes: input?.maxSessionMinutes, accepted: accepted718 }) : null;
  const coachDisagreement = compiled.args && !goalSuggestion ? coachDisagreementFor(compiled.args, input) : null;
  const circuitOffers = circuits.proposals.filter(row => row.main);
  const extraOut = { ...(circuitOffers.length ? { circuits: circuitOffers.slice(0, 4).map(({ id, proposal, reason }) => ({ id, proposal, reason })), circuitsInstruction: 'Obwód pasuje do celu. Zdecyduj jak trener i uzasadnij jednym zdaniem; przyjęty: acceptSuggestions:["circuit:…"], rezygnacja: circuits:"off".' } : {}), ...(supersetOffers.length ? { supersets: supersetOffers.slice(0, 8), supersetsInstruction: 'Superserie zgodne z ustawieniem wyciągu (mata + wyciąg albo ta sama wysokość i akcesoria) dla sesji przy limicie czasu. Pokaż jako klikane opcje; przyjęte: acceptSuggestions:["superset:…"]. requiresUserConfirmation = najpierw zadaj pytanie z question.' } : {}), ...(coachDisagreement ? { coachDisagreement } : {}), ...(goalSuggestion ?{ goalSuggestion: { ...goalSuggestion, instruction: 'Zaproponuj jako klikaną opcję (przyjmij / zostaw cel). Przyjęte: acceptSuggestions:["' + goalSuggestion.id + '"]. Nigdy automatycznie; zmiana celu w profilu tylko osobno, za zgodą.' } } : {}),...(timedDoses.length ? { timedDoses: timedDoses.slice(0, 12), timedDosesNote: `Start = poprzedni plan (nie niżej), +s/blok wg ${timedStep.source}; deload: 1. szczebel profilu albo −35%; limit sesji: bez wydłużania.` } : {}), ...(notApplied.length ? { notApplied: notApplied.slice(0, 10) } : {}), ...(progressionHeld.length ? { progressionHeld: progressionHeld.slice(0, 10), ...(progressionHeld.length > 10 ? { progressionHeldOmitted: progressionHeld.length - 10 } : {}), progressionHeldNote: 'Bez progresu vs poprzedni blok: dźwignie wyczerpane (RIR ≤1, powt. u granicy, %1RM wyżej tylko >2 powt. mniej); limit czasu = bez serii/powt.' } : {}), ...(balanceFix ? { balanceFix } : {}),
    // 717: each holiday session with 1–2 ready move variants (date, weekday, neighbours checked) accepted by key.
    ...(holidays.length ? { holidays: holidayVariants.slice(0, 10).map(row => ({ session: `${row.date} ${row.holiday} ${row.sessionId}`, variants: [...row.variants, row.skip] })), holidaysNote: 'Zapytaj, czy przesunąć albo pominąć sesję (klikane warianty move:<sesja>:<data> / skip:<sesja>:<data>). Przyjęty wariant: acceptSuggestions:["<key>"] — serwer przesunie sesję w harmonogramie albo (skip) wytnie ją i zapisze wyjątek scheduleExceptions dla tego tygodnia (bez userOverride). Nie blokuje.' } : {}) };
  // 745: reduction/recomposition keeps the dose (no extra sets); a proposal never adds an exercise the user would have to be asked about
  const nameIn = id => { let hit = null; try { hit = deps.resolveExercise?.(Number(id)); } catch { hit = null; } return hit?.groupTitle ?? hit?.title ?? null; };
  suggestions.splice(0, suggestions.length, ...suggestions.filter(row => { const add = /^add_ex:[^:]+:(\d+)/.exec(row.id), name = add ? nameIn(add[1]) : null; const wrists = /^add_set:([^:]+):(\d+)/.exec(row.id); return !(isBodyCompositionGoal(input?.goal) && /^add_(?:set|ex):/.test(row.id)) && !(wrists && forearms.rows.some(own => own.templateId === wrists[1] && own.entryId === Number(wrists[2]))) && !(name && !movementAllowed(injuryText, name)); }));
  const attention = suggestions.length || balanceLeft.length || regressions.length || Object.keys(extraOut).length ? { needsAttention: { ...regressionOut, ...extraOut, status: suggestions.length || regressions.length || notApplied.length || holidays.length || goalSuggestion ? 'needs_attention' : 'info', suggestions: verbose ? suggestions : suggestions.map(({ id, proposal, reason }) => ({ id, proposal, reason })),
    ...(balanceLeft.length ? { info: (suggestions.length ? 'Po przyjęciu wszystkich propozycji nadal: ' : 'Balans nadal słaby (bez dalszych propozycji): ') + balanceLeft.slice(0, 6).join('; ') + '. Tylko informacja.' } : {}),
    ...(suggestions.length ? { instruction: 'Nie blokuje. To wszystkie propozycje naraz: serwer policzył stan po przyjęciu wszystkich, a po przyjęciu nie doda nowych tej samej klasy. Pokaż je użytkownikowi razem z podglądem (krótko: problem → propozycja). Przyjmij tylko te, które użytkownik wybierze: gm_coach_build_cycle z cycleDraftRef + acceptSuggestions:["<id>"]. Nie zmieniaj planu bez jego zgody.' } : {}) } } : {};
  const nutritionNeed = (() => { if (!profileData) return null; try { return nutritionContextEvidenceRequirement({ ...profileData, ...(input?.intakeAnswers ?? {}) }); } catch { return null; } })(), nutritionKnownStatus = nutritionNeed?.status ?? null;
  const skeleton = compiled.args && !compiled.issues.some(issue => /^(build_|exercise_)/.test(issue.code))
    ? buildScienceSkeleton(compiled.args, { preflight: deps.preflight ? plan => deps.preflight({ ...plan, primaryGoal: input.goal ?? deps.primaryGoal }) : undefined, provided: input.sharedDecisionEvidence, library: deps.library,
      nutritionKnown: nutritionKnownStatus === null ? null : nutritionKnownStatus === 'known' })
    : null;
  // 745: a session the science stage cannot read is a fault of the plan, never an empty list of missing decisions
  if (skeleton?.errorCount && !issues.length && typeof deps.preflight === 'function') for (const row of skeleton.errors) issues.push({ code: 'science_scope_error', sessionId: row.sessionId, hint: row.error });
  // 707: recovery_context is bound by the server ("declined" — build_cycle never reads recovery): no REVIEW value.
  if (skeleton && typeof recoveryValue === 'string') skeleton.skeleton = skeleton.skeleton.map(row => row.category === 'recovery_context' ? (({ value: _v, valueNote: _n, ...rest }) => ({ ...rest, valuePreview: [recoveryValue], valueFilledByServer: true, valueNote: 'Bez odczytu regeneracji: status=declined z contextDigest wstawia serwer; nie wpisuj value.' }))(row) : row);
  // 708: REVIEW values the server can derive from the plan are filled into the decisions (autoFix); REVIEW rows it cannot
  // derive say so in `required` (with exampleValue). Coverage (category, status, target kind, value) is checked here.
  // 717 (eval 1.0.716: the preview only in the 3rd call; ~20 categories to write by hand): what the server can derive is
  // filled here — decisions with status not_used (relationship not_applicable, no sources; the plan itself shows the
  // technique is absent) and the targets/status of a decision given only by category (one skeleton row of that category).
  // Applied decisions still need the model's sources, excerpts and assessments; nothing here approves science.
  const serverDecisions = [];
  if (skeleton && compiled.args) {
    const given = Array.isArray(compiled.args.sharedDecisionEvidence) ? compiled.args.sharedDecisionEvidence : [];
    const rowsOf = (category, status) => skeleton.skeleton.filter(row => row.category === category && (!status || row.status === status));
    const withTargets = given.map(item => {
      if (!isObj(item)) return item;
      // 720: targets given (or bound by the server) without status still get the status of the single skeleton row.
      if (Array.isArray(item.targets) && item.targets.length) { if (item.status !== undefined) return item; const only = rowsOf(item.category); return only.length === 1 ? { ...item, status: only[0].status } : item; }
      const rows = rowsOf(item.category, item.status).filter(row => row.status === 'applied' || item.status === row.status);
      return rows.length === 1 ? { ...item, status: item.status ?? rows[0].status, targets: clone(rows[0].targets) } : item;
    });
    const filledTargets = withTargets.filter((item, i) => item !== given[i]).map(item => item.category);
    for (const row of skeleton.skeleton) {
      if (row.status !== 'not_used' || withTargets.some(item => isObj(item) && item.category === row.category && item.status === 'not_used')) continue;
      serverDecisions.push(row.category);
      withTargets.push({ category: row.category, status: 'not_used', targets: clone(row.targets), relationship: 'not_applicable', evidenceIds: [], supportingExcerpts: [], sourceAssessments: [], reasoning: 'Plan nie stosuje tego elementu w tych sesjach (wynika z planu; bez źródeł).' });
    }
    if (filledTargets.length || serverDecisions.length) {
      compiled.args.sharedDecisionEvidence = withTargets;
      // reported in steps/nextCall (not as an autoFix row — it repeats in every call)
    }
  }
  if (skeleton) {
    const review = new Set(skeleton.skeleton.filter(row => row.value === 'REVIEW').map(row => row.category));
    for (const row of skeleton.skeleton) if (row.value === 'REVIEW' && row.targets?.[0]?.target === 'plan' && deriveDecisionValue(row.category, compiled.args, input)) { row.value = 'SERVER'; row.valueNote = 'Wartość wylicza serwer z planu; nie wpisuj value.'; }
    const filled = [];
    if (Array.isArray(compiled.args?.sharedDecisionEvidence)) compiled.args.sharedDecisionEvidence = compiled.args.sharedDecisionEvidence.map(item => {
      if (!isObj(item) || !review.has(item.category) || text(item.value) || !(item.targets ?? []).every(t => targetKind(t?.target) === 'plan')) return item;
      const value = deriveDecisionValue(item.category, compiled.args, input);
      if (!value) return item;
      filled.push(item.category);
      return { ...item, value };
    });
    if (filled.length) compiled.autoFixes.push({ code: 'decision_values_filled', categories: [...new Set(filled)] });
    skeleton.missing = markScienceCoverage(skeleton.skeleton, compiled.args?.sharedDecisionEvidence ?? input.sharedDecisionEvidence);
  }
  // 709: preference reviews the preview will require (stored profile + intake), reported up front with everything else.
  let preferenceRequired = [];
  if (typeof deps.preferenceFields === 'function' && compiled.args) {
    try {
      const list = await deps.preferenceFields(input);
      const given = new Set([...(Array.isArray(input.cyclePreferenceReviews) ? input.cyclePreferenceReviews : []), ...(Array.isArray(input.preferenceReviews) ? input.preferenceReviews : [])].filter(isObj).map(row => row.field));
      if (Array.isArray(list)) preferenceRequired = list.filter(row => isObj(row) && typeof row.field === 'string' && !given.has(row.field)).map(row => ({ field: row.field, ...(row.userAnswerRequired ? { userAnswerRequired: true } : {}) }));
    } catch { preferenceRequired = []; }
  }
  const preferenceOut = preferenceRequired.length ? { requiredPreferenceReviews: preferenceRequired, preferenceReviewsHow: 'Oceń jawnie każde pole wobec planu i podaj w TYM SAMYM następnym wywołaniu: preferenceReviews:[{field, decision:"reviewed-compatible", rationale}] (userConfirmed:true tylko po odpowiedzi użytkownika, gdy userAnswerRequired).' } : {};
  // 706: the digest ignores `provided` flags so supplying decisions does not resend the whole skeleton.
  const skeletonDigest = skeleton ? createHash('sha256').update(JSON.stringify(skeleton.skeleton.map(({ provided: _p, problem: _q, ...row }) => row))).digest('hex').slice(0, 16) : null;
  const libraryDigest = skeleton?.libraryDigest ?? null;
  // P0b: applied categories not yet confirmed by a source that passed the fresh-batch precheck → ready search calls.
  const appliedCategories = skeleton ? [...new Set(skeleton.skeleton.filter(row => row.status === 'applied').map(row => row.category))] : [];
  const failedSources = new Set(issues.filter(issue => /^(evidence_not_in_fresh_batch|shared_evidence_invalid)$/.test(issue.code) && issue.source !== undefined && issue.category === undefined).map(issue => issue.source));
  const failedPairs = new Set(issues.filter(issue => issue.code === 'evidence_not_in_fresh_batch').map(issue => issue.source + '|' + issue.category));
  const confirmed = new Set();
  if (typeof deps.precheckEvidence === 'function') (Array.isArray(input.sharedEvidence) ? input.sharedEvidence : []).forEach((source, index) => {
    if (!isObj(source) || failedSources.has(index + 1) || issues.some(issue => issue.code === 'shared_evidence_invalid' && issue.source === index + 1)) return;
    for (const category of Array.isArray(source.coveredCategories) ? source.coveredCategories : []) if (!failedPairs.has(index + 1 + '|' + category)) confirmed.add(category);
  });
  const unconfirmed = appliedCategories.filter(category => !confirmed.has(category));
  const researchCalls = !scienceSkipped && skeleton && unconfirmed.length ? researchCallsFor(unconfirmed, input.goal ?? deps.primaryGoal ?? '') : [];
  // 708: digests of autoFixes, coaching quality and needsAttention — continuation results repeat them only when changed.
  const digestOf = value => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);
  const autoFixKeys = compiled.autoFixes.map(fix => digestOf(fix));
  const qualityDigest = quality ? digestOf({ gross: quality.gross, warnings: quality.warnings }) : null;
  const attentionDigest = attention.needsAttention ? digestOf(attention.needsAttention) : null;
  // 718 (size of call 1): when call 1 is over 14 KB its needsAttention is brief (proposals without reasons, no generic notes);
  // the preview then lists the proposals again (id — proposal) next to the unchanged digest.
  const attentionBrief = na => Object.fromEntries(Object.entries(na).filter(([key]) => !/^(timedDoses|holidays|progressionHeld)Note$/.test(key)).map(([key, value]) => [key, key === 'suggestions' ? value.map(row => ({ id: row.id, proposal: row.proposal })) : value]));
  const draftedBefore = previous?.scienceDraft ?? (continuation ? previewRecords.get(deps.draftStore)?.get(rawInput.cycleDraftRef + '|scienceDraft') ?? null : null);
  const draft = deps.draftStore ? await deps.draftStore.save({ ...draftInput, ...(input.acceptSuggestions !== draftInput.acceptSuggestions ? { acceptSuggestions: (input.acceptSuggestions ?? []).filter(id => !autoProgress.includes(id)) } : {}), _buildMeta: { basis: basis.snapshot(), ...(forearms.rows.length ? { forearms: forearms.rows } : {}), ...(draftedBefore ? { scienceDraft: draftedBefore } : {}), appliedSuggestions, skeletonDigest, libraryDigest: previous?.libraryDigest === libraryDigest || !skeleton ? previous?.libraryDigest ?? null : libraryDigest, issueKeys: issues.map(issueKey).slice(0, 200), autoFixKeys: autoFixKeys.slice(0, 300), qualityDigest, attentionDigest, missingDigest: skeleton ? digestOf(skeleton.missing) : null } }) : null;
  // 705/706: continuation results are compact: only new issues (+ a short list of unchanged ones), skeleton and library
  // sources only when they changed (verbose:true returns everything).
  const compact = continuation && !verbose && previous !== null;
  const skeletonOut = sk => {
    if (!sk) return undefined;
    if (compact && previous.skeletonDigest === skeletonDigest) return { unchanged: true, digest: skeletonDigest, errorCount: sk.errorCount, note: 'scienceSkeleton bez zmian od poprzedniego wyniku; pełny: verbose:true.' };
    const { librarySources, missing: _m, ...withRows } = sk;
    // 708: rows without valuePreview outside verbose (value is server-filled anyway); missing is at the top level.
    const rest = verbose ? { ...withRows, missing: sk.missing } : { ...withRows, skeleton: withRows.skeleton.map(({ valuePreview: _p, requiredStatus: _r, provided: _v, problem: _q, valueNote: _n, ...row }) => row.value === 'SERVER' ? (({ value: _s, ...other }) => ({ ...other, valueFilledByServer: true }))(row) : row) };
    const sendLibrary = !compact || previous.libraryDigest !== libraryDigest;
    return { ...rest, digest: skeletonDigest, ...(sendLibrary ? { librarySources: verbose || !Array.isArray(librarySources) ? librarySources : librarySources.slice(0, 6), ...(!verbose && librarySources?.length > 6 ? { librarySourcesOmitted: librarySources.length - 6 } : {}) } : { librarySourcesUnchanged: true }) };
  };
  const known = new Set(previous?.issueKeys ?? []);
  const brief = issue => [issue.code, issue.id ?? issue.templateId ?? issue.sessionId ?? issue.blockId, issue.category ?? (issue.exercise !== undefined ? 'exercise:' + issue.exercise : null), issue.reasons?.join('/')].filter(v => v !== undefined && v !== null).join(':');
  // 739: problem stays (cx_sci: without it the model could not tell what to fix); only the long hint is cut.
  const slim = issue => { const { hint: _h, problem, ...rest } = issue; return typeof problem === 'string' ? { ...rest, problem: problem.slice(0, 90) } : rest; };
  const issueOut = list => {
    if (!compact) return { issues: list.slice(0, 40) };
    const unchanged = list.filter(issue => known.has(issueKey(issue)));
    return { issues: list.filter(issue => !known.has(issueKey(issue))).slice(0, 40).map(slim), issuesUnchanged: unchanged.length, ...(unchanged.length ? { issuesUnchangedBrief: unchanged.slice(0, 40).map(brief) } : {}), issuesResolved: [...known].filter(key => !list.some(issue => issueKey(issue) === key)).length };
  };
  const limit = verbose ? BUILD_VERBOSE_MAX_BYTES : compact ? BUILD_CONTINUATION_MAX_BYTES : BUILD_FIRST_RESULT_MAX_BYTES;
  const evidenceOpen = !scienceSkipped && skeleton && (!Array.isArray(input.sharedEvidence) || !input.sharedEvidence.length || issues.some(issue => /^(shared_evidence_invalid|evidence_not_in_fresh_batch)$/.test(issue.code)));
  let recentBatches = [];
  if (evidenceOpen && typeof deps.recentResearch === 'function') { try { recentBatches = (await deps.recentResearch()) ?? []; } catch { recentBatches = []; } }
  const sourceOut = evidenceOpen ? sourceTemplateFor(appliedCategories, recentBatches) : {};
  const research = researchCalls.length ? { researchCalls, researchNote: 'Źródło (także z librarySources) przejdzie bramkę tylko, gdy jego PMID wróci w świeżym batchu wyszukiwania danej kategorii; title/publicationDate/url kopiuj dokładnie z wyniku wyszukiwania. Wykonaj researchCalls (jedno wywołanie na ≤16 kategorii), potem podaj researchBatchIds.',
    ...(sourceOut.sourcePrefill ? {} : { sourcePrefillNext: 'Potem sharedEvidence {id, researchSourceId, coveredCategories, ocena}: title/rok/url/batch dopisze serwer (sourcePrefill).' }) } : {};
  // 707: compact coaching quality outside verbose (warnings only; the full object with verbose:true).
  const qualityOut = quality ? (verbose ? quality : { goal: quality.goal, peakWeek: quality.peakWeek, gross: quality.gross, ...(quality.grossOverriddenByUser ? { grossOverriddenByUser: true } : {}), warnings: quality.warnings.map(({ code, muscle, week, sets, push, pull, severity, fix, acceptedByUser, blocks, claimed, previous }) => { const add = code === 'volume_low' && typeof fix === 'string' ? /^Dodaj (\d+)\+ serii tygodniowo dla /.exec(fix)?.[1] : undefined; return Object.fromEntries(Object.entries({ code, muscle, week, sets, push, pull, blocks, claimed, severity, ...(add ? { addSets: Number(add) } : { fix }), acceptedByUser }).filter(([, v]) => v !== undefined)); }),
    // 716: the volume_low fix text once (addSets per warning) instead of one sentence per muscle.
    ...(quality.warnings.some(row => row.code === 'volume_low') ? { volumeLowFix: 'volume_low: dodaj addSets+ serii tygodniowo dla muscle albo uzasadnij niską objętość.' } : {}) }) : null;
  // 707: ONE canonical cycleDraftRef — the build_cycle draft at the top of the result (never inside previewResult).
  const knownFixes = new Set(previous?.autoFixKeys ?? []);
  const newFixes = compiled.autoFixes.filter((_, i) => !knownFixes.has(autoFixKeys[i]));
  // 713 (live 1.0.712: accepted prog:* were cut from autoFixesNew by the 10-row limit): prog:* results come first.
  const isProg = fix => /^prog:/.test(fix.suggestion ?? '');
  const progFixes = newFixes.filter(isProg), otherFixes = newFixes.filter(fix => !isProg(fix));
  const fixCounts = {};
  for (const fix of compiled.autoFixes) fixCounts[fix.code] = (fixCounts[fix.code] ?? 0) + 1;
  // 716: fixes that differ only by templateId are listed once with templateIds (lossless; e.g. rationale_generated ×4).
  const mergeByTemplate = list => { const out = [], seen = new Map(); for (const fix of list) { if (typeof fix.templateId !== 'string') { out.push(fix); continue; } const { templateId, ...rest } = fix; const key = JSON.stringify(rest); const at = seen.get(key); if (at === undefined) { seen.set(key, out.length); out.push(fix); } else { const first = out[at]; out[at] = first.templateIds ? { ...first, templateIds: [...first.templateIds, templateId] } : (({ templateId: one, ...other }) => ({ ...other, templateIds: [one, templateId] }))(first); } } return out; };
  // 717: fixes about the model's own input (sources, decisions) first — they explain what the server changed in what was sent.
  const OWN_INPUT = new Set(['source_metadata_filled', 'excerpt_trimmed', 'decision_targets_filled']);
  const ordered0 = [...otherFixes.filter(fix => OWN_INPUT.has(fix.code)), ...otherFixes.filter(fix => !OWN_INPUT.has(fix.code))];
  // 733: the default ramp is reported in planTypeSummary.warmup (compact output; counted in autoFixCounts, full list verbose).
  const ordered = ordered0.filter(fix => !['warmup_ramp_added', 'warmup_ramp_needs_1rm'].includes(fix.code));
  const fixRows0 = mergeByTemplate([...progFixes, ...ordered.filter((fix, i) => ordered.findIndex(other => other.code === fix.code) === i), ...ordered.filter((fix, i) => ordered.findIndex(other => other.code === fix.code) !== i)]);
  // 716: a source list repeated verbatim by a later fix is given once (sources: "=<code of the first fix>").
  const fixRows = fixRows0.map((fix, i) => { const list = JSON.stringify(fix.sources ?? fix.source ?? null); if (list === 'null' || list.length < 40) return fix; const first = fixRows0.slice(0, i).find(other => JSON.stringify(other.sources ?? other.source ?? null) === list || (typeof (other.source) === 'string' && Array.isArray(fix.sources) && other.source === fix.sources.join(', '))); return first ? { ...fix, ...(fix.sources !== undefined ? { sources: '=' + first.code } : { source: '=' + first.code }) } : fix; });
  const fixLimit = 10 + fixRows.filter(fix => DOSE_FIX_CODES.has(fix.code)).length; // 745: the dose rows never push the other corrections out
  const fixesOut = verbose ? { autoFixes: compiled.autoFixes } : { autoFixCounts: fixCounts, ...(newFixes.length ? { autoFixesNew: fixRows.slice(0, fixLimit), ...(fixRows.length > fixLimit ? { autoFixesNewOmitted: fixRows.length - fixLimit } : {}) } : {}) };
  const qualitySame = compact && qualityDigest !== null && previous.qualityDigest === qualityDigest;
  const attentionSame = compact && attentionDigest !== null && previous.attentionDigest === attentionDigest;
  // 718: every accepted proposal is confirmed in the result (applied) with its effect; not applied ones stay in notApplied.
  const notAppliedIds = new Set([...compiled.autoFixes, ...progDropped].filter(fix => fix.code === 'suggestion_not_applied').map(fix => fix.suggestion));
  const effectOf = id => {
    const fix = [...compiled.autoFixes, ...sectioned.autoFixes].find(row => row.code === 'suggestion_accepted' && row.suggestion === id);
    if (/^rir:align$/.test(id)) { const rows = (compiled.rirLight ?? []).filter(row => row.toPercent); return rows.length ? `${rows.length} ćwiczeń: %1RM → RIR bez luki (np. ${rows[0].title} ${rows[0].percent1RM}→${rows[0].toPercent}%)` : 'bez zmian'; }
    if (/^rir:match$/.test(id)) return `${(compiled.rirLight ?? []).length} ćwiczeń: RIR = realny RIR dawki`;
    if (/^rest:/.test(id)) return 'przerwy izolacji RIR ≤1 skracane przy limicie czasu';
    return fix?.changes !== undefined ? fix.changes + ' zmian' : fix?.entryId !== undefined ? 'wpis ' + fix.entryId : 'zastosowano';
  };
  const appliedOut = accepted718.filter((id, i, all) => all.indexOf(id) === i && !notAppliedIds.has(id)).map(id => id + ' → ' + effectOf(id));
  const proposalLines = suggestions.map(row => row.id + ' — ' + String(row.proposal).slice(0, 150));
  const base = { tool: 'gm_coach_build_cycle', ...painPlan, ...timeFit, ...(draft ? { cycleDraftRef: draft.cycleDraftRef, cycleDraftRefExpiresAt: draft.expiresAt } : {}), ...fixesOut, ...(qualityOut ? (qualitySame ? { coachingQualityUnchanged: qualityDigest } : { coachingQuality: qualityOut }) : {}), ...(attentionSame ? { needsAttentionUnchanged: attentionDigest, ...(proposalLines.length ? { proposals: proposalLines } : {}) } : attention), ...(appliedOut.length ? { applied: appliedOut } : {}), ...(scienceSkipped ? { scienceGateSkippedByUser: true, scienceSkipNote: 'Pominięte na polecenie użytkownika: bramka naukowa (science_gate). Plan nie ma oceny naukowej.' } : {}), ...(goalInterpretation(input?.goal) ? { goalInterpretation: goalInterpretation(input.goal) } : {}), scientificApproval: false, writeReady: false };
  // 708: required = every category at once: "category|target|status|value" (value: server = filled by the server, required =
  // your text ≤300; +example), plus problem when given but not counted (value_required, target_<kind>).
  const knownNutrition = nutritionNeed && !/odmówił/.test(nutritionNeed.reason ?? '') ? nutritionValue(profileData, input?.intakeAnswers) : null;
  const requiredLines = skeleton ? skeleton.skeleton.filter(row => !compact || !row.provided).map(row => [row.category, row.targets?.length === 1 && row.targets[0].sessionId === '*' ? row.targets[0].target : row.targets?.[0]?.target + '@' + row.targets.length + 'sesji', row.status, row.value === 'REVIEW' ? 'required:' + (row.category === 'nutrition_context' ? knownNutrition ?? NUTRITION_EXAMPLE : 'Twoja decyzja (tekst ≤300 zn.)') : 'server', ...(row.provided ? ['ok'] : row.problem && row.problem !== 'missing' ? [row.problem] : [])].join('|')) : [];
  const requiredSame = compact && skeleton && previous.skeletonDigest === skeletonDigest && previous.missingDigest === digestOf(skeleton.missing);
  const requiredOut = requiredSame ? { requiredUnchanged: true } : { required: requiredLines, requiredFormat: 'kategoria|target|status|value (server = wpisuje serwer; required:<przykład> = Twoja wartość); targets dokładnie jak w scienceSkeleton.skeleton' };
  if (issues.length || quality?.gross) {
    // 709: needs_fixes also lists the science still missing and the preference reviews, so ONE next call can fix everything.
    const scienceOpen = !scienceSkipped && skeleton && (!Array.isArray(input.sharedEvidence) || !input.sharedEvidence.length || skeleton.missing.length);
    // 745: only when even the shortest version is over the limit: two ways on instead of an error to repair
    const late = issues.length && !quality?.gross && Number.isSafeInteger(input?.maxSessionMinutes) && issues.every(issue => issue.code === 'time_budget') ? { question: timeQuestion({ minutes: Math.max(...issues.map(issue => issue.estimatedWorkMinutes ?? input.maxSessionMinutes)), limit: input.maxSessionMinutes, draftTemplates: withEntryIds(draftInput).templates, blocks: draftInput.blocks }) } : {};
    return bounded({ ...base, ...late, status: 'needs_fixes', issueCount: issues.length, issueGroups: groupDraftIssues(issues), ...issueOut(issues), ...(scienceOpen ? { missing: skeleton.missing, ...requiredOut, ...research } : {}), ...sourceOut, ...preferenceOut, ...(skeleton ? { scienceSkeleton: skeletonOut(skeleton) } : {}), ...(failedPairs.size && !scienceOpen ? research : {}),
      nextAction: late.question ? 'Zadaj to pytanie klikanymi opcjami i wyślij call wybranej opcji (z cycleDraftRef). Nie wybieraj za użytkownika.' : 'Popraw WSZYSTKIE issues naraz (także issuesUnchangedBrief i ewentualne coachingQuality.gross)' + (scienceOpen ? ', w tym samym wywołaniu podaj naukę (researchCalls → sharedEvidence + sharedDecisionEvidence wg required)' : '') + (preferenceRequired.length ? ' i preferenceReviews' : '') + ' i wywołaj gm_coach_build_cycle z cycleDraftRef + tylko zmienionymi polami.' }, compact || verbose || !skeleton ? limit : BUILD_RESULT_MAX_BYTES);
  }
  if (!scienceSkipped && (!Array.isArray(input.sharedEvidence) || !input.sharedEvidence.length || skeleton.missing.length)) {
    // 717: one short list of steps and ONE ready next call (skeleton) — the preview comes in the next call when it is filled.
    const decide = [...new Set(skeleton.missing.map(row => String(row).split(':')[0]))];
    const needValue = skeleton.skeleton.filter(row => row.value === 'REVIEW' && decide.includes(row.category) && !(row.category === 'nutrition_context' && knownNutrition)).map(row => row.category);
    const steps = [
      ...(researchCalls.length ? [`1. Uruchom researchCalls (${researchCalls.length} wywołania).`] : []),
      sourceOut.sourcePrefill ? `2. sharedEvidence: gotowe w nextCall (${sourceOut.sourcePrefill.length} źródeł); zastąp <…> oceną z abstraktu (sourceFormat).` : `2. sharedEvidence wg sourceFormat (1–12 źródeł z batchy researchCalls).`,
      `3. sharedDecisionEvidence: po jednej decyzji dla ${decide.length} kategorii z nextCall (status, targets, not_used i value wstawia serwer${needValue.length ? '; value podaj dla: ' + needValue.join(', ') : ''}).`,
      ...(preferenceRequired.length ? [`4. preferenceReviews: ${preferenceRequired.map(row => row.field).join(', ')} (decision + rationale).`] : []),
      '5. Wyślij JEDNO wywołanie nextCall — serwer zwróci podgląd z tabelami.'];
    const nextCall = { tool: 'gm_coach_build_cycle', arguments: { ...(draft ? { cycleDraftRef: draft.cycleDraftRef } : {}), // 718 (eval 1.0.717: "[sourcePrefill + ocena]" placeholder): the sources the server already has are written in; only the
      // assessment fields stay as an exact template (<…>) with an example in sourceExample.
      sharedEvidence: sourceOut.sourcePrefill ? sourceOut.sourcePrefill.map(row => ({ id: row.id, researchSourceId: row.researchSourceId, coveredCategories: row.coveredCategories, supports: '<…>', finding: '<…>', population: '<…>', limitations: '<…>' })) : '[sourceFormat]', sharedDecisionEvidence: decide.map(category => ({ category, ...(category === 'nutrition_context' && knownNutrition ? { value: knownNutrition } : needValue.includes(category) ? { value: '<tekst ≤300>' } : {}) })),
      ...(serverDecisions.length ? { serverFilledNotUsed: serverDecisions } : {}),
      decisionFields: '{category, relationship:"direct|indirect|guideline", evidenceIds:["eN"], supportingExcerpts:[{evidenceId, excerpt ≥5 słów z abstraktu}], sourceAssessments:[{evidenceId, direction, interventionMatch, outcomeMatch, populationMatch, limitations, rationale}], reasoning}',
      ...(preferenceRequired.length ? { preferenceReviews: preferenceRequired.map(row => ({ field: row.field, decision: 'reviewed-compatible', rationale: '<…>' })) } : {}) } };
    // 718 (size of call 1 ~23 KB → ≤14 KB): the full result first; while it is over 14 KB (bytes) a ladder of lossless or
    // redundant cuts: the skeleton rows (not needed for nextCall), sourcePrefill (= nextCall.sharedEvidence), required lines the server fills (counted), shorter notes, the
    // needsAttention brief (full with the preview), autoFix notes; bounded() last.
    const sourceFormatShort = 'nextCall.sharedEvidence: {id, researchSourceId, coveredCategories} gotowe z batchy; title/publicationDate/url/researchBatchIds dopisze serwer; za <…> wpisz z abstraktu: supports ≤240 (co wspiera), finding ≤1000 (wynik), population ≤500 (np. trenujący dorośli), limitations ≤800 (np. 8 tyg.); usuń kategorie, których źródło nie wspiera.';
    // 739: the server drafts the science itself (search → verbatim fragments → cautious assessments); the model confirms in one call.
    let scienceDraftOut = {};
    const providedCats = new Set((Array.isArray(input.sharedDecisionEvidence) ? input.sharedDecisionEvidence : []).filter(isObj).map(row => row.category));
    const draftCats = [...new Set(skeleton.skeleton.filter(row => row.status === 'applied' && !row.provided && decide.includes(row.category) && !providedCats.has(row.category)).map(row => row.category))];
    if ((typeof deps.autoResearch === 'function' || typeof deps.autoResearchById === 'function') && draftCats.length && !(Array.isArray(input.sharedEvidence) && input.sharedEvidence.length)) {
      const drafted = await autoDraftScience(draftCats, { search: deps.autoResearch, fetchByIds: deps.autoResearchById, goal: goalClass(planGoal), ...(deps.autoResearchTimeoutMs ? { timeoutMs: deps.autoResearchTimeoutMs } : {}) });
      if (drafted.status === 'drafted' && drafted.sharedDecisionEvidence.length) {
        const byCat = new Map(drafted.sharedDecisionEvidence.map(row => [row.category, row]));
        const pmidOf = new Map(drafted.sharedEvidence.map(row => [row.id, row.researchSourceId]));
        if (draft) await noteDraft(deps.draftStore, draft.cycleDraftRef, 'scienceDraft', Object.fromEntries(drafted.sharedDecisionEvidence.map(row => [row.category, [pmidOf.get(row.evidenceIds[0]) ?? null, row.supportingExcerpts[0]?.excerpt ?? null]])));
        nextCall.arguments.sharedEvidence = drafted.sharedEvidence;
        // not_applicable / not_used rows (e.g. unknown nutrition context) are complete honest decisions without sources.
        const naRow = category => skeleton.skeleton.find(row => row.category === category && row.status !== 'applied' && !row.provided);
        nextCall.arguments.sharedDecisionEvidence = nextCall.arguments.sharedDecisionEvidence.map(row => byCat.has(row.category) ? { ...byCat.get(row.category), ...(row.value !== undefined ? { value: row.value } : {}) }
          : naRow(row.category) ? { category: row.category, status: naRow(row.category).status, targets: naRow(row.category).targets, ...(naRow(row.category).value === 'REVIEW' ? { value: row.category === 'nutrition_context' ? knownNutrition ?? NUTRITION_EXAMPLE : 'Nie dotyczy tego planu.' } : {}), relationship: 'not_applicable', evidenceIds: [], supportingExcerpts: [], sourceAssessments: [], reasoning: row.category === 'nutrition_context' ? (knownNutrition ? 'Dane o żywieniu niepełne; bez zaleceń dietetycznych.' : 'Kontekst żywieniowy nieznany; bez zaleceń dietetycznych.') : 'Nie dotyczy tego planu.' } : row);
        delete nextCall.arguments.decisionFields;
        steps.splice(0, steps.length, '1. Projekt nauki jest gotowy w nextCall (serwer wyszukał badania i wyciął dosłowne fragmenty). Przeczytaj fragmenty i oceny w scienceDraft.check: potwierdź albo popraw oceny (bez przepisywania cytatów).',
          ...(drafted.noSource.length ? ['2. Bez trafnego źródła: ' + drafted.noSource.map(row => row.category).join(', ') + ' — uzupełnij te decyzje sam albo oznacz uczciwie (indirect/not_applicable).'] : []),
          ...(needValue.length ? ['3. value podaj dla: ' + needValue.join(', ') + '.'] : []), ...(preferenceRequired.length ? ['4. preferenceReviews: ' + preferenceRequired.map(row => row.field).join(', ') + '.'] : []), '5. Wyślij JEDNO wywołanie nextCall.');
        scienceDraftOut = { scienceDraft: { status: 'draft', drafted: drafted.sharedDecisionEvidence.length, ...(drafted.partial ? { partial: drafted.partial } : {}), noSource: drafted.noSource, honesty: 'Oceny trafności są ostrożnym projektem serwera (indirect, qualifies, partial) i NIE są zatwierdzone; bramka sprawdzi wszystko ponownie w podglądzie.',
          check: drafted.sharedDecisionEvidence.slice(0, 24).map(row => row.category + ' ← ' + row.evidenceIds[0] + ': "' + row.supportingExcerpts[0].excerpt + '"') } };
      } else scienceDraftOut = { scienceDraft: { status: drafted.status, reason: drafted.reason ?? null, note: drafted.status === 'timeout' || drafted.status === 'unavailable' ? 'Wyszukiwanie niedostępne lub przekroczony czas — uruchom researchCalls i wyślij nextCall (ścieżka ręczna).' : 'Brak projektu.' , ...(drafted.noSource ? { noSource: drafted.noSource } : {}) } };
    }
    // 740: numbered in order also when a step is not needed (live: 1, 3, 4, 5)
    steps.splice(0, steps.length, ...steps.map((step, i) => (i + 1) + '. ' + step.replace(/^\d+\. /, '')));
    let out = { ...base, status: 'needs_science', ...scienceDraftOut, steps, nextCall, missing: skeleton.missing.length ? skeleton.missing : ['sharedEvidence'], ...requiredOut, ...preferenceOut, scienceSkeleton: skeletonOut(skeleton), ...research, ...sourceOut,
      nextAction: 'Wykonaj steps i wyślij jedno wywołanie nextCall (researchCalls → sharedEvidence + sharedDecisionEvidence' + (preferenceRequired.length ? ' + preferenceReviews' : '') + '); value/reviewedValue, targets i not_used uzupełnia serwer.' };
    const max = compact || verbose ? limit : BUILD_SCIENCE_RESULT_MAX_BYTES;
    const over = () => Buffer.byteLength(JSON.stringify(out), 'utf8') > max;
    const ladder = [
      () => { if (isObj(out.scienceSkeleton) && Array.isArray(out.scienceSkeleton.skeleton)) out = { ...out, scienceSkeleton: { digest: out.scienceSkeleton.digest, truncated: true, note: 'Pełny scienceSkeleton: verbose:true (do nextCall niepotrzebny: status/targets/value wpisuje serwer).' } }; },
      () => { if (!out.sourcePrefill) return; const { sourcePrefill: _sp, sourcePrefillNote: _spn, ...rest } = out; out = { ...rest, sourceFormat: sourceFormatShort }; },
      () => { out = { ...out, ...(out.researchNote ? { researchNote: 'Źródło przejdzie bramkę, gdy jego PMID wróci w świeżym batchu tej kategorii (researchCalls: jedno wywołanie na ≤16 kategorii).' } : {}), ...(out.preferenceReviewsHow ? { preferenceReviewsHow: 'Oceń każde pole wobec planu (nextCall.preferenceReviews); userConfirmed:true tylko po odpowiedzi użytkownika.' } : {}) }; },
      () => { if (Array.isArray(out.autoFixesNew)) out = { ...out, autoFixesNew: out.autoFixesNew.map(({ note: _n, ...row }) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' && value.length > 80 && /^sources?$/.test(key) ? value.split(', ').length + ' plany poprzednie' : value]))) }; },
      () => { if (!Array.isArray(out.required)) return; const server = out.required.filter(line => /\|server(\|ok)?$/.test(line)); out = { ...out, required: out.required.filter(line => !server.includes(line)), requiredServer: server.length + ' kategorii: wartości wpisuje serwer' }; },
      () => { if (isObj(out.coachingQuality) && Array.isArray(out.coachingQuality.warnings)) out = { ...out, coachingQuality: { ...out.coachingQuality, warnings: out.coachingQuality.warnings.map(row => typeof row === 'string' ? row : Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'fix'))) } }; },
      () => { if (Array.isArray(out.missing)) out = { ...out, missing: out.missing.length + ' kategorii = nextCall.sharedDecisionEvidence' }; },
      () => { if (isObj(out.needsAttention)) out = { ...out, needsAttention: { ...attentionBrief(out.needsAttention), note: 'Skrót; pełne uwagi i propozycje (do pokazania użytkownikowi) przyjdą z podglądem.' } }; },
      () => { if (isObj(out.coachingQuality) && Array.isArray(out.coachingQuality.warnings)) out = { ...out, coachingQuality: { ...out.coachingQuality, warnings: out.coachingQuality.warnings.map(row => typeof row === 'string' ? row : Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'claimed'))) } }; }]; // 745: the claimed progression goes last
    if (!verbose) for (const cut of ladder) { if (!over()) break; cut(); }
    return bounded(out, max);
  }
  const transitionIssues = blockTransitionPrecheck(compiled.args);
  // 745: equal blocks only because the time limit left no room for progress: the same two ways on
  const noRoom = transitionIssues.length && timeFit.timeFit && transitionIssues.every(issue => issue.code === 'block_progression_none') && compiled.autoFixes.some(fix => fix.code === 'progression_held' || fix.code === 'suggestion_not_applied') ? { question: timeQuestion({ minutes: input.maxSessionMinutes, limit: input.maxSessionMinutes, draftTemplates: withEntryIds(draftInput).templates, blocks: draftInput.blocks }) } : {};
  if (transitionIssues.length) return bounded({ ...base, ...noRoom, status: 'needs_fixes', issueCount: transitionIssues.length, issues: transitionIssues, scienceSkeleton: skeletonOut(skeleton),
    nextAction: 'Podgląd odrzuciłby te przejścia bloków. Przyjmij prog:<blok> albo dodaj zmianę dawki w blocks[].changes i wywołaj gm_coach_build_cycle z cycleDraftRef + acceptSuggestions/blocks.' }, limit);
  // 737: default accessory rotation between working blocks (anchors kept); opt-out exerciseRotation {accessories:'kept', reason}.
  let rotationNote = null;
  try {
    if (typeof deps.completedCycles === 'function') {
      const completed = await Promise.resolve().then(() => deps.completedCycles()).catch(() => []);
      const retagged = completed?.length ? retagChangedCycle(compiled.args, completed, planTableDigest(rotate(new Map()).args)) : null;
      if (retagged) compiled.args = retagged.args;
    }
    const rotation = await previewRotated({ base: applyReturnWeek(compiled.args, compiled.returnWeek), rotate, preview: deps.preview });
    const result = rotation.result;
    compiled.args = rotation.args;
    if (rotation.allRejected) { rotation.report.rejected = true; rotationNote = 'Rotacja nie przeszła podglądu (' + rotation.message + '); plan bez rotacji.'; }
    else if (rotation.rejected.length) rotationNote = 'Cofnięto tylko te zamiany (reszta rotacji zostaje): ' + rotation.rejected.slice(0, 6).map(row => row.templateId + ' ' + row.from + ' → ' + row.to + ': ' + row.reason.slice(0, 160)).join('; ') + (rotation.rejected.length > 6 ? '; i ' + (rotation.rejected.length - 6) + ' inne' : '');
    rotationNote = [rotation.report.overLimit, rotationNote, rotation.report.timeKept].filter(Boolean).join(' ') || null;
    rotation.report.wristRm = new Map((compiled.args.sessionTemplates ?? []).flatMap(t => t.plan?.exercises ?? []).filter(e => isForearmTitle(e.title)).map(e => [e.actionLibraryId, oneRepMaxOf({ oneRepMaxLayers: oneRepMaxLayersList }, e)?.value ?? null]));
    const modelQuestion = machineModelQuestion({ limits: usedCtx.machineLimits, near: compiled.nearLimit ?? [], cycleDraftRef: draft?.cycleDraftRef ?? null });
    if (rotation.report.machineLimit?.length) { const own = compiled.autoFixes.find(fix => fix.code === 'machine_limit'), rows = [...new Set([...(own?.rows ?? []), ...rotation.report.machineLimit])]; if (own) Object.assign(own, { rows: rows.slice(0, 8), exercises: rows.length }); else compiled.autoFixes.push({ code: 'machine_limit', exercises: rows.length, rows: rows.slice(0, 8), note: 'Ciężar ponad limit maszyny zastąpiono innym bodźcem. Powiedz to użytkownikowi jednym zdaniem.' }); }
    rotation.report.lowInPlan = lowLoadsInPlan(compiled.args, deps.resolveExercise, row => oneRepMaxOf({ oneRepMaxLayers: oneRepMaxLayersList }, row));
    // 707: the preview's own draft ref is an alias of this build draft (accepted by build_cycle), never shown as a second ref.
    if (draft && typeof result?.cycleDraftRef === 'string' && typeof deps.draftStore?.alias === 'function') await deps.draftStore.alias(result.cycleDraftRef, draft.cycleDraftRef);
    if (!result?.cyclePreviewId) {
      const { sessions: _s, cycleDraftRef: _r, cycleDraftRefExpiresAt: _e, ...rest } = result ?? {};
      return bounded({ ...base, status: 'needs_preference_reviews', missing: ['preferenceReviews' + (Array.isArray(rest.requiredPreferenceReviews) && rest.requiredPreferenceReviews.length ? ': ' + rest.requiredPreferenceReviews.map(row => row.field).join(', ') : '')], previewResult: rest, nextAction: 'Oceń jawnie requiredPreferenceReviews i wywołaj gm_coach_build_cycle z cycleDraftRef (z góry wyniku) + preferenceReviews (z scopeDigest albo bez — serwer normalizuje).' }, verbose ? limit : BUILD_FIRST_RESULT_MAX_BYTES);
    }
    // 740: the tables below and later fullTables describe exactly the plan stored under cyclePreviewId
    const planDigest = planTableDigest(compiled.args);
    let storedPlan = null; if (typeof deps.previewSource === 'function') { try { storedPlan = await deps.previewSource(result.cyclePreviewId); } catch { storedPlan = null; } }
    if (storedPlan && planTableDigest(storedPlan) !== planDigest) return tablesMismatch(draft?.cycleDraftRef ?? null, result.cyclePreviewId);
    // 742: and the same as the payload after serialization
    const sentRows = typeof deps.previewPayload === 'function' ? await Promise.resolve().then(() => deps.previewPayload(result.cyclePreviewId)).catch(() => null) : null;
    const unlike = sentRows ? payloadDifferences(compiled.args, sentRows) : [];
    if (unlike.length) return tablesMismatch(draft?.cycleDraftRef ?? null, result.cyclePreviewId, unlike);
    // 742: the same notes go to the result of the save and to every later view of the day
    if (typeof deps.keepLoadNotes === 'function') { try { await deps.keepLoadNotes(result.cyclePreviewId, { sessions: sessionLoadNotes(compiled.args, rotation.report), language: resolveNameLanguage(input?.language, usedCtx.nameLanguage) }); } catch { /* the preview shows them anyway */ } }
    if (draft) {
      const slimArgs = tableArgs(compiled.args), record = { cyclePreviewId: result.cyclePreviewId, expiresAt: result.expiresAt ?? null, planDigest, args: planTableDigest(slimArgs) === planDigest ? slimArgs : compiled.args, sides: [...(currentUnilateralLookup() ?? [])].slice(0, 400), report: { applied: rotation.report.applied, skipped: rotation.report.skipped, lowInPlan: rotation.report.lowInPlan ?? [] } };
      await noteDraft(deps.draftStore, draft.cycleDraftRef, 'preview', record);
      await noteDraft(deps.draftStore, draft.cycleDraftRef, 'basis', basis.snapshot({ preview: true, pins: rotation.allRejected ? null : { key: pinKey, rows: rotation.report.pins ?? [], reverted: [...(keptPins?.reverted ?? []), ...rotation.rejected.map(row => [row.templateId + '|' + row.entryId, row.reason.slice(0, 200)])] } }));
    }
    const skippedByUser = compiled.autoFixes.filter(fix => fix.code === 'holiday_skipped_by_user').map(({ sessionId, date, week, holiday }) => ({ sessionId, date, week, holiday, status: 'pominięta na życzenie użytkownika (nie przesunięta)' }));
    // 721: the four values gm_coach_review_training_cycle needs, straight from the preview (no manual preview call).
    const reviewBindingValues = isObj(result?.facts?.bindingValues) ? Object.fromEntries(['weekly_volume', 'frequency', 'progression_rotation', 'recovery_deload'].filter(key => typeof result.facts.bindingValues[key] === 'string').map(key => [key, result.facts.bindingValues[key]])) : null;
    // 734: calendar conflict already in the preview (same options as at write), shown before the review.
    const calendar = isObj(result?.calendarCheck) ? result.calendarCheck : null;
    const calendarOut = calendar?.status === 'conflict' ? { calendarConflict: calendarConflictOnce(calendar) } : calendar ? { calendarCheck: calendar.status } : {};
    // 739: the coach review reports missing rotation (several working blocks, identical exercises, no user reason).
    const rotationMissing = !rotation.report.applied.length && rotation.report.unavailable !== 'single_working_block' && !rotation.report.disabled && !(rotationPref.kept.length && rotationPref.reason);
    const loadsOut = newExerciseLoads(compiled.args, rotation.report, resolveNameLanguage(input?.language, usedCtx.nameLanguage));
    const rotationOut = !rotationPref.rotate && rotationPref.reason ? { exerciseRotation: { kept: 'user' } } : { exerciseRotation: { summary: rotationSummary(rotation.report, rotationPref), ...(rotationMissing ? { qualityWarning: { code: 'rotation_missing', message: 'Bloki robocze mają te same ćwiczenia; brak rotacji bez powodu użytkownika.' } } : {}), applied: rotation.report.applied.slice(0, 12).map(row => row.blockId + ' ' + row.templateId + ': ' + row.from + ' → ' + row.to), ...(rotation.report.applied.length ? { appliedCount: rotation.report.applied.length, loads: rotationLoads(rotation.report), ...loadsOut, table: 'Tabela sesja | bloki | czemu pasuje: fullTables:true (rotationTable).' } : {}), ...(rotation.report.skipped.length ? { skipped: rotation.report.skipped.slice(0, 8).map(({ templateId, exercise, reason }) => ({ templateId, exercise, reason })) } : {}), ...(rotationNote ? { note: rotationNote } : {}),
      // 737 (2): kept without a reason, or nothing really rotates → the coach proposes rotation as clickable options.
      ...(rotationPref.kept.length && !rotationPref.reason ? { proposal: { id: 'rotation:all', question: 'Część ćwiczeń (' + rotationPref.kept.join(', ') + ') jest taka sama we wszystkich blokach bez uzasadnienia. Rotować je między blokami z zachowaniem progresu?', options: [{ label: 'Tak, rotuj wszystko', acceptSuggestions: ['rotation:all'] }, { label: 'Nie — zostaw (podaj powód)', exerciseRotation: { all: 'kept', reason: '<słowa użytkownika>' } }] } }
        : rotationPref.rotate && !rotation.report.applied.length && (rotation.report.rejected || rotation.report.skipped.length || !rotation.report.unavailable) && rotation.report.unavailable !== 'single_working_block' ? { proposal: { id: 'rotation:manual', question: (rotation.report.rejected ? 'Podgląd odrzucił zamienniki (przyczyna w exerciseRotation.note), więc plan jest bez rotacji.' : 'Katalog nie ma dobrych zamienników dla ćwiczeń tego planu (powody w exerciseRotation.skipped).') + ' Dobrać je ręcznie (gm_coach_find_exercise_candidates) i dać blokom osobne templateIds?', options: [{ label: 'Tak, dobierz warianty' }, { label: 'Nie, zostaw te same ćwiczenia' }] } } : {}) } };
    // 739: plan still containing read-gated exercises (API 98 on read-back) → explicit warning before consent.
    const gatedRows = typeof deps.resolveExercise?.rows === 'function' ? readGatedExercises(compiled.args.sessionTemplates, new Map(deps.resolveExercise.rows().map(row => [row.actionLibraryId, row]))) : [];
    const gatedOut = gatedRows.length ? { readGatedWarning: readGatedWarning(gatedRows) } : {};
    // 739: decisions accepted unchanged from the server draft → one honest sentence for the user (information, not a block).
    // 740: counted against the stored draft (same source and fragment), so it stays visible when the model rewrote the texts.
    const decisions = (Array.isArray(input.sharedDecisionEvidence) ? input.sharedDecisionEvidence : []).filter(row => isObj(row) && row.relationship !== 'not_applicable' && (row.evidenceIds ?? []).length);
    const sourceOf = new Map((Array.isArray(input.sharedEvidence) ? input.sharedEvidence : []).filter(isObj).map(row => [row.id, row.researchSourceId]));
    const fromDraft = row => { const own = draftedBefore?.[row.category]; if (typeof row.reasoning === 'string' && row.reasoning.startsWith(DRAFT_MARK)) return true; return Array.isArray(own) && own[0] === (sourceOf.get(row.evidenceIds[0]) ?? null) && own[1] === (row.supportingExcerpts?.[0]?.excerpt ?? null); };
    const draftedKept = decisions.filter(fromDraft);
    if (draftedKept.length || (draftedBefore && decisions.length)) { const withoutSource = (input.sharedDecisionEvidence ?? []).filter(row => isObj(row) && row.relationship === 'not_applicable' && row.status === 'applied').length, changed = decisions.length - draftedKept.length;
      gatedOut.scienceNote = 'Ocena naukowa jest wstępna i pośrednia: ' + draftedKept.length + ' z ' + decisions.length + ' decyzji opiera się na projekcie serwera (te same badania i cytaty, ostrożne oceny)' + (changed ? ', ' + changed + ' zmienił model' : '') + (withoutSource ? ', ' + withoutSource + ' bez źródła' : '') + '. Powiedz to użytkownikowi jednym zdaniem.'; }
    // 739: technique options for a hypertrophy plan without any technique (proposal only).
    const techniqueOffer = !(Array.isArray(input?.acceptSuggestions) && input.acceptSuggestions.some(id => /^technique:/.test(id))) ? techniqueProposal(compiled.args, input?.goal ?? profileData?.primaryGoal) : null;
    if (loadsOut.firstSetLoads && !(rotationOut.exerciseRotation?.firstSetLoads)) Object.assign(gatedOut, loadsOut); // 744
    // 745: loads above the machine and what replaced them; the model is asked once, only near the limit
    { const kept = compiled.autoFixes.find(fix => fix.code === 'progress_held_by_user'); if (kept) gatedOut.progressHeld = { blocks: kept.blocks, note: kept.note }; }
    { const rows = [...new Set([...(compiled.autoFixes.find(fix => fix.code === 'machine_limit')?.rows ?? []), ...(rotation.report.machineLimit ?? [])])]; if (rows.length) gatedOut.machineLimit = { model: usedCtx.machineLimits.label, maxKg: usedCtx.machineLimits.kg, rows: rows.slice(0, 8), ...(usedCtx.machineLimits.ignored ? { ownLimitIgnored: 'Limit z profilu jest wyższy niż dane producenta tego modelu, więc go nie użyto.' } : {}), note: 'Powiedz użytkownikowi jednym zdaniem, co i dlaczego zmieniono.' }; if (modelQuestion) gatedOut.machineModelQuestion = modelQuestion; }
    deps.onPreviewLoads?.(compiled.args.sessionTemplates, oneRepMaxes); // 745: the server offers a calibration session for key lifts without a 1RM
    if (techniqueOffer) gatedOut.techniqueProposal = circuits.proposals.length && !circuitOffers.length ? { ...techniqueOffer, options: [...techniqueOffer.options.slice(0, -1), ...circuits.proposals.slice(0, 1).map(row => ({ label: 'Krótki obwód akcesoriów na koniec (' + row.proposal + ')', id: row.id })), ...techniqueOffer.options.slice(-1)] } : techniqueOffer;
    // 745: every circuit exactly as it will be saved (after rotation and deload)
    if (circuits.applied.length) { const byAction = new Map((deps.resolveExercise.rows?.() ?? []).map(row => [row.actionLibraryId, row])), shown = circuitPreview(expandCycleTemplatesCollect(compiled.args).args?.sessions ?? [], circuits.applied, id => byAction.get(id) ?? null); if (shown.length) { gatedOut.circuits = shown; gatedOut.circuitsNote = 'Pokaż obwód jako „N rund: A → B → C, przerwa po rundzie” z powodem i jednym zdaniem skąd ciężar (dose). W aplikacji obwód to naprzemienne pojedyncze serie.'; } }
    // 745: what stayed, what is new and how the first week starts, read from the plan that would be saved
    let comparison = {};
    if (previousPlan && input.continuation?.applied) { try {
      const own = new Map(compiled.args.sessionTemplates.map(t => [t.templateId, t])), sessions = expandCycleTemplatesCollect(compiled.args).args?.sessions ?? [], start = [...(compiled.args.blocks ?? [])].sort((a, b) => Math.min(...(a.weeks ?? [99])) - Math.min(...(b.weeks ?? [99])))[0]?.blockId;
      const firstWeek = sessions.filter(session => session.sessionId.endsWith('.' + start)).map(session => ({ templateId: session.sessionId.slice(0, -start.length - 1), exercises: session.plan.exercises })).filter(row => own.has(row.templateId));
      comparison = { previousPlanComparison: comparePlans({ plan: previousPlan, applied: input.continuation.applied, answer: input.continuation, firstWeek, resolve: deps.resolveExercise }) };
    } catch { comparison = {}; } }
    return bounded({ ...base, ...comparison, status: 'preview', cyclePreviewId: result?.cyclePreviewId, expiresAt: result?.expiresAt, planDigest, ...gatedOut, ...calendarOut, ...rotationOut,
      ...(skippedByUser.length ? { skippedByUser } : {}),
      ...(reviewBindingValues && Object.keys(reviewBindingValues).length ? { reviewBindingValues, reviewBindingNote: 'Dokładne wartości (bindingValues) do gm_coach_review_training_cycle: decisionEvidence[].value/reviewedValue; bez ręcznego speediance_preview_training_cycle.' } : {}),
      ...((() => { const summary = planTypeSummary(compiled.args, { goal: input?.goal, profileGoal: profileData?.primaryGoal, previousPlans: sectioned.sectionBaselines, experienceLevel: profileData?.experienceLevel, maxSessionMinutes: input?.maxSessionMinutes, rotation: rotationSummary(rotation.report, rotationPref) }); const balance = balanceQuestion(compiled.args); return summary ? { planTypeSummary: { ...summary, ...(balance ? { balance } : {}), warmup: warmupDecision([...sectioned.autoFixes, ...compiled.autoFixes], compiled.args) } } : {}; })()),
      previewTables: compactPreviewTables(compiled.args, { verbose, previousMain: sectioned.sectionBaselines, oneRepMaxes, estimated: estimatedPositions(rotation.report) }),...(verbose ? {} : { previewTablesNote: 'min = szacowany czas sesji wg wzoru Speediance (jak w aplikacji po zapisie; jednostronne liczone na obie strony). ' + (hasSupersets(compiled.args) ? REST_LEGEND + ' ' : '') + 'Wiersz: sekcja|ćwiczenie|serie×dawka|RIR %1RM|przerwa|tryb[|kg]; różne przerwy lub tryby serii = kolejno po ukośniku; bez kg = Smart RM (kg liczy Speediance z %1RM, też w odczycie). Pierwsza sesja każdego szablonu w całości, dalsze bloki tylko ze zmienionymi wierszami (vs; puste lub brakujące końcowe pole = jak w vs). Pełne tabele: gm_coach_build_cycle z cycleDraftRef + fullTables:true (bez nowego podglądu). cyclePreviewId nie jest draftId szkicu stron.' }),
      // 718: ONE next step; the cycle review is a separate later step (thenAction).
      nextAction: (calendar?.status === 'conflict' ? 'NAJPIERW konflikt z kalendarzem (calendarConflict): pokaż kolidujące daty i zapytaj klikanymi opcjami shift_start / delete_conflicting_templates (nieodwracalne, za zgodą) / replace_reservations / cancel; shift_start = cycleDraftRef + startDate. ' : '') + FULL_PLAN_BEFORE_CONSENT + ' ' + 'Typ planu i powód (planTypeSummary) 1–2 zdania. ' + (suggestions.length ? `Potem zapytaj o propozycje ${suggestions.slice(0, 4).map(row => row.id).join(' / ')}${suggestions.length > 4 ? ` (+${suggestions.length - 4})` : ''} jako klikane opcje (wiele naraz); wybrane: acceptSuggestions.` : 'Potem zapytaj, czy plan pasuje.'),
      ...(typeof result?.facts?.styleCompatibility?.scopeDigest === 'string' ? { styleReview: { scopeDigest: result.facts.styleCompatibility.scopeDigest, style: result.facts.styleCompatibility.style, note: 'gm_coach_review_training_cycle wymaga też Twojej oceny, czy plan pasuje do tego stylu treningu. Najpierw wyślij 4 decyzje; odpowiedź poda nextCall, w którym wystarczy ocena stylu (bez ponownego wysyłania badań).' } } : {}),
      thenAction: 'Potem osobno: gm_coach_review_training_cycle (4 decyzje, potem ocena stylu); podgląd ≠ zgoda na zapis.' }, verbose ? limit : rotation.report.applied.length ? BUILD_ROTATED_RESULT_MAX_BYTES : compiled.autoFixes.some(fix => fix.code === 'isolation_progress' && fix.exercises > 0) ? BUILD_PROGRESS_RESULT_MAX_BYTES : BUILD_FIRST_RESULT_MAX_BYTES);
  } catch (error) {
    const described = deps.describeError ? deps.describeError(error) : { code: error?.guardCode ?? null, message: String(error?.message ?? error) };
    described.message = buildCycleGuidance(String(described.message));
    // 740: blocks other than two weeks (e.g. 2+3) were compared week 4 → week 5 without saying why
    if (/^(?:\[[a-z_]+\] )?Block transition requires/.test(described.message) && input.organization?.userCustomAuthorized !== true && ownBlockRanges(input)) described.message = 'Układ bloków różni się od domyślnych dwutygodniowych, a kontrola liczy bloki po 2 tygodnie. Jeśli użytkownik sam wybrał ten układ, dodaj organization:{userCustomAuthorized:true, customStructureReason:"<słowa użytkownika>"}; inaczej użyj bloków dwutygodniowych. ' + described.message;
    return bounded({ ...base, status: 'preview_rejected', guardCode: described.code ?? null, error: String(described.message).slice(0, 3000),
      ...(error?.guardDetails?.decisionErrors ? { decisionErrors: error.guardDetails.decisionErrors.slice(0, 25) } : {}),
      scienceSkeleton: skeletonOut(skeleton), nextAction: 'Popraw wszystkie wskazane pozycje naraz i wywołaj gm_coach_build_cycle z cycleDraftRef + zmienionymi polami. Nie pisz, że plan przeszedł kontrolę.' }, limit);
  }
}

const exerciseSchema = { type: 'object', additionalProperties: false, required: ['exercise'], properties: {
  exercise: { type: ['string', 'integer'], description: 'Nazwa z katalogu albo actionLibraryId.' }, ref: { type: 'string', maxLength: 40 }, entryId: { type: 'integer', minimum: 1, description: '733: stały identyfikator pozycji; poprawka szablonu z cycleDraftRef scala ćwiczenia po entryId (lub ref).' }, remove: { type: 'boolean', description: '733: {entryId, remove:true} usuwa to ćwiczenie ze szkicu.' },
  section: { type: 'string', enum: ['warmup', 'main', 'stretching', 'stretch'], description: 'stretch = stretching' }, loadType: { type: 'string', enum: ['smart-rm', 'customize-manual', 'bodyweight', 'cardio'] },
  sets: { type: 'integer', minimum: 0, maximum: 24 }, reps: { type: 'integer', minimum: 1, maximum: 100 }, durationSec: { type: 'integer', minimum: 1, maximum: 3600 },
  rir: { type: 'integer', minimum: 0, maximum: 5 }, restSec: { type: 'integer', minimum: 0, maximum: 600 }, mode: { type: ['integer', 'string'], description: '1 Standard, 2 Chain, 3 Eccentric (nazwa PL/EN też)' },
  preset: { type: 'string', enum: ['Gain Muscle', 'Strength', 'Stamina'] }, percent1RM: { type: 'integer', minimum: 1, maximum: 100 }, percentReason: { type: 'string', minLength: 1, maxLength: 200, description: 'Wymagane, gdy percent1RM różni się od automatycznego doboru.' }, rampReason: { type: 'string', minLength: 1, maxLength: 200, description: '731: tylko rozgrzewka z ciężarem — jawna decyzja trenera o rampie innej niż tabela (od ciężaru roboczego C); "user:..." = wyraźne życzenie użytkownika (także > 90% C).' }, percentStrict: { type: 'boolean' },
  weight: { type: 'number', minimum: 0 }, weightUnit: { type: 'string', enum: ['kg', 'lb'] },
  rows: { type: 'array', maxItems: 24, items: { type: 'object', additionalProperties: false, properties: { reps: { type: 'integer', minimum: 1, maximum: 100 }, durationSec: { type: 'integer', minimum: 1, maximum: 3600 }, rir: { type: 'integer', minimum: 0, maximum: 5 }, restSec: { type: 'integer', minimum: 0, maximum: 600 }, mode: { type: ['integer', 'string'], description: '1 Standard, 2 Chain, 3 Eccentric (nazwa PL/EN też)' }, percent1RM: { type: 'integer', minimum: 1, maximum: 100 }, percentReason: { type: 'string', minLength: 1, maxLength: 200 }, weight: { type: 'number', minimum: 0 }, weightUnit: { type: 'string', enum: ['kg', 'lb'] }, technique: { type: 'string', enum: ['none', 'dropSet'] } } } },
  superset: { type: 'object', additionalProperties: false, required: ['group', 'setupKey'], properties: { group: { type: 'string', maxLength: 10 }, setupKey: { type: 'string', pattern: '^[A-Za-z0-9._:-]{1,80}$' }, transitionSec: { type: 'integer', minimum: 0, maximum: 120 } } },
  requested: { type: 'boolean', description: 'Użytkownik wprost prosił o to ćwiczenie.' }, unilateral: { type: 'string', enum: ['paired-symmetric'] }, sideTransitionSec: { type: 'integer', minimum: 0, maximum: 60 }, sideTransitionRationale: { type: 'string', maxLength: 200 },
  title: { type: 'string', maxLength: 120 }, dosage: { type: 'string', maxLength: 80 }, activity: { type: 'string', maxLength: 120 }, kind: { type: 'string', maxLength: 40 }, target: { type: 'string', maxLength: 80 }, method: { type: 'string', maxLength: 40 }, instructions: { type: 'string', maxLength: 200 }
} };
const stationDoseProps = { reps: { type: 'integer', minimum: 2, maximum: 30 }, percent1RM: { type: 'integer', minimum: 30, maximum: 90 }, rir: { type: 'integer', minimum: 0, maximum: 5 } };
const circuitSchema = { type: ['object', 'null'], additionalProperties: false, description: '745: obwód z ćwiczeń tej sesji (skill circuit-training). {} = serwer dobiera stacje, dawkę i progres do celu; podane pola mają pierwszeństwo.', properties: {
  stations: { type: 'array', minItems: 2, maxItems: 12, items: { anyOf: [{ type: ['string', 'integer'] }, { type: 'object', additionalProperties: false, required: ['exercise'], properties: { exercise: { type: ['string', 'integer'] }, durationSec: { type: 'integer', minimum: 10, maximum: 180 }, ...stationDoseProps } }] } },
  stationCount: { type: 'integer', minimum: 3, maximum: 6 }, rounds: { type: 'integer', minimum: 1, maximum: 6 }, workSec: { type: 'integer', minimum: 10, maximum: 180 }, ...stationDoseProps, restBetweenSec: { type: 'integer', minimum: 0, maximum: 120 }, restAfterRoundSec: { type: 'integer', minimum: 0, maximum: 600 },
  progression: { type: 'string', enum: ['auto', 'rounds', 'work', 'rest', 'load', 'none'] }, reason: { type: 'string', maxLength: 300 }, clearedBySpecialist: { type: 'boolean', description: 'true tylko, gdy użytkownik mówi, że lekarz lub fizjoterapeuta zgodził się na obwody.' }
} };
const templateSchema = { type: 'object', additionalProperties: false, required: ['templateId'], properties: {
  templateId: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,60}$' }, dayOffset: { type: 'integer', minimum: 0, maximum: 6 }, title: { type: 'string', maxLength: 120 }, rationale: { type: 'string', maxLength: 600 },
  warmupOmittedReason: { type: 'string', maxLength: 300 }, stretchingOmittedReason: { type: 'string', maxLength: 300 }, rampOmittedReason: { type: 'string', maxLength: 300, description: '733: brak automatycznej rampy z ciężarem w tym szablonie (życzenie użytkownika "user:..." albo uzasadnienie trenera).' },
  replaceExercises: { type: 'boolean', description: '733: true = exercises z tej poprawki zastępują całą listę szablonu (domyślnie scalanie po entryId).' }, circuit: circuitSchema, exercises: { type: 'array', minItems: 1, maxItems: 40, items: exerciseSchema }
} };
const blockSchema = { type: 'object', additionalProperties: false, required: ['blockId'], properties: {
  blockId: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,60}$' }, weeks: { type: 'array', maxItems: 52, items: { type: 'integer', minimum: 1, maximum: 52 } }, templateIds: { type: 'array', maxItems: 14, items: { type: 'string' } },
  progression: { type: 'string', maxLength: 600 }, rotation: { type: 'string', maxLength: 600 },
  changes: { type: 'array', maxItems: 200, items: { type: 'object', description: 'Jak w speediance_preview_training_cycle blocks.changes. 735: w poprawce z cycleDraftRef changes bloku ZASTĘPUJĄ wcześniejsze changes tego bloku — wysyłaj pełną listę zmian bloku (także te z poprzednich wywołań). exercise = entryId, ref, actionLibraryId albo nazwa ćwiczenia z szablonu (bez templateId: każdy szablon bloku, który je zawiera).' } }
} };
const compactProps = {
  profile: { type: 'string' }, startDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, totalWeeks: { type: 'integer', minimum: 1, maximum: 52 }, goal: { type: 'string', maxLength: 300 },
  warmupOmittedReason: { type: 'string', maxLength: 300, description: 'Tylko gdy użytkownik jawnie nie chce rozgrzewki w całym planie; domyślnie serwer ją dodaje.' }, stretchingOmittedReason: { type: 'string', maxLength: 300, description: 'Jak wyżej dla rozciągania.' }, rampOmittedReason: { type: 'string', maxLength: 300, description: '733: bez automatycznej rampy (serii wstępnych z ciężarem) w całym planie: "user:..." = życzenie użytkownika, inaczej jawne uzasadnienie trenera.' },
  exerciseRotation: { type: 'object', additionalProperties: false, properties: { all: { type: 'string', enum: ['kept', 'rotated'] }, anchors: { type: 'string', enum: ['kept', 'rotated'] }, accessories: { type: 'string', enum: ['kept', 'rotated'] }, warmup: { type: 'string', enum: ['kept', 'rotated'] }, stretching: { type: 'string', enum: ['kept', 'rotated'] }, reason: { type: 'string', maxLength: 300 } }, description: '737: domyślnie serwer rotuje KAŻDE ćwiczenie między blokami roboczymi (główne, akcesoria, rozgrzewka, rozciąganie) na bliski wariant tego samego wzorca/grupy mięśniowej z zachowaniem progresu (Smart RM %1RM); deload = ćwiczenia bloku poprzedniego. {all|anchors|accessories|warmup|stretching:"kept", reason:"słowa użytkownika"} = bez rotacji.' },
  priorities: { type: 'array', maxItems: 6, items: { type: 'string' } }, language: { type: 'string', enum: ['pl', 'en'], description: '726: język nazw szablonów (domyślnie GM_COACH_LANGUAGE, inaczej pl)' }, keepTitles: { type: 'boolean', description: '726: true = nazwy szablonów dokładnie jak title (bez schematu CEL TAG · sesja · tydzień)' }, maxSessionMinutes: { type: 'integer', minimum: 5, maximum: 240 },
  deload: { type: 'object', additionalProperties: false, properties: { week: { type: 'integer', minimum: 1, maximum: 52 }, baselineWeek: { type: 'integer', minimum: 1, maximum: 52 }, setsFactor: { type: 'number', minimum: 0.2, maximum: 1 }, rir: { type: 'integer', minimum: 0, maximum: 5 }, generate: { type: 'boolean' }, strategy: { type: 'string', enum: ['scheduled', 'readiness-triggered', 'not-indicated', 'user-declined'] }, rationale: { type: 'string', maxLength: 600 }, adjustmentCriteria: { type: 'string', maxLength: 600 } } },
  organization: { type: 'object', description: 'Opcjonalnie; domyślnie serwer buduje bloki dwutygodniowe z progression/rotation z blocks. organization.scheduleExceptions: [{weeks:[1], dimensions:["frequency"|"weekdays"], reason:"słowa użytkownika", userAuthorized:true}] — jawny wyjątek harmonogramu (np. krótki tydzień świąteczny albo start w środku tygodnia, gdy użytkownik wyraźnie powiedział, że trenuje mniej dni); przechodzi bramkę cycle_intake_conflict bez userOverride. Wystarczy samo scheduleExceptions — brakujące bloki/deload serwer uzupełnia domyślnie.' },
  intakeAnswers: { type: 'object', description: '734: strengthAnchors [{groupId?, actionLibraryId?, exerciseName, unit:"kg", source, oneRepMax}] służą też rampie serii wstępnych.' },
  healthReading: HEALTH_READING_SCHEMA,
  continuation: CONTINUATION_SCHEMA,
  movementReview: { type: 'object', additionalProperties: false, properties: { textDigest: { type: 'string', maxLength: 64 }, exercises: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 200 } }, userConfirmed: { type: 'boolean' }, avoid: { type: 'object', additionalProperties: false, properties: { avoid: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 200 } }, allowed: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 200 } }, lighter: { type: 'array', maxItems: 80, items: { type: 'string', maxLength: 200 } }, userConfirmed: { type: 'boolean' } } }, painMoves: { type: 'array', maxItems: 8, items: { type: 'string', enum: MOVE_VALUES }, description: 'Przy jakim ruchu boli.' }, lifted: { type: 'array', maxItems: 40, items: { type: 'string', maxLength: 200 }, description: 'Ćwiczenia, na które zakaz zniósł użytkownik lub lekarz.' }, skipMuscles: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 30 }, description: 'Partie pominięte na życzenie, z painPlan.mildest.' }, recovered: { type: 'boolean', description: 'Użytkownik mówi, że już nie boli: stopniowy powrót.' }, noSymptoms: { type: 'boolean' }, warningSymptoms: { type: 'boolean' }, symptomsCleared: { type: 'boolean', description: 'Objaw zbadany lub minął i lekarz pozwolił (słowa użytkownika).' }, source: { type: 'object', additionalProperties: false, properties: { digest: { type: 'string', maxLength: 64 }, current: { type: 'string', enum: ['profile', 'answer'] }, userConfirmed: { type: 'boolean' } } } }, description: '745: odpowiedź na pytanie o ból, unikanie ruchu (avoid) lub aktualność zapisu (source), z question.options[].call. userConfirmed:true tylko po słowach użytkownika; nic nie odblokowuje zakazanego ruchu ani objawu alarmowego.' },
  oneRepMaxes: { type: 'array', maxItems: 60, items: { type: 'object', additionalProperties: false, required: ['exercise', 'oneRepMax'], properties: { exercise: { type: ['string', 'integer'], description: 'Nazwa z katalogu, actionLibraryId albo groupId.' }, oneRepMax: { type: 'number', exclusiveMinimum: 0, maximum: 1000 }, unit: { type: 'string', enum: ['kg'] }, source: { type: 'string', maxLength: 80 } } }, description: '734: 1RM (kg) do rampy serii wstępnych i szacunku kg w tabelach, np. [{exercise:"DA Barbell Squat", oneRepMax:120, unit:"kg"}]. Kolejność źródeł: oneRepMaxes → intakeAnswers.strengthAnchors → profil → statystyki konta odczytane w tej sesji.' },
  templates: { type: 'array', minItems: 1, maxItems: 14, items: templateSchema }, blocks: { type: 'array', minItems: 1, maxItems: 52, items: blockSchema },
  sharedEvidence: { type: 'array', maxItems: 12, items: { type: 'object' }, description: 'Źródła wg sourceFormat z wyniku (gotowe pola: sourcePrefill). Poprawka po id scala pola; null usuwa pole.' }, sharedDecisionEvidence: { type: 'array', maxItems: 80, items: { type: 'object' } },
  cyclePreferenceReviews: { type: 'array', items: { type: 'object' } }, preferenceReviews: { type: 'array', items: { type: 'object' }, description: 'Z scopeDigest albo bez — serwer normalizuje do jednej oceny na pole dla całego cyklu.' },
  acceptSuggestions: { type: 'array', maxItems: 24, items: { type: 'string', pattern: '^(loads:customize|hold:forearms|hold:prog(:[A-Za-z0-9._-]{1,60})?|hold:isolation(:[A-Za-z0-9._-]{1,60}:\\d{1,9})?|volume:ramp|add_set:[A-Za-z0-9._-]{1,60}:\\d{1,9}(:[23])?|prog:[A-Za-z0-9._-]{1,60}|rir:(align|match)|rest:[A-Za-z0-9._-]{1,60}|move:[A-Za-z0-9._-]{1,60}:\\d{4}-\\d{2}-\\d{2}|skip:[A-Za-z0-9._-]{1,60}:\\d{4}-\\d{2}-\\d{2}|move_ex:[A-Za-z0-9._-]{1,60}:\\d{1,9}:[A-Za-z0-9._-]{1,60}|add_ex:[A-Za-z0-9._-]{1,60}:\\d{1,18}:[1-4]|goal:(strength|hypertrophy|endurance|mixed)|rotation:(accessories|all)|superset:[A-Za-z0-9._-]{1,60}:\\d{1,9}\\+\\d{1,9}|circuit:[A-Za-z0-9._-]{1,60}|undo:.{1,120})$' }, description: 'Id propozycji z needsAttention.suggestions/holidays, które użytkownik przyjął (add_set = +1 seria robocza, sufiks :2 = druga; prog:<blok> = progresja głównych ćwiczeń w tym bloku; rir:align/rir:match = dawki kontynuacji zgodne z RIR; hold:isolation[:<szablon>:<entryId>] = bez domyślnego progresu izolacji; volume:ramp = serie dokładane stopniowo względem poprzedniego planu; move:<sesja>:<data> = przesunięcie sesji ze święta; move_ex = przeniesienie ćwiczenia do sesji z zapasem; add_ex = dodanie ćwiczenia z katalogu; rest:<sesja> = krótsze przerwy izolacji przy RIR ≤1 w limicie czasu; goal:<preset> = zmiana celu planu z needsAttention.goalSuggestion; superset:<sesja>:<A>+<B> = superseria z needsAttention (zgodne ustawienie wyciągu); undo:<id> = cofnięcie wcześniej przyjętej propozycji).' },
  circuits: { type: 'string', enum: ['auto', 'off'], description: '745: auto = serwer układa obwody tam, gdzie pasują do celu; off = użytkownik nie chce. Bez pola: tylko propozycja.' },
  rejectSuggestions: { type: 'array', maxItems: 24, items: { type: 'string', maxLength: 120 }, description: '726: cofnij wcześniej przyjęte propozycje (te same id co w acceptSuggestions); szkic wraca do stanu bez nich. prog:<blok> albo prog:* = użytkownik nie chce progresu: dawka zostaje, serwer jej nie zmienia.' }
};
export const buildCycleInputSchema = { type: 'object', additionalProperties: false, properties: { ...compactProps,
  cycleDraftRef: { type: 'string', pattern: '^[a-f0-9]{32}$', description: 'Z poprzedniego wyniku gm_coach_build_cycle; podaj z tylko zmienionymi polami (templates/blocks scalane po id, null usuwa pole).' },
  patch: { type: 'object', description: 'Alternatywnie: zmienione pola jako obiekt patch.' },
  replace: { type: 'boolean', description: 'true: tablice z tego wywołania ZASTĘPUJĄ zapisane (domyślnie sharedEvidence/sharedDecisionEvidence/preferenceReviews są scalane po id/kategorii+targets/polu; {…, remove:true} usuwa pozycję).' },
  verbose: { type: 'boolean', description: 'true: pełny wynik (cały scienceSkeleton i wszystkie issues) także przy cycleDraftRef.' },
  refreshSources: { type: 'boolean', description: '742: true z cycleDraftRef: przeczytaj od nowa poprzedni plan i 1RM konta i dobierz zamienniki jeszcze raz (tylko na życzenie użytkownika albo po świeżym odczycie statystyk siły). Bez tego pola ten sam szkic daje ten sam plan, także po usunięciu starych szablonów.' },
  fullTables: { type: 'boolean', description: 'true z cycleDraftRef: tylko pełne tabele wszystkich sesji szkicu (bez podglądu i zmian).' },
  prefetch: { type: 'boolean', description: 'true: tylko rozgrzej katalog konta i zwróć źródła biblioteki + prefetchRef (równolegle z wywiadem).' } } };
