// 739 (user rule: "the plugin pushes the plan through the science gate itself instead of returning errors"): when build_cycle
// still lacks science, the server drafts sharedEvidence + sharedDecisionEvidence itself.
//  1. Curated first choice (science-curated.mjs): reviewed PMIDs with a verbatim CONCLUSION fragment per category. Their
//     abstracts are fetched by ID in one request; an entry whose fragment is no longer in the abstract is dropped.
//  2. Search only for the rest (category + generic term, never personal/health/plan data). A searched source counts only if it
//     is not clinical/pediatric/animal, names the category in the title or in a result/conclusion sentence, and the fragment is
//     taken from that sentence ("in order to" is not a topic). Better noSource than a weak source.
// Budget of the gate: ≤12 sources, ≤25 unique cited words per source, a separate fragment per category.
// Honesty: assessments are cautious (indirect/guideline, qualifies, partial) and marked as a server draft; the model confirms or
// corrects in one call; the preview tells the user the science review is preliminary. Total time limit 40 s, partial results kept.
import { CURATED_SOURCES } from './science-curated.mjs';

export const AUTODRAFT_TIMEOUT_MS = 40_000;
const SOURCE_WORD_BUDGET = 25;
const MAX_SOURCES = 12;
export const DRAFT_MARK = 'Projekt serwera';

export const CATEGORY_QUERY = Object.freeze({
  weekly_volume: 'resistance training volume hypertrophy', frequency: 'resistance training frequency', intensity_load: 'resistance training load intensity',
  rest_intervals: 'rest interval between sets', exercise_order: 'exercise order resistance training', warmup: 'warm-up resistance exercise performance',
  progression_rotation: 'exercise variation resistance training', recovery_deload: 'deload tapering resistance training', supersets: 'superset paired sets',
  resistance_modes: 'eccentric resistance training', intensity_techniques: 'drop set resistance training', stretching_mobility: 'stretching flexibility range of motion',
  timed_exercise: 'isometric exercise duration', post_workout_stretching: 'post-exercise stretching recovery', exercise_selection: 'exercise selection hypertrophy',
  exercise_dose: 'sets repetitions hypertrophy', set_work_dose: 'repetitions per set hypertrophy', set_rest_interval: 'rest interval between sets',
  set_effort_rir: 'repetitions in reserve proximity to failure', set_load: 'training load percentage one repetition maximum', set_resistance_mode: 'eccentric resistance training',
  warmup_element: 'warm-up resistance exercise performance', post_workout_stretching_item: 'stretching flexibility range of motion',
  nutrition_context: 'protein energy intake resistance training', recovery_context: 'sleep recovery resistance training',
});
export const CATEGORY_KEYWORDS = Object.freeze({
  weekly_volume: /\b(training volume|weekly sets|sets per week)\b/i, frequency: /\b(training frequency|frequenc(y|ies) of training|times per week)\b/i,
  intensity_load: /\b(load|intensity|1RM|repetition maximum)\b/i, rest_intervals: /\b(rest (interval|period)s?|inter-?set rest)\b/i, set_rest_interval: /\b(rest (interval|period)s?|inter-?set rest)\b/i,
  exercise_order: /\b(exercise order|order of exercises|sequence of exercises)\b/i, warmup: /\bwarm[- ]?up/i, warmup_element: /\bwarm[- ]?up/i,
  progression_rotation: /\b(exercise variation|varied exercises?|variation in exercises)\b/i, recovery_deload: /\b(deload|taper(ing)?)\b/i, supersets: /\b(superset|paired sets?)\b/i,
  resistance_modes: /\beccentric/i, set_resistance_mode: /\beccentric/i, intensity_techniques: /\bdrop[- ]?sets?\b/i,
  stretching_mobility: /\bstretch(ing)?\b/i, post_workout_stretching: /\bstretch(ing)?\b/i, post_workout_stretching_item: /\bstretch(ing)?\b/i, timed_exercise: /\bisometric/i,
  exercise_selection: /\b(exercise selection|selection of exercises|multi-?joint|single-?joint)\b/i, exercise_dose: /\b(number of sets|multiple sets?|sets and repetitions)\b/i,
  set_work_dose: /\b(repetition range|repetitions per set|rep(etition)? range)\b/i, set_effort_rir: /\b(failure|repetitions in reserve|proximity)\b/i,
  set_load: /\b(load|1RM|repetition maximum)\b/i, nutrition_context: /\b(protein|energy intake|caloric)\b/i, recovery_context: /\b(sleep|recovery)\b/i,
});
// Searched sources from these populations are not used (the curated list is reviewed by hand).
export const EXCLUDED_POPULATION = /\b(patients?|cancer|tumou?r|surgery|surgical|rehabilitation|disease|disorder|stroke|diabet\w*|obes\w*|hypertensi\w*|children|child|adolescents?|pediatric|paediatric|rats?|mice|mouse|murine|animal|elderly|older adults|sarcopeni\w*|frail\w*|pregnan\w*)\b/i;
const RESULT_SENTENCE = /\b(results?|showed|found|indicate[sd]?|suggest(s|ed)?|conclu\w*|demonstrat\w*|revealed|led to|resulted in|produced|improved|increased|greater|similar)\b/i;

