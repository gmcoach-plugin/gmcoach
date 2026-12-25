// 745/13 (user's rule): an exercise added to saved templates of a cycle rotates between the blocks like every other exercise. The preview of
// the edit itself names a ready replacement for every next block (same movement, equipment of the cycle, the user's exclusions) and the
// blocks the addition does not cover yet. Advice only: it changes nothing and blocks nothing. Blocks are recognised by the cycle tag.
import { exerciseTraits, pickReplacement, titleKey } from './exercise-rotation.mjs';
import { parseTemplateName } from './cycle-template-names.mjs';
import { isTimedSet } from './catalog-units.mjs';

const sectionOf = row => ['warmup', 'stretching'].includes(row?.section) ? row.section : 'main';
const blockOf = parsed => parsed.deload ? 'deload' : parsed.weekFrom ? 'T' + parsed.weekFrom + (parsed.weekTo > parsed.weekFrom ? '-' + parsed.weekTo : '') : null;
/**
 * items: [{program_code, exercises, supersetBlocks}] of one preview; templates: [{code, name, actions:[{groupId, actionLibraryId}]}];
 * rows: catalog rows. → null (nothing added) or { rows, notes }
 */
export function planAddedRotation({ items, templates, rows, exclusions = [], kept = false }) {
  const byId = new Map(rows.map(row => [row.actionLibraryId, row])), byGroup = new Map(rows.map(row => [row.id, row])), byCode = new Map(templates.map(row => [String(row.code), row]));
  const rowOf = e => byId.get(Number(e?.actionLibraryId)) ?? byGroup.get(Number(e?.id ?? e?.groupId)) ?? null, groupId = e => Number(e?.id ?? e?.groupId);
  const added = items.flatMap(item => { const before = byCode.get(String(item.program_code)); if (!before) return []; const old = new Set(before.actions.map(groupId)); return (item.exercises ?? []).filter(e => !old.has(groupId(e))).map(exercise => ({ item, before, exercise })); });
  if (!added.length) return null;
  if (kept) return { status: 'kept', rows: [], notes: ['Bez rotacji dodanego ćwiczenia: wybór użytkownika.'] };
  const out = [], notes = new Set(), done = new Set();
  for (const { item, before, exercise } of added) {
    const parsed = parseTemplateName(before.name), title = exercise.title ?? rowOf(exercise)?.title ?? String(groupId(exercise));
    if (!parsed?.cycleTag || parsed.copyDate) { notes.add(`${title} w „${before.name}”: plan nie należy do cyklu z blokami, więc nie ma czego rotować.`); continue; }
    const original = rowOf(exercise), section = sectionOf(exercise); if (!original) { notes.add(`${title}: brak w katalogu konta, zostaje bez zamiennika.`); continue; }
    const traits = exerciseTraits(original, section), slot = [parsed.cycleTag, parsed.session, traits.family ?? titleKey(title), traits.region].join('|'); if (done.has(slot)) continue; done.add(slot);
    const same = row => { const other = row && exerciseTraits(row, section); return Boolean(other?.family) && other.family === traits.family && other.region === traits.region; };
    const plan = templates.map(row => ({ row, name: parseTemplateName(row.name) })).filter(({ name }) => name?.cycleTag === parsed.cycleTag && name.session === parsed.session && !name.copyDate)
      .sort((a, b) => a.name.deload - b.name.deload || (a.name.weekFrom ?? 99) - (b.name.weekFrom ?? 99) || String(a.row.code).localeCompare(String(b.row.code)));
    if (plan.filter(({ name }) => !name.deload).length < 2) { notes.add(`${title}: cykl ma jeden blok roboczy tej sesji, więc nie ma czego rotować.`); continue; }
    const accessories = new Set(plan.flatMap(({ row }) => [...row.actions, ...(items.find(x => String(x.program_code) === String(row.code))?.exercises ?? [])]).flatMap(e => rowOf(e)?.requiredAccessoryIds ?? []));
    const inSuperset = (item.supersetBlocks ?? []).some(block => (block.members ?? []).some(member => (member?.exerciseId ?? member) === (exercise.entryId ?? exercise.id)));
    const candidates = rows.map(row => ({ row, traits: exerciseTraits(row, section) })), history = []; let last = original;
    for (const [index, { row, name }] of plan.entries()) {
      const own = items.find(x => String(x.program_code) === String(row.code)), list = own?.exercises ?? row.actions, fresh = own ? list.filter(e => !row.actions.some(a => groupId(a) === groupId(e))) : [];
      const there = fresh.find(e => same(rowOf(e))), base = { program_code: String(row.code), block: blockOf(name), added: Boolean(there) };
      if (!there && row.actions.some(a => same(rowOf(a)))) continue; // this block already has such a movement of its own
      const write = (target, extra = {}) => { last = target; if (!there || groupId(there) !== target.id) out.push({ ...base, from: there ? rowOf(there)?.title ?? title : null, id: target.id, actionLibraryId: target.actionLibraryId, exercise: target.groupTitle ?? target.title, ...extra }); };
      if (index === 0) { write(there ? rowOf(there) : original, { why: 'pierwszy blok' }); history.push(exerciseTraits(last, section).key); continue; }
      if (name.deload) { write(last, { why: 'jak w ostatnim bloku roboczym, mniej serii' }); continue; }
      if (there && !history.includes(exerciseTraits(rowOf(there), section).key)) { last = rowOf(there); history.push(exerciseTraits(last, section).key); continue; } // already different from the earlier blocks
      const pick = pickReplacement({ original, originalTraits: traits, section, candidates, history, exclusions, allowedAccessories: accessories, sameSetup: inSuperset, timed: (exercise.sets ?? []).some(isTimedSet),
        usedIds: new Set(list.filter(e => e !== there).map(e => Number(e.actionLibraryId))), usedKeys: new Set(list.filter(e => e !== there).map(e => titleKey(rowOf(e)?.groupTitle ?? e.title ?? ''))), preferredIds: new Set([...byId.values()].filter(x => x.actionLibraryId % 10 === original.actionLibraryId % 10).map(x => x.actionLibraryId)) });
      if (pick.row) { write(pick.row, { why: pick.why }); history.push(pick.traits.key); }
      else if (pick.returned) { write(original, { why: pick.why }); history.push(traits.key); }
      else { if (!there) write(original, { why: 'to samo ćwiczenie' }); else last = rowOf(there); history.push(traits.key); notes.add(`${title}, ${base.block ?? row.name}: zostaje to samo ćwiczenie, ${pick.reason}.`); }
    }
  }
  if (!out.length && !notes.size) return null;
  return { status: out.length ? 'proposed' : 'nothing_to_change', rows: out.slice(0, 40), notes: [...notes].slice(0, 12),
    ...(out.length ? { how: 'Pokaż dodatek od razu z rotacją: w bloku ćwiczenie stałe, między blokami inne o tym samym ruchu; serie, powtórzenia, RIR i progres %1RM zostają. Ponów JEDEN podgląd (batch_items) ze wszystkimi blokami: from → exercise, a przy added=false dodaj ćwiczenie także tam. Potem jedna zgoda i jeden zapis. Gdy użytkownik nie chce rotacji: added_rotation:"kept".' } : {}) };
}
