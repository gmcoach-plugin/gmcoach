import { buildPubMedCategoryQuery } from './training-research.mjs';
import { supersetBindingBlocks } from './superset-serialization.mjs';
import { countExcerptWords, deriveExpectedEvidenceBindings, deriveScienceResearchScope, validateEvidenceExcerptAnchors, EXCERPT_MAX_WORDS, EXCERPT_MIN_WORDS, SOURCE_MAX_UNIQUE_WORDS, TRAINING_EVIDENCE_CATEGORIES } from './training-evidence.mjs';

// Read-only accelerator for the ordinary single-session science stage. It only
// prepares candidate sources and literal excerpts; it never fills scientific
// judgements (match levels, direction, relationship) and never approves a plan.
export const REVIEW = 'REVIEW';
const MAX_SOURCES = 12;
const MAX_WORDS_PER_SOURCE = SOURCE_MAX_UNIQUE_WORDS;
const MAX_QUERIES_PER_SEARCH = 16;
const MAX_RESULTS_PER_QUERY = 5;
const MAX_EXCERPT_WORDS = Math.min(10, EXCERPT_MAX_WORDS);
const MIN_EXCERPT_WORDS = EXCERPT_MIN_WORDS;
const AEROBIC = new Set(['cardio_exercise_selection', 'cardio_intensity', 'cardio_work_rest']);
const NOT_APPLICABLE_WHEN_ABSENT = new Set(['timed_exercise', 'warmup', 'post_workout_stretching', 'nutrition_context', 'stretching_mobility']);