const words = text => String(text ?? '').match(/\S+/gu) ?? [];
const norm = text => String(text ?? '').normalize('NFKC').replace(/[\u2010-\u2015\u2212]/gu, '-').replace(/\s+/gu, ' ').trim();

/** Fragment from a result/conclusion sentence that contains the category keyword; never from "in order to". */
export function pickResultFragment(abstract, keyword, avoid = new Set()) {
  if (typeof abstract !== 'string' || !(keyword instanceof RegExp)) return null;
  const sentences = abstract.split(/(?<=[.!?])\s+/u);
  for (const raw of sentences) {
    const sentence = raw.replace(/^[A-Z][A-Z /]+:\s*/u, '').trim();
    if (!keyword.test(sentence) || !RESULT_SENTENCE.test(sentence) || /\bin order to\b/i.test(sentence)) continue;
    const tokens = words(sentence);
    const hit = tokens.findIndex((_, i) => keyword.test(tokens.slice(i, i + 3).join(' ')));
    if (hit < 0) continue;
    const start = Math.max(0, Math.min(hit - 3, tokens.length - 10));
    const fragment = tokens.slice(start, start + 10).join(' ');
    if (words(fragment).length < 6 || !keyword.test(fragment) || /\bin order to\b/i.test(fragment) || avoid.has(fragment)) continue;
    return fragment;
  }
  return null;
}

function assessment(id, category, relationship) {
  return { evidenceId: id, direction: 'qualifies', interventionMatch: 'partial', outcomeMatch: 'partial', populationMatch: 'partial',
    limitations: DRAFT_MARK + ': badanie nie testowało tego planu ani urządzenia; populacja dopasowana częściowo.',
    rationale: (relationship === 'guideline' ? 'Stanowisko/wytyczna' : 'Wniosek badania') + ' dotyczy kategorii ' + category + '; zastosowanie do planu pośrednie.' };
}

/**
 * Pure: wanted categories + batches → draft.
 * batches: [{ batchId, curated?: true, sources: [{pmid,title,year,url,abstract,matchedCategories}] }]
 */
