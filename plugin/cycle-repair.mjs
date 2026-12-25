// 703: faster cycle repair without weakening the gate.
// - cycleDraftRef: the last complete preview_training_cycle input is kept in-process (48 h, bound to profile+account)
//   so a correction sends only changed fields; the merged input is validated from scratch.
// - buildCycleRepairReport: every known gap at once (organization, science categories per block, required searches,
//   assessment rules) plus a sharedDecisionEvidenceSkeleton with wildcard targets. Diagnostics only: nothing here
//   fills an assessment or authorizes anything.
import { randomBytes } from 'node:crypto';
import { deriveExpectedEvidenceBindings } from './training-evidence.mjs';
import { expandCycleTemplatesCollect, organizationBlockIssues } from './cycle-session-templates.mjs';
import { expandSharedCycleDecisionEvidence, WILDCARD_DECISION_TARGET } from './science-decision-groups.mjs';

const isObj = value => value && typeof value === 'object' && !Array.isArray(value);
export const CYCLE_DRAFT_REF_TTL_MS = 48 * 60 * 60 * 1000;
const refError = (problem, message) => Object.assign(new Error(`[cycle_draft_ref_invalid] ${message}`), { guardCode: 'plan_input_invalid', inputIssueCode: 'cycle_draft_ref_invalid', guardDetails: { inputIssues: [{ code: 'cycle_draft_ref_invalid', problem }] } });

/** sharedEvidence also fills a plan whose evidence is [] and which has no applied decision with its own sources. */
export function sharedEvidenceFillsEmpty(plan) {
  return isObj(plan) && Array.isArray(plan.evidence) && plan.evidence.length === 0 &&
    !(Array.isArray(plan.decisionEvidence) ? plan.decisionEvidence : []).some(item => item?.status === 'applied' && Array.isArray(item.evidenceIds) && item.evidenceIds.length);
}

const MERGE_BY_ID = { sessionTemplates: 'templateId', blocks: 'blockId', sessions: 'sessionId' };
/** Merge a partial correction into a stored complete input. Arrays keyed by id are merged per id; other fields replace; null removes. */
export function mergeCycleDraftPatch(base, patch) {
  const merged = JSON.parse(JSON.stringify(base));
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'cycleDraftRef') continue;
    if (value === null) { delete merged[key]; continue; }
    const idKey = MERGE_BY_ID[key];
    if (idKey && Array.isArray(value) && Array.isArray(merged[key]) && value.every(item => isObj(item) && typeof item[idKey] === 'string')) {
      const rows = merged[key].slice();
      for (const item of value) {
        const index = rows.findIndex(row => row?.[idKey] === item[idKey]);
        if (Object.keys(item).length === 1) { if (index >= 0) rows.splice(index, 1); continue; } // {templateId} alone removes
        if (index >= 0) rows[index] = JSON.parse(JSON.stringify(item)); else rows.push(JSON.parse(JSON.stringify(item)));
      }
      merged[key] = rows;
    } else merged[key] = JSON.parse(JSON.stringify(value));
  }
  return merged;
}

