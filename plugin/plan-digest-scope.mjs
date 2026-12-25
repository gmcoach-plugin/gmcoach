// 745/7a (live: „Plan zmienił się od podglądu" for an unchanged plan): the time assessment of a plan carries hints that depend on
// how many exercises have equipment data on this computer (equipmentKnownFor, proposed order, technique proposals). The server
// completes that data between the preview and the save, so the digest of the same plan changed. The digest that guards a write
// covers the plan itself: only these hints are left out; every exercise, set, load, rest, order, date and source still counts.
export const ADVISORY_TIME_FIELDS = Object.freeze(['equipmentOrder', 'intensityTechniqueProposals']);
const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Copy of a plan (or of a session with plan/executionPlan) without the equipment hints; the input is not changed. */
export function withoutEquipmentHints(value) {
  if (!isObj(value)) return value;
  const out = { ...value };
  for (const key of ['plan', 'executionPlan']) if (isObj(out[key])) out[key] = withoutEquipmentHints(out[key]);
  if (isObj(out.timeBudgetAssessment)) out.timeBudgetAssessment = Object.fromEntries(Object.entries(out.timeBudgetAssessment).filter(([key]) => !ADVISORY_TIME_FIELDS.includes(key)));
  return out;
}
/** fresh (a session with plan/executionPlan) with the equipment hints of the approved one; nothing else is taken over. fresh itself is changed. */
export function keepEquipmentHints(fresh, approved) {
  for (const key of ['plan', 'executionPlan']) {
    const now = fresh?.[key]?.timeBudgetAssessment, old = approved?.[key]?.timeBudgetAssessment; if (!isObj(now) || !isObj(old)) continue;
    // same fields in the same order: the digest of a session depends on the order
    const hints = Object.fromEntries(ADVISORY_TIME_FIELDS.filter(field => field in old).map(field => [field, structuredClone(old[field])])), rest = Object.fromEntries(Object.entries(now).filter(([field]) => !ADVISORY_TIME_FIELDS.includes(field)));
    fresh[key].timeBudgetAssessment = { ...Object.fromEntries(Object.keys(old).filter(field => field in rest || field in hints).map(field => [field, field in hints ? hints[field] : rest[field]])), ...rest };
  }
  return fresh;
}
