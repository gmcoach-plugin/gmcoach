// 723: local body measurements (per profile) and a compact, checkable progress report.
// Pure helpers only: storage, consent and Speediance reads stay in mcp_server.mjs.

export const BODY_MEASUREMENT_SOURCES = Object.freeze(['manual', 'speediance', 'apple_health', 'google_fit']);
export const BODY_CIRCUMFERENCE_FIELDS = Object.freeze(['waist', 'hips', 'chest', 'arm', 'thigh']);
export const BODY_METRIC_FIELDS = Object.freeze(['weight', ...BODY_CIRCUMFERENCE_FIELDS, 'body_fat_percent']);
export const BODY_PORTABLE_KIND = 'gm-coach-body-measurements';
const MAX_ENTRIES = 1000;
const SOURCE_PRIORITY = Object.freeze({ manual: 0, speediance: 1, apple_health: 2, google_fit: 3 });
const LB_TO_KG = 0.45359237;
const IN_TO_CM = 2.54;
const round1 = value => Math.round(value * 10) / 10;
const round2 = value => Math.round(value * 100) / 100;

export const bodyMeasurementEntrySchema = Object.freeze({
  type: 'object', required: ['date'], additionalProperties: false,
  properties: {
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Dzień pomiaru RRRR-MM-DD (nie z przyszłości).' },
    weight: { type: 'number', exclusiveMinimum: 0, description: 'Masa ciała; wymaga weight_unit. Zakres 20–400 kg (44–880 lb).' },
    weight_unit: { type: 'string', enum: ['kg', 'lb'] },
    circumference_unit: { type: 'string', enum: ['cm', 'in'], description: 'Wymagana, gdy podano którykolwiek obwód.' },
    waist: { type: 'number', exclusiveMinimum: 0, description: 'Obwód talii (10–250 cm).' },
    hips: { type: 'number', exclusiveMinimum: 0, description: 'Obwód bioder.' },
    chest: { type: 'number', exclusiveMinimum: 0, description: 'Obwód klatki piersiowej.' },
    arm: { type: 'number', exclusiveMinimum: 0, description: 'Obwód ramienia.' },
    thigh: { type: 'number', exclusiveMinimum: 0, description: 'Obwód uda.' },
    body_fat_percent: { type: 'number', exclusiveMinimum: 0, description: 'Opcjonalny % tkanki tłuszczowej 2–75.' },
    source: { type: 'string', enum: BODY_MEASUREMENT_SOURCES, default: 'manual', description: 'manual domyślnie; speediance/apple_health/google_fit tylko dla wartości podanych lub zaimportowanych przez użytkownika za jego zgodą.' },
    note: { type: 'string', maxLength: 200 }
  }
});

function exactDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value >= '1900-01-01';
}

function addDaysIso(date, days) {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function daysBetween(a, b) { return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000); }

function isoWeekStart(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  const offset = (parsed.getUTCDay() + 6) % 7;
  return addDaysIso(date, -offset);
}

export function localIsoDate(now = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function finitePositive(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`[body_measurement_invalid] ${field} musi być dodatnią liczbą.`);
  return value;
}