// 698: minimum topical match between a returned PubMed record and the decision category. A record that
// PubMed returned for a category query but whose title/abstract never mentions the category concept (or that
// studies another population/intervention) is NOT auto-bound; the category stays explicitly unresolved instead.
const RELEVANCE_TERMS = Object.freeze({
  weekly_volume: /training volume|weekly (?:sets|volume)|sets per week|number of sets|set volume|dose[- ]response|volume/iu,
  frequency: /frequenc|sessions? per week|times per week|weekly sessions|days per week/iu,
  intensity_load: /\bloads?\b|repetition maximum|\b1 ?RM\b|%\s*1RM|relative intensity|intensity/iu,
  set_load: /\bloads?\b|repetition maximum|\b1 ?RM\b|%\s*1RM|relative intensity|intensity/iu,
  rest_intervals: /rest (?:interval|period|duration)|inter-?set rest|between-?sets? rest|rest between/iu,
  set_rest_interval: /rest (?:interval|period|duration)|inter-?set rest|between-?sets? rest|rest between/iu,
  exercise_order: /exercise order|order of exercises|exercise sequenc|sequenc|\border\b/iu,
  warmup: /warm[- ]?up/iu,
  warmup_element: /warm[- ]?up/iu,
  progression_rotation: /progress|periodi[sz]|variation|rotation/iu,
  recovery_deload: /deload|taper|reduced (?:training|volume)|recovery week|detraining|training cessation|training break/iu,
  supersets: /superset|paired[- ]sets?|agonist[- ]antagonist|compound sets?/iu,
  resistance_modes: /eccentric|concentric|variable resistance|accommodat|elastic|\bbands?\b|\bchains?\b|flywheel|isokinetic|isotonic|traditional resistance/iu,
  set_resistance_mode: /eccentric|concentric|variable resistance|accommodat|elastic|\bbands?\b|\bchains?\b|flywheel|isokinetic|isotonic|traditional resistance/iu,
  intensity_techniques: /drop[- ]?sets?|rest[- ]pause|cluster|failure|myo[- ]?reps?|advanced (?:training|technique|prescription)/iu,
  stretching_mobility: /stretch|flexibility|range of motion|mobility/iu,
  timed_exercise: /isometric|time under tension|plank|static hold|\bhold|duration|seconds/iu,
  post_workout_stretching: /stretch|cool[- ]?down/iu,
  post_workout_stretching_item: /stretch|cool[- ]?down/iu,
  nutrition_context: /energy|calori|weight (?:loss|gain)|deficit|surplus|\bdiet|protein|nutrition/iu,
  recovery_context: /recover|fatigue|sleep|readiness|autoregulat|soreness|stress/iu,
  exercise_selection: /exercise (?:selection|variation|choice|type)|multi[- ]?joint|single[- ]?joint|compound|isolation|variations?|regional|muscle[- ]specific|electromyograph|\bEMG\b|activation/iu,
  exercise_dose: /\bsets?\b|repetition|volume/iu,
  set_work_dose: /\bsets?\b|repetition|volume/iu,
  set_effort_rir: /repetitions? in reserve|\bRIR\b|failure|proximity|effort|velocity loss/iu,
  cardio_exercise_selection: /aerobic|endurance|cycling|rowing|running|modalit/iu,
  cardio_intensity: /intensity|heart rate|VO2|perceived exertion|threshold/iu,
  cardio_work_rest: /interval|work[- ]?(?:to[- ])?rest|recovery|duration|continuous/iu
});
const POPULATION_MISMATCH = /\b(?:child|children|adolescen\w*|youths?|pediatric|paediatric|patients?|rats?|mice|murine|rodents?|cancer|stroke|parkinson\w*|multiple sclerosis|low back pain|diseases?)\b/iu;
const countMatches = (re, text) => (String(text ?? '').match(new RegExp(re.source, 'giu')) ?? []).length;
/** Deterministic topical match of one returned record to one category; never a scientific judgement. */
export function sourceCategoryRelevance(record, category, queryContext = '') {
  const title = String(record?.title ?? '');
  const abstract = String(record?.abstract ?? '');
  const context = String(queryContext ?? '').toLocaleLowerCase('en-US');
  const pop = POPULATION_MISMATCH.exec(title);
  if (pop && !context.includes(pop[0].toLocaleLowerCase('en-US').slice(0, 5))) return { ok: false, score: 0, reason: 'population_mismatch', term: pop[0] };
  if (category !== 'nutrition_context' && /supplement/iu.test(title) && !context.includes('supplement')) return { ok: false, score: 0, reason: 'intervention_mismatch', term: 'supplementation' };
  const terms = RELEVANCE_TERMS[category];
  if (!terms) return { ok: true, score: 1, titleHits: 0 };
  const titleHits = countMatches(terms, title);
  const score = titleHits * 3 + Math.min(5, countMatches(terms, abstract));
  if (score < 1) return { ok: false, score, reason: 'category_terms_absent' };
  return { ok: true, score, titleHits };
}
// Context words for the one bounded automatic re-search of categories without any relevant source.
const ALT_CONTEXT = Object.freeze({ stretching_mobility: 'stretching', post_workout_stretching: 'stretching', post_workout_stretching_item: 'stretching', warmup: 'performance', warmup_element: 'performance',
  recovery_deload: 'deload', recovery_context: 'recovery', timed_exercise: 'isometric', exercise_selection: 'hypertrophy', frequency: 'hypertrophy', weekly_volume: 'hypertrophy', set_effort_rir: 'failure',
  intensity_techniques: 'hypertrophy', supersets: 'hypertrophy', resistance_modes: 'eccentric', set_resistance_mode: 'eccentric', nutrition_context: 'diet' });
export function alternativeResearchContext(category, queryContext = '') {
  const alt = ALT_CONTEXT[category] ?? 'adults';
  return String(queryContext ?? '').toLocaleLowerCase('en-US').trim() === alt ? 'adults' : alt;
}

