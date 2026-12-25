// 745: a plan after a plan. A real user got almost the same plan again and nobody asked him what to change. The server now asks once before
// the first preview, accepts only an answer with the user's own words, really changes the plan by that answer (same muscle and part of it,
// own equipment, same cable setup in a superset) and shows what stayed, what is new and why. Nothing here approves science or a write.
import { exerciseTraits, pickReplacement, titleKey } from './exercise-rotation.mjs';
import { isReadGatedRow } from './read-gated-accessories.mjs';
import { parseTemplateName } from './cycle-template-names.mjs';
import { rowOf } from './pain-plan.mjs';

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const TOOL = 'gm_coach_build_cycle';
const titleOf = row => row?.groupTitle ?? row?.title ?? '';
const sectionOf = raw => ['warmup', 'stretching'].includes(raw?.section) ? raw.section : raw?.section === 'stretch' ? 'stretching' : 'main';
const without = (row, keys) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
const KG = ['weight', 'weightUnit'], OLD_TEXT = ['title', 'activity', 'target', 'instructions', 'percentReason'];
const rowsOf = raw => [raw, ...(Array.isArray(raw?.rows) ? raw.rows : [])];
const hasKg = raw => rowsOf(raw).some(row => Number.isFinite(row?.weight)), isTimed = raw => rowsOf(raw).some(row => row?.durationSec !== undefined);
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export const CHANGES = Object.freeze(['refresh', 'big', 'same', 'settings']);
const OPTIONS = [['refresh', 'Odśwież ćwiczenia, zostaw główne boje (zalecane)'], ['big', 'Dużo zmian, także warianty głównych bojów'], ['same', 'Prawie to samo, tylko progres'], ['settings', 'Zmień cel, liczbę dni albo długość (napisz co)']];
const EXTRAS = [['less_boring', 'Mniej nudy: więcej nowych ćwiczeń'], ['accent', 'Inny akcent (napisz partię)'], ['misfit', 'Coś bolało albo nie pasowało (napisz co)'], ['no_history', 'Nie czytaj wykonanych treningów'], ['none', 'Nic więcej']];
export const CONTINUATION_SCHEMA = { type: 'object', additionalProperties: false, description: '745: kontynuacja planu. Odpowiedź użytkownika na pytanie „Co zmieniamy względem poprzedniego planu?”. Podaj od razu, gdy użytkownik już to napisał w rozmowie („taki sam plan” = same, „coś nowego” = refresh albo big); wtedy serwer nie pyta. Bez słów użytkownika nie podawaj: serwer zwróci gotowe pytanie.',
  properties: { change: { type: 'string', enum: [...CHANGES], description: 'refresh = nowe ćwiczenia dodatkowe, główne boje zostają; big = także inne warianty bojów; same = te same ćwiczenia, tylko progres; settings = zmiana celu, dni lub długości (podaj settings).' },
    userWords: { type: 'string', minLength: 1, maxLength: 300, description: 'Dosłowna odpowiedź użytkownika (wybrana opcja, numer albo jego zdanie). Nigdy własna decyzja modelu ani domysł z milczenia.' },
    extras: { type: 'array', maxItems: 4, uniqueItems: true, items: { type: 'string', enum: EXTRAS.map(([value]) => value) } }, accent: { type: 'string', maxLength: 60, description: 'Partia, na którą użytkownik chce większy nacisk.' },
    replace: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 120 }, description: 'Ćwiczenia, które nie pasowały (nazwy z planu). Ból podaj też w intakeAnswers.injuryLimitations.' }, keep: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 120 }, description: 'Ćwiczenia, które użytkownik lubi: zostają.' },
    settings: { type: 'object', additionalProperties: false, properties: { goal: { type: 'string', maxLength: 300 }, daysPerWeek: { type: 'integer', minimum: 1, maximum: 7 }, totalWeeks: { type: 'integer', minimum: 1, maximum: 52 }, sessionMinutes: { type: 'integer', minimum: 10, maximum: 240 } } },
    consentToReadHistory: { type: 'boolean', description: 'false, gdy użytkownik nie chce odczytu wykonanych treningów (działa od razu). Domyślnie prośba o kontynuację obejmuje ograniczony odczyt poprzedniego cyklu; zdrowie, tętno i regeneracja nadal wymagają osobnej zgody.' } } };

// ---------- questions that work without a question window ----------
const letter = index => String.fromCharCode(65 + index);
/** Every question of a build result as one plain message: the same options, numbered. */
export function askText(questions) {
  const many = questions.length > 1;
  const body = questions.map((question, q) => [(many ? (q + 1) + '. ' : '') + question.text, ...(question.options ?? []).map((option, i) => '   ' + (many ? (q + 1) + letter(i) + ') ' : (i + 1) + ') ') + option.label)].join('\n')).join('\n');
  const optional = questions.some(question => question.options?.length);
  return body + '\n' + (optional ? many ? 'Odpowiedz np. „1A, 2B” albo własnymi słowami.' : 'Odpowiedz numerem albo własnymi słowami.' : 'Odpowiedz w punktach.');
}
const HOW = 'Najpierw zapytaj użytkownika i poczekaj na odpowiedź. Jest okno pytań: pokaż te opcje. Nie ma go (np. Codex): wyślij askUserText jako zwykłą wiadomość i zakończ turę. Nie wybieraj za użytkownika; brak odpowiedzi to nie zgoda.';
export function withAskText(result) {
  if (!isObj(result) || !isObj(result.question) || typeof result.question.text !== 'string') return result;
  return { ...result, askUserFirst: true, askUserText: askText(result.questions ?? [result.question]), askUserHow: HOW };
}

