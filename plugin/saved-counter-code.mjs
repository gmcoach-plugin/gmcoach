// 745/11: countType, the technical counter code of a saved row. It is metadata (completionMethod decides the unit), but for timed work every
// row of the real fixtures, sent and read back, with or without sides, has 2; so do all new writes. A timed row read with 1 therefore holds
// a wrong code: an edit writes 2, this is not a change of the dose, and the preview names it instead of hiding or blocking it.
import { resolveSavedTemplateSetUnit } from './saved-templates.mjs';
const cells = value => String(value ?? '').split(',').map(cell => cell.trim());
const expand = (value, count) => { const list = cells(value); return list.length === count ? list : list.length === 1 ? Array(count).fill(list[0]) : null; };
const sameList = (a, b, count) => { const x = expand(a, count), y = expand(b, count); return !!x && !!y && x.every((cell, i) => Number(cell) === Number(y[i])); };
/** The same timed work before and after, whose only counter difference is a wrong old code → {from, to}; else null. */
export function correctedCounterCode(before, after, metadata) {
  if (!before || !after || before.countType === undefined || before.countType === null || Number(before.groupId) !== Number(after.groupId) || Number(before.actionLibraryId) !== Number(after.actionLibraryId)) return null;
  const count = cells(after.setsAndReps).length, from = expand(before.countType, count), to = expand(after.countType, count);
  if (!from || !to || !from.every(cell => cell === '1' || cell === '2') || from.every(cell => cell === '2') || !to.every(cell => cell === '2')) return null;
  if (!sameList(before.setsAndReps, after.setsAndReps, count) || !sameList(before.leftRight ?? 0, after.leftRight ?? 0, count)) return null;
  for (const row of [before, after]) for (let i = 0; i < count; i++) if (resolveSavedTemplateSetUnit(row, i, count, undefined, false, metadata).unit !== 'seconds') return null;
  return { from: [...new Set(from)].join('/'), to: '2' };
}
/** Notes for the preview; rows are matched by exercise in their order, so an added exercise does not shift them. */
export function counterCodeNotes(before, after, { titleOf = () => null, metadataOf = () => undefined } = {}) {
  const key = row => row.groupId + ':' + row.actionLibraryId, waiting = new Map(), notes = [];
  for (const row of before.actionLibraryList) waiting.set(key(row), [...(waiting.get(key(row)) ?? []), row]);
  for (const row of after.actionLibraryList) {
    const old = waiting.get(key(row))?.shift(), hit = correctedCounterCode(old, row, metadataOf(row)); if (!hit) continue;
    notes.push({ field: 'countType', actionLibraryId: Number(row.actionLibraryId), exercise: titleOf(row) ?? null, from: hit.from, to: hit.to, note: `${titleOf(row) ?? 'Ćwiczenie na czas'}: techniczny kod licznika (countType) ${hit.from} → 2, jak w każdej serii na czas. Czas, strony i liczba serii bez zmian.` });
  }
  return notes;
}
