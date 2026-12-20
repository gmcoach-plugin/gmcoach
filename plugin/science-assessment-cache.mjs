// 703: reusable scientific assessments. After a successful preview the reviewed source assessments (category,
// catalog exercise, PubMed source, excerpts, matches, reasoning) are kept for 30 days and offered as ready proposals
// by gm_coach_prepare_evidence_pack. Keys contain only category, catalog identifiers and PubMed IDs (no personal
// data). A proposal is never an approval: the full science gate re-checks every target of the new plan.
import fs from 'node:fs';
import path from 'node:path';

const isObj = value => value && typeof value === 'object' && !Array.isArray(value);
const DAY = 24 * 60 * 60 * 1000;
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : undefined;

function subjectOf(target, exercise) {
  if (target === 'plan') return 'plan';
  if (/^warmup:/.test(target)) return 'warmup';
  if (/^stretch:/.test(target)) return 'stretch';
  if (!exercise) return null;
  if (Number.isSafeInteger(exercise.actionLibraryId)) return 'action:' + exercise.actionLibraryId;
  if (Number.isSafeInteger(exercise.id)) return 'group:' + exercise.id;
  return null;
}

function cleanAssessment(item) {
  if (!isObj(item)) return null;
  const out = {};
  for (const key of ['evidenceId', 'direction', 'interventionMatch', 'outcomeMatch', 'populationMatch', 'limitations', 'rationale']) if (item[key] !== undefined) out[key] = typeof item[key] === 'string' ? item[key].slice(0, 600) : item[key];
  return out;
}

/** Reusable applied decisions of one (normalized or raw) session plan, one entry per category+subject. */
export function reusableAssessmentsFromPlan(plan, { origin = 'preview' } = {}) {
  if (!isObj(plan) || !Array.isArray(plan.decisionEvidence) || !Array.isArray(plan.evidence)) return [];
  const exercises = Array.isArray(plan.exercises) ? plan.exercises : [];
  const byEntry = new Map(exercises.map(exercise => [String(exercise?.entryId ?? exercise?.id), exercise]));
  const evidence = new Map(plan.evidence.filter(isObj).map(source => [source.id, source]));
  const out = new Map();
  for (const decision of plan.decisionEvidence) {
    if (!isObj(decision) || decision.status !== 'applied' || !Array.isArray(decision.evidenceIds) || !decision.evidenceIds.length || typeof decision.target !== 'string') continue;
    const wildcard = /^(exercise|set):\*$/.test(decision.target);
    const entry = /^(?:exercise|set):([1-9][0-9]*)/.exec(decision.target)?.[1];
    const subjects = wildcard ? exercises.map(exercise => subjectOf('exercise:x', exercise)) : [subjectOf(decision.target, entry ? byEntry.get(entry) : null)];
    const sources = decision.evidenceIds.map(id => evidence.get(id)).filter(source => source && /^pubmed:\d{1,12}$/.test(String(source.researchSourceId ?? '')));
    if (!sources.length) continue;
    for (const subject of subjects.filter(Boolean)) {
      const key = decision.category + '|' + subject;
      if (out.has(key)) continue;
      out.set(key, {
        category: decision.category, subject, origin,
        relationship: decision.relationship,
        reasoning: text(decision.reasoning, 600),
        evidence: sources.map(source => ({ evidenceId: source.id, researchSourceId: source.researchSourceId, title: text(source.title, 300), url: text(source.url, 300), publicationDate: text(String(source.publicationDate ?? ''), 20), finding: text(source.finding, 600), population: text(source.population, 300), limitations: text(source.limitations, 600) })),
        supportingExcerpts: (Array.isArray(decision.supportingExcerpts) ? decision.supportingExcerpts : []).filter(isObj).slice(0, 6).map(item => ({ evidenceId: item.evidenceId, excerpt: text(item.excerpt, 400) })),
        sourceAssessments: (Array.isArray(decision.sourceAssessments) ? decision.sourceAssessments : []).map(cleanAssessment).filter(Boolean).slice(0, 6)
      });
    }
  }
  return [...out.values()];
}

