// 744: four tools for the time after the plan is saved: copies of deleted plans (A), review of a workout (B), missed workout (C),
// quick exercise swap (D). The logic is in deletion-backups / workout-correction / missed-workout / exercise-swap; this file reads
// the account through the functions of the server (deps) and never writes on its own path: changes go through the existing
// preview, consent, write and readback.
import { HEALTH_READING_SCHEMA, profileWithReading } from './health-reading.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { saveBackup, preflightBackups, readBackups, readBackupContent, markBackupRestored, collectReservationDates, readMonths, monthKeys, describeBackup, planRestore } from './deletion-backups.mjs';
import { reviewWorkout, EFFORTS } from './workout-correction.mjs';
import { addDays, calendarRows, findMissed, planMissed, reservationToReplace } from './missed-workout.mjs';
import { swapGate, swapCandidates, applySwap, assembleDecisions, categoryStatus, swapScope, scopeQuestion, otherPlansQuestion, startKgQuestion, titleKey, SWAP_REASONS, PAIN_AREAS } from './exercise-swap.mjs';
import { classifyCalendarTemplateEntry, inspectCalendarReadCoverage, getTemplateCode } from './program-calendar.mjs';
import { buildSavedTemplateUpdatePayload, createSavedTemplateSnapshot, savedTemplateDigest } from './saved-templates.mjs';
import { exerciseTraits, rotationExclusions } from './exercise-rotation.mjs';
import { createCatalogResolver } from './cycle-build.mjs';
import { isTimedSet } from './catalog-units.mjs';
import { isLighterName, lighterCopyName, parseTemplateName, splitCopyDate } from './cycle-template-names.mjs';
import { LIMIT_CHANGES_NOTE } from './machine-limits.mjs'; // 745
import { speedianceDisplayMinutes } from './time-budget.mjs';
import { DEFAULT_RECOVERY_CONTEXT_DECLARATION } from './recovery-context.mjs';
import { nutritionContextEvidenceRequirement } from './coaching-profile.mjs';
import { profileSymptomGate } from './lighter-day.mjs';
import { autoDraftScience } from './science-autodraft.mjs';
import { PERCENT_1RM_BY_RM_LEVEL as REP_CURVE } from './program-payload.mjs';
import { readLoadNotes, saveLoadNotes, loadNoteLines } from './load-adjustment-notes.mjs';

export const FOLLOWUP_TOOL_NAMES = new Set(['gm_coach_deletion_backups', 'gm_coach_review_workout', 'gm_coach_missed_workouts', 'gm_coach_swap_exercise']);
const CODE = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._-]+$' }, DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, LANGUAGE = { type: 'string', enum: ['pl', 'en'], default: 'pl' };
const historyConsent = { type: 'boolean', const: true, description: 'true po zgodzie użytkownika na odczyt historii treningów.' };

export function followupToolDefinitions(profile) {
  const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties: { profile, ...properties } });
  return [
    { name: 'gm_coach_deletion_backups', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      description: 'Kopie usuniętych planów i terminów (1.0.744). GM Coach sam zapisuje lokalną kopię przed każdym usunięciem szablonu lub rezerwacji. action=list: lista kopii tego konta. action=preview + backup_id: co wróci, zajęte dni, preview_id. action=restore + preview_id + confirm=true: dopiero po zgodzie użytkownika; tworzy plan z odczytem kontrolnym i dodaje tylko przyszłe, wolne terminy, bez duplikatów. Kopii bez treści (API 98) nie da się odtworzyć jako planu.',
      inputSchema: object({ action: { type: 'string', enum: ['list', 'preview', 'restore'], default: 'list' }, backup_id: { type: 'string', pattern: '^\\d{14}-[a-f0-9]{12}$' }, preview_id: { type: 'string', pattern: '^[a-f0-9]{48}$' }, confirm: { type: 'boolean', const: true, description: 'Tylko z restore, po zgodzie na pokazany podgląd.' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 20 } }) },
    { name: 'gm_coach_review_workout', annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      description: 'Korekta po treningu (1.0.744, tylko odczyt): porównuje wykonane serie, powtórzenia i kg z zapisanym planem i dla każdego ćwiczenia proponuje na następny raz: utrzymaj, dołóż, odejmij albo popraw 1RM. Bez training_id bierze ostatni wykonany własny plan. Zapasu powtórzeń nie zgaduje: gdy zwróci question, zadaj ją jako klikane opcje i wywołaj ponownie z effort. Jeden słaby trening nie zmienia planu. Ciężar użytkownik ustawia na maszynie (Smart RM zostaje); zmiana w planie tylko przez speediance_preview_saved_program_update i zgodę.',
      inputSchema: object({ consent_to_read_history: historyConsent, training_id: { type: 'string', pattern: '^[1-9][0-9]{0,18}$' }, date: DATE, program_code: CODE, effort: { type: 'string', enum: EFFORTS, description: 'Odpowiedź użytkownika o zapasie powtórzeń względem planu.' }, efforts: { type: 'array', maxItems: 30, description: 'Różne odpowiedzi dla ćwiczeń.', items: { type: 'object', additionalProperties: false, required: ['actionLibraryId', 'effort'], properties: { actionLibraryId: { type: 'integer', minimum: 1 }, effort: { type: 'string', enum: EFFORTS } } } }, language: LANGUAGE }, ['consent_to_read_history']) },
    { name: 'gm_coach_missed_workouts', annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      description: 'Opuszczone treningi (1.0.744, tylko odczyt): znajduje zaplanowane, niewykonane sesje i proponuje: przenieś, połącz albo pomiń, z powodem. Liczy przerwę między tymi samymi partiami, dni i limit czasu z profilu, kolejność bloku i deload. Pokaż options jako klikane odpowiedzi. Po wyborze „przenieś” wykonaj call (speediance_schedule_saved_program z move_from) dopiero za zgodą.',
      inputSchema: object({ consent_to_read_history: historyConsent, lookback_days: { type: 'integer', minimum: 1, maximum: 28, default: 14 }, language: LANGUAGE }, ['consent_to_read_history']) },
    { name: 'gm_coach_swap_exercise', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      description: 'Szybka zamiana jednego ćwiczenia w zapisanym planie (1.0.744): ból, zajęty lub brakujący sprzęt, nuda. Serie, powtórzenia, %1RM, tryb, przerwy i superserie zostają. Kroki: propose (program_code + actionLibraryId + reason → 2–3 zamienniki) → prepare (replacement_id + scope: day z date albo all = ten plan i jego cykl; inne plany tylko przez other_program_codes po wyborze użytkownika → swap_ref i projekt oceny naukowej do przeczytania) → preview (swap_ref + science_confirmed=true → pełny podgląd) → save (swap_ref + confirm=true po zgodzie użytkownika). Gdy wynik ma question, zadaj ją jako klikane opcje. Przy objawach alarmowych narzędzie nie zamienia, tylko odsyła do specjalisty.',
      inputSchema: object({ action: { type: 'string', enum: ['propose', 'prepare', 'preview', 'save'] }, program_code: CODE, actionLibraryId: { type: 'integer', minimum: 1, description: 'Ćwiczenie do wymiany (z odczytu planu).' }, reason: { type: 'string', enum: SWAP_REASONS }, healthReading: HEALTH_READING_SCHEMA, red_flags: { type: 'boolean', description: 'Tylko przy bólu: odpowiedź użytkownika o objawach alarmowych.' }, pain_area: { type: 'string', enum: PAIN_AREAS }, unavailable_accessory_ids: { type: 'array', maxItems: 20, uniqueItems: true, items: { type: 'integer', minimum: 1 } },
        replacement_id: { type: 'integer', minimum: 1, description: 'actionLibraryId wybranego zamiennika z propose.' }, scope: { type: 'string', enum: ['day', 'all'] }, other_program_codes: { type: 'array', maxItems: 29, uniqueItems: true, items: CODE, description: 'Tylko ze scope=all: inne plany z otherPlans, które użytkownik wybrał z listy nazw.' }, date: DATE, start_kg: { type: 'number', exclusiveMinimum: 0, maximum: 220, description: 'Tylko gdy plan ma stały ciężar w kg: od ilu kg zacząć (odpowiedź użytkownika).' },
        swap_ref: { type: 'string', pattern: '^[a-f0-9]{48}$' }, science_confirmed: { type: 'boolean', const: true, description: 'Po przeczytaniu scienceDraft.check i sprawdzeniu, że oceny pasują do zmiany.' }, decision_evidence: { type: 'array', maxItems: 60, items: { type: 'object' }, description: 'Poprawione albo brakujące decyzje (jedna na kategorię; target i value wpisze serwer).' }, evidence: { type: 'array', maxItems: 12, items: { type: 'object' }, description: 'Własne źródła do poprawionych decyzji; dołączane do źródeł projektu (inne id niż w projekcie).' }, preference_reviews: { type: 'array', maxItems: 40, items: { type: 'object' }, description: 'Po jednej ocenie na field z requiredPreferenceReviews: {field, decision, rationale, userConfirmed?}.' }, user_declined_science: { type: 'boolean', const: true, description: 'Tylko gdy użytkownik wyraźnie wyłączył ocenę naukową tej zmiany.' }, confirm: { type: 'boolean', const: true, description: 'Tylko z save, po zgodzie użytkownika na podgląd.' }, language: LANGUAGE }, ['action']) }
  ];
}

