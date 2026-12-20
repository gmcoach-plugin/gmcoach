// Fail-fast plan-input diagnostics: collect independent structural input errors from the raw public plan in one pass,
// before any catalog, research or network work, so the model can repair all of them in a single retry. Each check
// mirrors an existing downstream validator exactly; nothing here accepts, rewrites or relaxes a value.
export const PLAN_INPUT_ISSUE_CODES = Object.freeze({
  warmup_kind_invalid: 'Rozgrzewka: kind musi być general, dynamic_mobility, ramp_up_set albo skill_rehearsal.',
  side_transition_invalid: 'sideTransitionSeconds wymaga unilateralPrescription=paired-symmetric (domyślne), liczby całkowitej 1–30 s i sideTransitionRationale (1–500 znaków).',
  side_transition_rationale_without_seconds: 'sideTransitionRationale wymaga sideTransitionSeconds.',
  unilateral_sides_incomplete: 'explicit-sides wymaga pełnych par serii side=1 (lewa), side=2 (prawa) na przemian; paired-symmetric nie może mieć pola side.',
  evidence_id_format: 'evidence[].id musi mieć format e1–e12 (np. "e1").'
});

export const WARMUP_KINDS = Object.freeze(['general', 'dynamic_mobility', 'ramp_up_set', 'skill_rehearsal']);
const EVIDENCE_ID = /^e(?:[1-9]|1[0-2])$/;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function planInputIssue(code, path, extra = {}) {
  return { code, path, message: PLAN_INPUT_ISSUE_CODES[code], ...extra };
}

export function collectPlanInputIssues(args) {
  const issues = [];
  if (!isObject(args)) return issues;
  if (isObject(args.warmup) && Array.isArray(args.warmup.items)) {
    args.warmup.items.forEach((item, index) => {
      if (isObject(item) && !WARMUP_KINDS.includes(item.kind)) issues.push(planInputIssue('warmup_kind_invalid', `warmup.items[${index}].kind`, { received: item.kind ?? null, allowed: [...WARMUP_KINDS] }));
    });
  }
  if (Array.isArray(args.evidence)) {
    args.evidence.forEach((source, index) => {
      if (isObject(source) && typeof source.id === 'string' && !EVIDENCE_ID.test(source.id.trim())) issues.push(planInputIssue('evidence_id_format', `evidence[${index}].id`, { received: source.id, example: `e${Math.min(index + 1, 12)}` }));
    });
  }
  if (Array.isArray(args.exercises)) {
    args.exercises.forEach((exercise, index) => {
      if (!isObject(exercise)) return;
      const path = `exercises[${index}]`;
      const prescription = exercise.unilateralPrescription ?? 'paired-symmetric';
      const sets = Array.isArray(exercise.sets) ? exercise.sets : null;
      const hasSeconds = Object.hasOwn(exercise, 'sideTransitionSeconds');
      if (hasSeconds) {
        const seconds = exercise.sideTransitionSeconds, rationale = exercise.sideTransitionRationale;
        if (prescription !== 'paired-symmetric' || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 30 || typeof rationale !== 'string' || !rationale.trim() || rationale.length > 500) {
          issues.push(planInputIssue('side_transition_invalid', `${path}.sideTransitionSeconds`, { received: { unilateralPrescription: prescription, sideTransitionSeconds: seconds ?? null, hasRationale: typeof rationale === 'string' && Boolean(rationale.trim()) }, example: { sideTransitionSeconds: 10, sideTransitionRationale: 'Przepięcie uchwytu na drugą stronę.' }, alternative: 'Przy explicit-sides usuń sideTransitionSeconds/sideTransitionRationale (przerwy są w restSeconds każdej serii).' }));
        }
      } else if (Object.hasOwn(exercise, 'sideTransitionRationale')) {
        issues.push(planInputIssue('side_transition_rationale_without_seconds', `${path}.sideTransitionRationale`));
      }
      if (sets && !sets.some(set => !isObject(set))) {
        const bad = !['paired-symmetric', 'explicit-sides'].includes(prescription)
          || (prescription === 'paired-symmetric' && sets.some(set => set.side !== undefined))
          || (prescription === 'explicit-sides' && (sets.length % 2 !== 0 || sets.some((set, setIndex) => set.side !== (setIndex % 2 === 0 ? 1 : 2))));
        if (bad) issues.push(planInputIssue('unilateral_sides_incomplete', `${path}.sets`, { received: { unilateralPrescription: prescription, sides: sets.map(set => set.side ?? null) }, example: { unilateralPrescription: 'explicit-sides', sides: [1, 2, 1, 2] } }));
      }
    });
  }
  return issues;
}

export function planInputIssuesError(issues) {
  const list = issues.map((issue, index) => `${index + 1}) [${issue.code}] ${issue.path}: ${issue.message}${issue.received !== undefined ? ` Otrzymano: ${JSON.stringify(issue.received)}.` : ''}`).join(' ');
  return Object.assign(new Error(`Napraw: dane wejściowe planu mają ${issues.length} niezależnych błędów; popraw wszystkie naraz i powtórz to samo wywołanie. ${list}`), {
    guardCode: 'plan_input_invalid', inputIssueCode: issues[0].code, guardDetails: { inputIssues: issues, inputIssueCount: issues.length }
  });
}

export function assertPlanInputIssues(args) {
  const issues = collectPlanInputIssues(args);
  if (issues.length) throw planInputIssuesError(issues);
}
