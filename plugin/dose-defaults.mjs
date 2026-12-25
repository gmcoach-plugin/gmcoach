// 745: the one place where the server decides default doses of a compiled cycle, always in this order:
//   1. a server-chosen %1RM that does not fit its reps and RIR          (percent_matched)
//   2. ONE reduction for repeated work on the same muscle in a session  (same_muscle_dose): superset partner OR later exercise
//   3. isolation progress in every working block                        (isolation_progress)
//   4. a lighter first week after a real training break                 (return_week)
// and the weekly volume check against the previous plan (volume_jump). Every step starts from the input and measures against the
// level the preset gives for these reps and RIR, never against an already reduced value, so nothing adds up and the same draft
// always gives the same plan. Values given in the input are not changed here: a mismatch is only named (dose_note).
import { allowedPercents, validateReferenceClientRmLevel } from './program-payload.mjs';
import { carefulEntry } from './pain-plan.mjs';
import { doseFeasible, doseRirGap } from './training-cycle-prescription.mjs';
import { inferSmartRmPresetName, isBodyCompositionGoal } from './goal-preset-routing.mjs';
import { effectivePercent1RM } from './cycle-session-templates.mjs';

/**
 * All numbers of these rules. Source of the scale: the reps–RIR–%1RM table in training-cycle-prescription.mjs (published coaching
 * table). Everything below is a COACHING DECISION, not a study result: research supports progressive overload, fewer reps in
 * later work of a tired muscle and the loss of performance after longer breaks, but gives no such exact numbers.
 */
export const DOSE_RULES = Object.freeze({
  // 1RM formulas differ by several reps between people and exercises: only a clear mismatch is corrected.
  tooHardReps: 3, tooLightReps: 4,
  // isolation: one load step per block, with 1–2 reps fewer at the same RIR; 3 fewer only when nothing else is realistic by the table
  stepMinPp: 2, stepMaxPp: 5, stepRepsDown: [1, 2], stepRepsDownLast: 3, kgStepFactor: 1.04, kgMaxReps: 15,
  // small single-joint work (raises, rear delts, curls, extensions, wrists, flyes, abduction, leg curls/extensions), every goal: never under
  // 10 reps by the server; wrists, side and rear delts stay at 12+ as long as a load step allows it. Then a set, then the last set 1 RIR closer.
  minReps: 10, preferReps: Object.freeze({ forearm: 12, lateral_delt: 12, rear_delt: 12 }), addSetsPerMuscle: 2, weeklySetsMax: 20,
  // an added set keeps push:pull inside the 0.67–1.5 of the quality check, with a margin
  pushPull: Object.freeze([0.72, 1.4]),
  // the second exercise of a superset for the same muscle / a later exercise for the same muscle in the session
  supersetSame: Object.freeze({ minPp: 5, maxPp: 10, repsDown: 2 }), laterSame: Object.freeze({ minPp: 3, maxPp: 6, repsDown: 1 }),
  // the first week after a break
  breakDays: 14, returnFactor: 0.9,
  // weekly sets of one muscle: at most +20% (or +2 sets) per working block
  volumeStep: 0.2, volumeStepSets: 2, volumeMinSets: 2,
  // from this age, and for beginners: no added sets above the main lifts, two sets of wrist work without a lower RIR
  olderAge: 60
});
export const isBeginner = level => /begin|novice|pocz[aą]t/i.test(String(level ?? ''));
/** Beginner or 60+: the careful version of the server's own additions. */
export const isCarefulStart = ({ experienceLevel, ageYears } = {}) => isBeginner(experienceLevel) || Number(ageYears) >= DOSE_RULES.olderAge;
/** Weekly sets of the large muscles the plan trains: {least, most}; no large muscle = no limit. */
export function largeMuscleSets(weekly) {
  const rows = [['chest'], ['back'], ['quads'], ['hamstrings', 'glutes_hamstrings', 'glutes']].map(names => names.reduce((sum, name) => sum + (weekly[name] ?? 0), 0)).filter(count => count > 0);
  return rows.length ? { least: Math.min(...rows), most: Math.max(...rows) } : { least: Infinity, most: Infinity };
}
/** Rows of these rules in autoFixes. */
export const DOSE_FIX_CODES = new Set(['percent_matched', 'same_muscle_dose', 'isolation_progress', 'return_week', 'volume_jump', 'volume_history_missing', 'dose_note']);
const DOSE_KEYS = ['sets', 'reps', 'percent1RM', 'rir', 'weight', 'preset'];
const HOLD_TEXT = /(?:izolacj|isolation|akcesori|accessor)[^.;]*(?:bez zmian|bez progres|utrzym|nie zmienia|no progress|unchanged|hold)|(?:bez progres|utrzym|no progress|hold)[^.;]*(?:izolacj|isolation|akcesori|accessor)/i;
const DELOAD_TEXT = /deload|odci[aą][zż]|roztrenow/i;
const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const work = sets => sets.map((set, index) => ({ set, index })).filter(({ set }) => set.dropSet !== true);
const isReps = exercise => exercise.section === 'main' && exercise.sets?.some(set => set.dropSet !== true) && exercise.sets.every(set => set.unit === 'reps') && ['smart-rm', 'customize-manual'].includes(exercise.loadType);
const isRampUp = exercise => work(exercise.sets).some(({ set }) => set.rirTarget >= 4);
const levelsOf = preset => { try { return allowedPercents(preset.toLowerCase()); } catch { return []; } };
const doseText = (set, percent) => `${set.reps}×${Number.isFinite(set.weight) ? set.weight + ' ' + (set.weightUnit ?? 'kg') : percent + '%'}`;
const firstWeek = block => Math.min(...block.weeks);