const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex'), newRef = () => randomBytes(24).toString('hex');
const localToday = now => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const deletedTemplate = error => /100041|Template has been deleted/i.test(String(error?.message ?? ''));
const TTL = 30 * 60_000;

/** The account does not store the reserve. The same rep curve as everywhere else gives it back from the percent (70% × 10 → 12RM → 2). */
export function estimatedReserve(reps, percent, section) {
  if (section === 'warmup') return 4;
  if (!(percent > 0)) return 2;
  const best = Object.entries(REP_CURVE).reduce((a, b) => Math.abs(b[1] - percent) < Math.abs(a[1] - percent) ? b : a);
  return Math.min(5, Math.max(0, Number(best[0]) - reps));
}
/** 745: a reviewed %1RM that differs from the automatic one keeps its reason; without it the preview refuses the unchanged plan. */
export const withPercentReasons = exercises => exercises.map(exercise => exercise.loadType !== 'smart-rm' ? exercise : { ...exercise, sets: (exercise.sets ?? []).map(set => set.percent1RM > 0 && !set.percentReason ? { ...set, percentReason: set.percentResolved?.inputs?.percentReason ?? 'Procent z zapisanego planu, bez zmian.' } : set) });
/** Preview input from the account template: the percent of 1RM comes from the template, sections without records stay honest. */
export function planFromAccountSource(prescription, template) {
  const plan = structuredClone(prescription), csv = value => String(value ?? '').split(',');
  if (!Array.isArray(plan?.exercises)) throw new Error('Planu nie da się odtworzyć do edycji.');
  plan.exercises.forEach((exercise, index) => {
    // 745: a circuit or superset comes back as one entry per exercise; its sets already carry the percent of their own row
    const same = plan.exercises.length === template.actionLibraryList.length, percents = exercise.sets.map((set, at) => set.percent1RM ?? (same ? Number(csv(template.actionLibraryList[index]?.percent1rmStr)[at]) : NaN));
    exercise.sets = exercise.sets.map(({ sourceRmSelector, ...set }, at) => ({ ...set, ...(exercise.loadType === 'smart-rm' && percents[at] > 0 ? { percent1RM: percents[at], percentReason: 'Procent z zapisanego planu, bez zmian.' } : {}), ...(set.unit === 'reps' && set.rirTarget === undefined ? { rirTarget: estimatedReserve(set.reps, percents[at], exercise.section) } : {}) }));
    if (exercise.loadType === 'customize-manual') exercise.staticLoadRequested = true;
  });
  const dose = exercise => { const first = exercise.sets[0]; return exercise.sets.length + ' × ' + (first.unit === 'seconds' ? first.durationSeconds + ' s' : first.reps); };
  const section = (name, item) => { const rows = plan.exercises.filter(row => row.section === name); return rows.length ? { status: 'included', items: rows.map(item) } : { status: 'omitted_user_preference', omissionReason: 'Zapisany plan nie ma tej części; zamiana ćwiczenia jej nie dodaje.', items: [] }; };
  const { name: _name, ...rest } = plan;
  return { ...rest, warmup: section('warmup', row => ({ kind: 'dynamic_mobility', activity: row.title.slice(0, 100), dosage: dose(row), executionRef: row.entryId })),
    postWorkoutStretching: section('stretching', row => ({ target: row.title.slice(0, 80), method: 'static', dosage: dose(row), instructions: 'Spokojnie, bez bólu.', executionRef: row.entryId })) };
}

/** null when the diff touches only the swapped exercise and its dose stayed; otherwise what else changed. */
export function swapOnly(diff, { from, to, startKg }) {
  const cells = (value, count) => { const list = String(value ?? '').split(','); return Array.from({ length: count }, (_, i) => Number(list.length === 1 ? list[0] : list[i])); };
  for (const field of diff?.topLevelDifferences ?? []) if (field.field !== 'totalCapacity') return field.field;
  let swapped = 0;
  for (const row of diff?.actions ?? []) {
    // the percent rules a Smart RM set; the machine level and the volume number behind it are derived from it
    if (row.old && row.new && row.old.percent1rmStr && row.old.percent1rmStr === row.new.percent1rmStr && Number(row.old.actionLibraryId) === Number(row.new.actionLibraryId) && row.differences.every(item => ['counterweight', 'counterweight2', 'capacity'].includes(item.field))) continue;
    if (Number(row.old?.actionLibraryId) !== from || (row.new && Number(row.new.actionLibraryId) !== to.actionLibraryId)) return 'pozycja ' + (row.index + 1);
    if (!row.new) continue;
    swapped++;
    const count = String(row.old.setsAndReps).split(',').length;
    for (const field of ['setsAndReps', 'breakTime2', 'sportMode', ...(startKg ? [] : ['percent1rmStr'])]) {
      if (field === 'percent1rmStr' && (row.old[field] === undefined || row.old[field] === '')) continue;
      if (String(cells(row.old[field], count)) !== String(cells(row.new[field], count))) return field;
    }
  }
  return swapped ? null : 'brak zamiany';
}