// Validates one entry and stores canonical kg/cm next to the user's original unit.
export function normalizeBodyMeasurement(input, { today = localIsoDate() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('[body_measurement_invalid] Pomiar musi być obiektem.');
  const allowed = new Set(Object.keys(bodyMeasurementEntrySchema.properties));
  const unknown = Object.keys(input).filter(key => !allowed.has(key));
  if (unknown.length) throw new Error(`[body_measurement_invalid] Nieznane pola pomiaru: ${unknown.join(', ')}.`);
  if (!exactDate(input.date)) throw new Error('[body_measurement_invalid] date musi być prawdziwą datą RRRR-MM-DD.');
  if (input.date > addDaysIso(today, 1)) throw new Error('[body_measurement_invalid] Data pomiaru nie może być z przyszłości.');
  const source = input.source ?? 'manual';
  if (!BODY_MEASUREMENT_SOURCES.includes(source)) throw new Error('[body_measurement_invalid] Nieznane źródło pomiaru.');
  const entry = { date: input.date, source };
  if (input.weight !== undefined) {
    if (!['kg', 'lb'].includes(input.weight_unit)) throw new Error('[body_measurement_unit_required] weight wymaga weight_unit kg albo lb; nie zgaduj jednostki.');
    const kg = input.weight_unit === 'lb' ? finitePositive(input.weight, 'weight') * LB_TO_KG : finitePositive(input.weight, 'weight');
    if (kg < 20 || kg > 400) throw new Error('[body_measurement_out_of_range] weight poza zakresem 20–400 kg (44–880 lb); sprawdź jednostkę.');
    entry.weightKg = round2(kg);
    entry.weightInput = { value: input.weight, unit: input.weight_unit };
  } else if (input.weight_unit !== undefined) throw new Error('[body_measurement_invalid] weight_unit bez weight.');
  const circumferences = BODY_CIRCUMFERENCE_FIELDS.filter(field => input[field] !== undefined);
  if (circumferences.length) {
    if (!['cm', 'in'].includes(input.circumference_unit)) throw new Error('[body_measurement_unit_required] Obwody wymagają circumference_unit cm albo in; nie zgaduj jednostki.');
    entry.circumferencesCm = {};
    for (const field of circumferences) {
      const cm = finitePositive(input[field], field) * (input.circumference_unit === 'in' ? IN_TO_CM : 1);
      if (cm < 10 || cm > 250) throw new Error(`[body_measurement_out_of_range] ${field} poza zakresem 10–250 cm (4–98 in); sprawdź jednostkę.`);
      entry.circumferencesCm[field] = round1(cm);
    }
    entry.circumferenceInputUnit = input.circumference_unit;
  } else if (input.circumference_unit !== undefined) throw new Error('[body_measurement_invalid] circumference_unit bez obwodu.');
  if (input.body_fat_percent !== undefined) {
    const fat = finitePositive(input.body_fat_percent, 'body_fat_percent');
    if (fat < 2 || fat > 75) throw new Error('[body_measurement_out_of_range] body_fat_percent poza zakresem 2–75.');
    entry.bodyFatPercent = round1(fat);
  }
  if (entry.weightKg === undefined && !entry.circumferencesCm && entry.bodyFatPercent === undefined) throw new Error('[body_measurement_invalid] Podaj co najmniej jedną wartość: weight, obwód albo body_fat_percent.');
  if (input.note !== undefined) {
    if (typeof input.note !== 'string' || input.note.length > 200) throw new Error('[body_measurement_invalid] note: tekst do 200 znaków.');
    if (input.note.trim()) entry.note = input.note.trim();
  }
  return entry;
}

export function emptyBodyMeasurementRecord() { return { schemaVersion: 1, consentGrantedAt: null, updatedAt: null, entries: [] }; }

export function parseBodyMeasurementRecord(raw) {
  if (!raw || typeof raw !== 'object' || raw.schemaVersion !== 1 || !Array.isArray(raw.entries)) throw new Error('Zapisane pomiary ciała mają nieobsługiwany format; niczego nie nadpisano.');
  return { schemaVersion: 1, consentGrantedAt: typeof raw.consentGrantedAt === 'string' ? raw.consentGrantedAt : null, updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null, entries: raw.entries.filter(entry => entry && exactDate(entry.date) && BODY_MEASUREMENT_SOURCES.includes(entry.source)) };
}

// One entry per date+source: a later save for the same pair replaces it.
export function mergeBodyMeasurements(record, entries, { removeDates = [], now = new Date().toISOString() } = {}) {
  const remove = new Set(removeDates);
  const byKey = new Map(record.entries.filter(entry => !remove.has(entry.date)).map(entry => [`${entry.date}|${entry.source}`, entry]));
  let replaced = 0;
  for (const entry of entries) {
    const key = `${entry.date}|${entry.source}`;
    if (byKey.has(key)) replaced++;
    byKey.set(key, { ...entry, recordedAt: now });
  }
  const merged = [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source]);
  if (merged.length > MAX_ENTRIES) throw new Error(`[body_measurement_limit] Maksymalnie ${MAX_ENTRIES} pomiarów na profil.`);
  return { record: { schemaVersion: 1, consentGrantedAt: record.consentGrantedAt || now, updatedAt: now, entries: merged }, replaced, removed: record.entries.length - record.entries.filter(entry => !remove.has(entry.date)).length };
}