const phrases = (query) => new Set([...query.matchAll(/"([^"]+)"/g)].map(m => m[1].replace(/\*/g, '').toLocaleLowerCase('en-US')));
let keywordCache = null;
function categoryKeywords(category) {
  if (!keywordCache) {
    keywordCache = new Map();
    const sets = new Map();
    for (const c of TRAINING_EVIDENCE_CATEGORIES) { try { sets.set(c, phrases(buildPubMedCategoryQuery(c, 'zzqq'))); } catch { sets.set(c, new Set()); } }
    for (const aerobic of [true, false]) {
      const group = [...sets].filter(([c]) => AEROBIC.has(c) === aerobic).map(([, s]) => s);
      const common = new Set([...(group[0] ?? [])].filter(p => group.every(s => s.has(p))));
      for (const [c, s] of sets) if (AEROBIC.has(c) === aerobic) keywordCache.set(c, [...s].filter(p => !common.has(p) && p !== 'zzqq'));
    }
  }
  return keywordCache.get(category) ?? [];
}

export const PUBMED_CONTEXT_ALLOWED_TERMS = Object.freeze(new Set(['hypertrophy', 'strength', 'power', 'endurance', 'muscular', 'muscle', 'trained', 'untrained', 'resistance-trained', 'recreationally', 'active', 'healthy', 'novice', 'novices', 'beginner', 'beginners', 'intermediate', 'advanced', 'experienced', 'adult', 'adults', 'young', 'older', 'elderly', 'middle-aged', 'men', 'women', 'male', 'female', 'athletes', 'aerobic', 'cardiorespiratory', 'conditioning', 'fitness', 'performance', 'mobility', 'flexibility', 'stretching', 'isometric', 'eccentric', 'deload', 'recovery', 'fat', 'loss', 'body', 'composition', 'diet', 'supplement']));
/** 699: privacy filter for the only free text that reaches PubMed; generic research vocabulary only, never plan, health, dates or names. */
export function buildEvidencePackQueryContext(context) {
  const words = String(context ?? '').split(/\s+/u).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLocaleLowerCase('en-US'))
    .filter(w => PUBMED_CONTEXT_ALLOWED_TERMS.has(w));
  return [...new Set(words)].slice(0, 6).join(' ') || 'adults';
}
/** 699: the pack binds recovery only by status and contextDigest; declarations stay local and are never searched. */
export function evidencePackRecoveryBinding(recoveryContext) {
  if (!recoveryContext || typeof recoveryContext !== 'object') return null;
  return { status: recoveryContext.status, contextDigest: recoveryContext.contextDigest };
}

