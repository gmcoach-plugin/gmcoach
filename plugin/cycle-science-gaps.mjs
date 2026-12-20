import { deriveExpectedEvidenceBindings, deriveScienceResearchScope, TRAINING_EVIDENCE_CATEGORIES } from './training-evidence.mjs';
import { sourceCategoryRelevance } from './evidence-pack.mjs';

// 698 (błąd 5 z 1.0.697): diagnostyka bramki naukowej podglądu cyklu. Wyłącznie odczyt i wskazówki:
// nigdy nie wypełnia ocen, nie obniża progów, nie zatwierdza ani nie autoryzuje zapisu.
export const CYCLE_SCIENCE_GAPS_CODE = 'GM_COACH_CYCLE_SCIENCE_GAPS';
const MAX_SESSIONS_LISTED = 60;
const MAX_QUERIES_PER_SEARCH = 16;
const AUTO_SEARCH_TIMEOUT_MS = 20_000;
const GOAL_CONTEXT = { hypertrophy: 'hypertrophy', strength: 'strength', endurance: 'endurance' };

function sessionGap(session, preflight) {
  const plan = session?.plan ?? {};
  const evidenceCount = Array.isArray(plan.evidence) ? plan.evidence.length : 0;
  const decisions = Array.isArray(plan.decisionEvidence) ? plan.decisionEvidence : [];
  const supplied = new Set(decisions.filter(d => d && typeof d.category === 'string').map(d => d.category));
  let bindings = null, researchScope = [], derivationError = null;
  try {
    const exercises = typeof preflight === 'function' ? preflight(plan) : plan.exercises;
    bindings = deriveExpectedEvidenceBindings(exercises, plan.warmup, plan.postWorkoutStretching, plan.supersetBlocks ?? [], plan.recoveryContext ?? null);
    researchScope = deriveScienceResearchScope({ exercises, warmup: plan.warmup, postWorkoutStretching: plan.postWorkoutStretching, supersetBlocks: plan.supersetBlocks ?? [], decisionEvidence: decisions });
  } catch (error) { derivationError = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300); }
  const byCategory = new Map();
  for (const b of bindings ?? []) if (!byCategory.has(b.category)) byCategory.set(b.category, b);
  const missing = [...byCategory.values()].filter(b => !supplied.has(b.category));
  const missingCategories = missing.map(b => ({ category: b.category, requiredStatus: b.requiredStatus ?? 'applied', exampleTarget: b.target,
    needsSources: (b.requiredStatus ?? 'applied') === 'applied' }));
  const missingResearchCategories = TRAINING_EVIDENCE_CATEGORIES.filter(c => researchScope.includes(c)
    && missing.some(b => (b.requiredStatus ?? 'applied') === 'applied' && (b.researchCategories ?? [b.category]).includes(c)));
  return { sessionId: session?.sessionId ?? null, evidenceCount, decisionCount: decisions.length, missingCategories, missingResearchCategories, ...(derivationError ? { derivationError } : {}) };
}

function goalContext(sessions) {
  const goals = new Set();
  for (const s of sessions ?? []) for (const e of s?.plan?.exercises ?? []) if (GOAL_CONTEXT[e?.trainingGoal]) goals.add(GOAL_CONTEXT[e.trainingGoal]);
  return goals.size === 1 ? [...goals][0] : 'adults';
}

/** Per-session list of missing categories plus ready next actions. Pure; never throws. */
export function buildCycleScienceGaps(input, { preflight, failedSessionId = null } = {}) {
  const sessions = Array.isArray(input?.sessions) ? input.sessions : [];
  const perSession = sessions.map(s => sessionGap(s, preflight));
  const incomplete = perSession.filter(g => g.evidenceCount === 0 || g.missingCategories.length || g.derivationError);
  const missingResearchCategories = TRAINING_EVIDENCE_CATEGORIES.filter(c => incomplete.some(g => g.missingResearchCategories.includes(c)));
  const context = goalContext(sessions);
  const queries = missingResearchCategories.map(category => ({ category, query: context }));
  const queryBatches = Array.from({ length: Math.ceil(queries.length / MAX_QUERIES_PER_SEARCH) }, (_, i) => queries.slice(i * MAX_QUERIES_PER_SEARCH, (i + 1) * MAX_QUERIES_PER_SEARCH));
  const nextActions = [];
  for (const g of incomplete.slice(0, MAX_SESSIONS_LISTED)) {
    if (g.missingCategories.some(c => c.needsSources) || g.evidenceCount === 0) {
      nextActions.push({ step: 'prepare_session_evidence', tool: 'gm_coach_prepare_evidence_pack', sessionId: g.sessionId,
        how: 'Wywołaj z exercises/warmup/postWorkoutStretching/recoveryContext tej sesji (bez sessionId) i context=' + JSON.stringify(context) + '; oceń pola REVIEW, a unresolvedCategories uzupełnij wskazanym nextAction.' });
    }
    const statusOnly = g.missingCategories.filter(c => !c.needsSources);
    if (statusOnly.length) nextActions.push({ step: 'mark_without_sources', sessionId: g.sessionId, categories: statusOnly.map(c => ({ category: c.category, status: c.requiredStatus, target: c.exampleTarget })),
      how: 'Dodaj decyzję ze status=requiredStatus, relationship=not_applicable i pustymi evidenceIds/supportingExcerpts/sourceAssessments.' });
  }
  for (const batch of queryBatches) nextActions.push({ step: 'search_missing_categories', tool: 'gm_coach_search_training_research', args: { queries: batch, maxResultsPerQuery: 3, output_view: 'compact' } });
  nextActions.push({ step: 'retry_preview', tool: 'speediance_preview_training_cycle', how: 'Ponów ten sam podgląd cyklu z uzupełnionymi evidence/decisionEvidence (sharedDecisionEvidence dla identycznych decyzji wielu sesji).' });
  return {
    version: 1, code: CYCLE_SCIENCE_GAPS_CODE, failedSessionId,
    sessionCount: sessions.length, incompleteSessionCount: incomplete.length,
    sessionsWithoutEvidence: perSession.filter(g => g.evidenceCount === 0).map(g => g.sessionId).slice(0, MAX_SESSIONS_LISTED),
    sessions: incomplete.slice(0, MAX_SESSIONS_LISTED), sessionsTruncated: incomplete.length > MAX_SESSIONS_LISTED,
    missingResearchCategories, nextActions,
    authorizesMutation: false, scientificApproval: false, thresholdsUnchanged: true
  };
}