function metricValue(entry, metric) {
  if (metric === 'weight') return entry.weightKg;
  if (metric === 'body_fat_percent') return entry.bodyFatPercent;
  return entry.circumferencesCm?.[metric];
}

// Trend per metric: per day the highest-priority source wins (manual > speediance > apple_health > google_fit).
export function bodyMeasurementTrend(entries, { weeks = 8 } = {}) {
  const metrics = {};
  for (const metric of BODY_METRIC_FIELDS) {
    const byDate = new Map();
    for (const entry of entries) {
      const value = metricValue(entry, metric);
      if (typeof value !== 'number') continue;
      const current = byDate.get(entry.date);
      if (!current || SOURCE_PRIORITY[entry.source] < SOURCE_PRIORITY[current.source]) byDate.set(entry.date, { date: entry.date, value, source: entry.source });
    }
    const points = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (!points.length) continue;
    const first = points[0], last = points.at(-1), previous = points.length > 1 ? points.at(-2) : null;
    const spanDays = daysBetween(first.date, last.date);
    const weekly = new Map();
    for (const point of points) {
      const week = isoWeekStart(point.date);
      const bucket = weekly.get(week) ?? { weekStart: week, sum: 0, count: 0 };
      bucket.sum += point.value; bucket.count++;
      weekly.set(week, bucket);
    }
    metrics[metric] = {
      unit: metric === 'weight' ? 'kg' : metric === 'body_fat_percent' ? '%' : 'cm',
      count: points.length, spanDays, first, last,
      // 725: fewer than 3 dated points or under 14 days is only an indicative trend (daily water swings dominate).
      trendReliability: points.length >= 3 && spanDays >= 14 ? 'sufficient' : 'indicative',
      changeFromFirst: round2(last.value - first.value),
      changeFromPrevious: previous ? round2(last.value - previous.value) : null,
      previousDate: previous?.date ?? null,
      ratePerWeek: spanDays >= 7 ? round2((last.value - first.value) / (spanDays / 7)) : null,
      weeklyAverages: [...weekly.values()].slice(-weeks).map(bucket => ({ weekStart: bucket.weekStart, average: round2(bucket.sum / bucket.count), count: bucket.count }))
    };
  }
  const indicativeMetrics = Object.entries(metrics).filter(([, value]) => value.trendReliability === 'indicative').map(([name]) => name);
  return { metrics, entryCount: entries.length, trendIndicative: indicativeMetrics.length > 0, ...(indicativeMetrics.length ? { indicativeMetrics, trendReliabilityNote: 'Trend orientacyjny: mniej niż 3 pomiary albo mniej niż 14 dni między pierwszym a ostatnim. Powiedz to użytkownikowi i nie wyciągaj wniosków z tempa; zaproponuj kolejne pomiary (najlepiej rano, 1–2×/tydz.).' } : {}), sourcePriority: Object.keys(SOURCE_PRIORITY), note: 'Wartości kanoniczne kg/cm; trend nie ocenia zdrowia ani składu ciała, wahania dzienne wody są normalne.' };
}

