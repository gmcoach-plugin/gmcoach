// 702: compact default output for large read/preview tools. Applied only at the MCP response layer (tools/call),
// never inside dispatch, so guards, digests, stored previews and fixtures see the full result. detail:"full" bypasses it.
export const COMPACT_RESULT_TOOLS = new Set(['gm_coach_prepare_plan_inputs', 'speediance_preview_program', 'speediance_preview_training_cycle', 'speediance_search_exercises', 'gm_coach_get_saved_plan_baselines', 'gm_coach_prepare_evidence_pack', 'gm_coach_review_training_cycle']);

export const detailProperty = { type: 'string', enum: ['compact', 'full'], description: 'Domyślnie compact (702): skrót z id, previewId, kodami, czasami i tabelami skróconymi. "full" zwraca pełne dane.' };

const isObj = value => value && typeof value === 'object' && !Array.isArray(value);
const statusOnly = value => (isObj(value) ? { status: value.status ?? null, ...(Array.isArray(value.checks) ? { checkCount: value.checks.length } : {}) } : value);

function omit(target, key, summary, omitted) {
  if (!isObj(target) || !Object.hasOwn(target, key)) return;
  const value = target[key];
  omitted.push({ key, bytes: Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8') });
  if (summary === undefined) delete target[key];
  else target[key] = summary(value);
}

function compactSearchExercise(exercise) {
  if (!isObj(exercise)) return exercise;
  const out = {};
  for (const [key, value] of Object.entries(exercise)) {
    if (value === null || ['number', 'boolean'].includes(typeof value)) out[key] = value;
    else if (typeof value === 'string') { if (value.length <= 160) out[key] = value; }
    else if (Array.isArray(value) && value.every(item => item === null || typeof item !== 'object')) out[key] = value.slice(0, 20);
    else if (Array.isArray(value) && /variant/i.test(key)) out[key] = value.slice(0, 20).map(variant => isObj(variant) ? Object.fromEntries(Object.entries(variant).filter(([, v]) => v === null || ['number', 'boolean'].includes(typeof v) || (typeof v === 'string' && v.length <= 160))) : variant);
  }
  return out;
}

/** 740 (live: 50 KB, over the chat limit): session rows once, without provenance blocks; only calendar days with a plan; no per-field dates. */
function compactPlanInputs(result, omitted) {
  const session = row => isObj(row) ? Object.fromEntries(['training_id', 'trainingId', 'title', 'date', 'kind', 'type', 'duration_secs', 'volume'].filter(key => row[key] !== undefined && row[key] !== '').map(key => [key, row[key]])) : row;
  const history = isObj(result.athlete?.history) ? result.athlete.history : null;
  if (history) for (const key of ['mobileSessions', 'calendarCompletedSessions', 'unsupportedCalendarSessions']) if (Array.isArray(history[key]) && history[key].length) omit(history, key, list => list.map(session), omitted);
  if (history) for (const key of ['dateInterpretation', 'mobileHistoryCoverage', 'calendarCompletedHistoryCoverage']) if (isObj(history[key])) omit(history, key, value => Object.fromEntries(Object.entries(value).filter(([, v]) => v === null || typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 60))), omitted);
  // the keys for gm_coach_get_completed_session_details: the newest 12 (all are in history with the same id and date)
  if (Array.isArray(result.completedSessionDetailKeys) && result.completedSessionDetailKeys.length > 12) { const count = result.completedSessionDetailKeys.length; omit(result, 'completedSessionDetailKeys', list => list.slice(0, 12), omitted); result.completedSessionDetailKeysOmitted = count - 12; }
  if (Array.isArray(result.calendar?.calendar)) omit(result.calendar, 'calendar', list => list.filter(day => !isObj(day) || (Array.isArray(day.trainingPlanList) && day.trainingPlanList.length)).map(day => isObj(day) ? { ...day, trainingPlanList: day.trainingPlanList.map(plan => isObj(plan) ? Object.fromEntries(Object.entries(plan).filter(([key, v]) => !/img|color/i.test(key) && v !== null)) : plan) } : day), omitted);
  if (isObj(result.trainingProfile)) { omit(result.trainingProfile, 'fieldUpdatedAt', undefined, omitted); omit(result.trainingProfile, 'storage', undefined, omitted); }
}

export function compactToolResult(name, value) {
  if (!COMPACT_RESULT_TOOLS.has(name) || !isObj(value)) return value;
  const result = JSON.parse(JSON.stringify(value));
  const omitted = [];
  if (name === 'speediance_search_exercises' && Array.isArray(result.exercises)) result.exercises = result.exercises.map(compactSearchExercise);
  if (name === 'speediance_preview_program') {
    for (const key of ['payload', 'serializedPayload', 'executionPayload', 'retainedSource', 'metadataById', 'normalizedPlan', 'scienceReview']) omit(result, key, undefined, omitted);
    omit(result, 'preferenceCompliance', statusOnly, omitted);
    omit(result, 'evidence', list => Array.isArray(list) ? list.map(source => isObj(source) ? { id: source.id, title: source.title, url: source.url } : source) : list, omitted);
    omit(result, 'decisionEvidence', list => Array.isArray(list) ? { count: list.length } : list, omitted);
  }
  if (name === 'speediance_preview_training_cycle') {
    omit(result, 'serializedOccurrences', list => Array.isArray(list) ? { count: list.length } : list, omitted);
    if (Array.isArray(result.sessions)) result.sessions = result.sessions.map(session => isObj(session) ? { ...session, preferenceCompliance: statusOnly(session.preferenceCompliance), ...(isObj(session.equipmentSafety) ? { equipmentSafety: statusOnly(session.equipmentSafety) } : {}) } : session);
  }
  if (name === 'gm_coach_prepare_plan_inputs') {
    if (isObj(result.athlete)) omit(result.athlete, 'rawHistory', undefined, omitted);
    compactPlanInputs(result, omitted);
    if (isObj(result.baselines)) result.baselines = compactBaselines(result.baselines);
    if (isObj(result.recentSessionDetails)) omit(result, 'recentSessionDetails', compactRecentSessionDetails, omitted);
  }
  if (name === 'gm_coach_prepare_evidence_pack') {
    omit(result, 'sourceHints', list => Array.isArray(list) ? list.map(hint => isObj(hint) ? { evidenceId: hint.evidenceId, researchSourceId: hint.researchSourceId, year: hint.year, journal: typeof hint.journal === 'string' ? hint.journal.slice(0, 80) : hint.journal, populationHint: hint.populationHint, quotedWords: hint.quotedWords, abstractExcerpt: typeof hint.abstract === 'string' ? hint.abstract.slice(0, 700) : null, abstractTruncated: typeof hint.abstract === 'string' && hint.abstract.length > 700 } : hint) : list, omitted);
    omit(result, 'rejectedSources', list => Array.isArray(list) ? { count: list.length, byReason: list.reduce((acc, row) => { const key = row?.reason ?? 'unknown'; acc[key] = (acc[key] ?? 0) + 1; return acc; }, {}) } : list, omitted);
    omit(result, 'excludedBlockedSources', list => Array.isArray(list) ? { count: list.length } : list, omitted);
  }
  // 725 (live 1.0.724: 2.5 MB, over the host limit): execute needs only cyclePreviewId (server-side state). The compact review
  // keeps every decision/approval field and per-session identity; facts/sessions details are summarized (detail:'full' for all).
  if (name === 'gm_coach_review_training_cycle') return capResultBytes(compactCycleReview(result), 20_000);
  if (name === 'gm_coach_get_saved_plan_baselines') return { ...compactBaselines(result), detail: 'compact', fullDetail: 'detail:"full" zwraca pełne serie.' };
  // 704: the compact evidence pack is hard-capped below 25 KB (largest arrays shortened, counts kept).
  if (name === 'gm_coach_prepare_evidence_pack') return capResultBytes({ ...result, detail: 'compact', ...(omitted.length ? { omittedForCompactness: omitted } : {}), fullDetail: 'Pełne dane: to samo wywołanie z detail:"full".' });
  return { ...result, detail: 'compact', ...(omitted.length ? { omittedForCompactness: omitted } : {}), fullDetail: 'Pełne dane: to samo wywołanie z detail:"full".' };
}

// 703: dose-relevant set fields only (verbose resolution/status labels stay in detail:full).
const COMPACT_SET_KEYS = ['set', 'unit', 'reps', 'durationSeconds', 'rawWorkValue', 'displayDose', 'side', 'displayLoad', 'loadUnit', 'weight', 'weightUnit', 'restSeconds', 'rest', 'mode', 'sportModeCode', 'resistanceModeName', 'rirTarget', 'percent1RM'];
const compactSet = set => isObj(set) ? Object.fromEntries(Object.entries(set).filter(([key]) => COMPACT_SET_KEYS.includes(key))) : (set ?? null);
// Baselines: blocks/progression summary per program plus the last dose of every exercise (first and last set).
export function compactBaselines(value) {
  if (!isObj(value) || !Array.isArray(value.programs)) return value;
  const { programs, programStructure, ...rest } = value;
  return { ...rest, ...(isObj(programStructure) ? { programStructure: compactProgramStructure(programStructure) } : {}), programs: programs.map(program => ({ code: program.code, name: program.name, baseDigest: program.baseDigest, displayWeightUnit: program.displayWeightUnit,
    exercises: (Array.isArray(program.exercises) ? program.exercises : []).map(exercise => {
      const sets = Array.isArray(exercise.sets) ? exercise.sets : [];
      return { groupId: exercise.groupId, actionLibraryId: exercise.actionLibraryId, name: exercise.name, setCount: sets.length, firstSet: compactSet(sets[0]), ...(sets.length > 1 ? { lastSet: compactSet(sets.at(-1)) } : {}) };
    }) })) };
}

// 702 (pkt 11): remembered plan assumptions from the saved training profile, for one-click confirmation in a new chat.
const ASSUMPTION_KEYS = ['primaryGoal', 'sessionsPerWeek', 'preferredWeekdays', 'sessionMinutes', 'weeklyMinutes', 'preferredBlockWeeks', 'blockLengthPreference', 'exercisePreferences', 'exerciseRestrictions', 'resistanceModePreferences', 'supersetPreferences', 'warmupPreference', 'stretchingPreference', 'injuryLimitations'];
function findProfileData(value, depth = 0) {
  if (!isObj(value) || depth > 4) return null;
  if (ASSUMPTION_KEYS.some(key => Object.hasOwn(value, key))) return value;
  for (const child of Object.values(value)) { const found = findProfileData(child, depth + 1); if (found) return found; }
  return null;
}
export function planAssumptionsFrom(trainingProfile) {
  const data = findProfileData(trainingProfile);
  if (!data) return { status: 'none-saved', note: 'Brak zapisanych założeń planu: przeprowadź krótki wywiad i zapisz je przez gm_coach_save_training_profile.' };
  const assumptions = Object.fromEntries(ASSUMPTION_KEYS.filter(key => data[key] !== undefined && data[key] !== null).map(key => [key, data[key]]));
  const missing = ['primaryGoal', 'sessionsPerWeek', 'sessionMinutes'].filter(key => !(key in assumptions));
  return { status: missing.length ? 'partial' : 'saved', assumptions, missing,
    confirmation: 'Pokaż te założenia i poproś o potwierdzenie jednym kliknięciem (opcje: „Tak, bez zmian” / „Zmień…”). Pytaj tylko o missing i o to, co użytkownik zmienia; zmiany zapisz gm_coach_save_training_profile.' };
}

// 703: programStructure without per-week set copies (blocks, deload, techniques, baseline, which weeks changed).
export function compactProgramStructure(structure) {
  if (!isObj(structure)) return structure;
  const progression = Array.isArray(structure.progression) ? structure.progression : [];
  return {
    version: structure.version, compact: true, programCount: structure.programCount, weeksObserved: structure.weeksObserved,
    weeks: (structure.weeks ?? []).map(week => ({ week: week.week, deload: week.deload, block: week.block, codes: (week.sessions ?? []).map(session => session.code) })),
    blocks: structure.blocks, deload: structure.deload, techniquesUsed: structure.techniquesUsed, suggestedBaseline: structure.suggestedBaseline, coverage: structure.coverage,
    unparsedPrograms: structure.unparsedPrograms,
    progression: progression.slice(0, 80).map(entry => ({ sessionLabel: entry.sessionLabel, name: entry.name, actionLibraryId: entry.actionLibraryId, occurrence: entry.occurrence,
      setCountsByWeek: (entry.weeks ?? []).map(week => week.week + ':' + week.setCount).join(' '),
      changedWeeks: (entry.weeks ?? []).filter(week => Array.isArray(week.changedFromPreviousWeek) ? week.changedFromPreviousWeek.length : week.changedFromPreviousWeek).map(week => week.week),
      techniques: (entry.techniques ?? []).map(t => t.technique) })),
    progressionTruncated: progression.length > 80,
    fullDetail: 'Pełne serie tygodni: gm_coach_get_saved_plan_baselines z detail:"full".'
  };
}

const loadText = set => {
  const sum = set?.reportedCableSum;
  if (isObj(sum) && Number.isFinite(sum.lower)) return (sum.lower === sum.upper ? String(sum.lower) : sum.lower + '-' + sum.upper) + (sum.unit ?? '') + '(Σ)';
  const channels = set?.observedLoadAnchor?.channels;
  if (Array.isArray(channels) && channels.length) return channels.map(row => (row.lower === row.upper ? String(row.lower) : row.lower + '-' + row.upper) + (row.unit ?? '')).join('/');
  if (Number.isFinite(set?.weightMin)) return (set.weightMin === set.weightMax ? String(set.weightMin) : set.weightMin + '-' + set.weightMax) + (set.weightUnit ?? '');
  return '?';
};
const setText = set => {
  const dose = Number.isFinite(set?.reps) ? set.reps : Number.isFinite(set?.elapsedSeconds) ? set.elapsedSeconds + 's' : Number.isFinite(set?.targetCount) ? set.targetCount + (set.unit === 'sec' ? 's' : '') : '?';
  const side = set?.side === 1 ? 'L' : set?.side === 2 ? 'P' : '';
  const rir = Number.isFinite(set?.rir) ? ' RIR' + set.rir : '';
  const mode = set?.reportedSettingCodes?.sportMode ?? set?.reportedSettingCodes?.mode;
  return (side ? side + ':' : '') + loadText(set) + '×' + dose + rir + (mode !== undefined && mode !== null ? ' m' + mode : '');
};
// 703: recent completed sessions as one compact table (date, exercise, sets kg×reps, RIR, mode) without raw samples.
export function compactRecentSessionDetails(value) {
  if (!isObj(value) || !Array.isArray(value.results)) return value;
  const rows = [];
  const sessions = value.results.map(result => {
    const detail = result?.detail;
    const key = result?.key ?? result;
    const date = key?.date ?? result?.date ?? null, training_id = key?.training_id ?? result?.training_id ?? null;
    if (result?.status !== 'complete' || !isObj(detail) || !Array.isArray(detail.exercises)) return { training_id, date, status: result?.status ?? 'unknown', ...(result?.error ? { error: String(result.error).slice(0, 200) } : {}) };
    for (const exercise of detail.exercises) rows.push([date, exercise?.name ?? null, exercise?.actionLibraryId ?? null, (exercise?.sets ?? []).map(setText).join(', ')]);
    return { training_id, date, status: 'complete', weightUnit: detail.weightUnit, exerciseCount: detail.exerciseCount, setCount: detail.setCount };
  });
  return { compact: true, columns: ['date', 'exercise', 'actionLibraryId', 'sets (obciążenie×powtórzenia/czas; Σ=suma linek; L/P=strona; m=kod trybu)'], rows, sessions,
    requestedCount: value.requestedCount, completeCount: value.completeCount, partial: value.partial, readOnly: true,
    note: 'Zwarta tabela bez surowych próbek. RIR nie jest raportowany przez Speediance w historii; kod trybu to surowy sportMode. Pełne dane: detail:"full".' };
}

/** 704: shorten the largest top-level arrays (then long strings) until the JSON result fits maxBytes. */
export function capResultBytes(value, maxBytes = 24_000) {
  const size = v => Buffer.byteLength(JSON.stringify(v), 'utf8');
  if (!isObj(value) || size(value) <= maxBytes) return value;
  const out = { ...value };
  for (let guard = 0; guard < 40 && size(out) > maxBytes; guard++) {
    const arrays = Object.entries(out).filter(([, v]) => Array.isArray(v) && v.length > 1).sort((a, b) => size(b[1]) - size(a[1]));
    if (!arrays.length) break;
    const [key, list] = arrays[0];
    const keep = Math.max(1, Math.floor(list.length / 2));
    out[key] = list.slice(0, keep);
    out[key + 'Omitted'] = (out[key + 'Omitted'] ?? 0) + list.length - keep;
  }
  if (size(out) > maxBytes) for (const [key, v] of Object.entries(out)) if (typeof v === 'string' && v.length > 2000) out[key] = v.slice(0, 2000) + '…';
  out.truncatedToBytes = maxBytes;
  return out;
}

function compactCycleReview(result) {
  if (!isObj(result.facts) && !Array.isArray(result.sessions)) return result;
  const facts = isObj(result.facts) ? result.facts : {};
  const count = value => Array.isArray(value) ? value.length : undefined;
  const out = { ...result };
  out.facts = { startDate: facts.startDate, totalWeeks: facts.totalWeeks, prescriptionDigest: facts.prescriptionDigest, scientificApproval: facts.scientificApproval, mutationSent: facts.mutationSent, requiresFreshScientificReview: facts.requiresFreshScientificReview,
    occurrences: (facts.occurrences ?? []).map(row => isObj(row) ? { sessionId: row.sessionId, date: row.date, week: row.week } : row),
    weeks: count(facts.weeks), gaps: count(facts.gaps), transitions: count(facts.transitions), deload: isObj(facts.deload) ? { status: facts.deload.status, week: facts.deload.week, exercises: count(facts.deload.prescriptionComparison?.exercises) } : facts.deload ?? null,
    timeBudget: facts.timeBudget, styleCompatibility: facts.styleCompatibility, note: facts.note };
  if (Array.isArray(result.sessions)) out.sessions = result.sessions.map(session => isObj(session) ? { sessionId: session.sessionId, programName: session.programName, executionDigest: session.executionDigest, serializedWorkRows: session.serializedWorkRows,
    exercises: count(session.exercisePrescriptions), equipmentSafety: statusOnly(session.equipmentSafety), preferenceCompliance: statusOnly(session.preferenceCompliance) } : session);
  return { ...out, detail: 'compact', omittedForCompactness: ['facts (szczegóły porównań, rotacji, organizacji)', 'sessions (preskrypcje, sekcje)'], fullDetail: 'Zapis potrzebuje tylko cyclePreviewId. Pełne fakty: to samo wywołanie z detail:"full" (duże).' };
}