// 725: optional persist {write(id, entry), read(id)} keeps refs across MCP process restarts (live 1.0.724: cycle_draft_ref_invalid
// after a restart forced the whole plan again). Disk entries keep the same TTL and profile/account binding.
export function createCycleDraftRefStore({ ttlMs = CYCLE_DRAFT_REF_TTL_MS, maxEntries = 32, maxBytes = 24_000_000, now = () => Date.now(), persist = null } = {}) {
  const entries = new Map();
  const prune = () => {
    const at = now();
    for (const [key, entry] of entries) if (entry.expiresAt <= at) entries.delete(key);
    while (entries.size > maxEntries || [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0) > maxBytes) entries.delete(entries.keys().next().value);
  };
  return {
    save(args, binding) {
      const { cycleDraftRef: _ref, ...rest } = args ?? {};
      const json = JSON.stringify(rest);
      const id = randomBytes(16).toString('hex');
      const entry = { args: JSON.parse(json), binding: { profile: binding?.profile ?? null, fingerprint: binding?.fingerprint ?? null }, bytes: Buffer.byteLength(json, 'utf8'), expiresAt: now() + ttlMs };
      entries.set(id, entry);
      try { persist?.write?.(id, entry); } catch { /* memory copy still valid */ }
      prune();
      return { cycleDraftRef: id, expiresAt: new Date(now() + ttlMs).toISOString() };
    },
    peek(ref) {
      prune();
      if (typeof ref !== 'string' || !/^[a-f0-9]{32}$/.test(ref)) throw refError('format', 'cycleDraftRef ma nieprawidłowy format (32 znaki hex z poprzedniego wyniku speediance_preview_training_cycle).');
      let entry = entries.get(ref);
      if (!entry && persist?.read) { try { const stored = persist.read(ref); if (stored && typeof stored === 'object' && stored.expiresAt > now() && stored.args && stored.binding) { entry = stored; entries.set(ref, entry); } } catch { entry = undefined; } }
      if (!entry) throw refError('unknown_or_expired', 'cycleDraftRef nie istnieje albo wygasł (48 h od zapisu; szkic przetrwa restart MCP, ale nie zmianę profilu). Wyślij pełny plan raz; wynik poda nowy cycleDraftRef.');
      return entry;
    },
    merge(patch, bindingFor) {
      const entry = this.peek(patch.cycleDraftRef);
      const merged = mergeCycleDraftPatch(entry.args, patch);
      // 745: the draft must belong to the profile of this call (omitted = the only account), not to the one it stores
      return Promise.resolve(bindingFor(patch.profile)).then(binding => {
        if ((entry.binding.profile ?? null) !== (binding?.profile ?? null) || (entry.binding.fingerprint ?? null) !== (binding?.fingerprint ?? null)) throw refError('other_profile_or_account', 'cycleDraftRef należy do innego profilu lub konta. Wyślij pełny plan dla bieżącego profilu.');
        return merged;
      });
    },
    /** 737: the same entry is also reachable under another ref (e.g. the preview ref of a build_cycle draft) and is persisted, so the alias survives an MCP restart. */
    alias(fromRef, toRef) {
      if (typeof fromRef !== 'string' || !/^[a-f0-9]{32}$/.test(fromRef) || fromRef === toRef) return false;
      const entry = this.peek(toRef);
      entries.set(fromRef, entry);
      try { persist?.write?.(fromRef, entry); } catch { /* memory copy still valid */ }
      prune();
      return true;
    },
    /** 740: server-side note of a draft (which plan the last preview really got); same entry, persisted, never plan input. */
    annotate(ref, key, value) {
      const entry = this.peek(ref);
      entry.args = { ...entry.args, _buildMeta: { ...(entry.args._buildMeta ?? {}), [key]: JSON.parse(JSON.stringify(value)) } };
      entry.bytes = Buffer.byteLength(JSON.stringify(entry.args), 'utf8');
      try { persist?.write?.(ref, entry); } catch { /* memory copy still valid */ }
      prune();
      return true;
    },
    size() { prune(); return entries.size; }
  };
}

/** Attach cycleDraftRef (and repair report) to a failed preview without masking the original error. */
export function attachCycleDraftRefToError(error, ref, report) {
  if (!error || typeof error !== 'object') return error;
  try {
    error.guardDetails = { ...(error.guardDetails ?? {}), ...(ref ? { cycleDraftRef: ref.cycleDraftRef, cycleDraftRefExpiresAt: ref.expiresAt } : {}), ...(report ? { cycleRepairReport: report } : {}) };
    const lines = [];
    if (ref) lines.push(`cycleDraftRef=${ref.cycleDraftRef}: poprawkę wyślij jako speediance_preview_training_cycle({cycleDraftRef, …tylko zmienione pola}); sessionTemplates/blocks/sessions scalane po id, pozostałe pola zastępowane. Nie przepisuj całego planu.`);
    if (report?.summary) lines.push(report.summary);
    if (report?.sharedDecisionEvidenceSkeleton?.length) lines.push('sharedDecisionEvidenceSkeleton (uzupełnij REVIEW, value/reviewedValue wylicza serwer): ' + JSON.stringify(report.sharedDecisionEvidenceSkeleton).slice(0, 6000));
    if (lines.length && typeof error.message === 'string' && !error.message.includes('cycleDraftRef=')) error.message += '\n[GM Coach 703] ' + lines.join('\n');
  } catch { /* diagnostics must never mask the original error */ }
  return error;
}