export function exportBodyMeasurementBundle(record, { now = new Date().toISOString() } = {}) {
  return { kind: BODY_PORTABLE_KIND, schemaVersion: 1, exportedAt: now, entries: record.entries.map(entry => toInputEntry(entry)) };
}

// Converts a stored entry back to the public input shape (original units) for portable import.
function toInputEntry(entry) {
  const out = { date: entry.date, source: entry.source };
  if (entry.weightKg !== undefined) Object.assign(out, entry.weightInput ? { weight: entry.weightInput.value, weight_unit: entry.weightInput.unit } : { weight: entry.weightKg, weight_unit: 'kg' });
  if (entry.circumferencesCm) {
    const unit = entry.circumferenceInputUnit === 'in' ? 'in' : 'cm';
    out.circumference_unit = unit;
    for (const [field, cm] of Object.entries(entry.circumferencesCm)) out[field] = unit === 'in' ? round2(cm / IN_TO_CM) : cm;
  }
  if (entry.bodyFatPercent !== undefined) out.body_fat_percent = entry.bodyFatPercent;
  if (entry.note) out.note = entry.note;
  return out;
}

export function parseBodyMeasurementBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || bundle.kind !== BODY_PORTABLE_KIND || bundle.schemaVersion !== 1 || !Array.isArray(bundle.entries)) throw new Error('[body_measurement_bundle_invalid] import_bundle musi pochodzić z eksportu gm_coach_get_body_measurements (kind gm-coach-body-measurements, schemaVersion 1).');
  if (bundle.entries.length > MAX_ENTRIES) throw new Error('[body_measurement_limit] Zbyt wiele pomiarów w paczce.');
  return bundle.entries;
}

// ---------- Progress report ----------

const WEEKDAYS = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];
export const STAGNATION_QUESTIONS = Object.freeze([
  'Jak wyglądał sen w ostatnich tygodniach (godziny, jakość)?',
  'Czy zmieniła się dieta, bilans kaloryczny albo ilość białka?',
  'Czy objętość lub intensywność tego ćwiczenia była przez ten czas podobna, zbyt niska albo zbyt wysoka?',
  'Czy był większy stres, choroba, ból albo przerwy w treningu?'
]);

function setLoad(set) {
  if (set?.unit !== 'reps' || !(set.reps > 0)) return null;
  const weight = typeof set.summaryWeight === 'number' && set.summaryWeight > 0 ? set.summaryWeight : typeof set.weightMax === 'number' && set.weightMax > 0 ? set.weightMax : null;
  return { reps: set.reps, weight, weightUnit: ['kg', 'lb'].includes(set.weightUnit) ? set.weightUnit : 'unknown' };
}

// Epley e1RM only for 1–12 reps; a descriptive estimate, not a tested 1RM.
export function epleyE1rm(weight, reps) { return weight > 0 && reps >= 1 && reps <= 12 ? round1(weight * (1 + reps / 30)) : null; }

function sessionPoint(match) {
  const sets = (match.sets ?? []).map(setLoad).filter(Boolean);
  if (!sets.length) return null;
  const units = new Set(sets.filter(set => set.weight !== null).map(set => set.weightUnit));
  const unit = units.size === 1 ? [...units][0] : units.size ? 'mixed' : 'unknown';
  const loaded = unit === 'kg' || unit === 'lb' ? sets.filter(set => set.weight !== null) : [];
  let best = null;
  for (const set of loaded) {
    const e1rm = epleyE1rm(set.weight, set.reps);
    if (e1rm !== null && (!best || e1rm > best.e1rm)) best = { weight: set.weight, reps: set.reps, e1rm };
  }
  return {
    date: match.date, sessionId: match.sessionId ?? null, setCount: sets.length,
    totalReps: sets.reduce((sum, set) => sum + set.reps, 0),
    bestSetReps: Math.max(...sets.map(set => set.reps)),
    topWeight: loaded.length ? Math.max(...loaded.map(set => set.weight)) : null,
    volume: loaded.length ? round1(loaded.reduce((sum, set) => sum + set.weight * set.reps, 0)) : null,
    weightUnit: unit, bestSet: best, e1rm: best?.e1rm ?? null
  };
}