export function summarizeCycleScienceGaps(gaps) {
  if (!gaps?.incompleteSessionCount) return '';
  const head = gaps.sessions.slice(0, 8).map(g => g.sessionId + (g.evidenceCount === 0 ? ' (0 źródeł)' : '') + ': ' + (g.missingCategories.map(c => c.category).join(', ') || 'bez brakujących kategorii')).join('; ');
  return '\nLuki naukowe cyklu (' + gaps.code + '): ' + gaps.incompleteSessionCount + '/' + gaps.sessionCount + ' sesji niekompletnych. ' + head
    + (gaps.sessions.length > 8 ? '; …' : '') + '. Kategorie do wyszukania: ' + (gaps.missingResearchCategories.join(', ') || 'brak')
    + (gaps.autoResearch?.performed ? '. Serwer wykonał już jedno wyszukiwanie (batch ' + gaps.autoResearch.batchId + ') — użyj go zamiast nowego wyszukiwania dla tych kategorii.' : '')
    + '. Następne kroki: scienceDiagnostics.cycleScienceGaps.nextActions.';
}

/** Bounded (one call, max 16 categories, timeout) research for missing categories; lists only topically relevant sources. */
export async function runCycleGapResearch(gaps, trainingResearch, { timeoutMs = AUTO_SEARCH_TIMEOUT_MS } = {}) {
  const action = gaps?.nextActions?.find(a => a.step === 'search_missing_categories');
  if (!action || typeof trainingResearch?.search !== 'function') return null;
  const queries = action.args.queries.slice(0, MAX_QUERIES_PER_SEARCH);
  let timer;
  try {
    const batch = await Promise.race([
      trainingResearch.search({ queries, maxResultsPerQuery: 3, broadenEmpty: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Przekroczono limit czasu automatycznego wyszukiwania.')), timeoutMs); })
    ]);
    const byId = new Map((batch.sources ?? []).map(s => [s.id, s]));
    const categories = (batch.queries ?? []).map(q => {
      const relevant = [], rejected = [];
      for (const id of q.sourceIds ?? []) {
        const record = byId.get(id);
        if (!record) continue;
        const r = sourceCategoryRelevance(record, q.category, q.query);
        (r.ok ? relevant : rejected).push(r.ok ? { sourceId: id, title: String(record.title ?? '').slice(0, 200) } : { sourceId: id, reason: r.reason });
      }
      return { category: q.category, relevantSources: relevant, rejectedSources: rejected, unresolved: relevant.length === 0 };
    });
    return { performed: true, batchId: batch.batchId, expiresAt: batch.expiresAt ?? null, queries, categories,
      note: 'Kandydaci do oceny, nie dowód: przeczytaj abstrakty (gm_coach_read_selected_research_abstracts z tym batchId) i oceniaj REVIEW. Kategorie unresolved wymagają innego zapytania albo zmiany decyzji/dawki.' };
  } catch (error) {
    return { performed: false, queries, error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300) };
  } finally { clearTimeout(timer); }
}

/** Attach gaps (and bounded research) to a science-gate error of a cycle preview. Never swallows the error. */
export async function attachCycleScienceGaps(error, input, { trainingResearch, preflight, isScienceError } = {}) {
  try {
    if (!error || typeof error !== 'object') return error;
    const science = error.scienceDiagnostics || (typeof isScienceError === 'function' && isScienceError(error));
    if (!science) return error;
    const gaps = buildCycleScienceGaps(input, { preflight, failedSessionId: error.scienceDiagnostics?.sessionId ?? null });
    if (!gaps.incompleteSessionCount && !error.scienceDiagnostics) return error;
    if (gaps.missingResearchCategories.length && trainingResearch) gaps.autoResearch = await runCycleGapResearch(gaps, trainingResearch);
    error.scienceDiagnostics = { ...(error.scienceDiagnostics ?? { version: 1, code: CYCLE_SCIENCE_GAPS_CODE, authorizesMutation: false }), cycleScienceGaps: gaps };
    const summary = summarizeCycleScienceGaps(gaps);
    if (summary && typeof error.message === 'string' && !error.message.includes(CYCLE_SCIENCE_GAPS_CODE)) error.message += summary;
  } catch { /* diagnostics must never mask the original gate error */ }
  return error;
}
