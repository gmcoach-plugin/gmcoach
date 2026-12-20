/** Expand only explicitly named scientific targets against the current dose. */
export function expandExplicitDecisionGroups(decisions, groups, bindings) {
  if (!Array.isArray(decisions) || !Array.isArray(groups) || !Array.isArray(bindings)) {
    throw new Error('Scientific decisions, groups and expected bindings must be arrays.');
  }
  const expected = new Map(bindings.map(binding => [`${binding.category}:${binding.target}`, binding]));
  const expanded = new Map();
  const mismatches = [];
  const add = decision => {
    if (!decision || typeof decision !== 'object' || Array.isArray(decision)) throw new Error('Scientific decision must be an object.');
    const key = `${decision.category}:${decision.target}`;
    if (!expected.has(key)) throw new Error(`Unexpected scientific target ${key}.`);
    if (expanded.has(key)) throw new Error(`Duplicate scientific target ${key}.`);
    const binding = expected.get(key);
    if (binding.value !== undefined && decision.value !== binding.value) mismatches.push({ category: binding.category, target: binding.target, value: binding.value, supplied: decision.value });
    expanded.set(key, structuredClone(decision));
  };
  for (const decision of decisions) add(decision);
  for (const group of groups) {
    if (!group || typeof group !== 'object' || Array.isArray(group) || Object.hasOwn(group, 'target')) throw new Error('Grouped scientific decision must use targets, not target.');
    if (!Array.isArray(group.targets) || group.targets.length < 1 || group.targets.length > 1575 || new Set(group.targets).size !== group.targets.length) {
      throw new Error('Grouped scientific targets must be a nonempty unique list.');
    }
    const { targets, ...shared } = group;
    for (const target of targets) add({ ...shared, target });
  }
  // Report every stale value at once (diagnostics only; nothing is rewritten or accepted).
  if (mismatches.length) {
    const first = mismatches[0];
    const expectedDecision = { category: first.category, target: first.target, value: first.value };
    const expectedDecisions = mismatches.map(({ category, target, value }) => ({ category, target, value, reviewedValue: value }));
    throw Object.assign(new Error(`[science_decision_mismatch] Stale scientific value for ${first.category}:${first.target}: oczekiwano value=${JSON.stringify(first.value)}, otrzymano ${JSON.stringify(first.supplied)}. Niezgodnych decyzji: ${mismatches.length}; popraw wszystkie naraz (value i sourceAssessments[].reviewedValue): ${expectedDecisions.map(row => `${row.category}:${row.target}=${JSON.stringify(row.value)}`).join('; ')}. Napraw: podaj dokładnie oczekiwane wartości (skopiuj je z gm_coach_derive_evidence_bindings wywołanego z tymi samymi section/actionLibraryId co w podglądzie).`), { guardCode: 'science_decision_mismatch', code: 'science_decision_mismatch', guardDetails: { expectedDecision, expectedDecisions, mismatchCount: mismatches.length } });
  }
  return bindings.filter(binding => expanded.has(`${binding.category}:${binding.target}`)).map(binding => expanded.get(`${binding.category}:${binding.target}`));
}

/** 703: per-kind wildcard targets (exercise:*, set:*, warmup:*, stretch:*). */
export const WILDCARD_DECISION_TARGET = /^(exercise|set|warmup|stretch):\*$/;
const SHARED_TARGET = /^(plan|exercise:[1-9][0-9]*|set:[1-9][0-9]*:[1-9][0-9]*|warmup:[1-9][0-9]*|stretch:[1-9][0-9]*|exercise:\*|set:\*|warmup:\*|stretch:\*)$/;
const sharedError = message => Object.assign(new Error('[shared_decision_invalid] ' + message), { guardCode: 'plan_input_invalid', inputIssueCode: 'shared_decision_invalid' });

export function hasWildcardDecisionTargets(decisions) {
  return Array.isArray(decisions) && decisions.some(item => item && typeof item === 'object' && typeof item.target === 'string' && WILDCARD_DECISION_TARGET.test(item.target));
}

/**
 * Expand wildcard decisions of one plan to every server-derived binding of the same category and target kind whose
 * requiredStatus equals the decision status. value and every sourceAssessments[].reviewedValue are taken from the
 * binding (server-normalized), so each expanded target is then checked by the unchanged per-target science gate.
 * Explicit decisions win over a wildcard for the same target.
 */
export function expandWildcardDecisionTargets(decisions, bindings) {
  if (!Array.isArray(decisions) || !Array.isArray(bindings)) throw new Error('Scientific decisions and expected bindings must be arrays.');
  const isWild = item => item && typeof item === 'object' && typeof item.target === 'string' && WILDCARD_DECISION_TARGET.test(item.target);
  const explicit = new Set(decisions.filter(item => item && typeof item === 'object' && !isWild(item)).map(item => `${item.category}:${item.target}`));
  const claimed = new Map();
  const out = [];
  for (const decision of decisions) {
    if (!isWild(decision)) { out.push(decision); continue; }
    const kind = decision.target.slice(0, -1);
    const { target: _target, value: _value, ...shared } = decision;
    for (const binding of bindings) {
      if (binding.category !== decision.category || !binding.target.startsWith(kind)) continue;
      if (binding.requiredStatus && binding.requiredStatus !== decision.status) continue;
      const key = `${binding.category}:${binding.target}`;
      if (explicit.has(key)) continue;
      if (claimed.has(key)) throw Object.assign(new Error(`[shared_decision_invalid] Duplicate scientific target ${key}: dwa wildcardy ${decision.target} tej samej kategorii i statusu.`), { guardCode: 'plan_input_invalid', inputIssueCode: 'shared_decision_invalid' });
      claimed.set(key, true);
      const value = binding.value ?? decision.value;
      const clone = structuredClone(shared);
      if (Array.isArray(clone.sourceAssessments)) clone.sourceAssessments = clone.sourceAssessments.map(item => item && typeof item === 'object' ? { ...item, reviewedValue: value } : item);
      out.push({ ...clone, target: binding.target, ...(value === undefined ? {} : { value }) });
    }
  }
  return out;
}

