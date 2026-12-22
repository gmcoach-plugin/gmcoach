// 739: API 98 (live 21.12, 1.0.736–1.0.738): Speediance rejects READING a saved template that contains an exercise needing
// the Pilates Loops accessory (id 11) while GM Coach sends Versioncode 41000 (higher codes need a request signature,
// API 1004/1005). Writing succeeds, so a plan with such exercises cannot be verified after the write. 7/7 sessions with
// Pilates Loops → 98, 9/9 without → read OK (reference issue labatt/speediance-mcp#15). Deterministic: retry does not help.
// Rule: while the client code is ≤ 41000, exercises requiring these accessories are left out of automatic selection and
// rotation (warm-up, stretching, accessories); a plan that still contains one gets a preview warning; a read fallback from
// actionInfoList is marked partial and never verified.
import { MAX_UNSIGNED_VERSION_CODE } from './speediance-app-version.mjs';

export const PILATES_LOOPS_ACCESSORY_ID = 11;
export const READ_GATED_MAX_VERSION_CODE = 41000;
const GATED = Object.freeze([PILATES_LOOPS_ACCESSORY_ID]);

export function readGatedAccessoryIds(versionCode = MAX_UNSIGNED_VERSION_CODE) {
  return Number.isSafeInteger(versionCode) && versionCode > READ_GATED_MAX_VERSION_CODE ? [] : [...GATED];
}

/** true when a catalog row (requiredAccessoryIds or accessories[].id) needs a read-gated accessory. */
export function isReadGatedRow(row, gated = readGatedAccessoryIds()) {
  if (!row || typeof row !== 'object' || !gated.length) return false;
  const ids = [
    ...(Array.isArray(row.requiredAccessoryIds) ? row.requiredAccessoryIds : []),
    ...(Array.isArray(row.accessories) ? row.accessories.map(item => (item && typeof item === 'object' ? item.id : item)) : []),
  ];
  return ids.some(id => gated.includes(Number(id)));
}

/**
 * Exercises of session templates whose catalog rows need a read-gated accessory.
 * lookup: actionLibraryId → catalog row (or a function).
 */
export function readGatedExercises(templates, lookup, gated = readGatedAccessoryIds()) {
  if (!gated.length || !Array.isArray(templates)) return [];
  const find = typeof lookup === 'function' ? lookup : id => (lookup instanceof Map ? lookup.get(id) : null);
  const out = [];
  for (const template of templates) {
    const exercises = template?.plan?.exercises ?? template?.exercises ?? [];
    for (const exercise of Array.isArray(exercises) ? exercises : []) {
      const row = find(exercise?.actionLibraryId);
      if (isReadGatedRow(row, gated) || isReadGatedRow(exercise, gated)) out.push({ templateId: template.templateId ?? null, title: exercise.title ?? row?.title ?? null, actionLibraryId: exercise.actionLibraryId ?? null });
    }
  }
  return out;
}

export function readGatedWarning(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const titles = [...new Set(rows.map(row => row.title).filter(Boolean))].slice(0, 8);
  return {
    code: 'read_gated_accessory',
    accessoryId: PILATES_LOOPS_ACCESSORY_ID,
    exercises: titles,
    templates: [...new Set(rows.map(row => row.templateId).filter(Boolean))].slice(0, 16),
    message: 'Plan zawiera ćwiczenia z akcesorium Pilates Loops (' + titles.join(', ') + '). Speediance odrzuca ODCZYT takich szablonów kodem API 98 przy kodzie klienta ≤' + READ_GATED_MAX_VERSION_CODE + ', więc zapisu nie da się potwierdzić odczytem. Zamień je na inne pozycje dla tych samych grup albo zaakceptuj brak weryfikacji.',
  };
}

/**
 * Fallback read of a template from actionInfoList (order + ids only, no sets): always partial, never verified.
 */
export function partialReadFromActionInfoList(raw) {
  const list = Array.isArray(raw?.actionInfoList) ? raw.actionInfoList : Array.isArray(raw) ? raw : [];
  const exercises = list.filter(item => item && typeof item === 'object').map((item, index) => ({
    order: index + 1,
    actionLibraryId: Number.isSafeInteger(item.actionLibraryId) ? item.actionLibraryId : Number.isSafeInteger(item.id) ? item.id : null,
    ...(typeof (item.title ?? item.name) === 'string' ? { title: item.title ?? item.name } : {}),
  }));
  return { readStatus: 'partial', source: 'actionInfoList', verified: false, readComplete: false, writeAuthorized: false, exercises,
    note: 'Odczyt częściowy (API 98): tylko kolejność i identyfikatory ćwiczeń, bez serii. Nie jest to weryfikacja zapisu.' };
}
