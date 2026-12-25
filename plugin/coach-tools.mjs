// 745: three coaching tools: calibration session, lighter day, week summary. The logic is in calibration-session / lighter-day /
// week-summary; this file reads the account through the functions of followup-tools (744) and every write goes through the same
// preview, consent, write and readback as the exercise swap.
import { randomBytes } from 'node:crypto';
import { createCatalogResolver } from './cycle-build.mjs';
import { exerciseTraits } from './exercise-rotation.mjs';
import { reportedNutrition } from './body-progress.mjs';
import { nutritionContextEvidenceRequirement } from './coaching-profile.mjs';
import { isLighterName, lighterCopyName, splitCopyDate } from './cycle-template-names.mjs';
import { addDays, calendarRows, daysBetween } from './missed-workout.mjs';
import { isLighterCopy, lighterGate, profileSymptomGate, profileHealthCare, lightenPlan, lighterRationale, LIGHTER_REASONS, LIGHTER_SYMPTOMS, LIGHTER_LEVELS } from './lighter-day.mjs';
import { calibrationTargets, calibrationMode, calibrationPlan, estimateOneRepMax, setsOf, mergeAnchors, anchorValues, declineCalibration, DECLINED_NOTE } from './calibration-session.mjs';
import { buildWeekSummary, weekRange } from './week-summary.mjs';
import { HEALTH_READING_SCHEMA, profileWithReading } from './health-reading.mjs';

export const COACH_TOOL_NAMES = new Set(['gm_coach_calibration_session', 'gm_coach_lighter_day', 'gm_coach_week_summary']);
const CODE = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._-]+$' }, DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, LANGUAGE = { type: 'string', enum: ['pl', 'en'], default: 'pl' }, REF = { type: 'string', pattern: '^[a-f0-9]{48}$' };
const SYMPTOMS = { type: 'array', minItems: 1, maxItems: 7, uniqueItems: true, items: { type: 'string', enum: LIGHTER_SYMPTOMS }, description: 'Odpowiedź użytkownika o obecnych objawach; none = żaden. Nie wpisuj za niego.' };
const REVIEW = { ref: { ...REF, description: 'Z action=prepare.' }, science_confirmed: { type: 'boolean', const: true, description: 'Po przeczytaniu scienceDraft.check.' }, decision_evidence: { type: 'array', maxItems: 60, items: { type: 'object' }, description: 'Poprawione albo brakujące decyzje (jedna na kategorię).' }, evidence: { type: 'array', maxItems: 12, items: { type: 'object' }, description: 'Własne źródła do poprawionych decyzji.' }, preference_reviews: { type: 'array', maxItems: 40, items: { type: 'object' }, description: 'Po jednej ocenie na field: {field, decision:"reviewed-compatible", rationale, userConfirmed?}.' },
  user_declined_science: { type: 'boolean', description: 'true tylko na wyraźne życzenie użytkownika (prepare).' }, confirm: { type: 'boolean', const: true, description: 'Tylko przy zapisie, po zgodzie użytkownika na pokazany podgląd.' } };