/** deps: functions of mcp_server.mjs (see the call there); nothing here keeps account data between profiles. */
export function createFollowupTools(deps) {
  const restores = new Map(), swaps = new Map(), months = new Map(), now = () => deps.now?.() ?? new Date(), today = () => localToday(now());
  const sweep = map => { const at = now().getTime(); for (const [key, value] of map) if (value.expiresAt < at) map.delete(key); };
  const readMonth = async (profile, deviceType, month) => (await deps.api(profile, `/app/v5/trainingCalendar/monthNew?date=${encodeURIComponent(month)}&selectedDeviceType=${encodeURIComponent(deviceType)}`))?.data;
  const fullMonth = async (profile, deviceType, month) => { const data = await readMonth(profile, deviceType, month), coverage = inspectCalendarReadCoverage(data, { month, deviceType }); if (!coverage.structuralMonthComplete) throw new Error('Kalendarz ' + month + ' jest niekompletny; spróbuj ponownie później.'); return data; };
  const monthsBetween = (from, to) => { const out = []; for (let day = from.slice(0, 7) + '-01'; day <= to; day = addDays(day, 32).slice(0, 7) + '-01') out.push(day.slice(0, 7)); return out; };
  const calendar = async (profile, deviceType, from, to) => (await Promise.all(monthsBetween(from, to).map(month => fullMonth(profile, deviceType, month)))).flat();
  // one minute of memory for the 13 months: a batch of deletions or one swap asks for each month once
  const horizonMonth = (profile, config) => async month => {
    const key = [profile, deps.accountFingerprint(config), config.deviceType, month].join('|'), hit = months.get(key), at = now().getTime();
    if (hit && hit.expiresAt > at) return hit.days;
    const days = await fullMonth(profile, config.deviceType, month);
    months.set(key, { days, expiresAt: at + 60_000 }); while (months.size > 60) months.delete(months.keys().next().value);
    return days;
  };
  const freshReads = profile => { for (const key of months.keys()) if (key.startsWith(profile + '|')) months.delete(key); deps.freshReads(profile); };
  const session = async wanted => { const profile = await deps.resolveProfile(wanted), { config, password } = await deps.readProfileConfig(profile); return { profile, config, fingerprint: deps.configFingerprint(config, password), account: deps.accountFingerprint(config), dir: deps.profileDir(profile) }; };
  const assertSame = async state => { const next = await session(state.profile); if (next.fingerprint !== state.fingerprint) throw new Error('Konto zmieniło się w trakcie. Niczego nie zapisano; zacznij od nowa.'); };

  // ---------- A ----------
  async function store(profile, input) {
    try { return await saveBackup(deps.profileDir(profile), input, { now: now() }); }
    catch (error) { return deps.guardBlock('deletion_backup_failed', 'Nie usunięto: nie udało się zapisać kopii przed usunięciem (' + String(error?.message ?? error).slice(0, 200) + '). Usunięcie bez kopii jest możliwe tylko na wyraźne polecenie użytkownika.') || null; }
  }
  /** Before the first change of an operation that will also remove something: all copies must be possible. */
  async function preflight(profile, count) {
    if (!(count > 0)) return;
    for (const key of months.keys()) if (key.startsWith(profile + '|')) months.delete(key);
    try { await preflightBackups(deps.profileDir(profile), count); }
    catch (error) { deps.guardBlock('deletion_backup_failed', 'Niczego nie zmieniono: nie da się zapisać kopii przed usunięciem (' + String(error?.message ?? error).slice(0, 200) + '). Zwolnij miejsce lub sprawdź folder danych GM Coach i powtórz.'); }
  }
  /** Before DELETE of a template. template = as read, or null when Speediance refuses to read it (API 98). */
  async function backupTemplate(profile, config, { template, code, name, unavailableReason }) {
    const found = await collectReservationDates(horizonMonth(profile, config), { code, today: today(), classify: classifyCalendarTemplateEntry });
    if (found.unreadMonths.length) deps.guardBlock('deletion_backup_failed', 'Nie usunięto: kalendarza nie udało się odczytać za ' + found.unreadMonths.join(', ') + ', więc kopia mogłaby zgubić terminy (' + found.unreadReason + ').');
    const notes = await deps.readCoachNotes(profile).catch(() => null);
    const readable = Boolean(template && Array.isArray(template.actionLibraryList));
    return store(profile, { kind: 'template', account: deps.accountFingerprint(config), code, name, template: readable ? createSavedTemplateSnapshot(template) : null, baseDigest: readable ? savedTemplateDigest(template) : null, unavailableReason, reservationDates: found.dates, calendar: { status: !found.unreadMonths.length ? 'read' : found.monthsChecked ? 'partial' : 'unread', monthsChecked: found.monthsChecked, checkedUntil: found.checkedUntil, ...(found.unreadMonths.length ? { unreadMonths: found.unreadMonths } : {}) }, coachNote: notes?.programs?.[code] ?? null });
  }
  async function backupTemplateRow(profile, config, row) {
    const code = String(getTemplateCode(row));
    deps.freshReads(profile);
    try { return await backupTemplate(profile, config, { template: await deps.getTemplate(profile, config.deviceType, code), code, name: row.name }); }
    catch (error) { if (error?.code !== 'SPEEDIANCE_APP_VERSION_REQUIRED') throw error; return backupTemplate(profile, config, { template: null, code, name: row.name, unavailableReason: 'api-98' }); }
  }
  /** Before removing one reservation. The template stays on the account, so an unreadable content does not block. */
  async function backupReservation(profile, config, code, date) {
    // read again for every date: the plan may have been edited (here or in the app) since the last removal
    freshReads(profile);
    let hit;
    try { const template = await deps.getTemplate(profile, config.deviceType, code); hit = { name: template.name, template: createSavedTemplateSnapshot(template), baseDigest: savedTemplateDigest(template) }; }
    catch (error) { hit = { name: null, template: null, unavailableReason: error?.code === 'SPEEDIANCE_APP_VERSION_REQUIRED' ? 'api-98' : 'read-failed' }; }
    let name = hit.name;
    if (!name) name = await readMonth(profile, config.deviceType, date.slice(0, 7)).then(days => calendarRows(days).find(row => row.date === date && row.code === code)?.name ?? '').catch(() => '');
    return store(profile, { kind: 'reservation', account: deps.accountFingerprint(config), code, name, template: hit.template, baseDigest: hit.baseDigest, unavailableReason: hit.unavailableReason, reservationDates: [date], calendar: { status: 'single-date', monthsChecked: 0 } });
  }
  async function currentTemplate(state, code) {
    try { const template = await deps.getTemplate(state.profile, state.config.deviceType, code); return { exists: true, template, digest: savedTemplateDigest(template) }; }
    catch (error) {
      if (deletedTemplate(error)) return { exists: false };
      if (error?.code === 'SPEEDIANCE_APP_VERSION_REQUIRED') return { exists: true, digest: null };
      // an explicit empty answer is the other form of "deleted"
      const detail = await deps.api(state.profile, '/app/v3/customTrainingTemplate/detailByCode?code=' + encodeURIComponent(code)).catch(inner => { if (deletedTemplate(inner)) return { code: 0, data: null }; throw inner; });
      if (Number(detail?.code) === 0 && Object.hasOwn(detail, 'data') && detail.data === null) return { exists: false };
      throw error;
    }
  }
  async function restoreState(state, backupId) {
    const { entries } = await readBackups(state.dir, { account: state.account }), raw = entries.find(entry => entry.id === backupId);
    if (!raw) throw new Error('Nie ma takiej kopii na tym koncie. Użyj action=list.');
    const entry = raw.restoredAs?.code ? { ...raw, code: raw.restoredAs.code, baseDigest: raw.restoredAs.digest } : raw;
    let current = await currentTemplate(state, entry.code);
    if (!current.exists && entry !== raw) { Object.assign(entry, { code: raw.code, baseDigest: raw.baseDigest }); current = await currentTemplate(state, raw.code); }
    const listed = await deps.listTemplates(state.profile, state.config.deviceType);
    // API 98 says nothing about existence; a complete list does
    if (current.exists && !current.digest && listed.completeness?.status === 'complete' && !listed.templates.some(row => String(getTemplateCode(row)) === entry.code)) current = { exists: false };
    const sameName = current.exists ? [] : listed.templates.filter(row => row?.name?.trim() === entry.name).map(row => String(getTemplateCode(row)));
    const plan = planRestore(entry, { today: today(), current, sameName }), days = [];
    if (plan.dates?.length) { const data = await calendar(state.profile, state.config.deviceType, plan.dates[0], plan.dates.at(-1)); for (const date of plan.dates) { const list = data.find(day => day.date === date)?.trainingPlanList ?? []; days.push({ date, free: list.length === 0 }); } }
    let payload = null, context = null;
    if (plan.action === 'template') {
      const content = await readBackupContent(state.dir, raw);
      if (content.deviceType && content.deviceType !== state.config.deviceType) throw new Error('Kopia pochodzi z innego modelu maszyny niż obecny; nie odtworzono.');
      context = await deps.staticContext(state.profile, state.config, content);
      const { id: _id, code: _code, ...rest } = buildSavedTemplateUpdatePayload(content, context);
      payload = { ...rest, deviceType: state.config.deviceType };
    }
    return { raw, entry, plan, days, payload, context, listComplete: listed.completeness?.status === 'complete', templates: listed.templates };
  }
  async function deletionBackups(args) {
    const state = await session(args.profile), action = args.action ?? 'list';
    if (action === 'list') {
      const { entries, unreadable } = await readBackups(state.dir, { account: state.account });
      return { profile: state.profile, readOnly: true, total: entries.length, backups: entries.slice(0, args.limit ?? 20).map(describeBackup), ...(unreadable ? { unreadableFiles: unreadable } : {}), note: entries.length ? 'Odtworzenie: action=preview z backup_id, potem zgoda użytkownika i action=restore.' : 'Brak kopii. GM Coach zapisuje je sam przed każdym usunięciem planu lub terminu (od 1.0.744).' };
    }
    if (action === 'preview') {
      if (!args.backup_id) throw new Error('Podaj backup_id z action=list.');
      const found = await restoreState(state, args.backup_id);
      if (found.plan.action === 'blocked') return { profile: state.profile, restorable: false, writeReady: false, reason: found.plan.code, message: found.plan.message, backup: describeBackup(found.raw) };
      const id = newRef(); sweep(restores);
      restores.set(id, { profile: state.profile, fingerprint: state.fingerprint, backupId: args.backup_id, digest: sha([found.plan, found.days, found.payload]), expiresAt: now().getTime() + TTL });
      return { profile: state.profile, restorable: true, writeReady: true, preview_id: id, approvalExpiresAt: new Date(now().getTime() + TTL).toISOString(), backup: describeBackup(found.raw),
        willCreateTemplate: found.plan.action === 'template', willAddDates: found.days.filter(day => day.free).map(day => day.date), busyDates: found.days.filter(day => !day.free).map(day => day.date), pastDates: found.plan.past,
        ...(found.payload ? { exercises: await deps.describeTemplate(state.profile, await readBackupContent(state.dir, found.raw)) } : {}), contentUnchanged: true, scientificApproval: false,
        ...(found.listComplete ? {} : { duplicateCheck: 'Lista planów jest częściowa (API pokazuje najwyżej 50), więc duplikat sprawdzono po kodzie i widocznych nazwach.' }),
        note: 'Wraca dokładnie ta sama treść, bez nowej oceny naukowej. Pokaż podgląd, zapytaj o zgodę i wywołaj action=restore z preview_id i confirm=true. Historia wykonanych treningów nie wraca.' };
    }
    if (action !== 'restore') throw new Error('action: list, preview albo restore.');
    if (args.confirm !== true) throw new Error('Odtworzenie wymaga wyraźnej zgody użytkownika na podgląd (confirm=true).');
    return deps.withLock(state.profile, async () => {
      sweep(restores);
      const approval = restores.get(args.preview_id);
      if (!approval || approval.profile !== state.profile) throw new Error('Podgląd wygasł albo został użyty. Ponów action=preview.');
      freshReads(state.profile);
      const fresh = await session(state.profile);
      if (fresh.fingerprint !== approval.fingerprint) throw new Error('Konto zmieniło się od podglądu. Niczego nie zapisano.');
      const found = await restoreState(fresh, approval.backupId);
      if (found.plan.action === 'blocked' || sha([found.plan, found.days, found.payload]) !== approval.digest) throw new Error('Konto lub kalendarz zmieniły się od podglądu. Niczego nie zapisano; ponów action=preview.');
      restores.delete(args.preview_id);
      await deps.bindMemory(state.profile);
      let code = found.entry.code, created = null;
      if (found.plan.action === 'template') {
        created = await createFromBackup(fresh, found);
        if (!created.code) return { profile: state.profile, ...created };
        code = created.code;
      }
      const reservations = [];
      for (const { date, free } of found.days) {
        if (!free) { reservations.push({ date, added: false, reason: 'dzień zajęty' }); continue; }
        try { const result = await deps.schedule(state.profile, fresh.config.deviceType, code, date, true, (config, password) => { if (config && deps.configFingerprint(config, password) !== fresh.fingerprint) throw new Error('Konto zmieniło się przed dodaniem terminu.'); }); reservations.push({ date, added: result.calendarReadbackVerified === true, ...(result.calendarReadbackVerified === true ? {} : { reason: result.note }) }); }
        catch (error) { reservations.push({ date, added: false, reason: String(error?.message ?? error).slice(0, 300) }); }
      }
      const missing = reservations.filter(row => !row.added).map(row => row.date);
      return { profile: state.profile, restored: true, templateCreated: Boolean(created), programCode: code, programName: found.entry.name, readbackVerified: true, ...(created?.warning ? { warning: created.warning } : {}), reservations, ...(missing.length ? { datesNotAdded: missing } : {}), note: 'Plan ' + (created ? 'odtworzono i sprawdzono odczytem' : 'był na koncie') + '. ' + (missing.length ? 'Nie dodano terminów: ' + missing.join(', ') + '.' : reservations.length ? 'Terminy są w kalendarzu.' : 'Nie było przyszłych terminów do dodania.') };
    });
  }
  async function createFromBackup(state, found) {
    const file = deps.pendingPath(state.profile, found.payload.name), record = JSON.stringify({ pendingOwner: randomBytes(16).toString('hex'), profile: state.profile, accountFingerprint: state.account, programName: found.payload.name, scheduleDate: null, startedAt: now().toISOString(), digest: sha(found.payload), restoredFromBackup: found.raw.id }, null, 2) + '\n';
    await mkdir(state.dir, { recursive: true });
    try { await writeFile(file, record, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); }
    catch (error) { throw new Error(error?.code === 'EEXIST' ? 'Zapis planu o tej nazwie ma niepewny wynik. Najpierw gm_coach_reconcile_pending_program_write; niczego nie wysłano.' : 'Nie można zabezpieczyć zapisu przed duplikatem; niczego nie wysłano.'); }
    const release = async () => { if (await readFile(file, 'utf8').catch(() => null) === record) await unlink(file).catch(() => {}); };
    let response;
    try { response = await deps.createTemplate(state.profile, found.payload, (config, password) => { if (deps.configFingerprint(config, password) !== state.fingerprint) throw new Error('Konto zmieniło się przed zapisem.'); }); }
    catch (error) {
      if (deps.requestNotSent(error, state.profile)) { await release(); throw error; }
      if (deps.capacityRejection(error, state.profile)) { await release(); return { restored: false, templateCreated: false, reason: 'no_template_space', message: 'Na koncie nie ma miejsca na kolejny plan. Niczego nie utworzono; zwolnij miejsce i ponów podgląd kopii.' }; }
      throw new Error('Nie wiadomo, czy plan „' + found.payload.name + '” powstał (' + String(error?.message ?? error).slice(0, 200) + '). Nie ponawiaj; użyj gm_coach_reconcile_pending_program_write.');
    }
    let saved;
    try { saved = await deps.verifyCreated(state.profile, state.config.deviceType, response, found.listComplete ? found.templates : null, found.payload, found.context, !found.listComplete); }
    catch (error) { throw new Error('Plan wysłano, ale odczyt go nie potwierdził (' + String(error?.message ?? error).slice(0, 300) + '). Nie ponawiaj; użyj gm_coach_reconcile_pending_program_write.'); }
    await release();
    const code = saved.templateCode; let warning;
    try {
      await markBackupRestored(state.dir, found.raw.id, { code, digest: savedTemplateDigest(saved.verifiedReadback), at: now().toISOString() });
      if (found.raw.coachNote) await deps.saveCoachNote(state.profile, code, { ...found.raw.coachNote, programName: found.payload.name });
      const notes = await readLoadNotes(state.dir), old = notes[found.raw.code]; if (old?.notes?.length) await saveLoadNotes(state.dir, { [code]: old.notes }, old.language);
    } catch { warning = 'Plan jest na koncie i sprawdzony, ale nie udało się przenieść lokalnych notatek.'; }
    return { code, ...(warning ? { warning } : {}) };
  }

  // ---------- B ----------
  async function reviewWorkoutTool(args) {
    if (args.consent_to_read_history !== true) throw new Error('Potrzebna zgoda użytkownika na odczyt historii treningów (consent_to_read_history=true).');
    const state = await session(args.profile), day = today(), from = addDays(args.date ?? day, args.date ? 0 : -28), language = args.language ?? 'pl';
    const days = await calendar(state.profile, state.config.deviceType, addDays(from, -42), args.date ?? day);
    const done = days.flatMap(row => (row.trainingPlanList ?? []).filter(plan => plan?.isFinish === 1 && plan.type === 3).map(plan => ({ date: row.date, code: getTemplateCode(plan), name: plan.title ?? plan.name ?? null, training_id: plan.trainingId ? String(plan.trainingId) : null }))).sort((a, b) => b.date.localeCompare(a.date));
    const wanted = done.filter(row => (args.date ? row.date === args.date : row.date >= from) && (!args.program_code || row.code === args.program_code) && (!args.training_id || row.training_id === args.training_id || (args.date && args.program_code)));
    if (args.training_id && args.date && args.program_code && wanted[0]) wanted[0] = { ...wanted[0], training_id: args.training_id };
    let target = wanted[0];
    if (args.date && !args.training_id && !args.program_code && wanted.length > 1) return { profile: state.profile, status: 'needs_answer', question: { field: 'program_code', text: language === 'en' ? 'Which workout?' : 'Który trening?', options: wanted.map(row => ({ value: row.code, label: row.name ?? row.code })) } };
    if (!target && args.training_id && args.date && args.program_code) target = { date: args.date, code: args.program_code, name: null, training_id: args.training_id };
    if (!target) return { profile: state.profile, status: 'not_found', message: language === 'en' ? 'No finished workout of your own plan was found in that period.' : 'Nie znaleziono wykonanego treningu z własnego planu w tym okresie. Trening swobodny lub kurs nie ma planu do porównania.' };
    // the calendar number of an own plan is not proven to be the session number; only the workout report confirms it
    const before = done.filter(row => row.code === target.code && row.date < target.date).slice(0, 2), oldest = before.at(-1)?.date ?? target.date;
    const report = await deps.mobileSessions(state.profile, Math.round((Date.parse(day) - Date.parse(oldest)) / 86_400_000) + 1).catch(() => []);
    const numbered = row => { const list = report.filter(item => item.date === row.date && item.kind === 'program').map(item => String(item.training_id)), id = list.includes(row.training_id) ? row.training_id : list.length === 1 && !(args.training_id && row === target) ? list[0] : null; return id ? { ...row, training_id: id } : null; };
    const current = numbered(target) ?? (args.training_id && target.training_id === args.training_id ? target : null), earlier = before.map(numbered).filter(Boolean);
    if (!current) return { profile: state.profile, status: 'session_id_unknown', workout: { date: target.date, name: target.name, program_code: target.code }, message: 'Speediance nie podał numeru tej sesji. Znajdź go w speediance_list_workouts i podaj training_id, date i program_code.' };
    const batch = await deps.dispatch('gm_coach_get_completed_session_details', { profile: state.profile, consent_to_read_history: true, sessions: [current, ...earlier].map(row => ({ training_id: row.training_id, type: 'program', date: row.date })) });
    const main = batch.results[0];
    if (main?.status !== 'complete' || !main.detail?.exercises?.length) return { profile: state.profile, status: 'details_unavailable', workout: { date: target.date, name: target.name }, message: 'Speediance nie zwrócił serii tego treningu, więc nie ma z czym porównać planu. Niczego nie zmieniaj na tej podstawie.' };
    let program;
    try { program = (await deps.dispatch('gm_coach_get_saved_plan_baselines', { profile: state.profile, program_codes: [target.code] })).programs[0]; }
    catch { return { profile: state.profile, status: 'plan_unavailable', workout: { date: target.date, name: target.name }, message: 'Zapisanego planu nie da się odczytać (usunięty albo blokada Speediance), więc porównanie serii z planem jest niemożliwe.' }; }
    const partial = main.detail.gmCoachSessionReadback?.partial === true;
    const review = reviewWorkout({ plan: program.exercises, performed: main.detail.exercises, earlier: batch.results.slice(1).filter(row => row.status === 'complete' && row.detail?.exercises?.length && row.detail.gmCoachSessionReadback?.partial !== true).map(row => row.detail.exercises), lighter: isLighterName(target.name) || isLighterName(program.name), effort: args.effort, efforts: Object.fromEntries((args.efforts ?? []).map(row => [row.actionLibraryId, row.effort])), language });
    const changes = review.rows.filter(row => row.planChange);
    return { profile: state.profile, status: partial ? 'partial' : 'reviewed', readOnly: true, workout: { date: target.date, name: program.name, program_code: target.code, training_id: current.training_id, comparedEarlierWorkouts: earlier.length }, ...(partial ? { partialNote: 'Odczyt sesji jest niepełny: brak serii nie znaczy, że jej nie zrobiono.' } : {}), ...review,
      reserveNote: 'Zapasu powtórzeń nie ma w danych Speediance; ocena opiera się na odpowiedzi użytkownika.', loadHow: 'Plan zostaje w Smart RM. nextKg ustaw ręcznie na maszynie w następnym treningu; Customize tylko na życzenie.',
      ...(changes.length ? { planChangeNextStep: { tool: 'speediance_preview_saved_program_update', program_code: target.code, base_digest: program.baseDigest, allowed_changes: ['load'], exercises: changes.map(row => row.exercise), note: 'Tylko gdy użytkownik chce zmienić %1RM w planie: podgląd, zgoda, zapis.' } } : {}), scientificApproval: false };
  }

  // ---------- C ----------
  async function missedWorkoutsTool(args) {
    if (args.consent_to_read_history !== true) throw new Error('Potrzebna zgoda użytkownika na odczyt historii treningów (consent_to_read_history=true).');
    const state = await session(args.profile), day = today(), language = args.language ?? 'pl', lookbackDays = args.lookback_days ?? 14;
    const rows = calendarRows(await calendar(state.profile, state.config.deviceType, addDays(day, -Math.max(lookbackDays, 14)), addDays(day, 21))), missed = findMissed(rows, { today: day, lookbackDays });
    if (!missed.length) return { profile: state.profile, readOnly: true, today: day, missed: [], message: language === 'en' ? 'No planned workout was missed in this period.' : 'W tym okresie nie ma opuszczonego, zaplanowanego treningu.' };
    const profileData = (await deps.trainingProfile(state.profile))?.profileData ?? {}, catalog = await deps.catalog(state.profile).catch(() => null), resolver = createCatalogResolver(catalog?.exercises ?? []);
    const near = [...new Set([...missed.map(row => row.code), ...rows.filter(row => row.code && row.date >= addDays(day, -3) && row.date <= addDays(day, 10)).map(row => row.code)])].slice(0, 16), sessions = new Map(), digests = new Map(), unreadable = [];
    for (const code of near) {
      try {
        const template = await deps.getTemplate(state.profile, state.config.deviceType, code), exercises = template.actionLibraryList.map(action => {
          const row = resolver(Number(action.actionLibraryId)), known = row?.status === 'resolved' ? row : null, traits = known && exerciseTraits(known, 'main');
          return { name: action.title ?? known?.title ?? String(action.actionLibraryId), muscles: traits?.muscle ? [traits.muscle] : [], minutes: (speedianceDisplayMinutes({ actionLibraryList: [{ ...action, completionMethod: String(action.completionMethod ?? '').split(',').map(value => value === '0' ? '2' : value).join(',') }] }) ?? 0), main: Number(action.templatePresetId) > 0 || String(action.weights ?? '').split(',').some(value => Number(value) > 0), known: Boolean(traits?.muscle) };
        });
        const work = exercises.filter(exercise => exercise.main);
        digests.set(code, { digest: savedTemplateDigest(template), name: template.name });
        sessions.set(code, { muscles: work.length && work.every(exercise => exercise.known) ? [...new Set(work.flatMap(exercise => exercise.muscles))] : [], minutes: speedianceDisplayMinutes(template), exercises });
      } catch { unreadable.push(code); }
    }
    const result = planMissed(rows, missed, { today: day, sessions, profile: { preferredWeekdays: profileData.preferredWeekdays, sessionMinutes: profileData.sessionMinutes }, language });
    for (const row of result.missed) for (const option of row.options) {
      const saved = digests.get(row.code);
      if (option.value === 'move') Object.assign(option, saved ? { call: { tool: 'speediance_schedule_saved_program', arguments: { profile: state.profile, program_code: row.code, program_name: saved.name, move_from: row.date, date: option.date, base_digest: saved.digest, confirm: true } } } : { unavailable: 'Planu nie da się odczytać, więc terminu nie można tu przenieść; zrób to w aplikacji.' });
      if (option.value === 'merge') option.nextStep = 'Dodanie ćwiczeń to edycja planu tego dnia: speediance_preview_saved_program_update (program_code ' + option.program_code + ', allowed_changes exercise_selection), zgoda i zapis. Zmiana dotyczy każdego terminu tego planu; powiedz o tym użytkownikowi.';
      if (option.value === 'skip') option.nextStep = 'Niczego nie zapisuj. Stary termin zostaje w kalendarzu jako niewykonany; usuń go tylko na życzenie.';
    }
    return { profile: state.profile, readOnly: true, today: day, ...result, ...(unreadable.length ? { unreadablePlans: unreadable.length } : {}), rules: 'Zadaj jedno klikane pytanie na sesję (pierwsza opcja = zalecana). Termin zmieniaj dopiero po wyborze; call wykonuj po kolei i po każdym sprawdź wynik.' };
  }

  // ---------- D ----------
  async function swapContext(state, code) {
    const template = await deps.getTemplate(state.profile, state.config.deviceType, code), full = await deps.fullPlan(state.profile, state.config, template), day = today();
    const { days, unreadMonths, checkedUntil } = await readMonths(horizonMonth(state.profile, state.config), monthKeys(day));
    const reservations = calendarRows(days).filter(row => row.kind === 'custom-reservation' && row.code && row.date >= day);
    return { template, full, reservations, unreadMonths, checkedUntil };
  }
  /** Plans with this exercise: the plan itself, the other plans of its cycle (by the tag of the name) and, apart, foreign plans to choose from. */
  async function swapTargets(state, context, exerciseId) {
    const { template, reservations, unreadMonths } = context, tagOf = name => { const parsed = parseTemplateName(name); return parsed?.scheme === 'gm-726' ? parsed.cycleTag : null; }, tag = tagOf(template.name);
    const listed = await deps.listTemplates(state.profile, state.config.deviceType).catch(() => null), rows = new Map();
    for (const row of listed?.templates ?? []) rows.set(String(getTemplateCode(row)), { code: String(getTemplateCode(row)), name: row.name, actions: Array.isArray(row.actionLibraryList) ? row.actionLibraryList : null });
    for (const row of reservations) if (!rows.has(row.code)) rows.set(row.code, { code: row.code, name: row.name ?? row.code, actions: null });
    const cycle = [], others = [], skipped = [];
    for (const row of rows.values()) {
      if (row.code === template.code) continue;
      const dates = [...new Set(reservations.filter(item => item.code === row.code).map(item => item.date))].sort(), own = Boolean(tag && tagOf(row.name) === tag);
      if (!own && !dates.length) continue;
      let has = row.actions ? row.actions.some(action => Number(action.actionLibraryId) === exerciseId) : null;
      if (has === null && own) try { has = (await deps.getTemplate(state.profile, state.config.deviceType, row.code)).actionLibraryList.some(action => Number(action.actionLibraryId) === exerciseId); }
      catch (error) { skipped.push({ name: row.name, reason: error?.code === 'SPEEDIANCE_APP_VERSION_REQUIRED' ? 'Speediance nie pozwala odczytać planu (API 98)' : String(error?.message ?? error).slice(0, 160) }); continue; }
      if (has === false) continue;
      if (!own) { others.push({ program_code: row.code, name: row.name, upcoming: dates.length, ...(has === null ? { contentUnknown: true } : {}) }); continue; }
      // a finished block stays as it was done; with an unread month the plan may still have dates, so it is changed too
      if (!dates.length && !unreadMonths.length) { skipped.push({ name: row.name, reason: 'brak terminów od dziś do ' + context.checkedUntil }); continue; }
      cycle.push({ code: row.code, name: row.name, dates });
    }
    const listComplete = listed?.completeness?.status === 'complete';
    return { cycle, others, skipped, coverage: { calendarCheckedUntil: context.checkedUntil, ...(unreadMonths.length ? { unreadMonths } : {}), ...(listComplete ? {} : { planList: 'Lista planów jest częściowa (API pokazuje najwyżej 50): starszy plan tego cyklu bez terminu mógł się na niej nie znaleźć.' }) } };
  }
  async function propose(args, given = null) {
    const state = given?.state ?? await session(args.profile), language = args.language ?? 'pl';
    if (!args.program_code || !args.actionLibraryId || !args.reason) throw new Error('Podaj program_code, actionLibraryId (z odczytu planu) i reason: pain, equipment albo boredom.');
    if (!given) freshReads(state.profile);
    const context = given?.context ?? await swapContext(state, args.program_code), { template, full, reservations } = context, rowInPlan = full.plan.exercises.find(row => row.actionLibraryId === args.actionLibraryId && (row.section ?? 'main') === 'main') ?? full.plan.exercises.find(row => row.actionLibraryId === args.actionLibraryId);
    if (!rowInPlan) throw new Error('Tego ćwiczenia nie ma w planie „' + template.name + '”. Odczytaj plan i podaj jego actionLibraryId.');
    const catalog = await deps.catalog(state.profile), resolver = createCatalogResolver(catalog.exercises), original = resolver(args.actionLibraryId);
    if (original?.status !== 'resolved') throw new Error('Ćwiczenia nie ma w katalogu konta, więc nie ma z czym porównać zamienników.');
    const equipment = await deps.ownedEquipment(state.profile).catch(() => null), names = new Map((equipment?.catalog ?? []).map(item => [item.id, item.name]));
    const gate = swapGate({ reason: args.reason, painArea: args.pain_area, redFlags: args.red_flags, unavailable: args.unavailable_accessory_ids, original }, { language, accessoryNames: names });
    const profileData = profileWithReading((await deps.trainingProfile(state.profile))?.profileData ?? {}, args.healthReading), symptom = profileSymptomGate(profileData, language);
    if (symptom ?? gate) return { profile: state.profile, readOnly: true, exercise: rowInPlan.title, ...(symptom ?? gate) };
    const section = rowInPlan.section ?? 'main', rms = await deps.oneRepMaxes(state).catch(() => []), oneRmOf = row => rms.find(rm => rm.actionLibraryId === row.actionLibraryId) ?? rms.find(rm => rm.groupId === row.id) ?? null;
    const inPlan = new Set(template.actionLibraryList.flatMap(action => { const row = resolver(Number(action.actionLibraryId)); return row?.requiredAccessoryIds ?? []; }));
    const allowed = new Set([...inPlan, ...(equipment?.ownedAccessories ?? []).map(item => item.id)]), entry = rowInPlan.entryId ?? rowInPlan.id;
    const inSuperset = (full.plan.supersetBlocks ?? []).some(block => (block.members ?? []).some(member => (member?.exerciseId ?? member) === entry));
    const dose = template.actionLibraryList.find(action => Number(action.actionLibraryId) === args.actionLibraryId), percent = Number(String(dose?.percent1rmStr ?? '').split(',')[0]) || Number(rowInPlan.sets?.[0]?.percent1RM) || null;
    const found = swapCandidates({ original, title: rowInPlan.title, section, rows: resolver.rows(), usedIds: new Set(full.plan.exercises.map(row => row.actionLibraryId)), usedKeys: new Set(full.plan.exercises.map(row => titleKey(row.title))), reason: args.reason, painArea: args.pain_area, unavailable: args.unavailable_accessory_ids ?? [], allowedAccessories: allowed, exclusions: rotationExclusions(profileData), injuryLimitations: profileData.injuryLimitations, oneRmOf, inSuperset, percent, language, timed: (rowInPlan.sets ?? []).some(isTimedSet) });
    const dates = [...new Set(reservations.filter(row => row.code === template.code).map(row => row.date))].sort();
    const targets = found.candidates.length ? await swapTargets(state, context, args.actionLibraryId) : null, allDates = [...dates, ...(targets?.cycle ?? []).flatMap(row => row.dates)];
    if (given) given.targets = targets;
    return { profile: state.profile, readOnly: true, program: { program_code: template.code, name: template.name, upcomingDates: dates }, exercise: { title: rowInPlan.title, actionLibraryId: args.actionLibraryId, section, inSuperset, keeps: 'serie, powtórzenia, %1RM, tryb, przerwy, kolejność' }, status: found.candidates.length ? 'choose' : 'no_replacement', ...found,
      candidates: found.candidates.map(row => ({ ...row, ...(row.loadNote ? { loadNoteText: loadNoteLines([row.loadNote], language).join(' ') } : {}) })), ...(found.candidates.length ? { question: scopeQuestion({ date: args.date ?? dates[0], dates: allDates, plans: 1 + targets.cycle.length, language }), allMeans: [template.name, ...targets.cycle.map(row => row.name)], ...(targets.others.length ? { otherPlans: targets.others, otherPlansQuestion: otherPlansQuestion(targets.others, language) } : {}), ...(targets.skipped.length ? { skipped: targets.skipped } : {}), coverage: targets.coverage,
        nextStep: 'Zapytaj o zamiennik i zakres (klikane opcje), potem action=prepare z replacement_id, scope i date.' + (targets.others.length ? ' Inne plany (otherPlans) zmieniaj tylko, gdy użytkownik wybierze je z listy: other_program_codes.' : '') } : {}) };
  }
  // 745: shared by the swap, the lighter day and the calibration session: a drafted science gate and one place for prepared changes
  const limitOf = items => { const rows = [...new Set(items.flatMap(item => item.limitRows ?? []))]; return rows.length ? { machineLimitChanges: { rows, note: LIMIT_CHANGES_NOTE } } : {}; };
  async function draftScience(state, items, declined) {
    // 745: loads above the machine first, so the science, the preview and the write have the same dose
    if (typeof deps.fitPlan === 'function') for (const item of items) { const fitted = await deps.fitPlan(state.profile, item.plan, { lighter: item.lighter === true }); item.plan = fitted.plan; item.limitRows = fitted.rows; }
    let science = { evidence: [], drafted: [], missing: [] }, check = [];
    if (!declined) {
      const profileData = (await deps.trainingProfile(state.profile))?.profileData ?? {}, needed = new Set(), facts = { nutritionKnown: nutritionContextEvidenceRequirement(profileData)?.status === 'known' };
      const recovery = (await deps.dispatch('gm_coach_resolve_recovery_context', { profile: state.profile, recoveryContext: structuredClone(DEFAULT_RECOVERY_CONTEXT_DECLARATION) })).recoveryDecisionBinding.value;
      for (const item of items) { item.categories = await categoriesOf(state, item.plan, recovery); for (const row of item.categories) if (categoryStatus(row, item.plan, facts) === 'applied') needed.add(row.category); }
      const draft = await autoDraftScience([...needed], { search: deps.research, fetchByIds: deps.researchById, goal: /strength|sił/i.test(String(profileData.primaryGoal ?? '')) ? 'strength' : 'hypertrophy' });
      science = { facts, evidence: draft.sharedEvidence ?? [], drafted: draft.sharedDecisionEvidence ?? [], status: draft.status };
      science.missing = [...new Set(items.flatMap(item => assembleDecisions(item.categories, science.drafted, item.plan, facts).missing))];
      check = science.drafted.map(row => row.category + ' ← ' + row.evidenceIds[0] + ': "' + row.supportingExcerpts[0].excerpt + '"');
    }
    return { science, check };
  }
  const keepSwap = swap => { const ref = newRef(); sweep(swaps); swaps.set(ref, { ...swap, expiresAt: now().getTime() + TTL }); while (swaps.size > 20) swaps.delete(swaps.keys().next().value); return ref; };
  async function prepare(args) {
    const state = await session(args.profile), language = args.language ?? 'pl';
    if (!args.program_code || !args.actionLibraryId || !args.replacement_id || !args.scope || (args.scope === 'day' && !args.date)) throw new Error('prepare wymaga: program_code, actionLibraryId, replacement_id, scope (day z date albo all) i reason z propose.');
    if (args.other_program_codes?.length && args.scope !== 'all') throw new Error('other_program_codes działa tylko ze scope=all.');
    freshReads(state.profile);
    const given = { state, context: await swapContext(state, args.program_code) }, offer = await propose(args, given);
    if (offer.status === 'stop' || offer.status === 'needs_answer') return offer;
    const to = offer.candidates.find(row => row.actionLibraryId === args.replacement_id);
    if (!to) throw new Error('Ten zamiennik nie jest na liście z propose dla tego powodu i sprzętu. Wybierz jeden z: ' + (offer.candidates.map(row => row.actionLibraryId + ' ' + row.title).join('; ') || 'brak') + '.');
    const { template, full, reservations, unreadMonths, checkedUntil } = given.context, scope = swapScope({ scope: args.scope, date: args.date, programCode: template.code, reservations, unreadMonths });
    if (args.scope === 'day' && unreadMonths.includes(args.date.slice(0, 7))) throw new Error('Nie udało się odczytać kalendarza za ' + args.date.slice(0, 7) + '. Niczego nie zmieniono; spróbuj ponownie później.');
    if (args.scope === 'day' && !reservations.some(row => row.code === template.code && row.date === args.date)) throw new Error('W dniu ' + args.date + ' nie ma w kalendarzu tego planu. Terminy: ' + (offer.program.upcomingDates.join(', ') || 'brak') + '.');
    if (scope.mode === 'one-day-copy') await checkReplaced(state, { date: scope.date, code: template.code });
    const section = offer.exercise.section, change = { from: args.actionLibraryId, to, section, startKg: args.start_kg ?? null }, first = applySwap(full.plan, change);
    if (first.needsStartKg) return { profile: state.profile, status: 'needs_answer', question: startKgQuestion(language) };
    const items = [{ code: template.code, name: template.name, baseDigest: savedTemplateDigest(template), plan: first.plan, source: full.source, rampKept: first.rampKept === true }], skipped = args.scope === 'all' ? [...given.targets.skipped] : [], targetDates = [...scope.dates ?? []];
    if (args.scope === 'all') {
      const foreign = new Map(given.targets.others.map(row => [row.program_code, row])), unknown = (args.other_program_codes ?? []).filter(code => !foreign.has(code));
      if (unknown.length) throw new Error('Tych planów nie ma na liście otherPlans: ' + unknown.join(', ') + '. Wybierz z: ' + ([...foreign.values()].map(row => row.name + ' (' + row.program_code + ')').join('; ') || 'brak') + '.');
      const others = [...given.targets.cycle, ...(args.other_program_codes ?? []).map(code => ({ code, name: foreign.get(code).name, dates: [...new Set(reservations.filter(row => row.code === code).map(row => row.date))] }))];
      for (const row of others) {
        if (items.length === 30) { skipped.push({ name: row.name, reason: 'limit 30 planów na raz' }); continue; }
        try {
          const other = await deps.getTemplate(state.profile, state.config.deviceType, row.code);
          if (!other.actionLibraryList.some(action => Number(action.actionLibraryId) === args.actionLibraryId)) continue;
          if (other.actionLibraryList.some(action => Number(action.actionLibraryId) === to.actionLibraryId)) { skipped.push({ name: other.name, reason: 'zamiennik już jest w tym planie' }); continue; }
          const source = await deps.fullPlan(state.profile, state.config, other), swapped = applySwap(source.plan, change);
          if (swapped.needsStartKg) { skipped.push({ name: other.name, reason: 'stały ciężar w kg' }); continue; }
          if (swapped.replaced) { targetDates.push(...row.dates); items.push({ code: other.code, name: other.name, baseDigest: savedTemplateDigest(other), plan: swapped.plan, source: source.source, rampKept: swapped.rampKept === true }); }
        } catch (error) { skipped.push({ name: row.name, reason: error?.code === 'SPEEDIANCE_APP_VERSION_REQUIRED' ? 'Speediance nie pozwala odczytać planu (API 98)' : String(error?.message ?? error).slice(0, 160) }); }
      }
    }
    const { science, check } = await draftScience(state, items, args.user_declined_science === true);
    const ref = keepSwap({ profile: state.profile, fingerprint: state.fingerprint, items, scope, science, declined: args.user_declined_science === true, change, loadNote: to.loadNote ?? null, language, fromTitle: offer.exercise.title });
    return { profile: state.profile, status: 'prepared', readOnly: true, swap_ref: ref, ...limitOf(items), from: offer.exercise.title, to: to.title, changes: scope.mode === 'one-day-copy' ? 'Tylko ' + scope.date + ': powstanie osobny plan na ten dzień i zastąpi ten termin; ' + (scope.otherDates.length ? 'pozostałe terminy (' + scope.otherDates.join(', ') + ') bez zmian.' : 'plan pozostaje bez zmian, bo nie udało się sprawdzić wszystkich jego terminów.') : 'Edycja planów: ' + items.map(item => item.name).join('; ') + ' (terminy: ' + targetDates.length + ').', coverage: args.scope === 'all' ? given.targets.coverage : { calendarCheckedUntil: checkedUntil, ...(unreadMonths.length ? { unreadMonths } : {}) }, plans: items.map(item => ({ program_code: item.code, name: item.name, source: item.source, ...(item.source === 'account-template' ? { reserveNote: 'Konto nie zapisuje zapasu powtórzeń; do oceny przyjęto szacunek z %1RM. Pola serii w planie zostają bez zmian.' } : {}), ...(item.rampKept ? { note: 'Seria wstępna poprzedniego ćwiczenia zostaje, bo to cała rozgrzewka.' } : {}) })), ...(skipped.length ? { skipped } : {}), ...(to.loadNoteText ? { loadNote: to.loadNoteText } : {}),
      ...(args.user_declined_science === true ? { science: 'wyłączona na wyraźne życzenie użytkownika' } : { scienceDraft: { status: science.status, check, missingDecisions: science.missing, honesty: 'To ostrożny projekt serwera, niezatwierdzony. Przeczytaj fragmenty; gdy ocena nie pasuje, popraw ją w decision_evidence.' } }),
      nextStep: 'action=preview z swap_ref i science_confirmed=true' + (science.missing.length ? ', z decision_evidence dla: ' + science.missing.join(', ') : '') + '.' };
  }
  const reviewsFrom = error => { const hit = /Scoped preference review required before approval: (\[.*?\])\. /s.exec(String(error?.message ?? '')); try { return hit ? JSON.parse(hit[1]) : null; } catch { return null; } };
  const needsPreferences = (state, needed, result) => {
    const fields = [...new Map(needed.map(row => [row.field, { field: row.field, userAnswerRequired: needed.some(item => item.field === row.field && item.userAnswerRequired === true) }])).values()];
    return { profile: state.profile, status: fields.length ? 'needs_preference_reviews' : result?.operationStatus ?? 'preview_not_ready', writeReady: false, requiredPreferenceReviews: fields, message: fields.length ? 'Oceń, czy plan po zamianie jest zgodny z tymi preferencjami profilu, i ponów action=preview (ten sam swap_ref) z preference_reviews: po jednej pozycji na field {field, decision: "reviewed-compatible", rationale}. Przy userAnswerRequired zapytaj użytkownika i dodaj userConfirmed=true.' : 'Podgląd nie jest gotowy do zapisu.' };
  };
  const bindingArgs = plan => ({ exercises: plan.exercises, warmup: plan.warmup, postWorkoutStretching: plan.postWorkoutStretching, supersetBlocks: plan.supersetBlocks ?? [] });
  // no health data is read for a swap, so the recovery context is openly "declined" and its value comes from the server
  async function categoriesOf(state, plan, recovery) {
    const out = await deps.dispatch('gm_coach_derive_evidence_bindings', { profile: state.profile, ...bindingArgs(plan) });
    if (!Array.isArray(out?.categories)) throw new Error('Nie udało się ustalić decyzji naukowych tego planu; niczego nie zmieniono.');
    return out.categories.map(row => row.category === 'recovery_context' ? { ...row, exampleValue: recovery } : row);
  }
  async function takeSwap(args) {
    const state = await session(args.profile); sweep(swaps);
    const swap = swaps.get(args.swap_ref);
    if (!swap || swap.profile !== state.profile) throw new Error('swap_ref wygasł albo nie istnieje. Zacznij od action=propose.');
    if (swap.fingerprint !== state.fingerprint) throw new Error('Konto zmieniło się od przygotowania zamiany. Zacznij od nowa.');
    return { state, swap };
  }
  async function preview(args) {
    const { state, swap } = await takeSwap(args);
    if (!swap.declined && args.science_confirmed !== true) throw new Error('Najpierw przeczytaj scienceDraft.check, potem podaj science_confirmed=true.');
    // a correction of the model replaces the drafted decision of that category; target and value always come from the server
    const own = new Map((args.decision_evidence ?? []).filter(row => row?.category).map(row => [row.category, row])), drafted = [...new Map([...swap.science.drafted.map(row => [row.category, row]), ...own]).values()];
    const missing = swap.declined ? [] : [...new Set(swap.items.flatMap(item => assembleDecisions(item.categories, drafted, item.plan, swap.science.facts).missing))];
    if (missing.length) return { profile: state.profile, status: 'needs_science', writeReady: false, missingDecisions: missing, message: 'Dla tych kategorii serwer nie znalazł dobrego źródła. Znajdź je przez gm_coach_prepare_evidence_pack i podaj decision_evidence oraz evidence (źródła projektu serwera zostają dołączone).' };
    const evidence = [...new Map([...swap.science.evidence, ...(args.evidence ?? [])].map(row => [row.id, row])).values()];
    const scienceOf = item => { if (swap.declined) return { scienceGate: 'user_declined', evidence: [], decisionEvidence: [] }; const { decisions } = assembleDecisions(item.categories, drafted, item.plan, swap.science.facts), used = new Set(decisions.flatMap(row => row.evidenceIds)); return { evidence: evidence.filter(row => used.has(row.id)), decisionEvidence: decisions }; };
    const shared = { profile: state.profile, ...(args.preference_reviews ? { preferenceReviews: args.preference_reviews } : {}) };
    const planOf = item => ({ rationale: 'Wymiana jednego ćwiczenia: ' + swap.fromTitle + ' → ' + swap.change.to.title + '; dawka bez zmian.', ...item.plan });
    if (swap.scope.mode === 'one-day-copy') {
      const item = swap.items[0], base = splitCopyDate(item.name).base, suffix = ' · ' + swap.scope.date, create = { ...planOf(item), ...shared, ...scienceOf(item), name: swap.newName ?? (splitCopyDate(item.name).lighter ? lighterCopyName(item.name, swap.scope.date, swap.language) : base.slice(0, 80 - suffix.length - 30).trim() + suffix), ...(swap.scope.date ? { scheduleDate: swap.scope.date } : {}) };
      const prepared = { ...create }, given = args.preference_reviews ?? [];
      let result = await deps.dispatch('speediance_preview_program', (({ preferenceReviews: _reviews, ...rest }) => rest)(prepared));
      const needed = result?.requiredPreferenceReviews ?? [];
      // one answer per field covers every exercise of this plan, as in the edit path
      if (!result?.previewId && needed.length && needed.every(row => given.some(item => item?.field === row.field))) {
        prepared.preferenceReviews = needed.map(row => { const { field, decision, rationale, userConfirmed } = given.find(item => item.field === row.field); return { field, decision, rationale, ...(userConfirmed === undefined ? {} : { userConfirmed }), scopeDigest: row.scopeDigest }; });
        result = await deps.dispatch('speediance_preview_program', prepared);
      } else delete prepared.preferenceReviews;
      if (!result?.previewId) return needsPreferences(state, needed, result);
      const replaces = item.code ? { date: swap.scope.date, code: item.code } : null; // 745: a calibration session replaces nothing
      if (replaces) deps.approvals.get(result.previewId).replacesReservation = replaces;
      swap.ready = { kind: 'create', replaces, args: { ...prepared, previewId: result.previewId }, expiresAt: result.approvalExpiresAt };
      return present(state, swap, [{ programCode: null, name: result.programName ?? create.name, sessionTable: result.sessionTable }], result);
    }
    // a new exercise in a row also changes the technical fields of that row; swapOnly then proves that nothing else changed
    const results = await Promise.all(swap.items.map(async item => {
      try {
        const single = { ...shared, ...planOf(item), ...scienceOf(item), name: item.name, program_code: item.code, base_digest: item.baseDigest, allowed_changes: ['exercise_selection', 'load', 'dose', 'rest', 'unknown_metadata'] };
        const out = await deps.scopedReviews('speediance_preview_saved_program_update', single), extra = swapOnly(out.editDiff, swap.change);
        if (extra) return { ok: false, programCode: item.code, error: 'Podgląd zmienia coś poza wybranym ćwiczeniem (' + extra + '); nie dopuszczono do zapisu.' };
        return { ok: true, programCode: item.code, editPreviewId: out.editPreviewId, sessionTable: out.sessionTable };
      } catch (error) { return { ok: false, programCode: item.code, error: String(error?.message ?? error) }; }
    }));
    const ready = results.filter(row => row.ok && row.editPreviewId), failed = results.filter(row => !row.ok || !row.editPreviewId);
    const needed = !ready.length && results.map(row => reviewsFrom({ message: row.error })).find(Boolean);
    if (needed) return needsPreferences(state, needed);
    if (!ready.length) throw new Error('Podgląd zamiany odrzucony: ' + (failed[0]?.error ?? 'brak szczegółów'));
    swap.ready = { kind: 'edit', items: ready.map(row => ({ program_code: row.programCode, base_digest: swap.items.find(item => item.code === row.programCode).baseDigest, edit_preview_id: row.editPreviewId })) };
    return present(state, swap, ready.map(row => ({ programCode: row.programCode, name: swap.items.find(item => item.code === row.programCode)?.name, sessionTable: row.sessionTable })), null, failed);
  }
  const present = (state, swap, plans, result, failed = []) => ({ profile: state.profile, status: 'preview', writeReady: true, swap_ref: args_ref(swap), ...limitOf(swap.items), from: swap.fromTitle, to: swap.change.to.title, plans, ...(failed.length ? { failed: failed.map(row => ({ programCode: row.programCode, error: row.error })) } : {}), ...(result?.approvalExpiresAt ? { approvalExpiresAt: result.approvalExpiresAt } : {}), ...(swap.loadNote ? { loadNote: loadNoteLines([swap.loadNote], swap.language) } : {}), researchReviewStatus: swap.declined ? 'not_reviewed_user_requested' : 'draft_confirmed_by_model_and_checked_by_gate', nextStep: 'Pokaż zmianę i zapytaj o zgodę. Po zgodzie: action=save z swap_ref i confirm=true.' });
  const args_ref = swap => [...swaps].find(([, value]) => value === swap)?.[0];
  async function save(args) {
    if (args.confirm !== true) throw new Error('Zapis zamiany wymaga wyraźnej zgody użytkownika na podgląd (confirm=true).');
    const { state, swap } = await takeSwap(args);
    if (!swap.ready) throw new Error('Najpierw action=preview dla tego swap_ref i zgoda użytkownika.');
    const ready = swap.ready; swaps.delete(args.swap_ref);
    freshReads(state.profile);
    let result, codes, dateProblem;
    if (ready.replaces) await checkReplaced(state, ready.replaces); // before the first write: no plan without a date
    if (ready.kind === 'create') { result = await deps.dispatch('speediance_create_program', { ...ready.args, confirm: true }); codes = result.created === true && result.templateCode ? [result.templateCode] : [];
      if (codes.length && ready.args.scheduleDate && result.scheduled !== true) dateProblem = 'Osobny plan powstał, ale nie zajął dnia ' + ready.args.scheduleDate + '. ' + (!ready.replaces ? 'Sprawdź ten dzień w kalendarzu.' : ready.replaces.restored === true ? 'Poprzedni plan wrócił na ten dzień.' : ready.replaces.restored === false ? 'Powrotu poprzedniego planu nie potwierdzono; sprawdź kalendarz.' : 'Poprzedni termin zostawiono bez zmian albo jego stan trzeba sprawdzić w kalendarzu.') + ' Nie twórz planu ponownie; dodaj termin przez speediance_schedule_saved_program albo usuń kopię na życzenie.'; }
    else {
      const [head, ...rest] = ready.items;
      result = await deps.dispatch('speediance_update_saved_program', { profile: state.profile, confirm: true, ...head, ...(rest.length ? { batch_items: rest } : {}) });
      codes = rest.length ? result.results.filter(row => row.ok && row.updated === true).map(row => row.programCode) : result.updated === true ? [head.program_code] : [];
    }
    let noteWarning;
    if (codes.length) try {
      const notes = await readLoadNotes(state.dir), kept = Object.fromEntries(codes.map(code => [code, [...(notes[ready.kind === 'create' ? swap.items[0].code : code]?.notes ?? []).filter(note => note.actionLibraryId !== swap.change.from && note.actionLibraryId !== swap.change.to.actionLibraryId), ...(swap.loadNote ? [swap.loadNote] : [])]]));
      if (Object.values(kept).some(list => list.length) || codes.some(code => notes[code])) await saveLoadNotes(state.dir, kept, swap.language);
    } catch { noteWarning = 'Zmiana zapisana, ale uwagi o ciężarze nie zachowano lokalnie.'; }
    const total = ready.kind === 'create' ? 1 : ready.items.length;
    return { profile: state.profile, saved: codes.length === total && !dateProblem, ...(dateProblem ? { dateProblem } : {}), savedPlans: codes.length, requestedPlans: total, from: swap.fromTitle, to: swap.change.to.title, ...(swap.loadNote ? { loadNote: loadNoteLines([swap.loadNote], swap.language) } : {}), ...(noteWarning ? { noteWarning } : {}), result };
  }
  const swapTool = async args => { const run = { propose, prepare, preview, save }[args.action]; if (!run) throw new Error('action: propose, prepare, preview albo save.'); return run(args); };

  /** Read-only and before any write: exactly one reservation of this plan on that day. Other entries of the day stay. */
  async function checkReplaced(state, replaces) { freshReads(state.profile); const { problem } = reservationToReplace(await fullMonth(state.profile, state.config.deviceType, replaces.date.slice(0, 7)), replaces); if (problem) throw new Error(problem + ' Niczego nie zmieniono.'); }
  // One-day copy: the old reservation leaves only after the new plan exists and is verified; if the new date is not confirmed, the old one returns.
  async function releaseReservation(profile, deviceType, replaces, date, fingerprint, expiresAt) {
    freshReads(profile);
    const { others, problem } = reservationToReplace(await fullMonth(profile, deviceType, date.slice(0, 7)), replaces);
    if (replaces.date !== date || problem) throw new Error('W dniu ' + date + ' nie ma już dokładnie tego terminu, który miał zostać zastąpiony. Nowy plan jest zapisany bez terminu; kalendarza nie zmieniono.');
    const removed = await deps.schedule(profile, deviceType, replaces.code, date, false, (config, password) => { if (deps.configFingerprint(config, password) !== fingerprint || expiresAt < Date.now()) throw new Error('Konto się zmieniło albo podgląd wygasł.'); });
    if (removed.calendarReadbackVerified !== true) throw new Error('Nie potwierdzono zwolnienia starego terminu ' + date + '. Nowy plan jest zapisany bez terminu; sprawdź kalendarz.');
    Object.assign(replaces, { released: true, others });
  }
  async function confirmReplacement(profile, deviceType, replaces, schedule) { if (schedule?.calendarReadbackVerified !== true) throw new Error('Odczyt kalendarza nie potwierdził nowego terminu.'); replaces.released = false; }
  /** Same error object (its provenance decides what the server reports), with what happened to the old date. */
  async function returnReservation(profile, deviceType, replaces, error) {
    if (!replaces.released) return error;
    const back = await deps.schedule(profile, deviceType, replaces.code, replaces.date, { besides: replaces.others }, null).catch(() => null);
    replaces.restored = back?.calendarReadbackVerified === true;
    return error;
  }
  const handlers = { gm_coach_deletion_backups: deletionBackups, gm_coach_review_workout: reviewWorkoutTool, gm_coach_missed_workouts: missedWorkoutsTool, gm_coach_swap_exercise: swapTool };
  return { freshReads, preflight, backupTemplate, backupTemplateRow, backupReservation, releaseReservation, confirmReplacement, returnReservation, assertSame, shared: { deps, session, swapContext, calendar, today, freshReads, limitOf, draftScience, checkReplaced, keepSwap, takeSwap, preview, save }, dispatch: (name, args = {}) => handlers[name](args) };
}