/** Subjects (category+catalog exercise) of a new plan, used to look up reusable assessments. */
export function assessmentSubjectsForPlan(exercises, bindings) {
  const byEntry = new Map((Array.isArray(exercises) ? exercises : []).map(exercise => [String(exercise?.entryId ?? exercise?.id), exercise]));
  const keys = new Map();
  for (const binding of Array.isArray(bindings) ? bindings : []) {
    if (binding.requiredStatus && binding.requiredStatus !== 'applied') continue;
    const entry = /^(?:exercise|set):([1-9][0-9]*)/.exec(binding.target)?.[1];
    const subject = subjectOf(binding.target, entry ? byEntry.get(entry) : null);
    if (!subject) continue;
    const key = binding.category + '|' + subject;
    const row = keys.get(key) ?? { category: binding.category, subject, kind: binding.target === 'plan' ? 'plan' : binding.target.split(':')[0], entryIds: [] };
    if (entry && !row.entryIds.includes(Number(entry))) row.entryIds.push(Number(entry));
    keys.set(key, row);
  }
  return [...keys.values()];
}

/** Build proposals: cached/previous assessments matched to the new plan's category+exercise subjects. */
export function proposeReusableAssessments(subjects, entries, { currentSourceIds = new Set(), limit = 60 } = {}) {
  const byKey = new Map();
  for (const entry of entries) {
    const key = entry.category + '|' + entry.subject;
    if (!byKey.has(key)) byKey.set(key, entry);
  }
  const proposals = [], needsNewAssessment = [];
  for (const subject of subjects) {
    const found = byKey.get(subject.category + '|' + subject.subject);
    if (!found) { needsNewAssessment.push({ category: subject.category, subject: subject.subject }); continue; }
    if (proposals.length >= limit) continue;
    proposals.push({ category: subject.category, subject: subject.subject, origin: found.origin,
      suggestedTarget: subject.kind === 'plan' ? 'plan' : subject.kind + ':*', entryIds: subject.entryIds,
      sourcesInCurrentBatches: found.evidence.every(source => currentSourceIds.has(source.researchSourceId)),
      relationship: found.relationship, reasoning: found.reasoning, evidence: found.evidence, supportingExcerpts: found.supportingExcerpts, sourceAssessments: found.sourceAssessments });
  }
  return { proposals, needsNewAssessment: needsNewAssessment.slice(0, 80), needsNewAssessmentCount: needsNewAssessment.length,
    note: 'Propozycje z wcześniejszych ocen (ta sama kategoria i ćwiczenie katalogowe). To nie jest zgoda: sprawdź, czy ocena pasuje do NOWEJ dawki i populacji; value/reviewedValue serwer wylicza przy wildcardach. Źródło musi być w bieżącym batchu (sourcesInCurrentBatches=true) — w przeciwnym razie wyszukaj je ponownie. Nową ocenę przygotuj tylko dla needsNewAssessment i dla zmienionych decyzji.' };
}

export function createScienceAssessmentCache({ file = null, ttlMs = 30 * DAY, maxEntries = 2000, now = () => Date.now() } = {}) {
  let entries = null;
  const load = () => {
    if (entries) return entries;
    entries = new Map();
    if (file) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw?.version === 1 && isObj(raw.entries)) for (const [key, value] of Object.entries(raw.entries)) if (isObj(value) && value.expiresAt > now()) entries.set(key, value);
      } catch { /* missing or unreadable cache starts empty */ }
    }
    return entries;
  };
  const persist = () => {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: Object.fromEntries(entries) }), 'utf8');
      fs.renameSync(tmp, file);
    } catch { /* cache is an accelerator only */ }
  };
  return {
    record(list) {
      const map = load();
      const at = now();
      for (const [key, value] of map) if (value.expiresAt <= at) map.delete(key);
      let changed = 0;
      for (const entry of Array.isArray(list) ? list : []) {
        if (!isObj(entry) || typeof entry.category !== 'string' || typeof entry.subject !== 'string' || !entry.evidence?.length) continue;
        const key = entry.category + '|' + entry.subject + '|' + entry.evidence.map(source => source.researchSourceId).join(',');
        map.delete(key);
        map.set(key, { ...entry, storedAt: at, expiresAt: at + ttlMs });
        changed++;
      }
      while (map.size > maxEntries) map.delete(map.keys().next().value);
      if (changed) persist();
      return changed;
    },
    lookup(subjects) {
      const map = load();
      const at = now();
      const wanted = new Set((Array.isArray(subjects) ? subjects : []).map(row => row.category + '|' + row.subject));
      return [...map.values()].filter(value => value.expiresAt > at && wanted.has(value.category + '|' + value.subject)).sort((a, b) => b.storedAt - a.storedAt).map(value => ({ ...value, origin: value.origin === 'saved-plan' ? 'saved-plan' : 'cache' }));
    },
    size() { return load().size; }
  };
}