export function coachToolDefinitions(profile) {
  const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties: { profile, ...properties, language: LANGUAGE } });
  return [
    { name: 'gm_coach_calibration_session', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      description: 'Sesja kalibracyjna (1.0.745) dla ćwiczeń bez znanego 1RM. Zaproponuj ją raz, przed zapisem planu, gdy brakuje 1RM głównych ćwiczeń; użytkownik może odmówić (action=decline: plan jak dotąd w Smart RM). Kilka głównych ćwiczeń, serie stopniowane do 8 powtórzeń z zapasem 3, bez prób maksymalnych; początkujący, uraz lub choroba = łagodniej, ból lub infekcja = bez testu. Kroki: propose (exercise_ids albo program_code) → prepare (exercise_ids, opcjonalnie date) → preview (ref + science_confirmed=true) → save (ref + confirm=true po zgodzie). Po treningu: result (date za zgodą na historię albo kg i powtórzenia od użytkownika; reserve ZAWSZE od użytkownika) → szacowane 1RM → save_result (ref + confirm=true). Do testu trzech presetów służy osobno gm_coach_prepare_quick_test_preview.',
      inputSchema: object({ action: { type: 'string', enum: ['propose', 'decline', 'prepare', 'preview', 'save', 'result', 'save_result'] }, exercise_ids: { type: 'array', minItems: 1, maxItems: 60, uniqueItems: true, items: { type: 'integer', minimum: 1 }, description: 'actionLibraryId ćwiczeń planu; w prepare 1–4 wybrane.' }, healthReading: HEALTH_READING_SCHEMA, program_code: { ...CODE, description: 'propose: zapisany plan zamiast exercise_ids.' }, symptoms: SYMPTOMS, date: { ...DATE, description: 'prepare: wolny dzień w kalendarzu; result: dzień wykonanej sesji.' }, ...REVIEW,
        consent_to_read_history: { type: 'boolean', const: true, description: 'Tylko result z odczytem sesji, po zgodzie użytkownika.' }, results: { type: 'array', minItems: 1, maxItems: 10, description: 'result: ostatnia seria każdego ćwiczenia; kg i reps pomiń, gdy sesja jest czytana z historii.', items: { type: 'object', additionalProperties: false, required: ['actionLibraryId'], properties: { actionLibraryId: { type: 'integer', minimum: 1 }, kg: { type: 'number', exclusiveMinimum: 0, maximum: 500 }, reps: { type: 'integer', minimum: 1, maximum: 30 }, reserve: { type: 'integer', minimum: 0, maximum: 10, description: 'Ile powtórzeń zostało w ostatniej serii (słowa użytkownika).' } } } },
        replace_reported: { type: 'boolean', description: 'save_result: true tylko, gdy użytkownik chce zastąpić także 1RM podane wcześniej ręcznie.' } }, ['action']) },
    { name: 'gm_coach_lighter_day', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      description: 'Lżejszy dzień (1.0.745): jeden zaplanowany trening w lżejszej wersji po słabym śnie, przy zmęczeniu, stresie lub po przebytej infekcji. Główne ćwiczenia zostają, mniej serii, większy zapas i niższy %1RM. Powstaje osobny plan tylko na ten dzień; szablon, pozostałe terminy, cykl i progresja bez zmian. Kroki: prepare (reason, symptoms, opcjonalnie date/program_code/level) → preview (ref + science_confirmed=true) → save (ref + confirm=true po zgodzie). Gdy wynik ma question, zadaj ją jako klikane opcje. Ból w klatce, omdlenie, gorączka lub trwająca infekcja: narzędzie zatrzymuje trening i kieruje do lekarza; nie obchodź tego. Opieraj się na słowach użytkownika; dane zdrowotne Speediance tylko przez gm_coach_get_reported_health za jego zgodą.',
      inputSchema: object({ action: { type: 'string', enum: ['prepare', 'preview', 'save'] }, reason: { type: 'string', enum: LIGHTER_REASONS }, symptoms: SYMPTOMS, healthReading: HEALTH_READING_SCHEMA, date: { ...DATE, description: 'Domyślnie dziś.' }, program_code: { ...CODE, description: 'Tylko gdy w tym dniu są dwa plany.' }, level: { type: 'string', enum: LIGHTER_LEVELS, description: 'light: ok. 1/3 serii mniej; very_light: ok. połowa. Domyślnie light, po infekcji very_light.' }, ...REVIEW }, ['action']) },
    { name: 'gm_coach_week_summary', annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      description: 'Podsumowanie tygodnia (1.0.745, tylko odczyt): treningi zrobione i zaplanowane, postęp, serie na partię, balans pchanie/ciągnięcie, rekordy z ostatnich tygodni i JEDNA rada. Tylko realne dane: missingData powiedz wprost, żywienie tylko podane przez użytkownika. Pokaż w 5–8 krótkich wierszach, lekkim tonem, i nie dodawaj innych rad. Dłuższy okres: gm_coach_get_progress_report.',
      inputSchema: object({ consent_to_read_history: { type: 'boolean', const: true, description: 'true po zgodzie użytkownika na odczyt historii treningów.' }, week: { type: 'string', enum: ['current', 'previous'], default: 'current' } }, ['consent_to_read_history']) }
  ];
}