// ---------- the previous plan ----------
const REAL_SOURCES = new Set(['calendar', 'calendar+saved-siblings', 'saved-list-by-name']);
/** The newest cycle before the new plan: its working templates (all blocks that were read), or null. A pile of unrelated saved templates is no plan. */
export function previousPlanOf(read, programs) {
  if (!REAL_SOURCES.has(read?.source)) return null;
  const working = programs.filter(program => !program.deload && program.mainDoses.length);
  if (!working.length) return null;
  const parsed = new Map(working.map(program => [program, parseTemplateName(program.name)])), tag = parsed.get(working[0])?.cycleTag ?? null;
  const own = tag ? working.filter(program => parsed.get(program)?.cycleTag === tag) : working, last = Math.max(...own.map(program => parsed.get(program)?.weekTo ?? 0));
  // the last working block: what the user did most recently
  const recent = tag ? own.filter(program => (parsed.get(program)?.weekTo ?? 0) === last) : own;
  return { tag, name: own[0].name, programs: own, recent, history: read.history ?? null };
}

// ---------- the question ----------
const SILENCE = /^(?:<.*>|\[.*\]|[-–—.\s?]*|(?:brak|bez) odpowiedzi.*|nie odpowiedzia.*|milczenie.*|domy[śs]ln\w*.*|no (?:answer|response|reply).*|default.*|n\/?a|auto\w*|model.*|assumed.*|zak[łl]adam.*)$/i;
/** An answer counts only with the user's own words; a bare number must be the number of that option. */
export function continuationAnswer(value) {
  if (!isObj(value) || !CHANGES.includes(value.change)) return { answer: null, problem: isObj(value) && Object.keys(value).some(key => key !== 'applied') ? 'brak pola change' : null };
  const words = typeof value.userWords === 'string' ? value.userWords.trim() : '';
  if (!words || SILENCE.test(words)) return { answer: null, problem: 'brak dosłownej odpowiedzi użytkownika (userWords)' };
  const number = /^(?:1\s*)?([1-4a-d])[.)]?$/i.exec(words)?.[1]?.toLowerCase();
  if (number && CHANGES[/\d/.test(number) ? Number(number) - 1 : number.charCodeAt(0) - 97] !== value.change) return { answer: null, problem: `odpowiedź „${words}” to inna opcja niż ${value.change}` };
  return { answer: value, problem: null };
}
export function continuationQuestion({ plan, goal, problem = null }) {
  const names = plan.recent.length;
  return { status: 'needs_answer', missing: ['continuation'], ...(problem ? { rejectedAnswer: problem } : {}),
    question: { field: 'continuation.change', text: `Masz już plan${plan.tag ? ' ' + plan.tag : ''} (${names} ${names === 1 ? 'sesja' : names < 5 ? 'sesje' : 'sesji'} w tygodniu${goal ? ', cel: ' + clip(goal, 80) : ''}). Co zmieniamy względem poprzedniego planu? Start ustawię według wykonanych serii z tamtego planu (możesz odmówić odczytu).`, options: OPTIONS.map(([value, label]) => ({ value, label })) },
    more: [{ field: 'continuation.extras', text: 'Coś jeszcze? (można wybrać kilka)', multiple: true, options: EXTRAS.map(([value, label]) => ({ value, label })) }],
    answer: { continuation: { change: '<value odpowiedzi 1>', extras: ['<value odpowiedzi 2>'], userWords: '<dosłowna odpowiedź użytkownika>' } } };
}
const SETTINGS_QUESTION = { field: 'continuation.settings', text: 'Co zmieniamy: cel, liczbę dni w tygodniu, długość planu czy czas sesji? Podaj nowe wartości.', options: [{ value: 'goal', label: 'Cel (napisz jaki)' }, { value: 'daysPerWeek', label: 'Dni w tygodniu (napisz ile)' }, { value: 'totalWeeks', label: 'Długość planu (napisz ile tygodni)' }, { value: 'sessionMinutes', label: 'Czas jednej sesji (napisz ile minut)' }] };
/** One round for everything still unknown before a plan. rows: [{missing, question, more?, answer}] → a needs_answer result. */
export function joinQuestions(rows, { undo = [] } = {}) {
  const list = rows.filter(Boolean); if (!list.length) return null;
  // options with a ready call (pain): the call of the chosen option is joined with the other answers
  const questions = list.flatMap(row => [row.question, ...(row.more ?? [])]), args = Object.assign({}, ...list.map(row => row.answer ?? row.answerCall?.arguments ?? (row.missing.includes('movementReview') ? { movementReview: '<movementReview z call wybranej opcji pytania o ból>' } : {})), undo.length ? { acceptSuggestions: undo } : {});
  return { status: 'needs_answer', missing: list.flatMap(row => row.missing), ...(list.find(row => row.rejectedAnswer) ? { rejectedAnswer: list.find(row => row.rejectedAnswer).rejectedAnswer } : {}), question: questions[0], ...(questions.length > 1 ? { questions } : {}), answerCall: { tool: TOOL, arguments: args },
    nextAction: 'Zadaj te pytania w jednej rundzie (askUserText albo okno pytań) i dopiero po odpowiedzi wyślij answerCall z jego słowami. Nie wybieraj za użytkownika. Podglądu i badań jeszcze nie rób.' };
}
export const settingsQuestion = () => ({ missing: ['continuation.settings'], question: SETTINGS_QUESTION, answer: { continuation: { change: 'settings', userWords: '<dosłowna odpowiedź użytkownika>', settings: { '<pole>': '<nowa wartość>' } } } });
/** Missing interview answers (goal, days, time, equipment, injuries…): only what the profile and this talk do not say. */
export function interviewQuestion(audit) {
  if (!isObj(audit) || audit.canCreatePlan !== false || !audit.missingSections?.length) return null;
  const rows = audit.missingSections;
  return { missing: ['intakeAnswers'], sections: rows.map(row => row.id), fields: rows.flatMap(row => row.missingFields ?? []),
    question: { field: 'intakeAnswers', text: 'Zanim ułożę plan, odpowiedz krótko (pytam tylko o to, czego nie mam w profilu):\n' + rows.map((row, i) => '   ' + (i + 1) + ') ' + (row.prompt ?? row.label)).join('\n') }, answer: { intakeAnswers: Object.fromEntries(rows.flatMap(row => row.missingFields ?? []).map(field => [field, '<odpowiedź użytkownika>'])) } };
}
/** settings must really be in the plan that was sent: → issues */
export function settingsIssues(answer, input) {
  const s = answer?.settings; if (answer?.change !== 'settings' || !isObj(s)) return [];
  const out = [], add = (field, wanted, got) => out.push({ code: 'continuation_settings_mismatch', field, wanted, got, hint: `Użytkownik chce ${field} = ${wanted}, a plan ma ${got}. Popraw szkic.` });
  if (s.totalWeeks !== undefined && input.totalWeeks !== s.totalWeeks) add('totalWeeks', s.totalWeeks, input.totalWeeks ?? null);
  if (s.daysPerWeek !== undefined && Array.isArray(input.templates) && input.templates.length < s.daysPerWeek) add('daysPerWeek', s.daysPerWeek, input.templates.length);
  if (s.daysPerWeek !== undefined && Array.isArray(input.templates) && input.templates.length > s.daysPerWeek && !input.blocks?.some(block => Array.isArray(block?.templateIds))) add('daysPerWeek', s.daysPerWeek, input.templates.length);
  return out;
}