export function analyzeExerciseProgress({ groupId, name, matches = [], partial = false, plateauDays = 21 }) {
  const points = matches.map(sessionPoint).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
  const units = new Set(points.map(point => point.weightUnit).filter(unit => unit === 'kg' || unit === 'lb'));
  const unitConsistent = units.size <= 1 && !points.some(point => point.weightUnit === 'mixed');
  const metric = unitConsistent && points.some(point => point.e1rm !== null) ? 'e1rm' : unitConsistent && points.some(point => point.topWeight !== null) ? 'topWeight' : 'bestSetReps';
  const value = point => point[metric];
  const valued = points.filter(point => typeof value(point) === 'number');
  const result = { groupId, name, sessionCount: points.length, metric, weightUnit: units.size === 1 ? [...units][0] : units.size ? 'mixed' : 'unknown', partialHistory: Boolean(partial),
    sessions: points.map(point => ({ date: point.date, sets: point.setCount, totalReps: point.totalReps, bestSetReps: point.bestSetReps, topWeight: point.topWeight, e1rm: point.e1rm, bestSet: point.bestSet })) };
  if (!unitConsistent) result.unitWarning = 'Różne jednostki obciążenia w historii; trend obciążenia pominięto.';
  if (!valued.length) return { ...result, trend: null, records: [], stagnation: { status: 'insufficient-data' } };
  const first = valued[0], last = valued.at(-1);
  const records = [];
  let best = -Infinity, bestPoint = null;
  for (const point of valued) {
    if (value(point) > best) { if (bestPoint) records.push({ date: point.date, value: value(point), previousBest: best }); best = value(point); bestPoint = point; }
  }
  result.trend = { first: { date: first.date, value: value(first) }, last: { date: last.date, value: value(last) }, best: { date: bestPoint.date, value: best },
    change: round2(value(last) - value(first)), changePercent: value(first) > 0 ? round1((value(last) - value(first)) / value(first) * 100) : null,
    ...(metric === 'bestSetReps' || partial ? { confidence: 'low', basis: metric === 'bestSetReps' ? 'najlepsza seria (powtórzenia), bez ciężaru' : 'niepełna historia' } : {}) };
  result.records = records;
  // Stagnation: no new best for >= plateauDays while sessions continued at a similar set count.
  const spanDays = daysBetween(first.date, last.date);
  const cutoff = addDaysIso(last.date, -plateauDays);
  const before = valued.filter(point => point.date <= cutoff), recent = valued.filter(point => point.date > cutoff);
  if (valued.length < 3 || spanDays < plateauDays || !before.length || recent.length < 2) {
    result.stagnation = { status: 'insufficient-data', rule: `>=3 sesje, >=${plateauDays} dni historii i >=2 sesje w ostatnich ${plateauDays} dniach` };
    return result;
  }
  const bestBefore = Math.max(...before.map(value)), bestRecent = Math.max(...recent.map(value));
  const avgSets = list => list.reduce((sum, point) => sum + point.setCount, 0) / list.length;
  const doseRatio = avgSets(recent) / avgSets(before);
  const similarDose = doseRatio >= 0.75 && doseRatio <= 1.25;
  const daysSinceBest = daysBetween(bestPoint.date, last.date);
  // 734 (live 1.0.733: "plateau", −66,7% for lateral raises from 3→1 sets, partialHistory, no weights): without a load metric
  // or with partial history a missing record is reported as uncertain, never as stagnation.
  const uncertainReasons = [...(metric === 'bestSetReps' ? ['brak ciężaru w danych (porównanie tylko najlepszej serii w powtórzeniach)'] : []), ...(partial ? ['niepełna historia (partialHistory)'] : []), ...(!similarDose ? ['zmieniona liczba serii (' + round2(doseRatio) + '×)'] : [])];
  if (bestRecent > bestBefore * 1.005) result.stagnation = { status: 'progressing', daysSinceBest, bestBefore, bestRecent };
  else if (metric === 'bestSetReps' || partial) result.stagnation = { status: 'uncertain', daysSinceBest, bestBefore, bestRecent, setsPerSessionRatio: round2(doseRatio), uncertainReasons, note: 'Za mało danych, by stwierdzić stagnację; nie mów o plateau. Zapytaj o ciężar albo uzupełnij historię.' };
  else result.stagnation = { status: similarDose ? 'plateau' : 'plateau-dose-changed', daysSinceBest, weeksWithoutRecord: Math.floor(daysSinceBest / 7), bestBefore, bestRecent, setsPerSessionRatio: round2(doseRatio), questionsToConsider: STAGNATION_QUESTIONS, causesAreQuestionsOnly: true };
  return result;
}