const HISTORY_DAYS = 21, MAX_SESSIONS = 24, TTL = 30 * 60_000;
export function createCoachTools(shared) {
  const { deps, session, swapContext, calendar, today, freshReads, limitOf, draftScience, keepSwap, takeSwap, preview, save } = shared;
  const results = new Map(), now = () => (deps.now?.() ?? new Date()).getTime();
  const resolverOf = async profile => createCatalogResolver((await deps.catalog(profile)).exercises ?? []);
  const profileDataOf = async (profile, reading) => profileWithReading((await deps.trainingProfile(profile))?.profileData ?? {}, reading);
  /** The prepared change of exactly this tool; a ref of another tool is refused. */
  const taken = async (args, kind) => { const { state, swap } = await takeSwap({ profile: args.profile, swap_ref: args.ref }); if (swap.tool !== kind) throw new Error('Ten ref należy do innego narzędzia. Zacznij od action=prepare.'); return state; };
  const forward = async (args, kind, run) => {
    await taken(args, kind);
    const { swap_ref: _ref, from: _from, to: _to, nextStep: _next, ...out } = await run({ ...args, swap_ref: args.ref });
    return { ...out, ...(out.status ? { ref: args.ref } : {}), ...(out.status === 'preview' ? { nextStep: 'Pokaż plan i zapytaj o zgodę. Po zgodzie: action=save z ref i confirm=true.' } : {}) };
  };
  const scienceOut = (science, check, declined) => declined ? { science: 'wyłączona na wyraźne życzenie użytkownika' } : { scienceDraft: { status: science.status, check, missingDecisions: science.missing, honesty: 'To ostrożny projekt serwera, niezatwierdzony. Przeczytaj fragmenty; gdy ocena nie pasuje, popraw ją w decision_evidence.' } };
  const nextPreview = science => 'Pokaż zmianę, potem action=preview z ref i science_confirmed=true' + (science.missing.length ? ', z decision_evidence dla: ' + science.missing.join(', ') : '') + '.';

  // ---------- lighter day ----------
  async function prepareLighter(args) {
    const language = args.language ?? 'pl';
    if (!args.reason) return { status: 'needs_answer', question: { field: 'reason', text: language === 'en' ? 'Why should this day be lighter?' : 'Dlaczego ten dzień ma być lżejszy?', options: LIGHTER_REASONS.map((value, i) => ({ value, label: (language === 'en' ? ['Poor sleep', 'Fatigue', 'Stress', 'After an infection'] : ['Słaby sen', 'Zmęczenie', 'Stres', 'Po przebytej infekcji'])[i] })) } };
    const gate = lighterGate({ symptoms: args.symptoms, language }); if (gate) return gate;
    const state = await session(args.profile), day = today(), date = args.date ?? day, health = await profileDataOf(state.profile, args.healthReading), saved = profileSymptomGate(health, language), care = profileHealthCare(health, language); if (saved) return { profile: state.profile, ...saved };
    if (date < day) throw new Error('Ten dzień już minął. Lżejsza wersja dotyczy dzisiejszego albo przyszłego treningu.');
    freshReads(state.profile);
    const rows = calendarRows(await calendar(state.profile, state.config.deviceType, date, addDays(date, 14))).filter(row => row.kind === 'custom-reservation' && row.code), here = rows.filter(row => row.date === date);
    if (!here.length) return { profile: state.profile, status: 'not_found', message: 'W dniu ' + date + ' nie ma w kalendarzu własnego planu. Niczego nie zmieniono.', nextDates: rows.slice(0, 4).map(row => ({ date: row.date, name: row.name, program_code: row.code })) };
    if (new Set(here.map(row => row.code)).size > 1 && !args.program_code) return { profile: state.profile, status: 'needs_answer', question: { field: 'program_code', text: language === 'en' ? 'Which workout?' : 'Który trening?', options: here.map(row => ({ value: row.code, label: row.name ?? row.code })) } };
    const code = args.program_code ?? here[0].code; if (!here.some(row => row.code === code)) throw new Error('Tego planu nie ma w kalendarzu w dniu ' + date + '.');
    const { template, full, reservations } = await swapContext(state, code), level = care?.level ?? args.level ?? (args.reason === 'after_infection' ? 'very_light' : 'light');
    if (splitCopyDate(template.name).lighter || isLighterCopy(full.plan)) return { profile: state.profile, status: 'already_lighter', message: 'Ten termin (' + date + ') ma już lżejszą wersję, więc drugiej obniżki nie dokładam. Zrób ją spokojnie, a gdy to za dużo, pomiń albo przełóż trening (gm_coach_missed_workouts). Niczego nie zmieniono.' };
    await shared.checkReplaced(state, { date, code });
    const { plan, rows: changes, changed } = lightenPlan(full.plan, { level, isDeload: full.plan.isDeload === true || isLighterName(template.name) });
    if (!changed) return { profile: state.profile, status: 'nothing_to_change', message: 'Ten trening ma już najmniejszą sensowną dawkę. Zrób go spokojnie z większym zapasem albo przełóż (gm_coach_missed_workouts).' };
    plan.rationale = lighterRationale(template.name, date, args.reason, level);
    const items = [{ code: template.code, name: template.name, plan, source: full.source, lighter: true }], declined = args.user_declined_science === true, { science, check } = await draftScience(state, items, declined);
    // the name says that the copy is lighter: the week summary, the progress report and the workout review read it later
    const newName = lighterCopyName(template.name, date, language);
    const others = [...new Set(reservations.filter(row => row.code === code && row.date !== date).map(row => row.date))];
    const ref = keepSwap({ tool: 'lighter', profile: state.profile, fingerprint: state.fingerprint, items, scope: { mode: 'one-day-copy', date, otherDates: others }, science, declined, change: { from: null, to: { title: 'lżejsza wersja', actionLibraryId: null } }, loadNote: null, language, fromTitle: template.name, newName });
    return { profile: state.profile, status: 'prepared', readOnly: true, ref, ...limitOf(items), workout: template.name, date, level, ...(care ? { healthNote: care.healthNote } : {}), changes, scope: 'Tylko ' + date + ': powstanie osobny plan na ten dzień i zastąpi ten termin. Szablon, ' + (others.length ? 'pozostałe terminy (' + others.slice(0, 8).join(', ') + (others.length > 8 ? '…' : '') + '), ' : '') + 'cykl i progresja bez zmian.',
      ...(full.source === 'account-template' ? { reserveNote: 'Konto nie zapisuje zapasu powtórzeń; punkt wyjścia to szacunek z %1RM.' } : {}), stopRule: 'Gdy podczas treningu pojawi się ból w klatce, zawroty głowy lub duszność, przerwij i skontaktuj się z lekarzem.', ...scienceOut(science, check, declined), nextStep: nextPreview(science) };
  }

  // ---------- calibration ----------
  const knownOneRms = async (state, data) => [...anchorValues(data.strengthAnchors), ...(await deps.oneRepMaxes(state).catch(() => [])).map(row => ({ groupId: row.groupId ?? row.exerciseId ?? null, actionLibraryId: row.actionLibraryId ?? null, value: row.value }))];
  const DECLINE = { value: 'decline', label: 'Bez testu: Smart RM i ostrożny pierwszy ciężar' };
  async function proposeCalibration(args) {
    const state = await session(args.profile), data = await profileDataOf(state.profile, args.healthReading), resolve = await resolverOf(state.profile), level = calibrationMode(data), saved = profileSymptomGate(data, args.language); if (saved) return { profile: state.profile, ...saved, calibration: 'none' };
    let ids = args.exercise_ids;
    if (!ids && args.program_code) ids = (await deps.getTemplate(state.profile, state.config.deviceType, args.program_code)).actionLibraryList.map(row => Number(row.actionLibraryId));
    if (!ids) throw new Error('propose wymaga exercise_ids (ćwiczenia główne planu) albo program_code.');
    const { targets, missing } = calibrationTargets(ids.map(id => resolve(id)).filter(row => row?.status === 'resolved'), await knownOneRms(state, data), { limit: level.mode === 'gentle' ? 3 : 4 });
    if (!targets.length) return { profile: state.profile, status: 'not_needed', readOnly: true, message: missing.length ? 'Brakuje 1RM tylko dla ćwiczeń dodatkowych; test nie jest potrzebny, wystarczy Smart RM.' : 'Znane są 1RM wszystkich głównych ćwiczeń.' };
    return { profile: state.profile, status: 'proposal', readOnly: true, mode: level.mode, ...(level.reason ? { gentleBecause: level.reason } : {}), ...(level.healthNote ? { healthNote: level.healthNote } : {}), exercises: targets.map(row => ({ actionLibraryId: row.actionLibraryId, title: row.title })), otherMissing: missing.filter(title => !targets.some(row => row.title === title)).slice(0, 8), dose: level.mode === 'gentle' ? '2 serie: 10 i 8 powtórzeń, zapas 5 i 4' : '3 serie: 10, 8 i 8 powtórzeń, zapas 5, 4 i 3',
      question: { field: 'action', text: 'Nie znam Twoich ciężarów w głównych ćwiczeniach. Zrobić przed planem krótką sesję kalibracyjną (bez maksów)?', options: [{ value: 'prepare', label: 'Tak, ułóż sesję' }, DECLINE] }, nextStep: 'Tak: zapytaj o objawy (symptoms) i dzień, potem action=prepare. Nie: action=decline.' };
  }
  async function prepareCalibration(args) {
    const gate = lighterGate({ symptoms: args.symptoms, language: args.language }); if (gate) return gate.status === 'stop' ? { ...gate, calibration: 'none', note: DECLINED_NOTE } : gate;
    if (!args.exercise_ids?.length || args.exercise_ids.length > 4) throw new Error('prepare wymaga 1–4 exercise_ids z propose.');
    const state = await session(args.profile), data = await profileDataOf(state.profile, args.healthReading), resolve = await resolverOf(state.profile), level = calibrationMode(data), date = args.date, saved = profileSymptomGate(data, args.language); if (saved) return { profile: state.profile, ...saved, calibration: 'none', note: DECLINED_NOTE };
    if (level.mode === 'gentle' && args.exercise_ids.length > 3) throw new Error('W łagodnej wersji (' + level.reason + ') wybierz najwyżej 3 ćwiczenia.');
    const rows = args.exercise_ids.map(id => resolve(id)), bad = args.exercise_ids.filter((_, i) => rows[i]?.status !== 'resolved'); if (bad.length) throw new Error('Nie ma w bibliotece ćwiczeń: ' + bad.join(', ') + '.');
    const plain = rows.filter(row => exerciseTraits(row, 'main').loaded === false || [4, 5, 6].includes(row.dataStatType)); if (plain.length) throw new Error('Kalibracja dotyczy tylko ćwiczeń z ciężarem na powtórzenia; usuń: ' + plain.map(row => row.title).join(', ') + '.');
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Wybierz po jednym wariancie ćwiczenia.');
    if (date) {
      if (date < today()) throw new Error('Wybierz dzisiejszy albo przyszły dzień.');
      freshReads(state.profile);
      const busy = calendarRows(await calendar(state.profile, state.config.deviceType, date, date)).filter(row => row.date === date && row.kind !== 'completed');
      if (busy.length) return { profile: state.profile, status: 'date_taken', message: 'W dniu ' + date + ' jest już trening' + (busy[0].name ? ' „' + busy[0].name + '”' : '') + '. Wybierz wolny dzień; niczego nie zmieniono.' };
    }
    const plan = calibrationPlan(rows, level), items = [{ code: null, name: 'Kalibracja ciężarów', plan, source: 'calibration' }], declined = args.user_declined_science === true, { science, check } = await draftScience(state, items, declined);
    const ref = keepSwap({ tool: 'calibration', profile: state.profile, fingerprint: state.fingerprint, items, scope: { mode: 'one-day-copy', ...(date ? { date } : {}) }, newName: 'Kalibracja ciężarów · ' + (date ?? today()), science, declined, change: { from: null, to: { title: 'sesja kalibracyjna', actionLibraryId: null } }, loadNote: null, language: args.language ?? 'pl', fromTitle: 'nowy plan' });
    return { profile: state.profile, status: 'prepared', readOnly: true, ref, mode: level.mode, ...(level.reason ? { gentleBecause: level.reason } : {}), ...(date ? { date } : {}), exercises: plan.exercises.map(row => ({ title: row.title, sets: row.sets.map(set => set.reps + ' powt., zapas ' + set.rirTarget) })), howTo: plan.rationale, ...scienceOut(science, check, declined), nextStep: nextPreview(science) + ' Po treningu: action=result.' };
  }
  async function calibrationResult(args) {
    const state = await session(args.profile), resolve = await resolverOf(state.profile), given = new Map((args.results ?? []).map(row => [row.actionLibraryId, row])), rows = [];
    let sessionDate = args.date ?? today();
    if (args.consent_to_read_history === true) {
      if (!args.date) throw new Error('Podaj date wykonanej sesji.');
      const found = (await deps.mobileSessions(state.profile, Math.max(1, daysBetween(args.date, today()) + 1))).filter(row => row.date === args.date && row.kind === 'program'); if (!found.length) return { profile: state.profile, status: 'not_found', message: 'Speediance nie pokazuje wykonanego planu z dnia ' + args.date + '. Podaj kg i powtórzenia ostatniej serii każdego ćwiczenia.' };
      if (found.length > 4) throw new Error('Tego dnia jest zbyt wiele sesji; podaj kg i powtórzenia ręcznie.');
      const batch = await deps.dispatch('gm_coach_get_completed_session_details', { profile: state.profile, consent_to_read_history: true, sessions: found.map(row => ({ training_id: String(row.training_id), type: 'program', date: row.date })) });
      const done = batch.results.filter(row => row.status === 'complete').flatMap(row => row.detail?.exercises ?? []);
      const wanted = given.size ? [...given.keys()] : done.map(row => row.actionLibraryId).filter(id => id > 0);
      for (const id of new Set(wanted)) { const hit = done.find(row => row.actionLibraryId === id), user = given.get(id); rows.push({ id, sets: user?.kg && user?.reps ? [{ kg: user.kg, reps: user.reps }] : hit ? setsOf(hit) : [], reserve: user?.reserve }); }
    } else { if (!given.size) throw new Error('Podaj results (kg, reps i reserve ostatniej serii) albo date z consent_to_read_history=true.'); for (const [id, row] of given) rows.push({ id, sets: [{ kg: row.kg, reps: row.reps }], reserve: row.reserve }); }
    const out = [], anchors = [];
    for (const row of rows) {
      const hit = resolve(row.id); if (hit?.status !== 'resolved') { out.push({ actionLibraryId: row.id, status: 'unknown_exercise' }); continue; }
      const estimate = estimateOneRepMax(row), handles = exerciseTraits(hit, 'main').implement === 'handles';
      out.push({ actionLibraryId: row.id, exercise: hit.title, ...estimate, ...(estimate.status !== 'estimated' && row.sets.length && row.sets.at(-1).kg ? { lastSet: row.sets.at(-1) } : {}), ...(estimate.status === 'estimated' && handles ? { check: 'Dwa uchwyty: upewnij się, że kg są liczone tak samo, jak pokazuje je maszyna w tym ćwiczeniu.' } : {}) });
      if (estimate.status === 'estimated') anchors.push({ groupId: hit.id, actionLibraryId: hit.actionLibraryId, exerciseName: hit.title.slice(0, 120), unit: 'kg', source: 'user-confirmed', oneRepMax: estimate.oneRepMaxKg, anchorKind: 'estimated-e1RM', observedAt: new Date(sessionDate + 'T12:00:00Z').toISOString() });
    }
    const asking = out.filter(row => row.status === 'needs_reserve');
    if (asking.length) return { profile: state.profile, status: 'needs_answer', readOnly: true, results: out, question: { field: 'results[].reserve', text: 'Ile powtórzeń zostało w zapasie w ostatniej serii: ' + asking.map(row => row.exercise).join(', ') + '?', options: [0, 1, 2, 3, 4, 5].map(value => ({ value, label: value === 5 ? '5 lub więcej' : String(value) })) } };
    if (!anchors.length) return { profile: state.profile, status: 'no_estimate', readOnly: true, results: out, message: 'Z tych serii nie da się oszacować 1RM. ' + DECLINED_NOTE };
    for (const [key, value] of results) if (value.expiresAt < now()) results.delete(key);
    const ref = randomBytes(24).toString('hex'); results.set(ref, { profile: state.profile, fingerprint: state.fingerprint, anchors, expiresAt: now() + TTL }); while (results.size > 20) results.delete(results.keys().next().value);
    return { profile: state.profile, status: 'estimated', readOnly: true, ref, results: out, note: 'To szacunek z jednej serii, nie zmierzony maksymalny ciężar.', nextStep: 'Pokaż 1RM i zapytaj, czy zapisać je w lokalnym profilu. Po zgodzie: action=save_result z ref i confirm=true. Potem plan: gm_coach_build_cycle użyje ich sam.' };
  }
  async function saveCalibrationResult(args) {
    if (args.confirm !== true) throw new Error('Zapis 1RM w profilu wymaga zgody użytkownika (confirm=true).');
    const state = await session(args.profile), found = results.get(args.ref);
    if (!found || found.profile !== state.profile || found.expiresAt < now()) throw new Error('ref wygasł albo nie istnieje. Zacznij od action=result.');
    if (found.fingerprint !== state.fingerprint) throw new Error('Konto zmieniło się od obliczenia. Zacznij od nowa.');
    const { anchors, kept } = mergeAnchors((await profileDataOf(state.profile, args.healthReading)).strengthAnchors, found.anchors, { replaceReported: args.replace_reported === true }), saved = found.anchors.filter(row => !kept.includes(row.exerciseName));
    if (saved.length) await deps.dispatch('gm_coach_save_training_profile', { profile: state.profile, consent_confirmed: true, profile_data: { strengthAnchors: anchors } });
    results.delete(args.ref);
    return { profile: state.profile, saved: saved.length > 0, savedOneRepMaxes: saved.map(row => ({ exercise: row.exerciseName, oneRepMaxKg: row.oneRepMax })), ...(kept.length ? { keptReported: kept, keptNote: 'Zostawiono 1RM podane wcześniej ręcznie; zamiana tylko na życzenie (nowe result, potem replace_reported=true).' } : {}), storage: 'lokalny profil; konta Speediance nie zmieniono' };
  }
  async function calibration(args) {
    if (args.action === 'propose') return proposeCalibration(args);
    if (args.action === 'decline') { const profile = await deps.resolveProfile(args.profile); declineCalibration(profile); return { profile, status: 'declined', message: DECLINED_NOTE, nextStep: 'Kontynuuj plan bez pytania o kalibrację.' }; }
    if (args.action === 'prepare') return prepareCalibration(args);
    if (args.action === 'preview') return forward(args, 'calibration', preview);
    if (args.action === 'save') return forward(args, 'calibration', save);
    if (args.action === 'result') return calibrationResult(args);
    if (args.action === 'save_result') return saveCalibrationResult(args);
    throw new Error('action: propose, decline, prepare, preview, save, result albo save_result.');
  }
  async function lighterDay(args) {
    if (args.action === 'prepare') return prepareLighter(args);
    if (args.action === 'preview') return forward(args, 'lighter', preview);
    if (args.action === 'save') return forward(args, 'lighter', save);
    throw new Error('action: prepare, preview albo save.');
  }

  // ---------- week ----------
  async function weekSummary(args) {
    if (args.consent_to_read_history !== true) throw new Error('Potrzebna zgoda użytkownika na odczyt historii treningów (consent_to_read_history=true).');
    const state = await session(args.profile), day = today(), week = weekRange(day, args.week ?? 'current'), historyFrom = addDays(week.from, -HISTORY_DAYS), language = args.language ?? 'pl';
    const [days, history, record, resolve] = await Promise.all([calendar(state.profile, state.config.deviceType, week.from, week.to), deps.mobileSessions(state.profile, daysBetween(historyFrom, day) + 1).catch(() => null), deps.trainingProfile(state.profile), resolverOf(state.profile).catch(() => null)]);
    const seen = new Set(), all = (history ?? []).filter(row => row.date >= historyFrom && row.date <= week.to && row.training_id && ['program', 'free', 'course', 'ai'].includes(row.kind) && !seen.has(row.kind + row.training_id) && seen.add(row.kind + row.training_id)).sort((a, b) => b.date.localeCompare(a.date));
    // every session is read once: first the week, then the newest earlier ones
    const wanted = all.slice(0, MAX_SESSIONS), sessions = [];
    for (let at = 0; at < wanted.length; at += 4) {
      const rows = wanted.slice(at, at + 4), batch = await deps.dispatch('gm_coach_get_completed_session_details', { profile: state.profile, consent_to_read_history: true, sessions: rows.map(row => ({ training_id: String(row.training_id), type: row.kind, date: row.date })) });
      rows.forEach((row, index) => { const hit = batch.results[index], exercises = hit?.status === 'complete' && hit.detail?.exercises?.length ? hit.detail.exercises : null; sessions.push({ date: row.date, kind: row.kind, name: row.title ?? null, exercises, partial: hit?.detail?.gmCoachSessionReadback?.partial === true }); });
    }
    const byGroup = new Map(); for (const row of resolve?.rows?.() ?? []) if (!byGroup.has(row.id)) byGroup.set(row.id, row);
    const traitsOf = exercise => { const hit = resolve?.(exercise.actionLibraryId), row = hit?.status === 'resolved' ? hit : byGroup.get(exercise.groupId); if (!row) return null; const traits = exerciseTraits(row, 'main'); return { muscle: traits.muscle, family: traits.family, title: row.title }; };
    const refused = /odmówił/.test(nutritionContextEvidenceRequirement(record?.profileData ?? {})?.reason ?? '');
    return { profile: state.profile, readOnly: true, ...buildWeekSummary({ week, today: day, historyFrom, calendar: calendarRows(days), sessions, traitsOf, nutrition: refused ? null : reportedNutrition(record), sessionsKnown: history !== null, unreadSessions: all.length - wanted.length, language }),
      presentation: 'Krótko: headline, lighterNote (gdy jest), serie i balans, postęp, rekordy, jedna rada (advice.text). missingData jednym zdaniem. Bez dodatkowych rad i bez ocen medycznych.' };
  }
  const handlers = { gm_coach_calibration_session: calibration, gm_coach_lighter_day: lighterDay, gm_coach_week_summary: weekSummary };
  return { dispatch: (name, args = {}) => handlers[name](args) };
}
