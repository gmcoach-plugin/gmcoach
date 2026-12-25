// 726 (plan session 1.0.725: profile "superserie tylko bez zmiany wysokości wyciągów i sprzętu, wyjątek mata"; sessions
// over the 75 min limit, yet no superset proposed because the model could not tell which cable pairs share a setup):
// the server knows every exercise's setup from the catalog detail (isUseDevice, outPositionAiCourse = cable arm position,
// accessories, foldingStoolAngle; outPositionAiCourse equals the template readback outPositionShow on 86/86 saved
// exercises) and pairs exercises itself.
// Rules: mat/floor work (no cables) + any exercise = compatible; cable + cable only with the same known arm position, the
// same accessory set and the same bench angle; any unknown setup field = needs user confirmation (never guessed).
// A pair the user confirmed once is remembered per profile (confirmedPairs) and then counts as compatible.
import { equipmentOf } from './equipment-order.mjs';

/** Does the stored profile preference forbid supersets entirely? (free text, PL/EN) */
export function supersetsForbidden(preference) {
  const text = String(preference ?? '').toLowerCase();
  return /(bez superserii|żadnych superserii|zadnych superserii|nie chcę superserii|nie chce superserii|no supersets?|without supersets?)/.test(text);
}
export const pairKey = (a, b) => [Number(a), Number(b)].sort((x, y) => x - y).join('+');

/** Compatibility of two exercises for one superset from their setup rows ({isUseDevice, outPositionShow, accessories, foldingStoolAngle}). */
export function supersetPairCompatibility(metaA, metaB, { matA = false, matB = false } = {}) {
  const a = equipmentOf(metaA), b = equipmentOf(metaB);
  const matOf = (eq, flag) => flag || (eq !== null && eq.device === false);
  const aMat = matOf(a, matA), bMat = matOf(b, matB);
  if (aMat || bMat) {
    if ((aMat || a) && (bMat || b)) return { status: 'compatible', reason: 'ćwiczenie na macie/bez wyciągu + drugie ćwiczenie: wyciąg się nie zmienia', setupKey: 'mat' };
    return { status: 'needs_confirmation', reason: 'brak danych o ustawieniu drugiego ćwiczenia' };
  }
  if (!a || !b) return { status: 'needs_confirmation', reason: 'brak danych o ustawieniu (wysokość wyciągu, akcesorium) co najmniej jednego ćwiczenia' };
  if (a.position === null || b.position === null) return { status: 'needs_confirmation', reason: 'nieznana wysokość wyciągu' };
  if (a.position !== b.position) return { status: 'incompatible', reason: `różna wysokość wyciągu (${a.position} vs ${b.position})` };
  const sameAccessories = a.accessories.size === b.accessories.size && [...a.accessories].every(id => b.accessories.has(id));
  if (!sameAccessories) return { status: 'incompatible', reason: 'różne akcesoria/uchwyty' };
  if ((a.angle ?? null) !== (b.angle ?? null)) return { status: a.angle === null || b.angle === null ? 'needs_confirmation' : 'incompatible', reason: 'różny lub nieznany kąt ławki' };
  return { status: 'compatible', reason: `ta sama wysokość wyciągu (${a.position}) i te same akcesoria`, setupKey: `p${a.position}` };
}

/**
 * Superset proposals for the main part of templates of a compiled cycle (sessionTemplates[].plan.exercises).
 * Pairs of different exercises with the same number of sets, outside existing supersets and drop sets; at most
 * maxPerTemplate per template, compatible and biggest saving first. setupOf(exercise) → setup row or null.
 */
export function proposeSupersets(args, { setupOf, templateIds, preference, confirmedPairs = new Set(), maxPerTemplate = 2, keepApart = () => false } = {}) {
  const suggestions = [], confirmations = [];
  if (supersetsForbidden(preference) || typeof setupOf !== 'function') return { suggestions, confirmations };
  for (const template of Array.isArray(args?.sessionTemplates) ? args.sessionTemplates : []) {
    const templateId = template?.templateId;
    if (templateIds && !templateIds.has(templateId)) continue;
    const inSuperset = new Set((template.plan?.supersetBlocks ?? []).flatMap(block => (block.members ?? []).map(member => member.exerciseId)));
    const main = (template.plan?.exercises ?? []).filter(exercise => exercise?.section === 'main' && Number.isSafeInteger(exercise.entryId) && !inSuperset.has(exercise.entryId) && Array.isArray(exercise.sets) && exercise.sets.length && !exercise.sets.some(set => set?.dropSet));
    const pairs = [];
    for (let i = 0; i < main.length; i++) for (let j = i + 1; j < main.length; j++) {
      const a = main[i], b = main[j];
      if (a.id === b.id || a.sets.length !== b.sets.length || keepApart(a, b)) continue; // 745: keepApart = two main lifts of a strength plan
      let result = supersetPairCompatibility(setupOf(a), setupOf(b), { matA: a.loadType === 'bodyweight', matB: b.loadType === 'bodyweight' });
      if (result.status === 'incompatible') continue;
      if (result.status === 'needs_confirmation' && confirmedPairs.has(pairKey(a.actionLibraryId, b.actionLibraryId))) result = { status: 'compatible', reason: 'para potwierdzona wcześniej przez użytkownika', setupKey: 'confirmed' };
      // 727: as Speediance counts the wire rests — in every round A rests 1 s (transition) and B keeps its own rest (742; was: 90 s
      // serializer default) instead of their own rests (the estimator sessionWorkSeconds counts the same).
      const savedSeconds = Math.max(0, a.sets.reduce((sum, set, i) => sum + (set?.restSeconds ?? 90) - 1, 0));
      pairs.push({ a, b, result, savedSeconds });
    }
    pairs.sort((x, y) => (x.result.status === 'compatible' ? 0 : 1) - (y.result.status === 'compatible' ? 0 : 1) || y.savedSeconds - x.savedSeconds);
    const used = new Set();
    let count = 0;
    for (const pair of pairs) {
      if (count >= maxPerTemplate || used.has(pair.a.entryId) || used.has(pair.b.entryId)) continue;
      used.add(pair.a.entryId); used.add(pair.b.entryId); count++;
      const row = { id: `superset:${templateId}:${pair.a.entryId}+${pair.b.entryId}`, code: 'superset_time', proposal: `${templateId}: superseria ${pair.a.title} + ${pair.b.title} (${pair.a.sets.length} rund)`, savedMinutes: Math.round(pair.savedSeconds / 60), reason: pair.result.reason, pair: pairKey(pair.a.actionLibraryId, pair.b.actionLibraryId) };
      if (pair.result.status === 'compatible') suggestions.push(row);
      else confirmations.push({ ...row, requiresUserConfirmation: true, question: `Czy ${pair.a.title} i ${pair.b.title} robisz bez zmiany wysokości wyciągu i uchwytu? (${pair.result.reason}). Tak = acceptSuggestions:["${row.id}"] (zapamiętam tę parę).` });
    }
  }
  return { suggestions, confirmations };
}