export function analyzeTrainingPatterns({ sessionDates = [], startDate, endDate, expectedSessionsPerWeek = null }) {
  const dates = sessionDates.filter(exactDate).filter(date => (!startDate || date >= startDate) && (!endDate || date <= endDate)).sort();
  const unique = [...new Set(dates)];
  const weekdays = Object.fromEntries(WEEKDAYS.map(day => [day, 0]));
  for (const date of unique) weekdays[WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]]++;
  const weekCounts = new Map();
  const firstWeek = isoWeekStart(startDate ?? unique[0] ?? endDate), lastWeek = isoWeekStart(endDate ?? unique.at(-1) ?? startDate);
  for (let week = firstWeek; week && week <= lastWeek; week = addDaysIso(week, 7)) weekCounts.set(week, 0);
  for (const date of dates) weekCounts.set(isoWeekStart(date), (weekCounts.get(isoWeekStart(date)) ?? 0) + 1);
  const weeks = [...weekCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([weekStart, sessions]) => ({ weekStart, sessions }));
  let longest = 0, run = 0;
  for (const week of weeks) { run = week.sessions > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  // Current streak ignores the still-running week when it has no session yet.
  let current = 0;
  for (let index = weeks.length - 1; index >= 0; index--) {
    if (weeks[index].sessions > 0) current++;
    else if (index === weeks.length - 1) continue;
    else break;
  }
  let longestGapDays = 0;
  for (let index = 1; index < unique.length; index++) longestGapDays = Math.max(longestGapDays, daysBetween(unique[index - 1], unique[index]));
  // Only calendar weeks fully inside the range count for adherence.
  const fullWeeks = weeks.filter(week => (!startDate || week.weekStart >= startDate) && (!endDate || addDaysIso(week.weekStart, 6) <= endDate));
  const result = {
    sessionCount: dates.length, trainingDays: unique.length, weekCount: weeks.length,
    averageSessionsPerWeek: weeks.length ? round2(dates.length / weeks.length) : 0,
    weekdayDistribution: weekdays, mostFrequentDays: Object.entries(weekdays).filter(([, count]) => count > 0 && count === Math.max(...Object.values(weekdays))).map(([day]) => day),
    weeksWithoutTraining: weeks.filter(week => week.sessions === 0).map(week => week.weekStart),
    weekStreak: { current, longest }, longestGapDays, weeks
  };
  if (Number.isSafeInteger(expectedSessionsPerWeek) && expectedSessionsPerWeek > 0) {
    const missed = fullWeeks.reduce((sum, week) => sum + Math.max(0, expectedSessionsPerWeek - week.sessions), 0);
    result.adherence = { expectedSessionsPerWeek, assessedFullWeeks: fullWeeks.length, estimatedMissedSessions: missed,
      adherencePercent: fullWeeks.length ? round1(Math.min(1, fullWeeks.reduce((sum, week) => sum + Math.min(week.sessions, expectedSessionsPerWeek), 0) / (fullWeeks.length * expectedSessionsPerWeek)) * 100) : null,
      basis: 'profile-sessionsPerWeek-vs-observed-sessions; szacunek, nie porównanie z kalendarzem planu' };
  }
  return result;
}

