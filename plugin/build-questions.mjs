// 745: what gm_coach_build_cycle asks BEFORE the science stage. A goal without one training priority and an exercise that meets the
// user's pain or restriction used to come out only at the preview (after all sources were assessed) or not at all (a loop with
// an empty "missing"). One question at a time, options with a ready call, and no answer is ever given for the user.
import { inferSmartRmPresetName, resolveGoalBoundSmartRmPresetName } from './goal-preset-routing.mjs';
import { splitMovementConfirmations, withMovementAnswers, combinedLimitations, readLimitations, matchesMovementRule, symptomStopText, textKey, statesNoLimitation } from './injury-safety.mjs';
import { limitationContext, movementState, painExclusions, rowOf, textDigestOf as digestOf } from './pain-plan.mjs';
import { painLevel, PAIN_MOVES } from './pain-levels.mjs';
import { symptomsOf } from './warning-symptoms.mjs';
import { withHealthReading } from './health-reading.mjs';

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const TOOL = 'gm_coach_build_cycle';

// ---------- goal ----------
const GOALS = [['Gain Muscle', 'Hipertrofia', 'Budowa mięśni'], ['Strength', 'Siła', 'Siła'], ['Stamina', 'Wytrzymałość siłowa', 'Wytrzymałość siłowa'], [null, 'Redukcja tkanki tłuszczowej', 'Redukcja: utrzymać siłę i mięśnie']];
/** null = the goal is clear enough for this plan; otherwise one question (field "goal"). */
export function goalQuestion({ goal, args, undo = [] }) {
  const stated = typeof goal === 'string' && goal.trim() ? goal.trim() : null;
  if (stated) {
    if (inferSmartRmPresetName(stated)) return null;
    const smart = (args?.sessionTemplates ?? []).flatMap(t => t.plan?.exercises ?? []).filter(e => e.loadType === 'smart-rm');
    if (!smart.some(e => { try { return !resolveGoalBoundSmartRmPresetName(e.trainingGoal ?? stated, e.smartRmPresetName); } catch { return true; } })) return null;
  }
  const text = stated ? `Cel „${stated.slice(0, 120)}” nie mówi, co ma decydować o ciężarze i powtórzeniach. Co jest najważniejsze w tym planie?` : 'Jaki jest główny cel tego planu?';
  return { status: 'needs_answer', missing: ['goal'], question: { field: 'goal', text, options: GOALS.map(([, value, label]) => ({ value, label })) },
    answerCall: { tool: TOOL, arguments: { goal: '<value wybranej opcji>', ...(undo.length ? { acceptSuggestions: undo } : {}) } },
    nextAction: 'Zadaj to jedno pytanie klikanymi opcjami i wyślij answerCall z odpowiedzią użytkownika. Nie wybieraj celu za niego; badań jeszcze nie szukaj.' };
}