/** Largest number of weekly sets of a muscle in the working block with this index (0 = first), from the previous weekly sets. */
export function volumeCap(previousSets, blockIndex) { return previousSets + (blockIndex + 1) * Math.max(DOSE_RULES.volumeStepSets, Math.ceil(previousSets * DOSE_RULES.volumeStep)); }

/**
 * helpers: movementPattern(title), isIsolation(title), effectivePlans(templates, changes) → [{templateId, plan}], strengthGoal.
 * ctx: isoTimeOff (Set 'template.block': no longer sessions), trainingBreak {days, lastTraining}, previousVolume {status, weekly, source}.
 * Changes templates and blocks of the compiled cycle in place; → { autoFixes, corrected, timeSessions, returnWeek }.
 */
export function applyDoseDefaults({ input, templates, blocks, goal = '', ctx = {}, helpers }) {
  const { movementPattern, isIsolation, effectivePlans, strengthGoal = false } = helpers;
  const staged = new Set(); // template|entry with fewer sets by volume:ramp: every block then has its own number of sets
  const autoFixes = [], notes = [], corrected = new Set(), timeSessions = new Set(), server = new WeakSet();
  const accepted = Array.isArray(input.acceptSuggestions) ? input.acceptSuggestions : [];
  const raws = new Map();
  (Array.isArray(input.templates) ? input.templates : []).forEach((template, index) => (Array.isArray(template?.exercises) ? template.exercises : []).forEach((raw, i) => { if (isObj(raw)) raws.set(template.templateId + '|' + (Number.isSafeInteger(raw.entryId) ? raw.entryId : (index + 1) * 100 + i + 1), raw); }));
  const given = (key, field) => { const raw = raws.get(key); return raw?.[field] !== undefined || (Array.isArray(raw?.rows) && raw.rows.some(row => row?.[field] !== undefined && row?.technique !== 'dropSet' && row?.dropSet !== true)); };
  const presetOf = exercise => exercise.smartRmPresetName ?? inferSmartRmPresetName(goal) ?? 'Gain Muscle';
  const percentOf = (exercise, set) => exercise.loadType === 'smart-rm' ? effectivePercent1RM(set, presetOf(exercise))?.percent1RM : undefined;
  const autoOf = (exercise, set) => { const { percent1RM: _p, ...rest } = set; return percentOf(exercise, rest); };
  const fits = (exercise, reps) => { if (exercise.loadType !== 'smart-rm') return reps >= 1 && reps <= 30; try { validateReferenceClientRmLevel({ reps, presetName: presetOf(exercise) }); return true; } catch { return false; } };
  const mismatch = (exercise, set, percent) => { const gap = doseRirGap(percent, set.reps, set.rirTarget); return gap === null ? null : gap <= -DOSE_RULES.tooHardReps ? 'hard' : gap >= DOSE_RULES.tooLightReps ? 'light' : null; };
  /** Level 5–10 (3–6) pp under the level of fresh work; null = the preset has none. */
  const reducedLevel = (exercise, set, rule) => { const fresh = autoOf(exercise, set); return Number.isFinite(fresh) ? levelsOf(presetOf(exercise)).filter(p => p <= fresh - rule.minPp && p >= fresh - rule.maxPp).at(-1) ?? null : null; };
  /** A drop set stays lighter than the set before it; false = its given load does not allow the change. */
  const dropFits = (exercise, key, percentAt) => {
    const next = new Map();
    for (const [index, set] of exercise.sets.entries()) {
      if (set.dropSet !== true || !Number.isFinite(set.percent1RM)) continue;
      const before = next.get(index - 1) ?? (exercise.sets[index - 1].dropSet === true ? exercise.sets[index - 1].percent1RM : percentAt(index - 1));
      if (!Number.isFinite(before) || set.percent1RM < before) continue;
      const raw = raws.get(key), own = raw?.rows?.[index]?.percent1RM !== undefined || raw?.percent1RM !== undefined;
      const below = levelsOf(presetOf(exercise)).filter(p => p < before), to = below.filter(p => p <= before - 10).at(-1) ?? below.at(-1);
      if (own || !Number.isFinite(to)) return null;
      next.set(index, to);
    }
    return next;
  };
  const setPercents = (exercise, key, targets, reason) => {
    const drops = dropFits(exercise, key, index => targets.get(index) ?? percentOf(exercise, exercise.sets[index]));
    if (drops === null) return false;
    for (const [index, to] of targets) { const set = exercise.sets[index], from = percentOf(exercise, set); set.percent1RM = to; set.percentReason = `${reason}: %1RM ${from}→${to}`.slice(0, 200); }
    for (const [index, to] of drops) exercise.sets[index].percent1RM = to;
    return true;
  };

  // ---------- 1 and 2: the doses of the templates ----------
  const matched = [], reduced = [], kindOf = new Map();
  for (const template of templates) {
    const main = template.plan.exercises.filter(exercise => exercise.section === 'main' && exercise.sets?.length);
    const groups = (template.plan.supersetBlocks ?? []).map(block => (block.members ?? []).map(member => member.exerciseId));
    const seen = new Map();
    for (const exercise of main) {
      const key = template.templateId + '|' + exercise.entryId, name = `${template.templateId} ${exercise.title}`;
      if (exercise.loadType === 'smart-rm' && isReps(exercise) && !isRampUp(exercise)) {
        const wrong = work(exercise.sets).filter(({ set }) => mismatch(exercise, set, percentOf(exercise, set)) && Number.isFinite(set.percent1RM) && autoOf(exercise, set) !== set.percent1RM);
        if (wrong.length) {
          const { set } = wrong[0], from = percentOf(exercise, set), to = autoOf(exercise, set), what = mismatch(exercise, set, from) === 'hard' ? 'za ciężko' : 'za lekko';
          if (given(key, 'percent1RM')) notes.push(`${name}: ${set.reps} powt. przy ${from}% i RIR ${set.rirTarget} = ${what}; pasuje ${to}%`);
          else if (setPercents(exercise, key, new Map(wrong.map(({ set: row, index }) => [index, autoOf(exercise, row)])), 'zgodność z powtórzeniami i RIR')) { corrected.add(key); matched.push(`${name}: ${set.reps} powt. RIR ${set.rirTarget} ${from}→${to}% (${what})`); }
        }
      }
      const { muscle } = movementPattern(exercise.title);
      if (['other', 'core'].includes(muscle)) continue;
      const earlier = seen.get(muscle) ?? [];
      const partners = groups.find(ids => ids.includes(exercise.entryId)) ?? [];
      const partner = earlier.find(row => partners.includes(row.entryId)), kind = partner ? 'superset' : earlier.length ? 'later' : null;
      seen.set(muscle, [...earlier, exercise]);
      if (!kind || !isReps(exercise) || isRampUp(exercise)) continue;
      const rule = kind === 'superset' ? DOSE_RULES.supersetSame : DOSE_RULES.laterSame, after = (partner ?? earlier[0]).title;
      const why = kind === 'superset' ? `w superserii po ${after} (ta sama partia)` : `po ${after} (ta sama partia)`;
      kindOf.set(key, rule);
      const rows = work(exercise.sets), first = rows[0].set, before = percentOf(exercise, first);
      if (exercise.loadType === 'smart-rm') {
        const targets = rows.map(({ set, index }) => [index, reducedLevel(exercise, set, rule), percentOf(exercise, set)]);
        if (targets.every(([, to, now]) => to !== null && now <= to)) continue; // already as light as that
        if (!given(key, 'percent1RM') && targets.every(([, to]) => to !== null) && setPercents(exercise, key, new Map(targets.filter(([, to, now]) => now > to).map(([index, to]) => [index, to])), (kind === 'superset' ? 'druga w superserii na tę samą partię' : 'kolejne ćwiczenie na tę samą partię'))) { reduced.push(`${name}: ${before}→${percentOf(exercise, first)}% ${why}`); continue; }
      }
      if (!given(key, 'reps') && rows.every(({ set }) => fits(exercise, set.reps - rule.repsDown) && (!isIsolation(exercise.title) || set.reps - rule.repsDown >= DOSE_RULES.minReps))) {
        const from = first.reps;
        for (const { set } of rows) { if (exercise.loadType === 'smart-rm') { const now = percentOf(exercise, set); if (!Number.isFinite(set.percent1RM) && Number.isFinite(now)) { set.percent1RM = now; set.percentReason = 'mniej powtórzeń przy tym samym %1RM (ta sama partia wcześniej)'; } } set.reps -= rule.repsDown; }
        reduced.push(`${name}: ${from}→${first.reps} powt. ${why}`);
      } else notes.push(`${name}: ${why}; dawka podana jawnie, więc bez zmiany (zwykle ${rule.minPp}–${rule.maxPp} pp lżej albo ${rule.repsDown} powt. mniej)`);
    }
    if (strengthGoal) for (const ids of groups) {
      const mains = main.filter(exercise => ids.includes(exercise.entryId) && isReps(exercise) && !isIsolation(exercise.title));
      if (mains.length > 1) notes.push(`${template.templateId}: ${mains.map(exercise => exercise.title).join(' + ')} w superserii przy celu siłowym; lepiej robić główne boje osobno, z pełną przerwą`);
    }
  }

  // ---------- working blocks ----------
  const deloadWeek = isObj(input.deload) ? input.deload.week : isObj(input.organization?.deloadPolicy) ? input.organization.deloadPolicy.week : undefined;
  const rawBlock = id => (Array.isArray(input.blocks) ? input.blocks : []).find(block => block?.blockId === id);
  const working = blocks.filter(block => Array.isArray(block?.weeks) && block.weeks.length && block.weeks.every(Number.isSafeInteger) && block.weeks.some(week => week !== deloadWeek) && !DELOAD_TEXT.test(String(block.blockId))).sort((a, b) => firstWeek(a) - firstWeek(b));
  const includes = (block, id) => !Array.isArray(block.templateIds) || block.templateIds.includes(id);
  const plans = new Map(); // one expansion per template and state of the block changes
  const planIn = (block, template) => {
    const key = template.templateId + '|' + block.blockId, hit = plans.get(key); if (hit && hit.changes === block.changes) return hit.plan;
    const plan = effectivePlans([template], (block.changes ?? []).filter(isObj))[0]?.plan ?? null; plans.set(key, { changes: block.changes, plan }); return plan;
  };
  const changesOf = (block, templateId, entryId) => (block.changes ?? []).filter(change => isObj(change) && (change.templateId === undefined || change.templateId === templateId) && (change.exercise === undefined || change.exercise === entryId));
  /** Changes of the input that set the dose of the work sets (a change of the drop set alone does not count). */
  const explicitIn = (block, templateId, exercise) => changesOf(block, templateId, exercise.entryId).filter(change => !server.has(change) && DOSE_KEYS.some(field => change[field] !== undefined) && !(Array.isArray(change.setIndexes) && change.setIndexes.length && change.setIndexes.every(i => exercise.sets[i - 1]?.dropSet === true)));
  const addChange = (block, change) => { server.add(change); block.changes = [...(block.changes ?? []), change]; };
  /** Absolute dose of the work sets; one change when all are equal. */
  const writeDose = (block, templateId, exercise, states, reason) => {
    const rows = work(exercise.sets), hasDrop = rows.length !== exercise.sets.length, where = { templateId, exercise: exercise.entryId };
    if (!hasDrop && states.length !== rows.length) addChange(block, { ...where, sets: states.length });
    const groupsOf = new Map();
    states.forEach((state, i) => { const index = states.length === rows.length ? rows[i].index + 1 : i + 1, id = [state.reps, state.percent, state.weight, state.rir].join('|'); groupsOf.set(id, { state, indexes: [...(groupsOf.get(id)?.indexes ?? []), index] }); });
    for (const { state, indexes } of groupsOf.values()) addChange(block, { ...where, ...(groupsOf.size > 1 || hasDrop ? { setIndexes: indexes } : {}), reps: state.reps,
      ...(Number.isFinite(state.percent) ? { percent1RM: state.percent, percentReason: reason } : {}), ...(Number.isFinite(state.weight) ? { weight: state.weight, ...(state.weightUnit ? { weightUnit: state.weightUnit } : {}) } : {}), ...(Number.isSafeInteger(state.rir) && rows.some(({ set }) => set.rirTarget !== state.rir) ? { rir: state.rir } : {}) });
  };
  const statesOf = exercise => work(exercise.sets).map(({ set }) => ({ reps: set.reps, percent: percentOf(exercise, set), weight: set.weight, weightUnit: set.weightUnit, rir: set.rirTarget }));

  // 1 in the blocks: new reps/RIR of a block at a %1RM the server chose for other reps
  for (const block of working) for (const template of templates) {
    if (!includes(block, template.templateId) || !(block.changes ?? []).some(change => isObj(change) && (change.reps !== undefined || change.rir !== undefined))) continue;
    for (const exercise of planIn(block, template)?.exercises ?? []) {
      const key = template.templateId + '|' + exercise.entryId, own = explicitIn(block, template.templateId, exercise);
      if (exercise.loadType !== 'smart-rm' || !isReps(exercise) || isRampUp(exercise) || !own.some(change => change.reps !== undefined || change.rir !== undefined)) continue;
      const wrong = work(exercise.sets).filter(({ set }) => Number.isFinite(set.percent1RM) && mismatch(exercise, set, set.percent1RM)); if (!wrong.length) continue;
      const { set } = wrong[0], rule = kindOf.get(key), wanted = row => (rule ? reducedLevel(exercise, row, rule) : null) ?? autoOf(exercise, row), to = wanted(set);
      if (to === set.percent1RM) continue;
      const text = `${template.templateId}.${block.blockId} ${exercise.title}: ${set.reps} powt. RIR ${set.rirTarget} `;
      if (given(key, 'percent1RM') || own.some(change => change.percent1RM !== undefined)) { notes.push(`${text}przy ${set.percent1RM}% = ${mismatch(exercise, set, set.percent1RM) === 'hard' ? 'za ciężko' : 'za lekko'}; pasuje ${to}%`); continue; }
      const byLevel = new Map(); for (const { set: row, index } of wrong) byLevel.set(wanted(row), [...(byLevel.get(wanted(row)) ?? []), index + 1]);
      if (dropFits(exercise, key, index => wrong.some(row => row.index === index) ? wanted(exercise.sets[index]) : percentOf(exercise, exercise.sets[index]))?.size !== 0) continue;
      for (const [level, setIndexes] of byLevel) addChange(block, { templateId: template.templateId, exercise: exercise.entryId, setIndexes, percent1RM: level, percentReason: `zgodność z powtórzeniami i RIR: %1RM ${set.percent1RM}→${level}` });
      matched.push(`${text}${set.percent1RM}→${to}%`);
    }
  }

  // ---------- weekly volume against the previous plan ----------
  const previousVolume = ctx.previousVolume?.status === 'known' ? ctx.previousVolume.weekly : null;
  const weeklySets = block => { const out = {}; for (const template of templates) if (includes(block, template.templateId)) for (const exercise of planIn(block, template)?.exercises ?? []) if (exercise.section === 'main') { const { muscle } = movementPattern(exercise.title); if (muscle !== 'other') out[muscle] = (out[muscle] ?? 0) + work(exercise.sets).length; } return out; };
  if (ctx.previousVolume?.status === 'missing') autoFixes.push({ code: 'volume_history_missing', reason: ctx.previousVolume.reason, note: 'Skoku objętości nie porównano: brak pełnych danych o seriach poprzedniego planu lub wykonania. Serwer nie zgaduje.' });
  if (previousVolume && working.length) {
    const jumps = [], ramp = accepted.includes('volume:ramp');
    working.forEach((block, index) => {
      const now = weeklySets(block);
      for (const [muscle, count] of Object.entries(now)) {
        const before = previousVolume[muscle]; if (!(before > 0)) continue;
        const cap = volumeCap(before, index); if (count <= cap) continue;
        let total = count, moved = true;
        // with consent: one set less per exercise, from the last exercise, never under two sets, supersets and drop sets untouched
        while (ramp && total > cap && moved) {
          moved = false;
          for (const template of [...templates].reverse()) if (includes(block, template.templateId)) for (const exercise of [...(planIn(block, template)?.exercises ?? [])].reverse()) {
            if (total <= cap || exercise.section !== 'main' || movementPattern(exercise.title).muscle !== muscle || exercise.sets.length <= DOSE_RULES.volumeMinSets || exercise.sets.some(set => set.dropSet === true)) continue;
            if ((template.plan.supersetBlocks ?? []).some(row => (row.members ?? []).some(member => member.exerciseId === exercise.entryId)) || explicitIn(block, template.templateId, exercise).some(change => change.sets !== undefined)) continue;
            addChange(block, { templateId: template.templateId, exercise: exercise.entryId, sets: exercise.sets.length - 1 }); staged.add(template.templateId + '|' + exercise.entryId); total--; moved = true;
          }
        }
        jumps.push({ blockId: block.blockId, muscle, previous: before, sets: count, suggested: cap, ...(ramp ? { applied: total } : {}) });
      }
    });
    if (jumps.length) autoFixes.push({ code: 'volume_jump', source: ctx.previousVolume.source, rows: jumps.slice(0, 8), count: jumps.length, note: ramp ? 'Serie dokładane stopniowo (najwyżej +20% albo +2 serie na blok).' : 'Serie na tydzień rosną szybciej niż +20% (albo +2) na blok względem poprzedniego treningu. Liczba serii jest podana jawnie, więc została; stopniowe dokładanie: acceptSuggestions ["volume:ramp"].' });
  }

  const sideSets = block => { const out = { push: 0, pull: 0 }; for (const template of templates) if (includes(block, template.templateId)) for (const exercise of planIn(block, template)?.exercises ?? []) if (exercise.section === 'main') { const { side } = movementPattern(exercise.title); if (side in out) out[side] += work(exercise.sets).length; } return out; };
  const unbalances = (block, side) => { const now = sideSets(block); if (!(side in now) || !now.push || !now.pull) return false; const ratio = (now.push + (side === 'push')) / (now.pull + (side === 'pull')); return side === 'push' ? ratio > DOSE_RULES.pushPull[1] : ratio < DOSE_RULES.pushPull[0]; };

  // ---------- 3: isolation progress ----------
  const progress = [], held = [], addedSets = new Map(), beginner = isBeginner(ctx.experienceLevel), careful = isCarefulStart(ctx), noAddedSets = isBodyCompositionGoal(goal);
  // block|template|entry whose dose is decided here: an accepted prog:<block> does not move it a second time
  const settled = new Set();
  const step = (exercise, states, { block, index, template, added, startReps }) => {
    const levels = levelsOf(presetOf(exercise)), key = template.templateId + '.' + block.blockId;
    const loadStep = (state, rirDown = 0) => {
      if (exercise.loadType === 'customize-manual') {
        if (!Number.isFinite(state.weight) || state.weight <= 0 || state.reps - 1 < DOSE_RULES.minReps) return null;
        const unit = state.weight <= 10 ? 0.5 : 1; return { ...state, reps: state.reps - 1, weight: Math.max(state.weight + unit, Math.round(state.weight * DOSE_RULES.kgStepFactor / unit) * unit) };
      }
      if (!Number.isFinite(state.percent)) return null;
      const up = levels.filter(p => p >= state.percent + DOSE_RULES.stepMinPp && p <= state.percent + DOSE_RULES.stepMaxPp).reverse(), gap = Math.min(0, doseRirGap(state.percent, state.reps, state.rir) ?? 0), rir = rirDown ? state.rir - 1 : state.rir;
      for (const floor of new Set([Math.max(DOSE_RULES.minReps, DOSE_RULES.preferReps[movementPattern(exercise.title).pattern] ?? 0), DOSE_RULES.minReps])) for (const [strict, downs] of [[true, [...DOSE_RULES.stepRepsDown, DOSE_RULES.stepRepsDownLast]], [false, DOSE_RULES.stepRepsDown]]) for (const down of downs) for (const percent of up) { const reps = state.reps - down; if (reps >= floor && fits(exercise, reps) && (doseFeasible(percent, reps, rir) || (!strict && loose && (doseRirGap(percent, reps, rir) ?? -99) >= gap))) return { ...state, reps, percent, rir }; }
      return null;
    };
    const { muscle } = movementPattern(exercise.title), carefulWrists = careful && muscle === 'forearms', sore = carefulEntry(ctx.carefulEntries, template.templateId, exercise.entryId); // 745: a careful version because of pain never comes closer to failure
    // wrist work never comes closer to failure than the rest of a block that keeps RIR 2 or more
    const wristRir = muscle !== 'forearms' ? 0 : Math.min(9, ...(planIn(block, template) ? templates.filter(row => includes(block, row.templateId)).flatMap(row => planIn(block, row)?.exercises ?? []) : []).filter(row => row.section === 'main' && movementPattern(row.title).muscle !== 'forearms').flatMap(row => work(row.sets)).map(({ set }) => set.rirTarget).filter(Number.isSafeInteger)), underPlan = rir => wristRir >= 2 && rir < wristRir;
    const all = change => { const next = states.map(change); return next.every(Boolean) ? next : null; };
    if (sore) {
      const next = all(state => { if (!fits(exercise, state.reps + 1)) return null; if (!Number.isFinite(state.percent)) return exercise.loadType === 'smart-rm' || state.reps < DOSE_RULES.kgMaxReps ? { ...state, reps: state.reps + 1 } : null; const percent = levels.filter(p => p <= state.percent && doseFeasible(p, state.reps + 1, state.rir)).at(-1); return percent === undefined ? null : { ...state, reps: state.reps + 1, percent }; });
      if (next) { timeSessions.add(key); return { states: next, how: 'ostrożnie z powodu bólu: więcej powtórzeń, ten sam zapas' }; }
      // the gentlest version of a sore movement: its sets and load come back only when the user says it no longer hurts
      if (carefulEntry(ctx.mildEntries, template.templateId, exercise.entryId)) return { states, why: 'najłagodniejszy wariant do czasu, aż przestanie boleć' };
    }
    let loose = false;
    const loaded = all(state => loadStep(state)); if (loaded) return { states: loaded };
    // the load does not fit these reps at the same RIR by the table: the same step with 1 RIR less, then the step that is no harder than now
    if (!carefulWrists && !sore && !states.some(state => underPlan(state.rir - 1)) && exercise.loadType === 'smart-rm' && states.every(state => state.rir >= (beginner ? 3 : 2))) { const closer = all(state => loadStep(state, 1)); if (closer) return { states: closer, how: `ciężar w górę, RIR ${states[0].rir}→${closer[0].rir}` }; }
    loose = true; const near = all(state => loadStep(state)); if (near) return { states: near };
    const timeOff = ctx.isoTimeOff?.has?.(key) === true, total = states.reduce((sum, state) => sum + state.reps, 0);
    // last lever: one rep more in the last work set, 1 RIR closer; no extra time as long as the set total stays under the first block
    const lastSet = why => {
      const last = states.at(-1), next = { ...last, reps: last.reps + 1, rir: last.rir - 1 };
      if (carefulWrists || sore || underPlan(last.rir - 1) || exercise.loadType !== 'smart-rm' || !Number.isSafeInteger(last.rir) || last.rir < (beginner ? 2 : 1) || last.rir < states[0].rir || !fits(exercise, next.reps) || (doseRirGap(next.percent, next.reps, next.rir) ?? -99) < Math.min(0, doseRirGap(last.percent, last.reps, last.rir) ?? 0)) return { states, why }; // never harder by the table than the set was
      if (total + 1 > startReps) { if (timeOff) return { states, why }; timeSessions.add(key); }
      return { states: [...states.slice(0, -1), next], how: `${why}, więc ostatnia seria ${next.reps} powt., RIR ${next.rir}` };
    };
    if (timeOff) return lastSet('limit czasu sesji');
    const reps = all(state => fits(exercise, state.reps + 1) && (exercise.loadType === 'smart-rm' ? doseFeasible(state.percent, state.reps + 1, state.rir) : state.reps < DOSE_RULES.kgMaxReps) ? { ...state, reps: state.reps + 1 } : null);
    if (reps) { timeSessions.add(key); return { states: reps }; }
    if (noAddedSets) return lastSet('redukcja: bez dodatkowych serii');
    if (carefulWrists) return lastSet('nadgarstki: 2 serie na początek');
    const same = states.every(state => JSON.stringify(state) === JSON.stringify(states[0])), drop = exercise.sets.some(set => set.dropSet === true);
    const paired = (template.plan.supersetBlocks ?? []).some(row => (row.members ?? []).some(member => member.exerciseId === exercise.entryId));
    if (drop || paired || !same || added) return lastSet(drop ? 'bez dodatkowej serii przed drop setem' : paired ? 'rundy superserii bez zmian' : 'seria już dodana');
    const sets = weeklySets(block), mainSets = careful ? Math.max(0, ...(planIn(block, template)?.exercises ?? []).filter(row => isReps(row) && !isIsolation(row.title)).map(row => work(row.sets).length)) : 0;
    if (mainSets && states.length >= mainSets) return lastSet('izolacja nie ma więcej serii niż główne boje');
    if (muscle === 'forearms' && (sets.forearms ?? 0) + 1 > largeMuscleSets(sets).least) return lastSet('nadgarstki nie mają więcej serii niż duże partie');
    const weekly = sets[muscle] ?? 0, more = addedSets.get(block.blockId + '|' + muscle) ?? 0;
    if (muscle !== 'other' && (more >= DOSE_RULES.addSetsPerMuscle || weekly + 1 > DOSE_RULES.weeklySetsMax || previousVolume?.[muscle] > 0 && weekly + 1 > volumeCap(previousVolume[muscle], index))) return lastSet('kolejna seria = za duża objętość tej partii');
    if (unbalances(block, movementPattern(exercise.title).side)) return lastSet('kolejna seria zachwiałaby pchanie:ciągnięcie');
    addedSets.set(block.blockId + '|' + muscle, more + 1); timeSessions.add(key); return { states: [...states, { ...states[0] }], added: true };
  };
  const optOut = (block, template, exercise) => ctx.heldBlocks?.has?.(block.blockId) === true || accepted.includes('hold:isolation') || accepted.includes(`hold:isolation:${template.templateId}:${exercise.entryId}`) || HOLD_TEXT.test(String(rawBlock(block.blockId)?.progression ?? ''));
  for (const template of templates) for (const base of template.plan.exercises) {
    if (!isReps(base) || isRampUp(base) || !isIsolation(base.title)) continue;
    let states = null, added = false, startReps = 0; const path = [], reasons = [];
    working.forEach((block, index) => {
      if (!includes(block, template.templateId)) return;
      const exercise = planIn(block, template)?.exercises.find(row => row.entryId === base.entryId);
      if (!exercise || !isReps(exercise)) return; // removed in this block
      const now = statesOf(exercise), own = explicitIn(block, template.templateId, exercise), show = list => (list.length !== work(base.sets).length || path.some(row => row.sets !== list.length) ? list.length + '×' : '') + doseText(list[0], list[0].percent);
      const was = states;
      if (was || optOut(block, template, exercise)) settled.add([block.blockId, template.templateId, base.entryId].join('|'));
      if (!was || own.length) { states = now; if (was && own.length) reasons.push(`${block.blockId}: dawka podana jawnie`); }
      else {
        // the same number of sets as before is needed to go on set by set; otherwise the dose of the first set counts
        const start = was.length === now.length ? was : exercise.sets.some(set => set.dropSet === true) || staged.has(template.templateId + '|' + base.entryId) ? now.map((state, i) => ({ ...(was[i] ?? was.at(-1)) })) : was;
        const out = optOut(block, template, exercise) ? { states: start, why: 'rezygnacja użytkownika' } : step(exercise, start, { block, index, template, added, startReps });
        states = out.states; added ||= out.added === true; if (out.how) reasons.push(`${block.blockId}: ${out.how}`); if (out.why) reasons.push(`${block.blockId}: ${out.why}`);
        if (JSON.stringify(states) !== JSON.stringify(now)) writeDose(block, template.templateId, exercise, states, (`progresja izolacji: ${doseText(was[0], was[0].percent)}→${doseText(states[0], states[0].percent)}`).slice(0, 200));
      }
      startReps ||= states.reduce((sum, state) => sum + state.reps, 0);
      path.push({ blockId: block.blockId, sets: states.length, text: show(states) + (states.at(-1).rir < states[0].rir ? ` (ost. ${states.at(-1).reps})` : '') });
    });
    if (!path.length) continue;
    const name = `${template.templateId} ${base.title}`;
    if (working.length < 2) held.push({ name, why: 'plan ma jeden blok roboczy' });
    else { if (new Set(path.map(row => row.text)).size > 1) progress.push({ name, path: path.map(row => row.text).join(' → ') }); if (reasons.length) { const byText = new Map(); for (const row of reasons) { const at = row.indexOf(': '), text = row.slice(at + 2); byText.set(text, [...(byText.get(text) ?? []), row.slice(0, at)]); } held.push({ name, why: [...byText].map(([text, ids]) => `${ids.join(', ')}: ${text}`).join('; ') }); } else if (path.length < 2) held.push({ name, why: 'ćwiczenie tylko w jednym bloku' }); }
  }
  // A deload written in the input keeps its own changes; only reps it does not name follow the lower reps of the week before it.
  for (const block of blocks) {
    if (working.includes(block) || !Array.isArray(block?.weeks) || !(block.changes ?? []).length) continue;
    const before = working.filter(row => firstWeek(row) < firstWeek(block)).at(-1); if (!before) continue;
    const added = [];
    for (const template of templates) if (includes(block, template.templateId) && includes(before, template.templateId)) for (const exercise of planIn(block, template)?.exercises ?? []) {
      if (!isReps(exercise) || !(before.changes ?? []).some(change => server.has(change) && change.templateId === template.templateId && change.exercise === exercise.entryId) || changesOf(block, template.templateId, exercise.entryId).some(change => change.reps !== undefined)) continue;
      const was = planIn(before, template)?.exercises.find(row => row.entryId === exercise.entryId), low = was ? Math.min(...work(was.sets).map(({ set }) => set.reps)) : NaN;
      const base = template.plan.exercises.find(row => row.entryId === exercise.entryId), high = work(base.sets).filter(({ set }) => set.reps > low).map(({ index }) => index + 1);
      if (high.length) added.push({ templateId: template.templateId, exercise: exercise.entryId, ...(high.length < base.sets.length ? { setIndexes: high } : {}), reps: low });
    }
    if (added.length) block.changes = [...added, ...block.changes];
  }
  const grouped = (rows, field, max = 6) => { const by = new Map(); for (const row of rows) by.set(row[field], [...(by.get(row[field]) ?? []), row.name]); return [...by].slice(0, max).map(([value, names]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ' i ' + (names.length - 3) + ' inne' : ''}: ${value}`).concat(by.size > max ? [`+${by.size - max} (inne powody: verbose:true)`] : []); };
  if (progress.length || (held.length && input.totalWeeks > 1)) autoFixes.push({ code: 'isolation_progress', exercises: progress.length, ...(progress.length ? { rows: grouped(progress, 'path') } : {}), ...(held.length && input.totalWeeks > 1 ? { held: grouped(held, 'why', ctx.verbose ? 60 : 3) } : {}), note: 'Izolacje rosną same w każdym bloku roboczym: ciężar, seria albo ostatnia seria bliżej upadku; inna dawka = blocks[].changes, bez progresu = acceptSuggestions ["hold:isolation"].' });
  if (matched.length) autoFixes.push({ code: 'percent_matched', exercises: matched.length, rows: matched.slice(0, 6), note: '%1RM dobrany przez serwer nie pasował do powtórzeń i RIR (szeroka tolerancja).' });
  if (reduced.length) autoFixes.push({ code: 'same_muscle_dose', exercises: reduced.length, rows: reduced.slice(0, 6), note: 'Partia jest już zmęczona, więc jedna obniżka. Pary przeciwstawne, niezwiązane i mata bez obniżki.' });

  // ---------- 4: the first week after a break ----------
  let returnWeek = null;
  const days = ctx.trainingBreak?.days, start = working[0];
  if (Number.isFinite(days) && days >= DOSE_RULES.breakDays && start?.weeks.includes(1)) {
    const changes = [], names = [];
    for (const template of templates) if (includes(start, template.templateId)) for (const exercise of planIn(start, template)?.exercises ?? []) {
      if (!isReps(exercise) || isRampUp(exercise)) continue;
      const key = template.templateId + '|' + exercise.entryId;
      if (exercise.loadType !== 'smart-rm' || given(key, 'percent1RM') || explicitIn(start, template.templateId, exercise).some(change => change.percent1RM !== undefined)) { notes.push(`${template.templateId} ${exercise.title}: powrót po ${days} dniach przerwy, ale ciężar podano jawnie; rozważ ok. 10% mniej w 1. tygodniu`); continue; }
      const lower = from => levelsOf(presetOf(exercise)).filter(p => p <= from * DOSE_RULES.returnFactor).at(-1), targets = new Map(work(exercise.sets).map(({ set, index }) => [index, lower(percentOf(exercise, set))]));
      if (![...targets.values()].every(Number.isFinite)) continue;
      const drops = dropFits(exercise, key, index => targets.get(index)); if (drops === null) continue;
      const byLevel = new Map(); for (const [index, to] of [...targets, ...drops]) byLevel.set(to, [...(byLevel.get(to) ?? []), index + 1]);
      for (const [to, setIndexes] of byLevel) changes.push({ templateId: template.templateId, exercise: exercise.entryId, setIndexes, percent1RM: to, percentReason: `powrót po ${days} dniach przerwy: lżejszy pierwszy tydzień` });
      names.push(`${template.templateId} ${exercise.title} ${percentOf(exercise, work(exercise.sets)[0].set)}→${targets.get(work(exercise.sets)[0].index)}%`);
    }
    if (changes.length) { returnWeek = { blockId: start.blockId, week: 1, changes }; autoFixes.push({ code: 'return_week', days, lastTraining: ctx.trainingBreak.lastTraining, exercises: names.length, rows: names.slice(0, 4), note: 'Po przerwie pierwszy tydzień jest ok. 10% lżejszy; od drugiego plan idzie zwykłą dawką.' }); }
  }
  if (notes.length) autoFixes.push({ code: 'dose_note', count: notes.length, rows: notes.slice(0, 6), note: 'Dawki podane jawnie zostały bez zmian.' });
  return { autoFixes, corrected, timeSessions, returnWeek, settled };
}

/** The lighter first week as its own block. Runs after the exercise rotation, so it is never counted as a block of its own there. */
export function applyReturnWeek(args, returnWeek) {
  if (!isObj(args) || !returnWeek || !Array.isArray(args.blocks)) return args;
  const at = args.blocks.findIndex(block => block?.blockId === returnWeek.blockId && block.weeks?.includes(returnWeek.week));
  const id = (returnWeek.blockId.slice(0, 53) + '-powrot'), own = args.blocks[at];
  if (at < 0 || args.blocks.some(block => block?.blockId === id)) return args;
  const blocks = args.blocks.slice(), changes = [...(own.changes ?? []), ...returnWeek.changes].map(change => ({ ...change }));
  if (own.weeks.length === 1) { if ((own.changes ?? []).some(change => /^powrót po /.test(change?.percentReason ?? ''))) return args; blocks[at] = { ...own, changes }; return { ...args, blocks }; }
  blocks.splice(at, 1, { ...own, blockId: id, weeks: [returnWeek.week], changes }, { ...own, weeks: own.weeks.filter(week => week !== returnWeek.week) });
  const suffix = '.' + returnWeek.blockId, renamed = value => value.slice(0, -suffix.length) + '.' + id;
  const start = Date.parse(args.startDate + 'T00:00:00Z'), inWeek = date => Math.floor((Date.parse(date + 'T00:00:00Z') - start) / 604_800_000) + 1 === returnWeek.week;
  const occurrences = Array.isArray(args.occurrences) ? args.occurrences.map(row => !isObj(row) || !inWeek(row.date) ? row : typeof row.sessionId === 'string' && row.sessionId.endsWith(suffix) ? { ...row, sessionId: renamed(row.sessionId) } : row.blockId === returnWeek.blockId ? { ...row, blockId: id } : row) : undefined;
  const decisions = Array.isArray(args.sharedDecisionEvidence) ? args.sharedDecisionEvidence.map(item => isObj(item) && Array.isArray(item.targets) ? { ...item, targets: item.targets.flatMap(target => typeof target?.sessionId === 'string' && target.sessionId.endsWith(suffix) ? [target, { ...target, sessionId: renamed(target.sessionId) }] : [target]) } : item) : undefined;
  return { ...args, blocks, ...(occurrences ? { occurrences } : {}), ...(decisions ? { sharedDecisionEvidence: decisions } : {}) };
}

/**
 * What the calendar really shows before the plan starts (previous-cycle-programs.mjs → history). A break needs a completed
 * workout and fully read months from it to the start; reservations before the start count as training to come. Otherwise null.
 */
export function trainingBreakOf(history, startDate) {
  if (!isObj(history) || typeof startDate !== 'string' || typeof history.lastCompleted !== 'string') return null;
  const last = [history.lastCompleted, history.lastPlanned].filter(value => typeof value === 'string').sort().at(-1), months = [];
  for (let date = new Date(last.slice(0, 7) + '-01T00:00:00Z'); date.toISOString().slice(0, 7) <= startDate.slice(0, 7) && months.length < 24; date.setUTCMonth(date.getUTCMonth() + 1)) months.push(date.toISOString().slice(0, 7));
  if (!months.every(month => history.monthsRead?.includes(month))) return null;
  const days = Math.round((Date.parse(startDate + 'T00:00:00Z') - Date.parse(last + 'T00:00:00Z')) / 86_400_000);
  return days >= DOSE_RULES.breakDays ? { days, lastTraining: last } : null;
}

/**
 * Weekly work sets per muscle of the previous training: the larger of the last two training weeks really done (deload left out),
 * else the last week of the previous plan. programs: [{code, deload, cycle, setsByMuscle}]. An unread program = unknown.
 */
export function previousWeeklyVolume({ history = null, programs = [] } = {}) {
  const byCode = new Map(programs.map(program => [program.code, program])), add = (into, from) => { for (const [muscle, sets] of Object.entries(from)) into[muscle] = (into[muscle] ?? 0) + sets; return into; };
  const done = (history?.completed ?? []).filter(row => !row.deload && !byCode.get(row.code)?.deload);
  if (done.length) {
    const last = Date.parse(done.at(-1).date + 'T00:00:00Z'), ago = row => (last - Date.parse(row.date + 'T00:00:00Z')) / 86_400_000;
    const weeks = [done.filter(row => ago(row) < 7), done.filter(row => ago(row) >= 7 && ago(row) < 14)];
    if (weeks.flat().some(row => !byCode.has(row.code))) return { status: 'missing', reason: 'nie wszystkie wykonane treningi dało się odczytać' };
    const [a, b] = weeks.map(rows => rows.reduce((sum, row) => add(sum, byCode.get(row.code).setsByMuscle), {})), weekly = {};
    for (const muscle of new Set([...Object.keys(a), ...Object.keys(b)])) weekly[muscle] = Math.max(a[muscle] ?? 0, b[muscle] ?? 0);
    return { status: 'known', source: 'wykonane treningi', weekly };
  }
  const newest = programs.find(program => !program.deload && program.cycle);
  const plan = newest ? programs.filter(program => !program.deload && program.cycle === newest.cycle) : [];
  return plan.length ? { status: 'known', source: 'poprzedni plan', weekly: plan.reduce((sum, program) => add(sum, program.setsByMuscle), {}) } : { status: 'missing', reason: 'brak odczytanego poprzedniego planu' };
}
