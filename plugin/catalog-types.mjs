// 745 (reported by a user of 1.0.744: a ski interval sent as 60 s came back with completionMethod 3, so the save of a whole plan stopped
// after 5 of 20 templates): what the current catalog says about an exercise, for the readers of saved templates.
// Catalog dataStatType: 1 = repetitions, 3 = cardio on the machine (ski, row), 4/5 = timed body work, 6 = Vita. completionMethod of a saved
// row: 1 = repetitions, 0/2 = seconds, 5 = seconds for Vita, 3 = seconds for cardio. 3 was observed in one readback (value and rest came back
// unchanged); it is not a documented API contract, so it counts only when the catalog confirms type 3.
export const CARDIO_TYPE = 3;
export const TIMED_TYPES = new Set([CARDIO_TYPE, 4, 5]);
const types = new Map(), oneSided = new Map(), traces = new Map(), MAX_TRACES = 20;

/** Rows of a freshly loaded catalog ({id, dataStatType, dataStatTypeStatus}). A type that is missing or conflicting now is forgotten. */
export function rememberCatalogTypes(exercises) {
  for (const row of Array.isArray(exercises) ? exercises : []) {
    if (!Number.isSafeInteger(row?.id)) continue;
    if (typeof row.catalogUnilateral === 'boolean') oneSided.set(row.id, row.catalogUnilateral);
    if (row.dataStatTypeStatus === 'available' && Number.isSafeInteger(row.dataStatType)) types.set(row.id, row.dataStatType); else types.delete(row.id);
  }
}
/** The load of this exercise counts per cable (left and right are separate sets). */
export const isOneSided = groupId => oneSided.get(Number(groupId)) === true;
export const catalogTypeOf = groupId => types.get(Number(groupId)) ?? null;
/** Type for one saved row: the given catalog record first, else the last loaded catalog. */
export const confirmedType = (action, metadata) => metadata && (metadata.dataStatTypeStatus !== undefined || metadata.dataStatType !== undefined)
  ? metadata.dataStatTypeStatus === 'available' && Number.isSafeInteger(metadata.dataStatType) ? metadata.dataStatType : null : catalogTypeOf(action?.groupId);
const cells = value => String(value ?? '').split(',').map(cell => cell.trim());
/** A template with a unit code other than repetitions/seconds can be read only next to the catalog. */
export const needsCatalogTypes = templates => (Array.isArray(templates) ? templates : [templates]).some(template => (template?.actionLibraryList ?? []).some(action => catalogTypeOf(action?.groupId) === null && cells(action?.completionMethod).some(cell => cell !== '' && !['0', '1', '2'].includes(cell))));

/** The unit was settled by the catalog and the plan, not by the returned code: kept for the local diagnostics (codes only, no user data). */
export function noteUnitTrace({ groupId, type, sent, returned }) {
  const key = [groupId, type, sent, returned].join('|'), old = traces.get(key);
  if (old) { old.count++; return; }
  traces.set(key, { groupId: Number(groupId), dataStatType: type, sentCode: sent, returnedCode: returned, unit: 'seconds', count: 1 });
  while (traces.size > MAX_TRACES) traces.delete(traces.keys().next().value);
}
export const unitTraces = () => [...traces.values()];
