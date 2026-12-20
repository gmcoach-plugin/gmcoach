// Auto-repair guidance appended to repairable tool errors: GM Coach should lead the model to fix and retry, not stop the turn.
// Hints never approve, write, or waive science; they only name the next safe, read-only or corrective step.
const SCIENCE_RE = /GM_COACH_SCIENCE_COVERAGE_INCOMPLETE|decisionEvidence|Brak oceny naukowej|sourceAssessments|bramk[aię] nauk|ocen[aęy] nauk|powiązań decyzji/iu;
const DATE_RE = /startDate|data startu|wymaga.*dat/iu;
const ARG_RE = /unknown (key|field|propert)|nieznan[ey] (pole|klucz)|must (be|have|contain)|musi (być|mieć|zawierać)|required|wymagan[ey]|Invalid|nieprawidłow|niepoprawn/iu;
export const REPAIR_HEADER = 'NASTĘPNY KROK (wykonaj automatycznie w tej samej turze, nie kończ tury komunikatem o błędzie ani nie pytaj użytkownika o szczegóły techniczne): ';

export function autoRepairHint(toolName, messageText) {
  const name = String(toolName ?? '');
  const text = String(messageText ?? '');
  if (!text || text.includes(REPAIR_HEADER)) return '';
  if (SCIENCE_RE.test(text)) {
    return REPAIR_HEADER + '1) Wywołaj gm_coach_derive_evidence_bindings dla dokładnie tego planu/cyklu i podaj po jednej decyzji na zwróconą kategorię. '
      + '2) Kategorie nieużyte (not_used) albo niedotyczące planu (not_applicable, np. nutrition_context przy nieznanych kaloriach) oznacz bez źródeł: relationship=not_applicable, puste evidenceIds/supportingExcerpts/sourceAssessments i krótkie reasoning; nie wyszukuj dla nich źródeł. '
      + '3) Dla kategorii applied użyj gm_coach_prepare_evidence_pack (dobiera źródła pod decyzje) i wykonaj jedno wywołanie followUpSearch; oceń REVIEW tylko źródłami, które naprawdę uzasadniają daną decyzję (interwencja, wynik, populacja), a niepasujące źródło zastąp innym albo zmień decyzję/dawkę. '
      + '4) Jeśli dla elementu (np. rozciąganie po treningu, stretching_mobility) szersze wyszukiwanie nadal nie zwróci trafień, nie zatwierdzaj go bez źródeł: usuń ten opcjonalny element z planu (not_applicable z krótkim powodem), poinformuj użytkownika jednym zdaniem i ponów podgląd. Pytaj użytkownika tylko, gdy element jest jego jawnym wymogiem. '
      + '5) Ponów to samo wywołanie z uzupełnionymi danymi. Błąd nie zatwierdza zapisu ani nie znosi bramki naukowej.';
  }
  if (DATE_RE.test(text) && /cycle|cykl|program|preview|podgląd/iu.test(name + ' ' + text)) {
    return REPAIR_HEADER + 'wywołaj speediance_get_training_calendar, wyznacz pierwszy dzień planu po ostatnim zaplanowanym treningu, wylicz wszystkie daty przez gm_coach_expand_training_schedule, pokaż je jako propozycję do zatwierdzenia i ponów wywołanie. Datę startu ustalasz sam z kalendarza; pytaj tylko, gdy kalendarz jest pusty albo niejednoznaczny.';
  }
  if (/calculate_(compact_)?sketch_time/u.test(name) && ARG_RE.test(text)) {
    return REPAIR_HEADER + 'popraw argumenty kalkulatora czasu według komunikatu i schematu narzędzia (unikalne ASCII label, jawne reps/seconds, strony, przerwy) i ponów obliczenie; czas sesji zawsze podawaj z kalkulatora, nie z ręcznego szacunku.';
  }
  if (/find_exercise_candidates/u.test(name) && ARG_RE.test(text)) {
    return REPAIR_HEADER + 'popraw żądanie według komunikatu (requests z section main/warmup/stretching, pełne pola schematu) i ponów jedno wywołanie zbiorcze zamiast pojedynczych prób.';
  }
  return '';
}

export function emptySearchNextActions(queries) {
  const empty = (queries ?? []).filter(query => Array.isArray(query?.sourceIds) && query.sourceIds.length === 0);
  if (!empty.length) return undefined;
  return empty.map(({ category }) => {
    const optional = /stretch/u.test(category);
    const action = category === 'nutrition_context'
      ? 'Nie szukaj źródeł: gdy kalorie, bilans lub trend masy są nieznane, oznacz nutrition_context jako not_applicable (bez źródeł, z krótkim reasoning).'
      : optional
        ? 'Ponów raz z category=stretching_mobility i krótszym kontekstem (jedno słowo). Jeśli nadal brak trafień, usuń rozciąganie po treningu z planu (not_applicable z krótkim powodem), poinformuj użytkownika i kontynuuj; nie zatwierdzaj go bez źródeł.'
        : 'Ponów raz z krótszym, szerszym kontekstem (jedno słowo) lub sąsiednią kategorią; jeśli nadal brak, zmień decyzję/dawkę na wspieraną źródłami. Nie zatwierdzaj decyzji bez źródła.';
    return { category, nextAction: action };
  });
}