const SESSION_MILESTONES = [10, 25, 50, 100, 150, 200, 300, 500];

export function buildProgressMilestones({ patterns, exercises = [], measurementTrend = null }) {
  const milestones = [];
  const reached = SESSION_MILESTONES.filter(count => patterns.sessionCount >= count).at(-1);
  if (reached) milestones.push({ type: 'session-count', value: reached, text: `${reached}+ treningów w analizowanym okresie` });
  if (patterns.weekStreak.longest >= 4) milestones.push({ type: 'week-streak', value: patterns.weekStreak.longest, text: `${patterns.weekStreak.longest} tygodni z rzędu z treningiem` });
  for (const exercise of exercises) for (const record of exercise.records ?? []) milestones.push({ type: 'personal-record', exercise: exercise.name, groupId: exercise.groupId, date: record.date, metric: exercise.metric, value: record.value, previousBest: record.previousBest, unit: exercise.metric === 'bestSetReps' ? 'powt./seria' : exercise.weightUnit });
  const weight = measurementTrend?.metrics?.weight, waist = measurementTrend?.metrics?.waist;
  if (weight && weight.count >= 2 && Math.abs(weight.changeFromFirst) >= 2) milestones.push({ type: 'body-weight-change', value: weight.changeFromFirst, unit: 'kg', since: weight.first.date });
  if (waist && waist.count >= 2 && Math.abs(waist.changeFromFirst) >= 2) milestones.push({ type: 'waist-change', value: waist.changeFromFirst, unit: 'cm', since: waist.first.date });
  return milestones;
}

export function buildProgressReport({ today, days, sessionDates, exercises = [], expectedSessionsPerWeek = null, measurementTrend = null, plateauDays = 21 }) {
  const startDate = addDaysIso(today, -(days - 1));
  const patterns = analyzeTrainingPatterns({ sessionDates, startDate, endDate: today, expectedSessionsPerWeek });
  const strength = exercises.map(exercise => analyzeExerciseProgress({ ...exercise, plateauDays }));
  const weight = measurementTrend?.metrics?.weight;
  const relativeStrength = weight ? strength.filter(item => item.metric === 'e1rm' && item.weightUnit === 'kg' && item.trend).map(item => ({ exercise: item.name, e1rmPerKgBodyweight: round2(item.trend.last.value / weight.last.value), bodyWeightDate: weight.last.date })) : [];
  return {
    range: { startDate, endDate: today, days },
    summaryTable: strength.map(item => ({ exercise: item.name, sessions: item.sessionCount, metric: item.metric, first: item.trend?.first.value ?? null, last: item.trend?.last.value ?? null, best: item.trend?.best.value ?? null, changePercent: item.trend?.changePercent ?? null, unit: item.metric === 'bestSetReps' ? 'powt./seria' : item.weightUnit, status: item.stagnation.status, ...(item.trend?.confidence ? { confidence: item.trend.confidence } : {}) })),
    strength, patterns,
    milestones: buildProgressMilestones({ patterns, exercises: strength, measurementTrend }),
    measurements: measurementTrend ? { metrics: measurementTrend.metrics, relativeStrength } : null,
    method: { e1rm: 'Epley w*(1+reps/30), tylko serie 1–12 powt. z jednoznaczną jednostką; opis, nie test 1RM', stagnation: `brak nowego rekordu przez >=${plateauDays} dni przy podobnej liczbie serii (0,75–1,25×); bez ciężaru (najlepsza seria w powt.) lub przy niepełnej historii: uncertain, nie plateau`, causes: 'tylko pytania do rozmowy, bez diagnozy' }
  };
}