function sentencesOf(abstract) {
  return abstract.split(/\n+/u).flatMap(part => part.split(/(?<=[.!?])\s+(?=[A-Z0-9(])/u)).map(s => s.trim()).filter(Boolean);
}

function anchorOk(excerpt, abstract) {
  try {
    validateEvidenceExcerptAnchors([{ category: 'probe', target: 'plan', status: 'applied', supportingExcerpts: [{ evidenceId: 'e1', excerpt }] }], [{ id: 'e1', pubmed: { abstract } }]);
    return true;
  } catch { return false; }
}
const norm = (text) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('en-US');

/** Literal 5–maxWords word windows from abstract sentences, ranked by category keyword hits. */
export function excerptCandidates(abstract, category, maxWords = MAX_EXCERPT_WORDS) {
  if (typeof abstract !== 'string' || !abstract.trim() || maxWords < MIN_EXCERPT_WORDS) return [];
  const keywords = categoryKeywords(category);
  const out = [];
  const seen = new Set();
  sentencesOf(abstract).forEach((sentence, sentenceIndex) => {
    const tokens = sentence.match(/\S+/gu) ?? [];
    if (tokens.length < MIN_EXCERPT_WORDS) return;
    const length = Math.min(maxWords, tokens.length);
    for (let start = 0; start + length <= tokens.length; start += 1) {
      const window = tokens.slice(start, start + length);
      // Every token must be a real word: a model that drops a bare dash/label/bullet would otherwise cite <5 words.
      if (window.some(t => !/[\p{L}\p{N}]/u.test(t)) || /:$/u.test(window[0])) continue;
      const excerpt = window.join(' ');
      const wordCount = countExcerptWords(excerpt);
      if (wordCount < MIN_EXCERPT_WORDS || wordCount > EXCERPT_MAX_WORDS) continue;
      const key = norm(excerpt);
      if (seen.has(key)) continue;
      seen.add(key);
      const hits = keywords.filter(k => key.includes(k)).length;
      const topical = RELEVANCE_TERMS[category] ? countMatches(RELEVANCE_TERMS[category], excerpt) : 0;
      const label = /:$/u.test(tokens[start]) ? 1 : 0;
      out.push({ excerpt, words: wordCount, relevant: hits + topical > 0, score: (hits + topical) * 10 - label * 3 - (sentenceIndex === 0 ? 1 : 0) + (start === 0 ? 1 : 0) });
    }
  });
  return out.sort((a, b) => b.score - a.score).filter(c => anchorOk(c.excerpt, abstract));
}

function populationHint(abstract) {
  const sentence = sentencesOf(abstract ?? '').find(s => /\b(participants?|adults?|men|women|subjects|athletes|older|untrained|trained|young|volunteers|patients|individuals)\b/iu.test(s));
  if (!sentence) return null;
  return (sentence.match(/\S+/gu) ?? []).slice(0, 25).join(' ');
}

function decisionGroups(bindings, researchScope, nutritionContextKnown) {
  const groups = [];
  const seen = new Set();
  for (const binding of bindings) {
    const researchCategories = binding.researchCategories ?? [binding.category];
    const key = binding.category + '\u0000' + researchCategories.join(',');
    if (seen.has(key)) continue;
    // A second signature of the same category matters only for applied bindings (mixed cardio/resistance).
    if (groups.some(g => g.binding.category === binding.category) && (binding.requiredStatus ?? 'applied') !== 'applied') continue;
    seen.add(key);
    let status = binding.requiredStatus;
    let statusInferred = false;
    if (!status) {
      statusInferred = true;
      const inScope = researchCategories.some(c => researchScope.includes(c)) || (binding.category === 'nutrition_context' && nutritionContextKnown);
      status = inScope ? 'applied' : NOT_APPLICABLE_WHEN_ABSENT.has(binding.category) ? 'not_applicable' : 'not_used';
    }
    groups.push({ binding, researchCategories, status, statusInferred });
  }
  return groups;
}

export async function prepareEvidencePack(args, { trainingResearch, exercises } = {}) {
  if (!trainingResearch || typeof trainingResearch.search !== 'function') throw new TypeError('trainingResearch.search is required.');
  const planExercises = exercises ?? args.exercises;
  const supersetBlocks = supersetBindingBlocks(args.supersetBlocks, planExercises);
  const bindings = deriveExpectedEvidenceBindings(planExercises, args.warmup, args.postWorkoutStretching, supersetBlocks, evidencePackRecoveryBinding(args.recoveryContext));
  const researchScope = deriveScienceResearchScope({ exercises: planExercises, warmup: args.warmup, postWorkoutStretching: args.postWorkoutStretching, supersetBlocks,
    decisionEvidence: args.nutritionContextKnown ? [{ category: 'nutrition_context', status: 'applied' }] : [] });
  const groups = decisionGroups(bindings, researchScope, args.nutritionContextKnown === true);
  const applied = groups.filter(g => g.status === 'applied');
  const searchCategories = TRAINING_EVIDENCE_CATEGORIES.filter(c => applied.some(g => g.researchCategories.includes(c)));
  const queryContext = buildEvidencePackQueryContext(args.context);
  const queries = searchCategories.map(category => ({ category, query: queryContext }));
  const chunks = Array.from({ length: Math.ceil(queries.length / MAX_QUERIES_PER_SEARCH) }, (_, i) => queries.slice(i * MAX_QUERIES_PER_SEARCH, (i + 1) * MAX_QUERIES_PER_SEARCH));
  // 5 results per category raise the chance that one PubMed record is returned for
  // several categories, so the 12-source cap covers every applied category.
  const batches = await Promise.all(chunks.map(chunk => trainingResearch.search({ queries: chunk, maxResultsPerQuery: MAX_RESULTS_PER_QUERY, broadenEmpty: true })));

  const pool = new Map(); // sourceId -> { record, categoryBatches: Map(category -> Set(batchId)), relevance: Map(category -> score), order }
  const excludedBlockedSources = [];
  const rejectedSources = [];
  const absorb = (batch) => {
    const byId = new Map(batch.sources.map(s => [s.id, s]));
    for (const q of batch.queries) {
      for (const blocked of q.excludedBlockedSources ?? []) excludedBlockedSources.push({ ...blocked, category: q.category });
      for (const sourceId of q.sourceIds) {
        const record = byId.get(sourceId);
        if (!record || typeof record.abstract !== 'string' || !record.abstract.trim()) continue;
        const relevance = sourceCategoryRelevance(record, q.category, queryContext);
        if (!relevance.ok) {
          if (!rejectedSources.some(r => r.sourceId === sourceId && r.category === q.category)) rejectedSources.push({ sourceId, category: q.category, title: String(record.title ?? '').slice(0, 200), reason: relevance.reason, ...(relevance.term ? { term: relevance.term } : {}) });
          continue;
        }
        if (!pool.has(sourceId)) pool.set(sourceId, { record, categoryBatches: new Map(), relevance: new Map(), order: pool.size });
        const entry = pool.get(sourceId);
        if (!entry.categoryBatches.has(q.category)) entry.categoryBatches.set(q.category, new Set());
        entry.categoryBatches.get(q.category).add(batch.batchId);
        entry.relevance.set(q.category, Math.max(entry.relevance.get(q.category) ?? 0, relevance.score + (relevance.titleHits ? 100 : 0)));
      }
    }
  };
  batches.forEach(absorb);

  const usedWords = (s) => [...s.used.values()].reduce((a, b) => a + b, 0);
  const neededCategories = new Set(searchCategories);
  // Set cover: prefer sources confirmed for many applied categories, so the 12-source cap is not exhausted early.
  const coverage = (e) => [...e.categoryBatches.keys()].filter(c => neededCategories.has(c)).length;
  const candidateCount = (rc) => [...pool.values()].filter(e => e.categoryBatches.has(rc)).length;
  const rarity = (g) => Math.min(...g.researchCategories.map(candidateCount));
  // Deterministic selection; several orders are tried and the one with the fewest uncovered categories wins.
  const runSelection = (order, useCoverage, excerptWords) => {
    const selected = new Map(); // sourceId -> { id, used: Map(normalizedExcerpt -> words), categories, batches }
    const needs = [];
    const drafts = new Map();
    for (const index of order) {
      const group = groups[index];
      const { binding } = group;
      const base = { category: binding.category, target: binding.target, value: binding.value ?? REVIEW };
      if (group.status !== 'applied') {
        drafts.set(index, { ...base, value: binding.value ?? group.status, status: group.status, relationship: 'not_applicable', evidenceIds: [], supportingExcerpts: [], sourceAssessments: [],
          reasoning: group.status === 'not_used' ? 'Element nie występuje w tym planie (not_used); bez wyszukiwania źródeł.' : 'Element nie dotyczy tego planu lub został pominięty zgodnie z wyborem użytkownika (not_applicable); bez wyszukiwania źródeł.',
          ...(group.statusInferred ? { statusInferredFromPlan: true } : {}) });
        continue;
      }
      const picks = [];
      let failed = null;
      for (const researchCategory of group.researchCategories) {
        if (picks.some(p => pool.get(p.sourceId).categoryBatches.has(researchCategory))) continue;
        const candidates = [...pool.entries()].filter(([sourceId, e]) => e.categoryBatches.has(researchCategory) && !picks.some(p => p.sourceId === sourceId))
          .map(([sourceId, e]) => ({ sourceId, e, sel: selected.get(sourceId) }))
          .filter(({ sel }) => sel || selected.size < MAX_SOURCES)
          .map(c => ({ ...c, budget: MAX_WORDS_PER_SOURCE - (c.sel ? usedWords(c.sel) : 0) }))
          .filter(c => c.budget >= MIN_EXCERPT_WORDS)
          .sort((a, b) => (b.sel ? 1 : 0) - (a.sel ? 1 : 0) || (useCoverage ? coverage(b.e) - coverage(a.e) : 0) || a.e.order - b.e.order);
        let chosen = null;
        for (const c of candidates) {
          const usedHere = c.sel ? new Set(c.sel.used.keys()) : new Set();
          const excerpt = excerptCandidates(c.e.record.abstract, researchCategory, Math.min(excerptWords, c.budget)).find(x => !usedHere.has(norm(x.excerpt)) && (x.relevant || (c.e.relevance.get(researchCategory) ?? 0) >= 100));
          if (excerpt) { chosen = { sourceId: c.sourceId, excerpt: excerpt.excerpt, words: excerpt.words }; break; }
        }
        if (!chosen) { failed = researchCategory; break; }
        picks.push(chosen);
      }
      if (failed) {
        const noRelevant = ![...pool.values()].some(e => e.categoryBatches.has(failed));
        needs.push({ index, category: binding.category, target: binding.target, researchCategory: failed,
          reasonCode: noRelevant ? 'no_relevant_source' : 'source_cap_or_quote_budget',
          reason: noRelevant
            ? 'Żadne zwrócone źródło nie dotyczy tej kategorii (tytuł/abstrakt bez pojęć kategorii albo inna populacja/interwencja) — nie przypisano niepasującego źródła. Uzupełnij ją jednym wywołaniem z followUpSearch.'
            : 'Brak źródła z batcha z wolnym limitem 25 słów lub osobnym dosłownym fragmentem dla tej kategorii (albo osiągnięto 12 źródeł). Uzupełnij ją jednym wywołaniem z followUpSearch.' });
        drafts.set(index, { ...base, status: 'applied', relationship: REVIEW, evidenceIds: [], supportingExcerpts: [], sourceAssessments: [], reasoning: REVIEW, needsModelAttention: true });
        continue;
      }
      const evidenceIds = [];
      const supportingExcerpts = [];
      for (const pick of picks) {
        let sel = selected.get(pick.sourceId);
        if (!sel) { sel = { id: 'e' + (selected.size + 1), used: new Map(), categories: new Set(), batches: new Set() }; selected.set(pick.sourceId, sel); }
        sel.used.set(norm(pick.excerpt), pick.words);
        const entry = pool.get(pick.sourceId);
        for (const rc of group.researchCategories) if (entry.categoryBatches.has(rc)) { sel.categories.add(rc); for (const b of entry.categoryBatches.get(rc)) sel.batches.add(b); }
        evidenceIds.push(sel.id);
        supportingExcerpts.push({ evidenceId: sel.id, excerpt: pick.excerpt });
      }
      drafts.set(index, { ...base, status: 'applied', relationship: REVIEW, evidenceIds, supportingExcerpts,
        sourceAssessments: evidenceIds.map(evidenceId => ({ evidenceId, reviewedValue: base.value, direction: REVIEW, interventionMatch: REVIEW, outcomeMatch: REVIEW, populationMatch: REVIEW, limitations: REVIEW, rationale: REVIEW })),
        reasoning: REVIEW, ...(binding.value === undefined ? { valueToFill: true } : {}) });
    }
  
    return { selected, needsModelAttention: needs.sort((a, b) => a.index - b.index).map(({ index, ...rest }) => rest), decisionEvidenceDraft: groups.map((_, i) => drafts.get(i)) };
  };
  const natural = groups.map((_, i) => i);
  const rareFirst = [...natural].sort((a, b) => rarity(groups[a]) - rarity(groups[b]) || a - b);
  // Shorter (still 5+ word) excerpts let one source cover more categories within its 25-word limit.
  const strategies = [MAX_EXCERPT_WORDS, MIN_EXCERPT_WORDS + 1].flatMap(words => [[natural, false, words], [natural, true, words], [rareFirst, false, words], [rareFirst, true, words]]);
  const selectBest = () => strategies
    .map(([order, useCoverage, words]) => runSelection(order, useCoverage, words))
    .reduce((best, next) => next.needsModelAttention.length < best.needsModelAttention.length ? next : best);
  let best = selectBest();
  // 698: one bounded automatic re-search (max one call, max 16 categories) for categories where no returned
  // source matched the category topically. It only widens the candidate pool; relevance and anchors still apply.
  let autoFollowUpSearch = null;
  const noRelevantCategories = [...new Set(best.needsModelAttention.filter(n => n.reasonCode === 'no_relevant_source').map(n => n.researchCategory))].slice(0, MAX_QUERIES_PER_SEARCH);
  if (noRelevantCategories.length && args.autoFollowUpSearch !== false) {
    const queries = noRelevantCategories.map(category => ({ category, query: alternativeResearchContext(category, queryContext) }));
    try {
      const extra = await trainingResearch.search({ queries, maxResultsPerQuery: MAX_RESULTS_PER_QUERY, broadenEmpty: true });
      batches.push(extra);
      absorb(extra);
      best = selectBest();
      autoFollowUpSearch = { performed: true, batchId: extra.batchId, queries, resolvedCategories: noRelevantCategories.filter(c => !best.needsModelAttention.some(n => n.researchCategory === c)) };
    } catch (error) {
      autoFollowUpSearch = { performed: false, queries, error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300) };
    }
  }
  const { selected, needsModelAttention, decisionEvidenceDraft } = best;
  const followUpCategories = [...new Set(needsModelAttention.map(n => n.researchCategory))];
  const followUpSearch = followUpCategories.length
    ? { queries: followUpCategories.slice(0, MAX_QUERIES_PER_SEARCH).map(category => { const auto = autoFollowUpSearch?.queries?.find(q => q.category === category); return { category, query: auto ? alternativeResearchContext(category, auto.query) : queryContext }; }), maxResultsPerQuery: MAX_RESULTS_PER_QUERY, broadenEmpty: true }
    : null;
  const evidence = [...selected.entries()].map(([sourceId, sel]) => {
    const { record } = pool.get(sourceId);
    return { id: sel.id, researchSourceId: sourceId, researchBatchIds: [...sel.batches], supports: [...sel.categories].join(', ').slice(0, 240),
      coveredCategories: TRAINING_EVIDENCE_CATEGORIES.filter(c => sel.categories.has(c)), title: record.title, publicationDate: String(record.year ?? ''),
      finding: REVIEW, population: REVIEW, limitations: REVIEW, url: record.url ?? ('https://pubmed.ncbi.nlm.nih.gov/' + sourceId.slice(7) + '/') };
  });
  const sourceHints = [...selected.entries()].map(([sourceId, sel]) => {
    const { record } = pool.get(sourceId);
    return { evidenceId: sel.id, researchSourceId: sourceId, year: record.year ?? null, journal: record.journal ?? null, publicationTypes: record.publicationTypes ?? [],
      populationHint: populationHint(record.abstract), quotedWords: usedWords(sel), abstract: record.abstract };
  });
  const anchorCheck = (() => {
    try {
      const withAbstracts = evidence.map(e => ({ id: e.id, pubmed: { abstract: pool.get(e.researchSourceId).record.abstract } }));
      validateEvidenceExcerptAnchors(decisionEvidenceDraft.filter(d => d.status === 'applied' && d.evidenceIds.length), withAbstracts);
      return { ok: true };
    } catch (error) { return { ok: false, message: error.message }; }
  })();

  return {
    researchBatchIds: batches.map(b => b.batchId),
    searchCount: batches.length,
    queryContext,
    externalSearchDisclosure: { sentToPubMed: 'category anchors + generic context terms only', planAndRecoveryProcessedLocally: true },
    searchedCategories: searchCategories,
    evidence,
    sourceHints,
    decisionEvidenceDraft,
    needsModelAttention,
    ...(followUpSearch ? { followUpSearch } : {}),
    ...(autoFollowUpSearch ? { autoFollowUpSearch } : {}),
    unresolvedCategories: needsModelAttention.map(n => ({ category: n.category, target: n.target, researchCategory: n.researchCategory, reasonCode: n.reasonCode,
      nextAction: { tool: 'gm_coach_search_training_research', query: followUpSearch?.queries.find(q => q.category === n.researchCategory) ?? { category: n.researchCategory, query: queryContext } } })),
    rejectedSources: rejectedSources.slice(0, 40),
    excludedBlockedSources,
    anchorCheck,
    ...(planExercises?.autoAdjustments?.length ? { autoAdjustments: planExercises.autoAdjustments } : {}),
    fieldsToReview: ['evidence[].finding', 'evidence[].population', 'evidence[].limitations', 'decisionEvidenceDraft[].relationship', 'decisionEvidenceDraft[].reasoning', 'decisionEvidenceDraft[].sourceAssessments[].direction/interventionMatch/outcomeMatch/populationMatch/limitations/rationale', 'decisionEvidenceDraft[].value gdy valueToFill=true (wtedy także reviewedValue)'],
    readOnly: true,
    scientificApproval: false,
    nextStep: 'Przeczytaj abstrakty w sourceHints i uzupełnij każde pole REVIEW własną oceną (populationMatch/interventionMatch/outcomeMatch, direction, relationship, limitations, rationale, reasoning oraz finding/population/limitations źródeł); przy braku wsparcia zmień dawkę albo źródło. Nie zmieniaj ani nie dodawaj fragmentów bez sprawdzenia limitu 25 unikalnych słów na źródło i osobnego fragmentu na kategorię. '
      + (followUpSearch
        ? 'Dla kategorii z needsModelAttention wykonaj DOKŁADNIE JEDNO wywołanie gm_coach_search_training_research z argumentami followUpSearch: ' + JSON.stringify(followUpSearch) + '; dobierz z jego wyniku po jednym dosłownym fragmencie na kategorię i nie wykonuj innych wyszukiwań. Jeśli kategoria nadal nie ma trafień (np. post_workout_stretching), wykonaj nextActions z wyniku wyszukiwania sam: opcjonalne rozciąganie bez źródeł usuń z planu (not_applicable, krótki powód) zamiast zatrzymywać plan, a źródeł nie wymyślaj. '
        : 'Wszystkie kategorie mają źródła — nie wykonuj żadnych dodatkowych wyszukiwań gm_coach_search_training_research. ')
      + 'Następnie wyślij evidence i decisionEvidence do speediance_preview_program. Abstrakty potrzebne do oceny są już w sourceHints — nie wywołuj read_training_research_batch, find_research_in_batches ani read_selected_research_abstracts dla tych źródeł; oceń pola REVIEW i od razu wyślij speediance_preview_program z evidence, researchBatchIds i decisionEvidence z paczki.'
  };
}