const RULES = Object.freeze([
  'Jedna ocena źródła na kategorię i blok: sharedDecisionEvidence z targets [{sessionId:"*.<blockId>" | "<templateId>.<blockId>" | "*", target:"exercise:*" | "set:*" | "warmup:*" | "stretch:*" | "plan"}]; serwer rozwija do każdego celu i sam wylicza value/reviewedValue; bramka sprawdza każdy cel osobno.',
  'Partial w interventionMatch/outcomeMatch/populationMatch wymaga direction=qualifies i relationship=indirect albo guideline.',
  'nutrition_context: gdy kontekst żywienia jest znany (wywiad/profil, nutritionContextKnown), status=applied ze źródłem; not_used tylko gdy nieznany.',
  'Każde źródło musi pochodzić z bieżącego wyszukiwania swojej kategorii (requiredFreshSearches, np. timed_exercise) w tym samym procesie MCP.',
  'Cytat min. 5 słów, maks. 25 unikalnych słów na źródło w całym planie; każda applied kategoria ma własny fragment.',
  'Kategorie z requiredStatus not_used/not_applicable: status skopiowany 1:1, relationship=not_applicable, puste evidenceIds/supportingExcerpts/sourceAssessments.'
]);

function blockKeyOf(sessionId, templated) {
  if (!templated) return sessionId;
  const dot = sessionId.indexOf('.');
  return dot > 0 ? '*.' + sessionId.slice(dot + 1) : sessionId;
}