// ---------- pain and movement restrictions ----------
/** Saved and given limitations together; the answer which of two contradicting texts is current counts only for exactly these texts. */
function limitationsOf(input, profileData) {
  const said = input?.intakeAnswers?.injuryLimitations, stored = profileData?.injuryLimitations, saved = typeof stored === 'string' ? stored.trim() : '', spoken = typeof said === 'string' ? said.trim() : '';
  // the reading joins what is stored; a saved text it explains is read together with it
  const given = isObj(input?.healthReading) ? withHealthReading(spoken || (statesNoLimitation(saved) ? '' : saved), input.healthReading) || said : said, both = combinedLimitations(given, stored), source = input?.movementReview?.source;
  if (!both.conflict) return { ...both, sourceDigest: null };
  const sourceDigest = digestOf(both.conflict.stored + '\n' + both.conflict.given);
  if (!isObj(source) || source.userConfirmed !== true || source.digest !== sourceDigest) return { ...both, sourceDigest };
  if (source.current === 'profile') return { text: stored.trim(), conflict: null, sourceDigest };
  if (source.current === 'answer') return { text: withMovementAnswers(given, { outdated: [...splitMovementConfirmations(given).answers.outdated, both.conflict.key] }) ?? both.text, conflict: null, sourceDigest };
  return { ...both, sourceDigest };
}
export const symptomDigest = (input, profileData) => { const text = limitationsOf(input, profileData).text, read = text ? readLimitations(text) : null, digest = read?.text ? digestOf(read.text) : null; return read?.symptom || (digest && input?.movementReview?.warningSymptoms === true && input.movementReview.textDigest === digest) ? digest : null; };
export const injuryTextOf = (input, profileData) => limitationsOf(input, profileData).text;
/** The answers "no pain" and "need not avoid / lighter only" count only with userConfirmed:true and only for the description they were given for. */
export function confirmedInjuryText(input, profileData) {
  const text = injuryTextOf(input, profileData), review = input?.movementReview;
  if (!text) return text;
  const { answers, text: stated } = splitMovementConfirmations(text), given = answersOf(review, digestOf(stated), stated);
  return withMovementAnswers(text, Object.fromEntries(Object.entries(given).map(([key, list]) => [key, [...answers[key], ...list]]))) ?? text;
}
const namesIn = list => (Array.isArray(list) ? list : []).filter(name => typeof name === 'string' && name.trim());
/** What the user answered so far about this very description. */
function answersOf(review, textDigest, stated = '') {
  const same = isObj(review) && review.textDigest === textDigest, sure = same && review.userConfirmed === true, avoid = same && isObj(review.avoid) && review.avoid.userConfirmed === true ? review.avoid : {}, key = textKey(stated), flag = name => sure && review[name] === true ? [key] : [];
  const lifted = sure ? namesIn(review.lifted) : [], rules = lifted.length ? readLimitations(stated).forbidden.filter(({ rule }) => lifted.some(name => matchesMovementRule(name, rule))).map(({ rule }) => rule.id) : [];
  return { noSymptoms: flag('noSymptoms'), painFree: sure ? namesIn(review.exercises) : [], allowed: namesIn(avoid.allowed), lighter: namesIn(avoid.lighter), avoid: namesIn(avoid.avoid), moves: sure ? namesIn(review.painMoves) : [], lifted: [...lifted, ...rules], cleared: flag('symptomsCleared'), override: same && review.symptomOverride === true ? [key] : [], recovered: flag('recovered'), skip: sure ? namesIn(review.skipMuscles) : [] };
}
/** Rotation, defaults and proposals never bring in what irritates the sore area or is forbidden. */
export const movementExclusions = painExclusions;
export const movementAllowed = (text, title) => !text || movementState(limitationContext(text), title).level < 2;
export function resolverWithoutRestricted(resolve, text) {
  if (typeof resolve !== 'function' || !text || !Array.isArray(resolve.recoveryRows)) return resolve;
  const context = limitationContext(text), recoveryRows = resolve.recoveryRows.filter(row => movementState(context, row.groupTitle ?? row.title, { section: /stretch/i.test(row.title) ? 'stretching' : 'warmup' }).level < 2);
  return Object.assign(ref => resolve(ref), resolve, { recoveryRows });
}

const SYMPTOM_LABEL = 'ból w klatce, omdlenie, kołatanie serca, duszność, nagłe osłabienie lub utrata czucia ręki albo nogi';
/** Never a dead end: why, what now, and three ways on. */
export function symptomStop(symptom, textDigest, { language = 'pl' } = {}) {
  return { status: 'stop', reason: 'red_flags', guardCode: 'warning_symptom', message: symptomStopText(symptom, language), question: { field: 'movementReview', text: 'Jak jest teraz?', options: [
    { value: 'now', label: 'Trwa teraz albo się nasila: dzwonię do lekarza lub pod 112, plan później' },
    { value: 'cleared', label: 'Objaw jest zbadany albo minął, a lekarz pozwolił na trening', call: { tool: TOOL, arguments: { movementReview: { textDigest, symptomsCleared: true, userConfirmed: true } } } },
    { value: 'override', label: 'Chcę plan mimo to (na własne ryzyko)', call: { tool: TOOL, arguments: { userOverride: { authorized: true, codes: ['warning_symptom'], reason: '<dosłowne słowa użytkownika>' } } } }] },
    nextAction: 'Powiedz krótko, dlaczego teraz nie układasz obciążenia, i pokaż opcje. „cleared” i „override” wysyłaj tylko po słowach użytkownika; przy „override” powiedz jednym zdaniem o ryzyku: trening mimo niezbadanego objawu może skończyć się nagłym pogorszeniem zdrowia. Samo „bez bólu” nie wystarcza. Zaproponuj zapisanie objawu w profilu.' };
}
const nameOf = (resolve, ref) => { const row = rowOf(resolve, ref); return row?.groupTitle ?? row?.title ?? String(ref ?? ''); };