export function draftScienceFromBatches(categories, batches, { curated = CURATED_SOURCES } = {}) {
  const wanted = [...new Set((Array.isArray(categories) ? categories : []).filter(c => typeof c === 'string'))];
  const pool = new Map(); // pmid → {source, batchIds:Set, cats:Set, curated:bool}
  for (const batch of Array.isArray(batches) ? batches : []) for (const source of batch?.sources ?? []) {
    if (typeof source?.abstract !== 'string' || !source.abstract.trim() || !/^\d{1,12}$/.test(String(source.pmid ?? ''))) continue;
    const row = pool.get(source.pmid) ?? { source, batchIds: new Set(), cats: new Set(), curated: false };
    row.batchIds.add(batch.batchId); if (batch.curated) row.curated = true;
    for (const category of source.matchedCategories ?? []) row.cats.add(category);
    pool.set(source.pmid, row);
  }
  // candidate (pmid, category, fragment) rows: curated entries verified in the fetched abstract, then filtered search results
  const candidates = [];
  for (const entry of curated) {
    const row = pool.get(entry.pmid);
    if (!row || !wanted.includes(entry.category) || !row.cats.has(entry.category)) continue;
    if (!norm(row.source.abstract).includes(norm(entry.excerpt))) continue; // the abstract changed: entry dropped
    candidates.push({ pmid: entry.pmid, category: entry.category, excerpt: entry.excerpt, relationship: entry.relationship ?? 'indirect', curated: true });
  }
  for (const row of pool.values()) {
    if (row.curated) continue;
    if (EXCLUDED_POPULATION.test(row.source.title ?? '') || EXCLUDED_POPULATION.test(row.source.abstract)) continue;
    for (const category of row.cats) {
      const keyword = CATEGORY_KEYWORDS[category];
      if (!keyword || !wanted.includes(category)) continue;
      const fragment = pickResultFragment(row.source.abstract, keyword);
      if (fragment) candidates.push({ pmid: row.source.pmid, category, excerpt: fragment, relationship: 'indirect', curated: false });
    }
  }
  // packing under the gate limits (≤12 sources, ≤25 cited words per source, one fragment per category):
  // assign(set) covers categories scarcest-first; greedy start, then source swaps while coverage grows (curated preferred).
  const allPmids = [...new Set(candidates.map(row => row.pmid))];
  // exact best assignment for a source set (branch and bound, node cap): most categories covered, curated first
  const assign = set => {
    const cats = [...new Set(candidates.filter(row => set.has(row.pmid)).map(row => row.category))];
    const options = new Map(cats.map(category => [category, candidates.filter(row => row.category === category && set.has(row.pmid)).sort((a, b) => Number(b.curated) - Number(a.curated) || words(a.excerpt).length - words(b.excerpt).length)]));
    cats.sort((a, b) => options.get(a).length - options.get(b).length);
    const budget = new Map([...set].map(pmid => [pmid, SOURCE_WORD_BUDGET]));
    let best = new Map(), current = new Map(), nodes = 0;
    const dfs = index => {
      if (++nodes > 2000000) return;
      if (current.size + (cats.length - index) <= best.size) return;
      if (index === cats.length) { best = new Map(current); return; }
      const category = cats[index];
      for (const row of options.get(category)) {
        const n = words(row.excerpt).length;
        if (n > budget.get(row.pmid) || [...current.values()].some(hit => hit.pmid === row.pmid && hit.row.excerpt === row.excerpt)) continue;
        budget.set(row.pmid, budget.get(row.pmid) - n); current.set(category, { pmid: row.pmid, row });
        dfs(index + 1);
        current.delete(category); budget.set(row.pmid, budget.get(row.pmid) + n);
      }
      dfs(index + 1);
    };
    dfs(0);
    return best;
  };
  const score = set => { const out = assign(set); return out.size * 100 - set.size + [...out.values()].filter(hit => hit.row.curated).length * 0.01; };
  // seed: sources that are the only option for some category (scarcest first), then greedy and swaps
  let set = new Set();
  for (const category of [...new Set(candidates.map(row => row.category))]) { const pmids = [...new Set(candidates.filter(row => row.category === category).map(row => row.pmid))]; if (pmids.length === 1 && set.size < MAX_SOURCES) set.add(pmids[0]); }
  while (set.size < MAX_SOURCES) {
    let best = null;
    for (const pmid of allPmids) { if (set.has(pmid)) continue; const trial = new Set([...set, pmid]); const s = score(trial); if (!best || s > best.s) best = { pmid, s }; }
    if (!best || best.s <= score(set)) break;
    set.add(best.pmid);
  }
  for (let round = 0, improved = true; improved && round < 20; round++) {
    improved = false;
    const base = score(set);
    outer: for (const out of [...set]) for (const inn of allPmids) {
      if (set.has(inn)) continue;
      const trial = new Set([...set].filter(pmid => pmid !== out)); trial.add(inn);
      if (score(trial) > base) { set = trial; improved = true; break outer; }
    }
  }
  // 2-for-2 swaps while categories are still uncovered (bounded number of trials)
  for (let trials = 0, improved = true; improved && assign(set).size < new Set(candidates.map(row => row.category)).size && trials < 3000;) {
    improved = false; const base = score(set); const inSet = [...set], outside = allPmids.filter(pmid => !set.has(pmid));
    search: for (let a = 0; a < inSet.length; a++) for (let b = a + 1; b < inSet.length; b++) for (let c = 0; c < outside.length; c++) for (let d = c; d < outside.length; d++) {
      if (++trials > 3000) break search;
      const trial = new Set(inSet.filter((_, i) => i !== a && i !== b)); trial.add(outside[c]); trial.add(outside[d]);
      if (score(trial) > base) { set = trial; improved = true; break search; }
    }
  }
  const covered = assign(set), chosen = new Map();
  for (const pmid of set) { const rows = [...covered.values()].filter(hit => hit.pmid === pmid).map(hit => hit.row); if (rows.length) chosen.set(pmid, { id: 'e' + (chosen.size + 1), rows }); }
  const decisions = [], noSource = [];
  for (const category of wanted) {
    const hit = covered.get(category);
    if (!hit) { noSource.push({ category, note: 'Brak sprawdzonego ani trafnego źródła w wynikach; nie wstawiono przypadkowego badania.' }); continue; }
    const id = chosen.get(hit.pmid).id;
    decisions.push({ category, relationship: hit.row.relationship, evidenceIds: [id], supportingExcerpts: [{ evidenceId: id, excerpt: hit.row.excerpt }],
      sourceAssessments: [assessment(id, category, hit.row.relationship)],
      reasoning: DRAFT_MARK + (hit.row.curated ? ' (źródło ze sprawdzonej listy)' : ' (źródło z wyszukiwania)') + ': decyzja oparta pośrednio na wniosku abstraktu; potwierdź albo popraw.' });
  }
  const sharedEvidence = [...chosen.entries()].map(([pmid, { id, rows }]) => {
    const { source, batchIds } = pool.get(pmid);
    const cats = rows.map(row => row.category).sort();
    const finding = (source.abstract.split(/(?<=[.!?])\s+/u).find(part => rows.some(row => norm(part).includes(norm(row.excerpt)))) ?? rows[0].excerpt).slice(0, 1000);
    return { id, researchSourceId: 'pubmed:' + pmid, researchBatchIds: [...batchIds].slice(0, 8), title: source.title, publicationDate: String(source.year ?? source.publicationDate ?? ''), url: source.url,
      coveredCategories: cats, supports: ('Kategorie: ' + cats.join(', ') + ' (' + DRAFT_MARK.toLowerCase() + ', do potwierdzenia).').slice(0, 240), finding,
      population: 'Według abstraktu (zob. finding); dopasowanie do użytkownika ocenione jako częściowe.', limitations: DRAFT_MARK + ': interwencja i populacja nie odpowiadają dokładnie temu planowi; zastosowanie pośrednie.' };
  });
  return { sharedEvidence, sharedDecisionEvidence: decisions, noSource, draft: true };
}