/** Collect every known gap of a cycle input at once. Pure and bounded; never throws. */
export function buildCycleRepairReport(args, { preflight } = {}) {
  try {
    if (!isObj(args)) return null;
    const expansion = expandCycleTemplatesCollect(args);
    const templated = Boolean(expansion.expansion);
    const base = expansion.args ?? args;
    let sessions = (Array.isArray(base.sessions) ? base.sessions : []).filter(session => isObj(session) && isObj(session.plan) && typeof session.sessionId === 'string');
    const report = { version: 1, code: 'GM_COACH_CYCLE_REPAIR_REPORT', authorizesMutation: false, scientificApproval: false, thresholdsUnchanged: true };
    report.templateIssues = expansion.issues.slice(0, 40);
    report.organizationIssues = organizationBlockIssues(args.organization, args.totalWeeks).slice(0, 40);
    const shared = Array.isArray(base.sharedDecisionEvidence) ? base.sharedDecisionEvidence : [];
    try { sessions = expandSharedCycleDecisionEvidence(sessions, shared); } catch (error) { report.sharedDecisionError = String(error?.message ?? error).slice(0, 300); }
    const sharedEvidence = Array.isArray(args.sharedEvidence) && args.sharedEvidence.length > 0;
    report.sessionsWithoutEvidence = sessions.filter(session => !sharedEvidence && (!Array.isArray(session.plan.evidence) || !session.plan.evidence.length)).map(session => session.sessionId).slice(0, 60);
    const missing = new Map();
    const derivationErrors = [];
    for (const session of sessions) {
      let bindings;
      try {
        const exercises = typeof preflight === 'function' ? preflight(session.plan) : session.plan.exercises;
        bindings = deriveExpectedEvidenceBindings(exercises, session.plan.warmup, session.plan.postWorkoutStretching, session.plan.supersetBlocks ?? [], session.plan.recoveryContext ?? null);
      } catch (error) { derivationErrors.push({ sessionId: session.sessionId, error: String(error?.message ?? error).slice(0, 200) }); continue; }
      const decisions = (session.plan.decisionEvidence ?? []).filter(isObj);
      const explicitCategories = new Set(decisions.filter(item => typeof item.target === 'string' && !WILDCARD_DECISION_TARGET.test(item.target)).map(item => item.category));
      const wildcards = decisions.filter(item => typeof item.target === 'string' && WILDCARD_DECISION_TARGET.test(item.target));
      for (const binding of bindings) {
        const kind = binding.target === 'plan' ? 'plan' : binding.target.split(':')[0];
        const status = binding.requiredStatus ?? 'applied';
        const covered = explicitCategories.has(binding.category) || wildcards.some(item => item.category === binding.category && item.target.startsWith(kind + ':') && (!binding.requiredStatus || item.status === binding.requiredStatus));
        if (covered) continue;
        const key = `${binding.category}|${kind}|${status}`;
        const row = missing.get(key) ?? { category: binding.category, kind, status, blocks: new Set(), sessions: new Set(), targetCount: 0, exampleTargets: [], researchCategories: new Set(), values: new Set() };
        row.blocks.add(blockKeyOf(session.sessionId, templated));
        row.sessions.add(session.sessionId);
        row.targetCount++;
        if (row.exampleTargets.length < 3) row.exampleTargets.push(session.sessionId + ':' + binding.target);
        for (const category of binding.researchCategories ?? [binding.category]) row.researchCategories.add(category);
        if (kind === 'plan') row.values.add(binding.value === undefined ? '' : String(binding.value));
        missing.set(key, row);
      }
    }
    const allBlocks = new Set(sessions.map(session => blockKeyOf(session.sessionId, templated)));
    const rows = [...missing.values()];
    report.missingCategories = rows.map(row => ({ category: row.category, targetKind: row.kind, requiredStatus: row.status, targetCount: row.targetCount, sessionCount: row.sessions.size, blocks: [...row.blocks].slice(0, 20), exampleTargets: row.exampleTargets })).slice(0, 120);
    report.requiredFreshSearches = [...new Set(rows.filter(row => row.status === 'applied').flatMap(row => [...row.researchCategories]))].sort();
    report.derivationErrors = derivationErrors.slice(0, 20);
    report.sharedDecisionEvidenceSkeleton = rows.flatMap(row => {
      const targetFor = block => ({ sessionId: block, target: row.kind === 'plan' ? 'plan' : row.kind + ':*' });
      const blocks = row.blocks.size === allBlocks.size && allBlocks.size > 1 && row.kind !== 'plan' ? ['*'] : [...row.blocks];
      const applied = row.status === 'applied';
      const shell = { category: row.category, status: row.status, relationship: applied ? 'REVIEW(direct|indirect|guideline)' : 'not_applicable',
        evidenceIds: applied ? ['REVIEW'] : [], supportingExcerpts: applied ? [{ evidenceId: 'REVIEW', excerpt: 'REVIEW (dosłowny fragment 5–25 słów)' }] : [],
        sourceAssessments: applied ? [{ evidenceId: 'REVIEW', direction: 'REVIEW(supports|qualifies)', interventionMatch: 'REVIEW', outcomeMatch: 'REVIEW', populationMatch: 'REVIEW', limitations: 'REVIEW', rationale: 'REVIEW' }] : [],
        reasoning: 'REVIEW' };
      if (row.kind === 'plan') {
        const values = [...row.values];
        if (values.length === 1 && values[0]) return [{ ...shell, value: values[0], ...(applied ? { sourceAssessments: shell.sourceAssessments.map(item => ({ ...item, reviewedValue: values[0] })) } : {}), targets: blocks.map(targetFor) }];
        return [{ ...shell, value: 'REVIEW (wartość z gm_coach_derive_evidence_bindings dla każdej sesji osobno)', targets: blocks.map(targetFor) }];
      }
      return [{ ...shell, targets: blocks.map(targetFor) }];
    }).slice(0, 120);
    report.rules = RULES;
    const parts = [];
    if (report.templateIssues.length) parts.push(`szablony: ${report.templateIssues.length}`);
    if (report.organizationIssues.length) parts.push(`organization: ${report.organizationIssues.map(issue => issue.problem ?? issue.code).join(', ')}`);
    if (report.sessionsWithoutEvidence.length) parts.push(`sesje bez źródeł: ${report.sessionsWithoutEvidence.length}`);
    if (rows.length) parts.push(`brakujące kategorie (${rows.length}): ${[...new Set(rows.map(row => row.category))].join(', ')}`);
    if (report.requiredFreshSearches.length) parts.push(`wymagane świeże wyszukiwania: ${report.requiredFreshSearches.join(', ')}`);
    if (report.sharedDecisionError) parts.push(`sharedDecisionEvidence: ${report.sharedDecisionError}`);
    report.summary = parts.length ? `Zbiorczy raport braków (popraw wszystko naraz jedną poprawką): ${parts.join('; ')}.` : 'Zbiorczy raport: brak dodatkowych braków poza zgłoszonym błędem.';
    return report;
  } catch (error) {
    return { version: 1, code: 'GM_COACH_CYCLE_REPAIR_REPORT', error: String(error?.message ?? error).slice(0, 300), authorizesMutation: false };
  }
}