/** Expand explicitly addressed, identical decisions across cycle session definitions. */
export function expandSharedCycleDecisionEvidence(sessions, shared) {
  if (!Array.isArray(sessions) || !Array.isArray(shared) || shared.length > 1575) throw sharedError('Invalid sharedDecisionEvidence list.');
  const byId = new Map(sessions.map(session => [session.sessionId, session]));
  if (byId.size !== sessions.length) throw new Error('Duplicate cycle sessionId.');
  const expanded = sessions.map(session => ({ ...session, plan: { ...session.plan, decisionEvidence: [...(session.plan.decisionEvidence ?? [])] } }));
  const targetSessions = new Map(expanded.map(session => [session.sessionId, session]));
  const occupied = new Set();
  // A wildcard occupies its kind per status: two wildcards of one category may split targets by requiredStatus.
  const slot = (sessionId, decision, target) => `${sessionId}:${decision.category}:${target}${WILDCARD_DECISION_TARGET.test(target) ? ':' + decision.status : ''}`;
  for (const session of expanded) for (const decision of session.plan.decisionEvidence) {
    const key = slot(session.sessionId, decision, String(decision?.target));
    if (occupied.has(key)) throw sharedError(`Duplicate scientific target ${key}.`);
    occupied.add(key);
  }
  for (const group of shared) {
    if (!group || typeof group !== 'object' || Array.isArray(group) || Object.hasOwn(group, 'target') || Object.hasOwn(group, 'sessionId')) throw sharedError('Shared decision requires explicit session and target pairs (targets:[{sessionId,target}]).');
    if (!Array.isArray(group.targets) || group.targets.length < 1 || group.targets.length > 364) throw sharedError('Shared decision requires 1–364 targets.');
    const { targets, ...decision } = group;
    for (const address of targets) {
      if (!address || typeof address !== 'object' || Array.isArray(address) || Object.keys(address).length !== 2 || !Object.hasOwn(address, 'sessionId') || !Object.hasOwn(address, 'target') || typeof address.sessionId !== 'string' || !/^(\*|(\*\.)?[A-Za-z0-9._-]{1,128})$/.test(address.sessionId) || typeof address.target !== 'string' || !SHARED_TARGET.test(address.target)) throw sharedError('Invalid shared decision address.');
      const matched = address.sessionId === '*' ? expanded
        : address.sessionId.startsWith('*.') ? expanded.filter(session => session.sessionId.endsWith(address.sessionId.slice(1)))
          : [targetSessions.get(address.sessionId)].filter(Boolean);
      if (!matched.length) throw sharedError(`Unknown shared decision session ${address.sessionId}.`);
      for (const session of matched) {
        const key = slot(session.sessionId, decision, address.target);
        if (occupied.has(key)) throw sharedError(`Duplicate scientific target ${key}.`);
        occupied.add(key);
        session.plan.decisionEvidence.push(structuredClone({ ...decision, target: address.target }));
        if (session.plan.decisionEvidence.length > 1575) throw sharedError('Expanded session decisionEvidence exceeds limit.');
      }
    }
  }
  return expanded;
}

/**
 * 704: fill only ABSENT server-owned values. A decision without value (or with empty value) receives the exact
 * binding value; every sourceAssessments[] entry without reviewedValue receives the decision value. A supplied value
 * that differs from the binding is never rewritten: the unchanged gate still reports it as science_decision_mismatch.
 */
export function fillMissingDecisionValues(decisions, bindings) {
  if (!Array.isArray(decisions) || !Array.isArray(bindings)) return decisions;
  const byKey = new Map(bindings.map(binding => [`${binding.category}:${binding.target}`, binding]));
  return decisions.map(decision => {
    if (!decision || typeof decision !== 'object' || Array.isArray(decision) || typeof decision.target !== 'string') return decision;
    const binding = byKey.get(`${decision.category}:${decision.target}`);
    const missing = decision.value === undefined || decision.value === null || (typeof decision.value === 'string' && !decision.value.trim());
    const value = missing && typeof binding?.value === 'string' ? binding.value : decision.value;
    const assessments = Array.isArray(decision.sourceAssessments) && typeof value === 'string'
      ? decision.sourceAssessments.map(item => item && typeof item === 'object' && !Array.isArray(item) && (item.reviewedValue === undefined || item.reviewedValue === null) ? { ...item, reviewedValue: value } : item)
      : decision.sourceAssessments;
    if (value === decision.value && assessments === decision.sourceAssessments) return decision;
    return { ...decision, ...(value === undefined ? {} : { value }), ...(assessments === undefined ? {} : { sourceAssessments: assessments }) };
  });
}