/** Curated fetch by ID, then search for the rest; total time limit; partial results kept; never throws. */
/** 740: entries written for another goal are left out (hypertrophy plan ≠ maximal-strength fragment); entries without a goal fit all. */
export function curatedForGoal(goal, curated = CURATED_SOURCES) {
  const wanted = goal === 'hypertrophy' ? 'hypertrophy' : 'strength';
  return curated.filter(entry => !entry.goal || entry.goal === wanted);
}
export async function autoDraftScience(categories, { search, fetchByIds, timeoutMs = AUTODRAFT_TIMEOUT_MS, curated: allCurated = CURATED_SOURCES, goal = null } = {}) {
  const curated = curatedForGoal(goal, allCurated);
  const wanted = [...new Set(categories)].filter(category => CATEGORY_QUERY[category] || curated.some(entry => entry.category === category));
  if ((typeof search !== 'function' && typeof fetchByIds !== 'function') || !wanted.length) return { status: 'skipped', reason: 'no_research_or_categories' };
  const started = Date.now();
  const left = () => timeoutMs - (Date.now() - started);
  const batches = [];
  let partial = null;
  const bounded = promise => { let timer; return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'AUTODRAFT_TIMEOUT' })), Math.max(1, left())); })]).finally(() => clearTimeout(timer)); };
  try {
    const entries = curated.filter(entry => wanted.includes(entry.category)).map(({ category, pmid }) => ({ category, pmid }));
    if (entries.length && typeof fetchByIds === 'function') batches.push({ ...(await bounded(fetchByIds({ entries }))), curated: true });
  } catch (error) { partial = error?.code === 'AUTODRAFT_TIMEOUT' ? 'timeout' : 'curated_unavailable'; }
  let draft = draftScienceFromBatches(wanted, batches, { curated });
  const rest = draft.noSource.map(row => row.category).filter(category => CATEGORY_QUERY[category]);
  if (rest.length && typeof search === 'function' && left() > 0 && draft.sharedEvidence.length < MAX_SOURCES) {
    for (let i = 0; i < rest.length && left() > 0; i += 16) {
      try { batches.push(await bounded(search({ queries: rest.slice(i, i + 16).map(category => ({ category, query: CATEGORY_QUERY[category] })), maxResultsPerQuery: 3, broadenEmpty: true }))); }
      catch (error) { partial = error?.code === 'AUTODRAFT_TIMEOUT' ? 'timeout' : 'search_unavailable'; break; }
    }
    draft = draftScienceFromBatches(wanted, batches, { curated });
  }
  if (!draft.sharedDecisionEvidence.length) return { status: partial === 'timeout' ? 'timeout' : partial ? 'unavailable' : 'drafted', reason: partial, ...draft };
  return { status: 'drafted', ...(partial ? { partial } : {}), elapsedMs: Date.now() - started, ...draft };
}