/** The user's own refusal: in this talk, in the profile or in the saved memory. */
export function historyRefused({ answer = null, profileData = null, intake = null, facts = [] } = {}) {
  if (answer?.consentToReadHistory === false || (answer?.extras ?? []).includes('no_history')) return true;
  if ((intake?.trainingHistoryStatus ?? profileData?.trainingHistoryStatus) === 'declined') return true;
  return facts.some(fact => String(fact?.text ?? fact).split(/[.;\n]+/).some(part => /histori|wykonan\w* (?:trening|sesj)|history/i.test(part) && /\bnie\s+(?:czyta|odczytuj|chc|zgadza|wyra|sprawdza|używa|analizu)|\bbez\s+(?:odczytu|czytania)|odmawia|do not read|don't read|never read/i.test(part)));
}

// ---------- the same question on the ways that do not go through gm_coach_build_cycle ----------
const DAY = 86_400_000;
/** Remembers per profile that the question is settled for the plan starting around startDate (no words of the user are stored). */
export function createContinuationMemory({ now = Date.now, load = async () => null, save = async () => {} } = {}) {
  const rows = new Map();
  const of = async profile => { if (!rows.has(profile)) { let stored = null; try { stored = await load(profile); } catch { stored = null; } rows.set(profile, (Array.isArray(stored) ? stored : []).filter(row => isObj(row) && typeof row.startDate === 'string' && Number.isFinite(row.at) && typeof row.change === 'string').slice(-8)); } return rows.get(profile); };
  return {
    /** The profile was deleted. */
    forget(profile) { rows.delete(profile); },
    async note(profile, { startDate, change }) { if (typeof startDate !== 'string') return; const list = (await of(profile)).filter(row => row.startDate !== startDate); list.push({ startDate, change, at: now() }); rows.set(profile, list.slice(-8)); if (change !== 'none') { try { await save(profile, rows.get(profile).filter(row => row.change !== 'none')); } catch { /* memory of this process still holds it */ } } },
    // an answer holds for a day and for the same start (± two weeks: the date may move while the plan is corrected); "no previous plan" only for minutes
    async settled(profile, startDate) { return (await of(profile)).find(row => now() - row.at < (row.change === 'none' ? 10 * 60_000 : DAY) && (row.startDate === startDate || (row.change !== 'none' && Math.abs(Date.parse(row.startDate) - Date.parse(startDate)) <= 14 * DAY))) ?? null; }
  };
}
/**
 * null = go on; otherwise the needs_answer result. request: { profile, startDate, answer, names, sessionIds, sessions, occurrences, imported, goal, tool, own }.
 * deps: { memory, journals(profile) → [{sessionIds, cycleTag}], previous({profile, startDate}) → { plan, tags } }.
 */
export async function continuationGate(request, deps) {
  const { profile, startDate, answer: given, names = [], sessionIds = null } = request;
  if (request.imported || (request.sessions === 1 && request.occurrences === 1) || typeof startDate !== 'string') return null; // an import and a single workout are not a plan after a plan
  const { answer, problem } = continuationAnswer(given);
  if (answer && !(answer.change === 'settings' && !Object.values(answer.settings ?? {}).some(value => value !== undefined && value !== null))) { await deps.memory.note(profile, { startDate, change: answer.change }); return null; }
  if (!answer && !problem && await deps.memory.settled(profile, startDate)) return null;
  const tags = new Set(names.map(name => parseTemplateName(name)?.cycleTag).filter(Boolean)), open = await deps.journals(profile);
  // finishing or correcting a plan that was already approved
  if (sessionIds ? open.some(row => (row.cycleTag && tags.has(row.cycleTag)) || (row.sessionIds.length === sessionIds.length && row.sessionIds.every(id => sessionIds.includes(id)))) : open.length) return null;
  const read = await deps.previous({ profile, startDate });
  if (read.tags.some(tag => tags.has(tag))) return null;
  if (!read.plan) { if (!read.failed) await deps.memory.note(profile, { startDate, change: 'none' }); return null; }
  const asked = joinQuestions([answer ? settingsQuestion() : continuationQuestion({ plan: read.plan, goal: request.goal, problem })]), own = { profile, ...request.own };
  return { tool: request.tool, ...withAskText(asked), answerCall: { tool: request.tool, arguments: request.header ? { ...own, header: { '<te same pola nagłówka>': '…', ...asked.answerCall.arguments } } : { ...own, ...asked.answerCall.arguments } },
    easierWay: 'Najprościej: gm_coach_build_cycle z tą odpowiedzią. Serwer sam zmieni ćwiczenia, ustawi start i pokaże porównanie z poprzednim planem.', scientificApproval: false, writeReady: false };
}

// ---------- the change ----------
const NEGATIVE = /\b(?:nie|bez|unika\w*|żadn\w*|no|not|avoid|without|never)\b/i;
const likedIn = (text, key) => String(text ?? '').split(/[.;,\n]+/).some(part => !NEGATIVE.test(part) && (' ' + titleKey(part) + ' ').includes(' ' + key + ' '));
const TARGET = { refresh: 0.4, settings: 0.4, big: 0.6 };
/**
 * helpers: { isAccessory(title), rmOf(row) → 1RM kg|null, tooLow(o, c, sourceRm, rm), levelUp(raw, title, percent, reps, rir), exclusions, likes: [text] }
 * performance: [{ groupId, status, sessions, doneSets, doneReps }]. → { input, applied }
 */
export function refreshPlan(input, { answer, plan, resolve, performance = [], helpers }) {
  const mode = answer.change === 'settings' ? 'refresh' : answer.change, extras = new Set(answer.extras ?? []), bored = extras.has('less_boring');
  const templates = structuredClone(input.templates).map((t, ti) => isObj(t) && Array.isArray(t.exercises) ? { ...t, exercises: t.exercises.map((e, i) => isObj(e) && !Number.isSafeInteger(e.entryId) ? { ...e, entryId: (ti + 1) * 100 + i + 1 } : e) } : t);
  const byGroup = new Map(performance.map(row => [row.groupId, row])), keyOfId = id => { const row = rowOf(resolve, id); return row ? titleKey(titleOf(row)) : null; };
  const keysOf = (programs, pick) => new Set(programs.flatMap(pick).map(keyOfId).filter(Boolean));
  const mainIds = program => program.mainDoses.map(row => row.actionLibraryId), sideIds = program => [...program.warmup, ...program.stretching].map(row => row.exercise);
  const recent = keysOf(plan.recent, mainIds), ever = keysOf(plan.programs, mainIds), sides = keysOf(plan.programs, sideIds);
  const listed = names => new Set((names ?? []).map(name => rowOf(resolve, name)).filter(Boolean).map(row => titleKey(titleOf(row)))), keep = listed(answer.keep), replace = listed(answer.replace);
  const catalog = resolve.rows().filter(row => Array.isArray(row.requiredAccessoryIds) && !isReadGatedRow(row)), pools = {}, poolOf = section => pools[section] ??= catalog.map(row => ({ row, traits: exerciseTraits(row, section) })).filter(item => item.traits.family);
  const accessories = new Set([...(helpers.owned ?? []), ...[...templates.flatMap(t => (t?.exercises ?? []).filter(isObj).map(e => rowOf(resolve, e.exercise))), ...plan.programs.flatMap(program => [...mainIds(program), ...sideIds(program)]).map(id => rowOf(resolve, id))].flatMap(row => row?.requiredAccessoryIds ?? [])]);
  const swaps = [], stay = new Map(), items = [], blocked = new Map();
  for (const t of templates) {
    if (!isObj(t) || !Array.isArray(t.exercises)) continue;
    let anchors = 0; const works = new Set(t.exercises.filter(raw => isObj(raw) && sectionOf(raw) === 'main').map(raw => rowOf(resolve, raw.exercise)?.actionLibraryId));
    for (const raw of t.exercises) {
      const row = isObj(raw) ? rowOf(resolve, raw.exercise) : null; if (!row) continue;
      const section = sectionOf(raw), key = titleKey(titleOf(row)); if (section !== 'main' && works.has(row.actionLibraryId)) continue; // a ramp-up moves with its lift
      const accessory = section === 'main' && helpers.isAccessory(titleOf(row)), first = section === 'main' && !accessory && anchors++ === 0, done = byGroup.get(row.id) ?? null;
      items.push({ t, raw, row, section, key, accessory, first, done, old: section === 'main' ? ever.has(key) : sides.has(key), liked: keep.has(key) || (helpers.likes ?? []).some(text => likedIn(text, key)) });
    }
  }
  // a station of a circuit keeps the cable setup like a superset member
  const inCircuit = item => (item.t.circuit?.stations ?? []).some(s => [item.raw.exercise, item.raw.ref, item.raw.entryId, item.row.actionLibraryId, item.row.title, item.row.groupTitle].some(value => value !== undefined && String(value).toLowerCase() === String(isObj(s) ? s.exercise : s).toLowerCase()));
  const mains = items.filter(item => item.section === 'main'), weekKeys = new Map();
  for (const item of mains) weekKeys.set(item.key, (weekKeys.get(item.key) ?? 0) + 1);
  const swap = (item, reason) => {
    const { t, raw, row, section, key } = item, traits = exerciseTraits(row, section), here = t.exercises.filter(e => isObj(e) && e !== raw).map(e => rowOf(resolve, e.exercise)).filter(Boolean), source = section === 'main' ? helpers.rmOf(row) : null;
    const low = (candidate, c) => { const rm = source ? helpers.rmOf(candidate) : null; return Boolean(rm) && helpers.tooLow(traits, c, source, rm); };
    const ask = avoid => pickReplacement({ original: row, originalTraits: traits, section, candidates: poolOf(section).filter(option => !avoid.has(option.traits.key) && !replace.has(option.traits.key)), usedIds: new Set([row.actionLibraryId, ...here.map(other => other.actionLibraryId)]), usedKeys: new Set([key, ...here.map(other => titleKey(titleOf(other)))]), weekKeys: new Set(weekKeys.keys()),
      exclusions: helpers.exclusions ?? [], allowedAccessories: accessories, knownOneRm: candidate => Boolean(helpers.rmOf(candidate)), unreliable: low, timed: isTimed(raw), sameSetup: Boolean(raw.superset) || inCircuit(item) });
    const past = section === 'main' ? ever : sides; let found = ask(past); if (!found.row && section === 'main') found = ask(recent);
    if (!found.row) { blocked.set(t.templateId + '|' + raw.entryId, found.reason ?? 'brak zamiennika w katalogu'); return false; }
    const at = t.exercises.indexOf(raw), dose = plan.programs.flatMap(program => program.mainDoses).find(d => d.actionLibraryId === row.actionLibraryId && (Number.isFinite(d.percent1RM) || !plan.programs.some(program => program.mainDoses.some(x => x.actionLibraryId === row.actionLibraryId && Number.isFinite(x.percent1RM)))));
    let next = { ...without(raw, OLD_TEXT), exercise: found.row.actionLibraryId };
    if (section === 'main' && !Array.isArray(raw.rows) && dose) for (const [field, value] of [['sets', dose.sets], ['reps', dose.reps], ['durationSec', dose.durationSec], ['restSec', dose.restSec]]) if (next[field] === undefined && value !== undefined && !(field === 'reps' && next.durationSec !== undefined) && !(field === 'durationSec' && next.reps !== undefined)) next[field] = value;
    if (raw.percent1RM !== undefined) next.percentReason = 'ten sam % własnego 1RM po zamianie ćwiczenia';
    if (hasKg(raw)) { next = without(next, [...KG, 'loadType']); if (Array.isArray(next.rows)) next.rows = next.rows.map(set => isObj(set) ? without(set, KG) : set); }
    if ((found.traits.unilateral ?? (found.traits.oneSideName ? true : null)) !== true) next = without(next, ['unilateral', 'sideTransitionSec', 'sideTransitionRationale']);
    t.exercises[at] = next;
    // kg ramp-up rows say nothing about the new exercise: the server adds its own from a known 1RM
    t.exercises = t.exercises.filter(e => !(isObj(e) && e !== next && sectionOf(e) === 'warmup' && hasKg(e) && rowOf(resolve, e.exercise)?.actionLibraryId === row.actionLibraryId)).map(e => isObj(e) && e !== next && sectionOf(e) === 'warmup' && rowOf(resolve, e.exercise)?.actionLibraryId === row.actionLibraryId ? { ...without(e, OLD_TEXT), exercise: found.row.actionLibraryId } : e);
    const names = [raw.exercise, raw.ref, row.actionLibraryId, row.title, row.groupTitle].filter(value => value !== undefined).map(value => String(value).toLowerCase());
    if (Array.isArray(t.circuit?.stations)) t.circuit = { ...t.circuit, stations: t.circuit.stations.map(s => { const ref = isObj(s) ? s.exercise : s; return !names.includes(String(ref).toLowerCase()) ? s : isObj(s) ? { ...s, exercise: found.row.actionLibraryId } : found.row.actionLibraryId; }) };
    weekKeys.set(found.traits.key, 1); item.raw = next; item.swapped = true; stay.delete(t.templateId + '|' + raw.entryId);
    swaps.push({ templateId: t.templateId, entryId: raw.entryId, section, from: titleOf(row), fromId: row.actionLibraryId, to: titleOf(found.row), toId: found.row.actionLibraryId, why: found.why, reason, names, before: raw });
    return true;
  };
  const hold = (item, reason) => stay.set(item.t.templateId + '|' + item.raw.entryId, reason);
  for (const item of mains) {
    if (replace.has(item.key)) { if (!swap(item, 'nie pasowało')) hold(item, 'nie pasowało, ale brak zamiennika'); continue; }
    if (!item.old) continue;
    const progress = item.done?.status === 'progressing', stalled = item.done?.status === 'plateau';
    if (mode === 'same') hold(item, 'wybór: prawie to samo');
    else if (item.liked) hold(item, 'lubisz je');
    else if (item.accessory) { if (progress) hold(item, 'wyraźny postęp'); else if (!swap(item, stalled ? 'postęp stanął' : 'odświeżenie')) hold(item, blocked.get(item.t.templateId + '|' + item.raw.entryId)); }
    else if (stalled || (mode === 'big' && !progress) || (bored && !item.first)) { if (!swap(item, stalled ? 'postęp stanął: inny wariant boju' : mode === 'big' ? 'dużo zmian' : 'mniej nudy')) hold(item, 'główny bój; ' + blocked.get(item.t.templateId + '|' + item.raw.entryId)); }
    else hold(item, progress ? 'główny bój, wyraźny postęp' : 'główny bój');
  }
  if (mode !== 'same') for (const item of items) if (item.section !== 'main' && item.old && !item.liked) swap(item, 'odświeżenie');
  // still too similar: the server changes more by itself, first what matters least for the main lifts; liked exercises never
  const share = () => mains.length ? mains.filter(item => item.swapped || !item.old).length / mains.length : 1, target = TARGET[mode] ?? 0, notes = [];
  if (share() < target) {
    let more = 0;
    for (const item of [...mains.filter(row => row.accessory).sort((a, b) => Number(a.done?.status === 'progressing') - Number(b.done?.status === 'progressing')), ...mains.filter(row => !row.accessory && !row.first && row.done?.status !== 'progressing'), ...(mode === 'big' ? mains.filter(row => row.first && row.done?.status !== 'progressing') : [])]) {
      if (share() >= target) break;
      if (!item.swapped && item.old && !item.liked && !blocked.has(item.t.templateId + '|' + item.raw.entryId) && swap(item, 'żeby plan naprawdę się różnił')) more++;
    }
    if (more) notes.push(`Plan różnił się za mało, więc serwer zmienił więcej ćwiczeń (dodatkowo: ${more}).`);
    if (share() < target) notes.push(`Nowych ćwiczeń jest ${Math.round(share() * 100)}%: dla reszty katalog i sprzęt nie dają dobrego zamiennika albo są ulubione. Powiedz to wprost i zaproponuj wspólny dobór innych ćwiczeń.`);
  }
  if (extras.has('accent') && !answer.accent) notes.push('Zaznaczono inny akcent bez partii: dopytaj którą i wyślij continuation.accent.');
  if (extras.has('misfit') && !answer.replace?.length) notes.push('Coś nie pasowało, ale nie wiadomo co: dopytaj i wyślij continuation.replace, a ból także w intakeAnswers.injuryLimitations.');
  // block changes follow the entry; kg of a replaced exercise go away
  const blocks = Array.isArray(input.blocks) && swaps.length ? input.blocks.map(block => !isObj(block) || !Array.isArray(block.changes) ? block : { ...block, changes: block.changes.flatMap(change => {
    if (!isObj(change) || change.exercise === undefined) return [change];
    const wanted = String(change.exercise).toLowerCase(), named = swaps.filter(row => (change.templateId === undefined || change.templateId === row.templateId) && (row.names.includes(wanted) || String(row.entryId) === wanted)); if (!named.length) return [change];
    const others = change.templateId !== undefined ? [] : templates.filter(t => isObj(t) && !named.some(row => row.templateId === t.templateId)).flatMap(t => (t.exercises ?? []).filter(e => isObj(e) && (String(e.entryId) === wanted || [e.exercise, e.ref, titleOf(rowOf(resolve, e.exercise))].some(value => String(value ?? '').toLowerCase() === wanted))).map(e => ({ ...change, templateId: t.templateId, exercise: e.entryId })));
    return [...others, ...named.map(row => { const own = without({ ...change, templateId: row.templateId, exercise: row.entryId }, row.section === 'main' ? KG : [...KG, 'sets']); return own.percent1RM !== undefined ? { ...own, percentReason: 'ten sam % własnego 1RM po zamianie ćwiczenia' } : own; })].filter(own => Object.keys(own).some(key => !['templateId', 'exercise', 'setIndexes', 'percentReason'].includes(key)));
  }) }) : input.blocks;
  // ---------- the first week starts from what was really done ----------
  const adherence = adherenceOf(plan.history), doses = [];
  for (const item of mains) {
    if (item.swapped || !item.old || Array.isArray(item.raw.rows)) continue;
    const all = [...plan.recent, ...plan.programs].flatMap(program => program.mainDoses), was = all.find(d => d.actionLibraryId === item.row.actionLibraryId && Number.isFinite(d.percent1RM)) ?? all.find(d => d.actionLibraryId === item.row.actionLibraryId); if (!was) continue;
    const raw = item.raw, at = item.t.exercises.indexOf(raw), now = { sets: raw.sets ?? was.sets, reps: raw.durationSec !== undefined ? undefined : raw.reps ?? was.reps, durationSec: raw.reps !== undefined ? undefined : raw.durationSec ?? was.durationSec, percent: raw.percent1RM ?? was.percent1RM };
    if (hasKg(raw)) continue;
    // the dose of the plan is the last block again, or below it (the old first week copied): the start is counted from the last block
    const below = (value, last) => value === undefined || last === undefined || value <= last, copied = now.durationSec !== undefined ? below(now.durationSec, was.durationSec) : Number.isFinite(now.reps) && Number.isFinite(was.reps) && Math.abs(now.reps - was.reps) <= 2 && now.sets <= was.sets && below(raw.percent1RM, was.percent1RM);
    if (!copied) continue; // the coach already set another dose
    const lessSets = now.sets < was.sets; Object.assign(now, { reps: was.reps, percent: was.percent1RM, durationSec: now.durationSec === undefined ? undefined : was.durationSec });
    const short = Number.isFinite(item.done?.doneReps) && Number.isFinite(now.reps) && item.done.doneReps < now.reps * 0.9, easy = adherence?.low || short, set = (fields, why) => { item.t.exercises[at] = { ...raw, sets: now.sets, ...fields }; doses.push({ templateId: item.t.templateId, entryId: raw.entryId, why, before: raw }); };
    if (now.durationSec !== undefined) { set(easy ? { durationSec: Math.max(10, now.durationSec - 5) } : { durationSec: now.durationSec + 5 }, easy ? 'mniej wykonanych treningów: krócej na start' : 'następny krok czasu'); continue; }
    if (!Number.isSafeInteger(now.reps)) continue;
    if (Number.isFinite(now.percent)) {
      const explicit = (blocks ?? []).some(block => (block?.changes ?? []).some(change => isObj(change) && change.percent1RM !== undefined && (change.templateId === undefined || change.templateId === item.t.templateId) && [raw.exercise, raw.entryId, item.row.actionLibraryId, item.row.groupTitle].some(value => String(value).toLowerCase() === String(change.exercise).toLowerCase())));
      // fewer sets than in the last block (the usual volume reset): the load of the last block is held, sets come back in the next blocks
      if (lessSets && !easy && !explicit) { set({ reps: now.reps, percent1RM: now.percent, percentReason: 'start z wykonania: ciężar ostatniego bloku, mniej serii' }, 'ciężar ostatniego bloku, serie od nowa'); continue; }
      if (easy && now.reps > 5) { set({ reps: now.reps - 1, percent1RM: now.percent, percentReason: 'start z wykonania: ten sam ciężar, jedno powtórzenie mniej', rir: Math.min(4, (raw.rir ?? 2) + 1) }, short ? 'nie wszystkie powtórzenia wykonane: lżejszy start' : 'opuszczone treningi: lżejszy start'); continue; }
      const up = explicit ? null : helpers.levelUp(titleOf(item.row), now.percent, now.reps, raw.rir ?? 2, raw.preset);
      if (up) { set({ reps: up.reps, percent1RM: up.percent, ...(up.preset ? { preset: up.preset } : {}), percentReason: `start z wykonania: ${now.percent}% → ${up.percent}% 1RM` }, item.done?.status === 'plateau' ? 'postęp stanął: cięższy bodziec, mniej powtórzeń' : 'następny krok ciężaru'); continue; }
      if (!item.accessory && now.sets < 5 && !helpers.noExtraSets) { set({ sets: now.sets + 1 }, 'następny krok objętości'); continue; }
      if (item.accessory && now.reps < 15) { set({ reps: now.reps + 1, percent1RM: now.percent, percentReason: 'start z wykonania: ten sam %1RM, jedno powtórzenie więcej' }, 'następny krok powtórzeń'); continue; }
    } else set({ reps: easy ? Math.max(3, now.reps - 1) : now.reps + 1 }, easy ? 'lżejszy start' : 'następny krok powtórzeń');
  }
  const accent = answer.accent && !(input.priorities ?? []).includes(answer.accent) ? { priorities: [answer.accent, ...(input.priorities ?? [])].slice(0, 6) } : {};
  return { input: { ...input, ...accent, templates, ...(blocks ? { blocks } : {}) }, applied: { key: answerKey(answer), swaps, doses, stay: Object.fromEntries(stay), notes, ...(helpers.owned?.size ? { owned: [...helpers.owned] } : {}), basis: basisText({ performance, adherence, refused: helpers.historyRefused === true }) } };
}
export const answerKey = answer => JSON.stringify([answer.change, [...(answer.extras ?? [])].sort(), answer.accent ?? null, answer.replace ?? [], answer.keep ?? [], answer.settings ?? null, answer.consentToReadHistory !== false]);
/** Another answer for the same draft: the exercises and doses of the server go back to what the coach sent. */
export function undoRefresh(input, applied) {
  const back = new Map([...(applied?.swaps ?? []).map(row => [row, row.toId]), ...(applied?.doses ?? []).map(row => [row, null])].map(([row, toId]) => [row.templateId + '|' + row.entryId, { ...row, toId }]));
  return { ...input, templates: (input.templates ?? []).map(t => !isObj(t) || !Array.isArray(t.exercises) ? t : { ...t, exercises: t.exercises.map(e => { const own = isObj(e) ? back.get(t.templateId + '|' + e.entryId) : null; return own && (own.toId === null || own.toId === e.exercise) ? own.before : e; }) }) };
}
function adherenceOf(history) {
  const done = (history?.completed ?? []).filter(row => !row.deload).length, missed = (history?.missed ?? []).filter(row => !row.deload).length, all = done + missed;
  return all >= 4 ? { done, all, low: done / all < 0.6 } : null;
}
function basisText({ performance, adherence, refused }) {
  const known = performance.filter(row => row.sessions > 0), progressing = known.filter(row => row.status === 'progressing').length, stalled = known.filter(row => row.status === 'plateau').length;
  return [adherence ? `Wykonane treningi poprzedniego planu: ${adherence.done} z ${adherence.all}.` : null,
    known.length ? `Historia ${known.length} ćwiczeń: postęp ${progressing}, zastój ${stalled}, bez pewnej oceny ${known.length - progressing - stalled}.` : refused ? 'Historia serii nieczytana (Twoja odmowa), więc start wynika z zapisanych dawek ostatniego bloku.' : 'Historia serii: brak danych dla tych ćwiczeń, więc start wynika z zapisanych dawek ostatniego bloku.'].filter(Boolean).join(' ');
}

// ---------- the comparison shown with the preview ----------
const doseText = d => { const values = d.sets ?? []; const reps = [...new Set(values.map(set => set.reps ?? (set.durationSeconds ? set.durationSeconds + ' s' : null)).filter(Boolean))], percent = values.find(set => Number.isFinite(set.percent1RM))?.percent1RM; return `${values.length}×${reps.join('/')}${percent ? ' ' + percent + '%' : ''}`; };
/** firstWeek: [{ templateId, exercises:[{ entryId, actionLibraryId, title, section, sets }] }] of the plan that would be saved. */
export function comparePlans({ plan, applied, answer, firstWeek, resolve }) {
  const all = [...plan.recent, ...plan.programs].flatMap(program => program.mainDoses), keyOf = id => titleKey(titleOf(rowOf(resolve, id))), oldKeys = new Set(plan.programs.flatMap(program => program.mainDoses.map(row => keyOf(row.actionLibraryId))));
  const swaps = new Map(applied.swaps.map(row => [row.templateId + '|' + row.entryId, row])), kept = new Map(), fresh = [], dose = [], sections = [];
  let mains = 0, added = 0, same = 0;
  for (const t of firstWeek) for (const e of t.exercises) {
    const slot = t.templateId + '|' + e.entryId, swap = swaps.get(slot);
    if (e.section === 'warmup' || e.section === 'stretching') { if (swap && swap.section !== 'main' && e.title === swap.to) sections.push(`${swap.from} → ${swap.to}`); continue; }
    mains++;
    const replaced = swap && titleKey(swap.to) === titleKey(e.title);
    if (replaced || !oldKeys.has(titleKey(e.title))) { added++; fresh.push(replaced ? `${t.templateId}: ${swap.from} → ${e.title} (${swap.reason}; ta sama partia, ${/zmiana: .*/.exec(swap.why)?.[0] ?? swap.why}${oldKeys.has(titleKey(e.title)) ? '; był we wcześniejszym bloku' : ''})` : `${t.templateId}: ${e.title} (${/\bwrist\b|forearm/i.test(e.title) ? 'domyślny dodatek: przedramiona' : 'dodane do planu'})`); continue; }
    const why = applied.stay[slot] ?? 'wybór trenera'; kept.set(why, [...new Set([...(kept.get(why) ?? []), e.title])]);
    const was = all.find(row => keyOf(row.actionLibraryId) === titleKey(e.title) && Number.isFinite(row.percent1RM)) ?? all.find(row => keyOf(row.actionLibraryId) === titleKey(e.title)); if (!was) continue;
    const before = `${was.sets}×${was.reps ?? (was.durationSec ? was.durationSec + ' s' : '?')}${Number.isFinite(was.percent1RM) ? ' ' + was.percent1RM + '%' : ''}`, now = doseText({ sets: e.sets.filter(set => set.dropSet !== true) });
    if (before === now) same++; else dose.push(`${e.title}: ${before} → ${now}`);
  }
  const cut = (list, max) => { const rows = [...new Set(list)]; return rows.length > max ? [...rows.slice(0, max), `i jeszcze ${rows.length - max}`] : rows; };
  return { previousPlan: clip(plan.tag ?? plan.name, 80), choice: OPTIONS.find(([value]) => value === answer.change)[1], userWords: clip(answer.userWords, 120), changed: `${added} z ${mains} ćwiczeń głównych jest nowych${sections.length ? `, w rozgrzewce i rozciąganiu ${sections.length}` : ''}.`,
    kept: [...kept].map(([why, names]) => `${cut(names, 8).join(', ')}: ${why}`), new: cut(fresh, 16), ...(sections.length ? { sections: cut(sections, 6) } : {}), firstWeekDose: dose.length ? cut(dose, 10) : ['ćwiczenia są nowe, więc nie ma dawki do porównania'], ...(same ? { sameDose: `${same} ćwiczeń zaczyna z tą samą dawką.` } : {}), basis: applied.basis, ...(applied.notes.length ? { notes: applied.notes } : {}),
    say: 'Pokaż to krótko przed tabelami: co zostało i dlaczego, co nowe (stare → nowe), jak zmieniła się dawka i na jakich danych.' };
}