/** null = the plan can be made. At most one question about a description; pain and prohibitions then shape the plan (pain-plan.mjs). */
export function movementQuestion({ input, templates, profileData, resolve }) {
  const { text, conflict, sourceDigest } = limitationsOf(input, profileData);
  if (!text) return null;
  const effective = confirmedInjuryText(input, profileData), context = limitationContext(effective), { read } = context, textDigest = digestOf(read.text), review = isObj(input.movementReview) && input.movementReview.textDigest === textDigest ? input.movementReview : {};
  if (read.symptom && !read.symptom.watch) return symptomStop(read.symptom, textDigest);
  if (conflict) {
    const answer = current => ({ tool: TOOL, arguments: { movementReview: { source: { digest: sourceDigest, current, userConfirmed: true } } } });
    return { status: 'needs_answer', missing: ['movementReview'],
      question: { field: 'movementReview.source', text: `W profilu jest zapisane: „${conflict.stored.slice(0, 200)}”, a teraz podano: „${conflict.given.slice(0, 120)}”. Co jest aktualne?`, options: [
        { value: 'profile', label: 'Zapis z profilu nadal obowiązuje', call: answer('profile') }, { value: 'answer', label: 'Zapis z profilu jest już nieaktualny', call: answer('answer') }] },
      nextAction: 'Zadaj to jedno pytanie i wyślij call wybranej opcji. Nie wybieraj za użytkownika. Gdy zapis jest nieaktualny, zaproponuj też poprawienie profilu. Badań jeszcze nie szukaj.' };
  }
  const answered = review.userConfirmed === true || review.avoid?.userConfirmed === true, passed = read.answers.cleared.has(read.key) || read.answers.override.has(read.key);
  // "one of these symptoms" stays for this description until it is examined or the user orders otherwise
  if (review.warningSymptoms === true && !passed) return symptomStop({ clause: read.text }, textDigest);
  const quoted = '„' + read.text.slice(0, 200) + (read.text.length > 200 ? '…' : '') + '”', source = isObj(input.movementReview?.source) ? { source: input.movementReview.source } : {};
  if (text !== effective || !answered) { if (isObj(input.movementReview) && answered && effective === text && Object.values(answersOf(review, textDigest, read.text)).some(list => list.length) && withMovementAnswers(text, answersOf(review, textDigest, read.text)) === null) return { status: 'needs_fixes', missing: ['injuryLimitations'], issueCount: 1, issues: [{ code: 'injury_text_too_long', hint: 'Skróć opis ograniczeń w profilu (najlepiej do 600 znaków), aby zmieściły się odpowiedzi.' }], nextAction: 'Zaproponuj użytkownikowi krótszy opis ograniczeń i zapisz go za jego zgodą.' }; }
  const call = fields => ({ tool: TOOL, arguments: { movementReview: { textDigest, ...source, userConfirmed: true, ...fields } } });
  const symptoms = { value: 'warning_symptoms', label: 'Mam teraz któryś z tych objawów: ' + SYMPTOM_LABEL, call: call({ warningSymptoms: true }) };
  const how = 'Zadaj to jedno pytanie klikanymi opcjami i wyślij call wybranej. Potem ułóż plan bez kolejnych pytań o ból: serwer sam zamieni ruchy na tę samą partię. „Nie wiem” też wystarcza. Nie odpowiadaj za użytkownika. Badań jeszcze nie szukaj.';
  if (read.symptom) return { status: 'needs_answer', missing: ['movementReview'], question: { field: 'movementReview', text: `Zapisane: ${quoted}. Czy ten objaw jest nagły, nowy albo narasta?`, options: [
    { value: 'known', label: 'Nie, jest znany i stały albo był badany', call: call({ noSymptoms: true }) }, { value: 'warning_symptoms', label: 'Tak, jest nagły, nowy albo narasta', call: call({ warningSymptoms: true }) }, { value: 'unknown', label: 'Nie wiem: ułóż ostrożną wersję', call: call({ noSymptoms: true, painMoves: ['unknown'] }) }] }, nextAction: how };
  if (answered) return null;
  const names = [...new Set((templates ?? []).flatMap(t => (Array.isArray(t?.exercises) ? t.exercises : []).filter(row => isObj(row) && (row.section ?? 'main') === 'main').map(row => nameOf(resolve, row.exercise))))];
  const unclear = names.filter(name => !read.has(name, 'allowed') && !read.has(name, 'lighter') && !read.has(name, 'avoid') && !read.has(name, 'painFree') && read.unclear.some(({ rule }) => matchesMovementRule(name, rule))), open = read.open.length > 0 && !read.answers.allowed.size && !read.answers.avoid.size && !read.answers.lighter.size;
  if (unclear.length || open) {
    const list = unclear.length ? unclear : names, avoid = fields => ({ tool: TOOL, arguments: { movementReview: { textDigest, ...source, avoid: { ...fields, userConfirmed: true } } } });
    return { status: 'needs_answer', missing: ['movementReview'], question: { field: 'movementReview.avoid', text: unclear.length ? `Zapisane ograniczenie: ${quoted}. Czy masz unikać: ${list.join(', ')}?` : `Zapisane ograniczenie: ${quoted}. Nie rozpoznaję, którego ruchu dotyczy. Których ćwiczeń z planu unikasz?`, ...(unclear.length ? {} : { multiple: true }), options: [
      ...(unclear.length ? [{ value: 'avoid', label: 'Tak: zamień na inne ćwiczenia tej samej partii', call: avoid({ avoid: list }) }] : list.slice(0, 12).map(name => ({ value: name, label: name, call: avoid({ avoid: [name] }) }))),
      { value: 'allowed', label: unclear.length ? 'Nie, mogę to robić' : 'Żadnego, wszystkie mogę robić', call: avoid({ allowed: list }) }, { value: 'lighter', label: 'Tylko z lżejszym ciężarem', call: avoid({ lighter: list }) }, { value: 'unknown', label: 'Nie wiem: ułóż ostrożną wersję', call: avoid({ lighter: list }) }, ...(read.unread.length && !read.answers.noSymptoms.has(read.key) ? [symptoms] : [])] },
      nextAction: how + ' Odpowiedź dla części ćwiczeń: rozdziel nazwy między avoid.avoid, avoid.allowed i avoid.lighter.' };
  }
  const region = [...read.regions][0], levels = moves => names.map(name => read.has(name, 'painFree') ? 0 : painLevel({ title: name }, region, new Set(moves)) === 2 ? 1 : 0).join('');
  const matters = region && !read.forbidden.some(row => row.byPain) && !read.recovered && !read.answers.moves.size && Object.keys(PAIN_MOVES[region].moves).some(move => levels([move]) !== levels([])) && names.some(name => !read.has(name, 'painFree') && painLevel({ title: name }, region) > 0), puzzling = read.unread.length > 0 && !context.conditions.length && !symptomsOf(read.text).length && !read.answers.noSymptoms.has(read.key);
  if (matters) return { status: 'needs_answer', missing: ['movementReview'], question: { field: 'movementReview.painMoves', text: `Zapisane: ${quoted}. Przy jakim ruchu boli (${PAIN_MOVES[region].label})?`, options: [
    ...Object.entries(PAIN_MOVES[region].moves).map(([value, [label]]) => ({ value, label: label[0].toUpperCase() + label.slice(1), call: call({ painMoves: [value], ...(puzzling ? { noSymptoms: true } : {}) }) })),
    { value: 'unknown', label: 'Nie wiem: ułóż ostrożną wersję', call: call({ painMoves: ['unknown'], ...(puzzling ? { noSymptoms: true } : {}) }) }, { value: 'pain_free', label: 'Przy żadnym ćwiczeniu z tego planu nie boli', call: call({ exercises: names, ...(puzzling ? { noSymptoms: true } : {}) }) }, symptoms] }, nextAction: how + ' Kilka ruchów naraz: wpisz wszystkie do painMoves.' };
  if (puzzling) return { status: 'needs_answer', missing: ['movementReview'], question: { field: 'movementReview', text: `Zapisane: ${quoted}. Czy masz teraz któryś z objawów: ${SYMPTOM_LABEL}?`, options: [
    { value: 'no', label: 'Nie', call: call({ noSymptoms: true }) }, symptoms, { value: 'unknown', label: 'Nie wiem: ułóż ostrożną wersję', call: call({ noSymptoms: true, painMoves: ['unknown'] }) }] }, nextAction: how };
  return null;
}
