// 745: every member of a superset has the same number of sets (rounds) in every block. A set is added to the whole pair or to nobody.
// A circuit (3+ members or `circuit`) is left alone: only the circuit logic changes its rounds.
export const isCircuit = block => block?.circuit !== undefined && block.circuit !== null && block.circuit !== false || (block?.members ?? []).length > 2;
const idsOf = block => (block?.members ?? []).map(member => member?.exerciseId);

/** accepted add_set: Map 'template:entry' → extra sets; the partner gets the same. circuits lose it. → { added: [key], refused: [key] } */
export function pairExtraSets(extraSets, templates, splitSupersets = new Set()) {
  const added = [], refused = [];
  (Array.isArray(templates) ? templates : []).forEach((template, index) => {
    const groups = new Map();
    (Array.isArray(template?.exercises) ? template.exercises : []).forEach((row, i) => { const group = row?.superset?.group; if (group) groups.set(group, [...(groups.get(group) ?? []), { key: template.templateId + ':' + (Number.isSafeInteger(row.entryId) ? row.entryId : (index + 1) * 100 + i + 1), circuit: row.superset.circuit }]); });
    for (const members of groups.values()) {
      const keys = members.map(row => row.key), extra = Math.max(0, ...keys.map(key => extraSets.get(key) ?? 0));
      if (!extra || members.length < 2 || splitSupersets.has(template.templateId + ':' + keys.map(key => key.split(':').at(-1)).join('+'))) continue;
      if (members.length > 2 || members.some(row => row.circuit)) { for (const key of keys) if (extraSets.delete(key)) refused.push(key); continue; }
      for (const key of keys) if (extraSets.get(key) !== extra) { if (!extraSets.has(key)) added.push(key); extraSets.set(key, extra); }
    }
  });
  return { added, refused };
}

/** Sets named in the input, per block, before the server adds its own changes. */
export function givenSetCounts(blocks) {
  return new Map(blocks.map(block => [block, (block?.changes ?? []).filter(change => change && Number.isSafeInteger(change.sets) && change.sets > 0).map(({ templateId, exercise, sets }) => ({ templateId, exercise, sets }))]));
}

/**
 * Last step of the block changes. Unequal members: the count the user gave for one of them, else the smallest count (the set the server
 * gave to one member goes away). Two different counts given by the user stay (the plan check names them). → rows of what was aligned
 */
export function alignSupersetRounds({ templates, blocks, given, effectivePlans }) {
  const rows = [];
  for (const block of blocks) for (const template of templates) {
    if (!template.plan?.supersetBlocks?.length || Array.isArray(block?.templateIds) && !block.templateIds.includes(template.templateId)) continue;
    const pairs = template.plan.supersetBlocks.filter(group => !isCircuit(group)); if (!pairs.length) continue;
    const base = new Map(template.plan.exercises.map(row => [row.entryId, row.sets?.length ?? 0]));
    const plan = effectivePlans([template], (block.changes ?? []).filter(change => change && typeof change === 'object'))[0]?.plan; if (!plan) continue;
    const now = new Map(plan.exercises.map(row => [row.entryId, row]));
    for (const pair of pairs) {
      const ids = idsOf(pair); if (ids.length < 2 || ids.some(id => !now.get(id)?.sets?.length) || new Set(ids.map(id => base.get(id))).size > 1) continue; // unequal in the input itself
      const counts = ids.map(id => now.get(id).sets.length); if (new Set(counts).size < 2) continue;
      const own = ids.map(id => (given.get(block) ?? []).filter(row => (row.templateId === undefined || row.templateId === template.templateId) && (row.exercise === undefined || row.exercise === id)).at(-1)?.sets).filter(Number.isSafeInteger);
      if (new Set(own).size > 1) continue;
      const to = own[0] ?? Math.min(...counts);
      ids.forEach((id, i) => { if (counts[i] === to) return; block.changes = [...(block.changes ?? []), { templateId: template.templateId, exercise: id, sets: to }]; rows.push(`${template.templateId}.${block.blockId} ${now.get(id).title}: ${counts[i]}→${to}`); });
    }
  }
  return rows;
}