/** Apply accepted superset:<template>:<entryA>+<entryB> to the compact input (templates[].exercises[]): B right after A, same group and setupKey. */
export function applySupersetSuggestions(input) {
  const ids = (Array.isArray(input?.acceptSuggestions) ? input.acceptSuggestions : []).filter(id => typeof id === 'string' && /^superset:/.test(id));
  if (!ids.length || !Array.isArray(input.templates)) return { input, applied: [], notApplied: [] };
  // 727 (live 1.0.726: superset:GB1:309+310 ×4 → suggestion_not_applied): proposal ids carry the compiled entryIds, which
  // the compact input usually leaves implicit ((template index + 1) × 100 + exercise index + 1, as compileTemplate) — freeze
  // them first, like applyExerciseSuggestions; before, no exercise of the input matched.
  const templates = input.templates.map((t, ti) => (t && typeof t === 'object' && Array.isArray(t.exercises)) ? { ...t, exercises: t.exercises.map((e, i) => (e && typeof e === 'object') ? { ...e, ...(Number.isSafeInteger(e.entryId) ? {} : { entryId: (ti + 1) * 100 + i + 1 }) } : e) } : t);
  const applied = [], notApplied = [];
  for (const id of ids) {
    const m = /^superset:([A-Za-z0-9._-]+):(\d+)\+(\d+)$/.exec(id);
    const t = m ? templates.find(row => row?.templateId === m[1]) : null;
    const ai = t ? t.exercises.findIndex(e => e?.entryId === Number(m[2])) : -1, bi = t ? t.exercises.findIndex(e => e?.entryId === Number(m[3])) : -1;
    if (!t || ai < 0 || bi < 0 || t.exercises[ai].superset || t.exercises[bi].superset) { notApplied.push({ code: 'suggestion_not_applied', suggestion: id, reason: !t ? 'nie ma takiego szablonu w templates' : (ai < 0 || bi < 0) ? 'nie ma ćwiczenia o tym entryId w szablonie (weź id z bieżącego needsAttention.supersets)' : 'ćwiczenie jest już w superserii' }); continue; }
    const superset = { group: 'S' + m[2], setupKey: `gm-${m[2]}-${m[3]}` };
    const [b] = t.exercises.splice(bi, 1);
    const at = t.exercises.findIndex(e => e?.entryId === Number(m[2]));
    t.exercises[at] = { ...t.exercises[at], superset };
    t.exercises.splice(at + 1, 0, { ...b, superset });
    applied.push({ suggestion: id, templateId: m[1], entries: [Number(m[2]), Number(m[3])] });
  }
  return { input: { ...input, templates }, applied, notApplied };
}

/** Treat setup keys as labels. Verify the physical configuration for every pair. */
export async function assertSupersetSetupCompatibility(blocks, exercises, lookup) {
  const membersByEntry = new Map(exercises.map(exercise => [exercise.entryId, exercise]));
  const setups = new Map();
  for (const [index, block] of blocks.entries()) {
    const members = [];
    for (const member of block.members) {
      const exercise = membersByEntry.get(member.exerciseId);
      if (!exercise) throw new Error('Superseria wskazuje nieznaną pozycję planu.');
      if (!setups.has(exercise.actionLibraryId)) {
        setups.set(exercise.actionLibraryId, await lookup(exercise));
      }
      members.push(setups.get(exercise.actionLibraryId));
    }
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i], b = members[j];
        const sameSetup = a && b &&
          [a, b].every(row => [0, 1].includes(row.isUseDevice) && typeof row.accessories === 'string') &&
          (a.isUseDevice === b.isUseDevice ||
            [a, b].some(row => row.isUseDevice === 0 && !row.accessories && !row.foldingStoolAngle));
        const result = sameSetup
          ? supersetPairCompatibility(a, b)
          : { status: 'needs_confirmation', reason: 'brak zgodności sprzętu lub danych katalogowych' };
        const bothNonCable = sameSetup && a.isUseDevice === 0 && b.isUseDevice === 0;
        if (result.status !== 'compatible' || (bothNonCable &&
          (a.accessories !== b.accessories || a.foldingStoolAngle !== b.foldingStoolAngle))) {
          throw Object.assign(new Error(`Superseria ${index + 1}: ${bothNonCable ? 'różne ustawienia sprzętu' : result.reason}. Użyj serii osobnych lub zgodnej pary.`), {guardCode: 'superset_setup_mismatch'});
        }
      }
    }
  }
}
