// 702: template mode for speediance_preview_training_cycle and the light gm_coach_check_plan_draft.
// sessionTemplates[] (full base plans) + blocks[] (weeks + per template/exercise/set changes) are expanded into
// ordinary sessions[] and occurrences[] BEFORE validateCyclePreviewInput. Every expanded session then passes the
// unchanged full validation (science gate, catalog, %1RM curve, cycle_progression_missing). Nothing here relaxes a guard.
import { allowedPercents, getReferenceClientRmPresetRules, resolvePercent1RMSet, validateReferenceClientRmLevel } from './program-payload.mjs';
import { inferSmartRmPresetName } from './goal-preset-routing.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { sessionTemplateName } from './cycle-template-names.mjs';
import { addWorkSets, isDropRow, ordinaryRest, repairPlanRests, restoreAfterDrop } from './set-rests.mjs';
import { supersetRests } from './superset-serialization.mjs';

const ID = /^[A-Za-z0-9._-]{1,60}$/;
/**
 * 709: %1RM the preview validator will actually use for a Smart RM rep set — the explicit percent1RM, otherwise the
 * automatic choice (level = reps + RIR clamped to the preset range; without RIR the preset default level). Same
 * resolvePercent1RMSet as the validator; null when it cannot be resolved (the validator then reports its own error).
 */
export function effectivePercent1RM(set, presetName) {
  if (!set || set.unit === 'sec' || !Number.isSafeInteger(set.reps)) return null;
  try {
    let presetDefaultLevel;
    try { presetDefaultLevel = validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel; } catch { presetDefaultLevel = undefined; }
    const resolved = resolvePercent1RMSet({ reps: set.reps, rirTarget: Number.isSafeInteger(set.rirTarget) ? set.rirTarget : undefined, percent1RM: Number.isFinite(set.percent1RM) ? set.percent1RM : undefined, percentReason: 'x', presetName, presetDefaultLevel });
    return { percent1RM: resolved.percent1RM, source: Number.isFinite(set.percent1RM) ? 'explicit' : 'auto' };
  } catch { return null; }
}
/** 709: drop-set load check shared by build_cycle and the draft check: values of both sets and the highest allowed drop. */
export function dropSetLoadCheck(set, previous, { loadType, presetName } = {}) {
  if (loadType === 'customize-manual' || (Number.isFinite(set?.weight) && Number.isFinite(previous?.weight))) {
    // 710: values of both sets in every case — the previous set's kg, or its resolved %1RM when it has no kg.
    if (!Number.isFinite(previous?.weight)) {
      const prev = effectivePercent1RM(previous, presetName ?? 'Gain Muscle');
      return { lower: null, kind: 'kg', previousWeight: null, ...(prev ? { previousPercent1RM: prev.percent1RM, previousPercentSource: prev.source } : {}), dropWeight: Number.isFinite(set?.weight) ? set.weight : null, weightUnit: set?.weightUnit ?? 'kg' };
    }
    const unit = previous.weightUnit ?? 'kg', step = previous.weight <= 10 ? 0.5 : 1;
    const maxDropWeight = previous.weight - step > 0 ? Math.round((previous.weight - step) * 10) / 10 : null;
    if (!Number.isFinite(set?.weight)) return { lower: null, kind: 'kg', previousWeight: previous.weight, dropWeight: null, weightUnit: unit, maxDropWeight };
    return { lower: set.weight < previous.weight && (set.weightUnit ?? 'kg') === unit, kind: 'kg', previousWeight: previous.weight, dropWeight: set.weight, weightUnit: unit, maxDropWeight };
  }
  const prev = effectivePercent1RM(previous, presetName), own = effectivePercent1RM(set, presetName);
  if (!prev || !own) return { lower: null, kind: 'percent1RM' };
  let allowed = [];
  try { allowed = allowedPercents(String(presetName).toLowerCase()); } catch { allowed = []; }
  const below = allowed.filter(p => p < prev.percent1RM);
  return { lower: own.percent1RM < prev.percent1RM, kind: 'percent1RM', previousPercent1RM: prev.percent1RM, previousPercentSource: prev.source, dropPercent1RM: own.percent1RM, dropPercentSource: own.source,
    maxDropPercent1RM: below.length ? Math.max(...below) : null, presetName, presetMinPercent1RM: allowed.length ? Math.min(...allowed) : null };
}
export function dropSetHint(check) {
  if (check.kind === 'kg') {
    if (Number.isFinite(check.previousWeight)) return `Customize: poprzednia seria ${check.previousWeight} ${check.weightUnit}, drop set ${check.dropWeight ?? 'bez kg'}${check.dropWeight !== null && check.dropWeight !== undefined ? ' ' + check.weightUnit : ''}; drop set najwyżej ${check.maxDropWeight ?? '-'} ${check.weightUnit} (zwykle ok. 20–30% mniej).`;
    if (Number.isFinite(check.previousPercent1RM)) return `Poprzednia seria bez kg: ${check.previousPercent1RM}%1RM (${check.previousPercentSource === 'auto' ? 'Smart RM auto: powtórzenia + RIR' : 'Smart RM jawnie'}), drop set ${check.dropWeight ?? '-'} ${check.weightUnit}: nie da się porównać. Usuń kg drop setu (serwer ustawi %1RM) albo podaj kg także poprzednich serii (Customize).`;
    return 'Customize: podaj kg poprzedniej serii i drop setu (drop set mniej kg).';
  }
  if (!Number.isFinite(check.previousPercent1RM)) return 'Smart RM: drop set musi mieć niższy %1RM niż poprzednia seria.';
  return `Smart RM (${check.presetName}): poprzednia seria ${check.previousPercent1RM}%1RM (${check.previousPercentSource === 'auto' ? 'auto: powtórzenia + RIR' : 'jawnie'}), drop set ${check.dropPercent1RM}%1RM (${check.dropPercentSource === 'auto' ? 'auto' : 'jawnie'}). ` +
    (check.maxDropPercent1RM !== null ? `Drop set: najwyżej ${check.maxDropPercent1RM}%1RM (dowolny dozwolony poziom presetu poniżej ${check.previousPercent1RM}%).` : `Poprzednia seria jest już na minimum presetu (${check.presetMinPercent1RM}%): podnieś jej %1RM albo zmniejsz jej powtórzenia/RIR, albo użyj Customize.`);
}
const CHANGE_KEYS = ['templateId', 'exercise', 'setIndexes', 'sets', 'reps', 'durationSec', 'percent1RM', 'percentReason', 'preset', 'rir', 'restSec', 'resistanceMode', 'technique', 'weight', 'weightUnit'];
// 715 (live 1.0.714: cycle_block_change_invalid ×12): weight/weightUnit are change fields (Customize kg: deload ×0.9, inherited
// block dose) — the server generated them and its own expansion rejected them. Only for sets that already carry kg.
const PRESETS = { 'gain muscle': 'Gain Muscle', strength: 'Strength', stamina: 'Stamina' };
const PRESET_TRAINING_GOAL = { 'Gain Muscle': 'hypertrophy', Strength: 'strength', Stamina: 'endurance' };

export const sessionTemplatesSchema = {
  type: 'array', minItems: 1, maxItems: 14,
  description: 'Tryb szablonów (702): sesje bazowe z pełnym planem (jak sessions[].plan). Serwer rozwija je z blocks do sesji per blok i do occurrences. Podaj zamiast sessions; occurrences opcjonalne (wtedy wymagany dayOffset).',
  items: { type: 'object', additionalProperties: false, required: ['templateId', 'plan'], properties: {
    templateId: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,60}$' },
    dayOffset: { type: 'integer', minimum: 0, maximum: 6, description: 'Dzień tygodnia cyklu: data = startDate + 7*(tydzień-1) + dayOffset.' },
    plan: { type: 'object' }
  } }
};
export const templateBlocksSchema = {
  type: 'array', minItems: 1, maxItems: 52,
  description: 'Tryb szablonów (702): bloki tygodni ze zmianami dawki względem szablonów. changes: templateId (pomiń = wszystkie), exercise (entryId/id; pomiń = wszystkie), setIndexes (1-based; pomiń = wszystkie), oraz sets, reps, durationSec, percent1RM, preset, rir, restSec, resistanceMode (1/2/3), technique (none|dropSet), weight + weightUnit (kg|lb; tylko serie Customize z kg).',
  items: { type: 'object', additionalProperties: false, required: ['blockId', 'weeks'], properties: {
    blockId: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,60}$' },
    weeks: { type: 'array', minItems: 1, maxItems: 52, uniqueItems: true, items: { type: 'integer', minimum: 1, maximum: 52 } },
    templateIds: { type: 'array', minItems: 1, maxItems: 14, uniqueItems: true, items: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,60}$' }, description: 'Opcjonalnie: szablony obecne w tym bloku (domyślnie wszystkie).' },
    changes: { type: 'array', maxItems: 200, items: { type: 'object', additionalProperties: false, properties: {
      templateId: { type: 'string' }, exercise: { type: 'integer', minimum: 1 }, setIndexes: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'integer', minimum: 1, maximum: 24 } },
      sets: { type: 'integer', minimum: 0, maximum: 24, description: '0 = ćwiczenie usunięte w tym bloku (739; tylko z exercise).' }, reps: { type: 'integer', minimum: 1, maximum: 100 }, durationSec: { type: 'integer', minimum: 1, maximum: 3600 },
      percent1RM: { type: 'integer', minimum: 1, maximum: 100 }, percentReason: { type: 'string', minLength: 1, maxLength: 200, description: 'Powód %1RM innego niż automatyczny (709).' }, preset: { type: 'string', enum: ['Gain Muscle', 'Strength', 'Stamina'] },
      rir: { type: 'integer', minimum: 0, maximum: 5 }, restSec: { type: 'integer', minimum: 0, maximum: 600 }, resistanceMode: { type: 'integer', enum: [1, 2, 3] },
      technique: { type: 'string', enum: ['none', 'dropSet'] }, weight: { type: 'number', minimum: 0 }, weightUnit: { type: 'string', enum: ['kg', 'lb'] }
    } } }
  } }
};

const clone = value => JSON.parse(JSON.stringify(value));
const isObj = value => value && typeof value === 'object' && !Array.isArray(value);
const entryOf = exercise => exercise?.entryId ?? exercise?.id;
function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function applyChange(plan, change, issues, where) {
  const exercises = Array.isArray(plan.exercises) ? plan.exercises : [];
  const targets = change.exercise === undefined ? exercises : exercises.filter(ex => entryOf(ex) === change.exercise);
  if (change.exercise !== undefined && !targets.length) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'exercise_not_in_template', exercise: change.exercise, knownExercises: exercises.map(entryOf) }); return; }
  // 739 (live: a deload entry with 0 sets was rejected and removed by hand): sets 0 = the exercise is removed in this block.
  if (change.sets === 0) {
    if (change.exercise === undefined) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'zero_sets_without_exercise', hint: 'sets:0 usuwa jedno ćwiczenie: podaj exercise (entryId).' }); return; }
    const gone = new Set(targets.map(entryOf));
    plan.exercises = exercises.filter(ex => !gone.has(entryOf(ex)));
    if (Array.isArray(plan.supersetBlocks)) { plan.supersetBlocks = plan.supersetBlocks.filter(block => !(block?.members ?? []).some(member => gone.has(member?.exerciseId))); if (!plan.supersetBlocks.length) delete plan.supersetBlocks; }
    return;
  }
  for (const exercise of targets) {
    if (!Array.isArray(exercise.sets) || !exercise.sets.length) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'exercise_without_sets', exercise: entryOf(exercise) }); continue; }
    // 744: which sets lead into a drop set, and the usual rest, before this change
    const beforeDrop = new Set(exercise.sets.filter((_, i) => isDropRow(exercise.sets[i + 1]))), usualRest = ordinaryRest(exercise.sets);
    if (change.sets !== undefined) {
      if (change.sets < exercise.sets.length) exercise.sets = exercise.sets.slice(0, change.sets);
      else if (change.sets > exercise.sets.length) exercise.sets = addWorkSets(exercise.sets, change.sets - exercise.sets.length).sets;
    }
    // 706: a preset change is a per-exercise adaptation: its goal follows the preset (as in build_cycle templates).
    if (change.preset !== undefined) { exercise.smartRmPresetName = change.preset; exercise.trainingGoal = PRESET_TRAINING_GOAL[change.preset]; delete exercise.smartRmPresetId; }
    const indexes = change.setIndexes ?? exercise.sets.map((_, i) => i + 1);
    const bad = indexes.filter(i => i < 1 || i > exercise.sets.length);
    if (bad.length) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'set_index_out_of_range', exercise: entryOf(exercise), setIndexes: bad, setCount: exercise.sets.length }); continue; }
    if (change.technique === 'dropSet' && !change.setIndexes) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'dropSet_requires_setIndexes', exercise: entryOf(exercise) }); continue; }
    if (change.percent1RM !== undefined) {
      const presetName = exercise.smartRmPresetName ?? 'Gain Muscle';
      let allowed = [];
      try { allowed = typeof allowedPercents === 'function' ? allowedPercents(String(presetName).toLowerCase()) : []; } catch { allowed = []; }
      if (allowed.length && !allowed.includes(change.percent1RM)) issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'percent1RM_off_curve', exercise: entryOf(exercise), percent1RM: change.percent1RM, preset: presetName, allowedPercents: allowed });
    }
    for (const index of indexes) {
      const set = exercise.sets[index - 1];
      if (change.reps !== undefined) { if (set.unit === 'sec') issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'reps_on_timed_set', exercise: entryOf(exercise), set: index }); else set.reps = change.reps; }
      if (change.durationSec !== undefined) { if (set.unit !== 'sec') issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'duration_on_reps_set', exercise: entryOf(exercise), set: index }); else set.durationSeconds = change.durationSec; }
      if (change.weight !== undefined) { if (set.unit === 'sec' || !Number.isFinite(set.weight)) issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'weight_on_set_without_kg', exercise: entryOf(exercise), set: index }); else { set.weight = change.weight; if (change.weightUnit) set.weightUnit = change.weightUnit; } }
      if (change.percent1RM !== undefined) set.percent1RM = change.percent1RM;
      if (typeof change.percentReason === 'string' && change.percentReason.trim()) set.percentReason = change.percentReason.trim().slice(0, 200);
      // 704: timed rows never carry repetition RIR (a block-wide rir change applies to rep rows only).
      if (change.rir !== undefined && set.unit !== 'sec') set.rirTarget = change.rir;
      if (change.restSec !== undefined) set.restSeconds = change.restSec;
      if (change.resistanceMode !== undefined) set.mode = change.resistanceMode;
      if (change.technique === 'none') delete set.dropSet;
      if (change.technique === 'dropSet') set.dropSet = true;
    }
    if (change.restSec === undefined && (change.sets !== undefined || change.technique === 'none')) restoreAfterDrop(exercise.sets, beforeDrop, usualRest);
  }
}

// Collects every template/block/occurrence problem at once; returns { args, issues, expansion }.
export function expandCycleTemplatesCollect(args) {
  if (!isObj(args) || (!Object.hasOwn(args, 'sessionTemplates') && !Object.hasOwn(args, 'blocks'))) return { args, issues: [], expansion: null };
  const issues = [];
  const { sessionTemplates, blocks, ...rest } = args;
  if (Object.hasOwn(args, 'sessions')) issues.push({ code: 'cycle_template_invalid', problem: 'sessions_and_sessionTemplates', hint: 'Podaj sessions albo sessionTemplates+blocks, nie oba.' });
  if (!Array.isArray(sessionTemplates) || !sessionTemplates.length) issues.push({ code: 'cycle_template_invalid', problem: 'sessionTemplates_missing' });
  if (!Array.isArray(blocks) || !blocks.length) issues.push({ code: 'cycle_template_invalid', problem: 'blocks_missing' });
  if (issues.length) return { args, issues, expansion: null };
  const templates = new Map();
  for (const [index, template] of sessionTemplates.entries()) {
    if (!isObj(template) || !ID.test(template.templateId ?? '') || templates.has(template.templateId)) { issues.push({ code: 'cycle_template_invalid', index, templateId: template?.templateId ?? null, problem: templates.has(template?.templateId) ? 'duplicate_templateId' : 'templateId_format' }); continue; }
    const unknown = Object.keys(template).filter(key => !['templateId', 'dayOffset', 'plan'].includes(key));
    if (unknown.length) issues.push({ code: 'cycle_template_invalid', templateId: template.templateId, problem: 'unknown_fields', unknownFields: unknown });
    if (!isObj(template.plan) || !Array.isArray(template.plan.exercises)) issues.push({ code: 'cycle_template_invalid', templateId: template.templateId, problem: 'plan_missing_or_without_exercises' });
    if (template.dayOffset !== undefined && !(Number.isSafeInteger(template.dayOffset) && template.dayOffset >= 0 && template.dayOffset <= 6)) issues.push({ code: 'cycle_template_invalid', templateId: template.templateId, problem: 'dayOffset_range' });
    templates.set(template.templateId, template);
  }
  const totalWeeks = Number.isSafeInteger(args.totalWeeks) ? args.totalWeeks : null;
  const restFixes = [], weekOwner = new Map(), blockIds = new Set(), sessions = [], sessionKeys = new Map();
  for (const [index, block] of blocks.entries()) {
    if (!isObj(block) || !ID.test(block.blockId ?? '') || blockIds.has(block.blockId)) { issues.push({ code: 'cycle_template_invalid', index, blockId: block?.blockId ?? null, problem: blockIds.has(block?.blockId) ? 'duplicate_blockId' : 'blockId_format' }); continue; }
    blockIds.add(block.blockId);
    const unknown = Object.keys(block).filter(key => !['blockId', 'weeks', 'templateIds', 'changes'].includes(key));
    if (unknown.length) issues.push({ code: 'cycle_template_invalid', blockId: block.blockId, problem: 'unknown_fields', unknownFields: unknown });
    const weeks = Array.isArray(block.weeks) ? block.weeks : [];
    if (!weeks.length) issues.push({ code: 'cycle_template_invalid', blockId: block.blockId, problem: 'weeks_missing' });
    for (const week of weeks) {
      if (!Number.isSafeInteger(week) || week < 1 || (totalWeeks && week > totalWeeks)) issues.push({ code: 'cycle_template_invalid', blockId: block.blockId, problem: 'week_out_of_range', week, totalWeeks });
      else if (weekOwner.has(week)) issues.push({ code: 'cycle_template_invalid', blockId: block.blockId, problem: 'week_in_two_blocks', week, otherBlockId: weekOwner.get(week) });
      else weekOwner.set(week, block.blockId);
    }
    const included = block.templateIds ?? [...templates.keys()];
    for (const id of included) if (!templates.has(id)) issues.push({ code: 'cycle_template_invalid', blockId: block.blockId, problem: 'unknown_templateId', templateId: id });
    const changes = Array.isArray(block.changes) ? block.changes : [];
    for (const template of included.filter(id => templates.has(id)).map(id => templates.get(id))) {
      if (!isObj(template.plan)) continue;
      const plan = clone(template.plan);
      for (const [changeIndex, change] of changes.entries()) {
        const where = { blockId: block.blockId, changeIndex, templateId: template.templateId };
        if (!isObj(change)) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'not_object' }); continue; }
        const unknownChange = Object.keys(change).filter(key => !CHANGE_KEYS.includes(key));
        if (unknownChange.length) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'unknown_fields', unknownFields: unknownChange, allowed: CHANGE_KEYS }); continue; }
        if (change.templateId !== undefined && !templates.has(change.templateId)) { if (template === templates.get(included[0])) issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'unknown_templateId', templateId: change.templateId }); continue; }
        if (change.templateId !== undefined && change.templateId !== template.templateId) continue;
        if (change.preset !== undefined && !Object.values(PRESETS).includes(change.preset)) { issues.push({ code: 'cycle_block_change_invalid', ...where, problem: 'preset_unknown', preset: change.preset }); continue; }
        applyChange(plan, change, issues, where);
      }
      // 744: the whole plan of the session: 0 s only directly before a drop set or inside a superset
      for (const row of repairPlanRests(plan)) restFixes.push({ templateId: template.templateId, blockId: block.blockId, ...row });
      // 726: a base name of the cycle naming scheme gets its week label (or Deload) per block: unique, readable names.
      if (typeof plan.name === 'string') plan.name = sessionTemplateName(plan.name, weeks, { deload: /deload/i.test(String(block.blockId)) });
      const sessionId = `${template.templateId}.${block.blockId}`;
      sessionKeys.set(`${template.templateId}|${block.blockId}`, sessionId);
      sessions.push({ sessionId, plan });
    }
  }
  if (totalWeeks) {
    const uncovered = Array.from({ length: totalWeeks }, (_, i) => i + 1).filter(week => !weekOwner.has(week));
    if (uncovered.length) issues.push({ code: 'cycle_template_invalid', problem: 'weeks_without_block', weeks: uncovered, hint: 'Każdy tydzień 1..totalWeeks musi należeć do dokładnie jednego bloku (deload też jako blok).' });
  }
  let occurrences = args.occurrences;
  if (occurrences === undefined) {
    const missingOffset = [...templates.values()].filter(t => t.dayOffset === undefined).map(t => t.templateId);
    if (missingOffset.length) issues.push({ code: 'cycle_template_invalid', problem: 'dayOffset_required_without_occurrences', templateIds: missingOffset });
    else if (typeof args.startDate !== 'string') issues.push({ code: 'cycle_template_invalid', problem: 'startDate_required' });
    else {
      occurrences = [];
      for (const [week, blockId] of [...weekOwner].sort((a, b) => a[0] - b[0])) {
        const block = blocks.find(b => b?.blockId === blockId);
        for (const id of (block.templateIds ?? [...templates.keys()]).filter(id => templates.has(id))) {
          occurrences.push({ occurrenceId: `w${week}.${id}`, date: addDays(args.startDate, 7 * (week - 1) + templates.get(id).dayOffset), sessionId: sessionKeys.get(`${id}|${blockId}`) });
        }
      }
      occurrences.sort((a, b) => a.date.localeCompare(b.date));
    }
  } else if (Array.isArray(occurrences)) {
    occurrences = occurrences.map((row, index) => {
      if (!isObj(row) || row.sessionId !== undefined || (row.templateId === undefined && row.blockId === undefined)) return row;
      const { templateId, blockId, ...other } = row;
      const sessionId = sessionKeys.get(`${templateId}|${blockId}`);
      if (!sessionId) { issues.push({ code: 'cycle_occurrence_invalid', index, occurrenceId: row.occurrenceId ?? null, templateId, blockId, problem: 'template_block_pair_unknown' }); return row; }
      return { ...other, sessionId };
    });
  }
  const usedSessions = new Set((Array.isArray(occurrences) ? occurrences : []).map(row => row?.sessionId));
  const usedList = sessions.filter(s => usedSessions.has(s.sessionId));
  // 702: block-targeted shared decisions. "*.blockId" expands to every used template session of that block; exact
  // "templateId.blockId" is an ordinary sessionId. Each expanded pair is still validated per session as today.
  if (Array.isArray(rest.sharedDecisionEvidence)) {
    rest.sharedDecisionEvidence = rest.sharedDecisionEvidence.map((item, index) => {
      if (!isObj(item) || !Array.isArray(item.targets)) return item;
      const targets = [];
      for (const target of item.targets) {
        if (isObj(target) && target.sessionId === '*') { for (const session of usedList) targets.push({ ...target, sessionId: session.sessionId }); continue; }
        const wildcard = isObj(target) && typeof target.sessionId === 'string' && target.sessionId.startsWith('*.') ? target.sessionId.slice(2) : null;
        if (wildcard === null) { targets.push(target); continue; }
        const matches = usedList.filter(session => session.sessionId.endsWith('.' + wildcard) && sessionKeys.get(session.sessionId.slice(0, -wildcard.length - 1) + '|' + wildcard) === session.sessionId);
        if (!matches.length) issues.push({ code: 'cycle_template_invalid', problem: 'wildcard_block_unknown', decisionIndex: index, blockId: wildcard });
        for (const session of matches) targets.push({ ...target, sessionId: session.sessionId });
      }
      return { ...item, targets: targets.filter((t, i) => targets.findIndex(o => o.sessionId === t.sessionId && o.target === t.target) === i) };
    });
  }
  const expanded = { ...rest, sessions: usedList, occurrences };
  const unused = sessions.filter(s => !usedSessions.has(s.sessionId)).map(s => s.sessionId);
  const expansion = { mode: 'sessionTemplates', templates: templates.size, blocks: blockIds.size, sessions: expanded.sessions.length, occurrences: Array.isArray(occurrences) ? occurrences.length : 0, unusedTemplateBlockPairs: unused,
    sessionIds: expanded.sessions.map(s => s.sessionId), note: 'Każda rozwinięta sesja przechodzi pełną walidację jak zwykły plan (nauka, katalog, %1RM, progresja). sessionId = templateId.blockId.' };
  // a direct cycle preview names the corrections too (build_cycle: autoFixes zero_rest_fixed)
  return { args: expanded, issues, expansion: expansion && restFixes.length ? { ...expansion, zeroRestFixed: restFixes.slice(0, 12) } : expansion, restFixes };
}

export function cycleTemplateIssuesError(issues) {
  const code = issues.find(issue => issue.code === 'cycle_block_change_invalid') && !issues.some(issue => issue.code === 'cycle_template_invalid') ? 'cycle_block_change_invalid' : issues[0].code;
  const lines = issues.slice(0, 40).map(issue => `${issue.code}:${issue.problem}${issue.templateId ? ` template=${issue.templateId}` : ''}${issue.blockId ? ` block=${issue.blockId}` : ''}${issue.exercise ? ` exercise=${issue.exercise}` : ''}${issue.week ? ` week=${issue.week}` : ''}`);
  return Object.assign(new Error(`[plan_input_invalid] Tryb szablonów cyklu: ${issues.length} problem(ów), wszystkie naraz: ${lines.join('; ')}. Popraw wszystkie i powtórz to samo wywołanie.`),
    { guardCode: 'plan_input_invalid', inputIssueCode: code, guardDetails: { inputIssues: issues.slice(0, 100), inputIssueCount: issues.length,
      nextAction: 'Popraw wszystkie pozycje inputIssues naraz (sessionTemplates z pełnym planem, blocks z weeks i changes, occurrences z templateId+blockId albo dayOffset) i powtórz jedno wywołanie.' } });
}

export function expandCycleSessionTemplates(args) {
  const result = expandCycleTemplatesCollect(args);
  if (result.issues.length) throw cycleTemplateIssuesError(result.issues);
  return result;
}

// Light draft check without science or account reads: all problems at once with codes.
export function checkPlanDraft(args, { maxSessionMinutes, primaryGoal } = {}) {
  const issues = [];
  let sessions = [], occurrences = null, expansion = null;
  if (isObj(args?.plan)) sessions = [{ sessionId: 'plan', plan: args.plan }];
  else {
    const result = expandCycleTemplatesCollect(args ?? {});
    issues.push(...result.issues);
    expansion = result.expansion;
    sessions = Array.isArray(result.args.sessions) ? result.args.sessions : [];
    occurrences = Array.isArray(result.args.occurrences) ? result.args.occurrences : null;
  }
  if (occurrences) {
    const ids = new Set(sessions.map(s => s?.sessionId));
    const missing = [...new Set(occurrences.map(row => row?.sessionId).filter(id => !ids.has(id)))];
    if (missing.length) issues.push({ code: 'cycle_occurrence_invalid', problem: 'sessionId_not_in_sessions', missingSessionIds: missing, nextAction: 'Podaj plan, programPreviewId albo sessionTemplates dla wszystkich sesji.' });
    const used = new Set(occurrences.map(row => row?.sessionId));
    const unused = sessions.filter(s => !used.has(s.sessionId)).map(s => s.sessionId);
    if (unused.length && !expansion) issues.push({ code: 'cycle_session_unreferenced', sessionIds: unused });
    const dates = occurrences.map(row => row?.date);
    const dup = dates.filter((d, i) => dates.indexOf(d) !== i);
    if (dup.length) issues.push({ code: 'cycle_occurrence_invalid', problem: 'same_day_twice', dates: [...new Set(dup)] });
  }
  if (isObj(args?.organization)) issues.push(...organizationBlockIssues(args.organization, args.totalWeeks));
  const warnings = [], inferredTechniques = [];
  // 704: deload policy vs prescription comparison week (same rule as the preview).
  const policy = isObj(args?.organization?.deloadPolicy) ? args.organization.deloadPolicy : null;
  if (policy?.strategy === 'scheduled' && (!isObj(args?.deload) || args.deload.week !== policy.week)) issues.push({ code: 'cycle_deload_invalid', problem: 'deload_week_mismatch', policyWeek: policy.week ?? null, deloadWeek: args?.deload?.week ?? null, hint: 'Podaj deload: {week: deloadPolicy.week, baselineWeek: ostatni tydzień roboczy}.' });
  if (policy && policy.strategy !== 'scheduled' && args?.deload !== undefined) issues.push({ code: 'cycle_deload_invalid', problem: 'unscheduled_policy_with_deload' });
  const emptyEvidence = (Array.isArray(args?.sessionTemplates) ? args.sessionTemplates.map(t => ({ id: t?.templateId, plan: t?.plan })) : sessions.map(s => ({ id: s?.sessionId, plan: s?.plan })))
    .filter(row => isObj(row.plan) && Array.isArray(row.plan.evidence) && row.plan.evidence.length === 0).map(row => row.id);
  if (emptyEvidence.length) warnings.push({ code: 'empty_evidence_array', ids: emptyEvidence.slice(0, 40), count: emptyEvidence.length,
    hint: 'Usuń evidence: [] z szablonów/sesji albo podaj źródła; sharedEvidence wstawia się tylko do planów bez własnych źródeł (pusta lista bez decyzji applied też jest uzupełniana).' });
  const limit = Number.isFinite(maxSessionMinutes) ? maxSessionMinutes : Number.isFinite(args?.maxSessionMinutes) ? args.maxSessionMinutes : null;
  const sessionTimes = [];
  for (const session of sessions) {
    const exercises = Array.isArray(session?.plan?.exercises) ? session.plan.exercises : [];
    let seconds = 0;
    for (const exercise of exercises) {
      const id = entryOf(exercise);
      if (exercise?.loadType !== 'bodyweight' && exercise?.loadType !== 'cardio' && !Number.isSafeInteger(exercise?.actionLibraryId)) issues.push({ code: 'action_library_id_missing', sessionId: session.sessionId, exercise: id, hint: 'Skopiuj actionLibraryId z variantCandidates w prepare_plan_inputs.' });
      const sets = Array.isArray(exercise?.sets) ? exercise.sets : [];
      const goalPreset = inferSmartRmPresetName(primaryGoal ?? args?.intakeAnswers?.primaryGoal ?? '') ?? 'Gain Muscle';
      const presetLabel = exercise?.smartRmPresetName ?? goalPreset;
      const presetRules = getReferenceClientRmPresetRules(presetLabel);
      const loadType = exercise?.loadType ?? ((exercise?.sets ?? []).some(set => Number.isFinite(set?.weight) || Number.isFinite(set?.weightKg)) ? 'customize-manual' : 'smart-rm');
      const preset = String(presetLabel).toLowerCase();
      let allowed = [];
      try { allowed = typeof allowedPercents === 'function' ? allowedPercents(preset) : []; } catch { allowed = []; }
      sets.forEach((set, i) => {
        if (Number.isFinite(set?.percent1RM) && allowed.length && !allowed.includes(set.percent1RM)) issues.push({ code: 'percent1RM_off_curve', sessionId: session.sessionId, exercise: id, set: i + 1, percent1RM: set.percent1RM, allowedPercents: allowed });
        // 704: same rules as the real validator — the rest BEFORE a drop row (previous row) and between drop rows is 0–15 s.
        const previous = sets[i - 1];
        if (set?.dropSet === true && i === 0) issues.push({ code: 'technique_not_serializable', sessionId: session.sessionId, exercise: id, set: 1, problem: 'dropSet_without_preceding_work_set' });
        if (set?.dropSet === true && previous && Number.isFinite(previous.restSeconds ?? previous.rest) && (previous.restSeconds ?? previous.rest) > 15) issues.push({ code: 'technique_not_serializable', sessionId: session.sessionId, exercise: id, set: i, problem: 'dropSet_previous_rest_over_15s', hint: 'Przerwa serii PRZED drop setem 0–15 s.' });
        if (set?.dropSet === true && previous) {
          // 709: the same comparison as the validator — resolved %1RM (explicit or automatic reps + RIR), not only explicit fields.
          const check = dropSetLoadCheck(set, previous, { loadType, presetName: presetLabel });
          if (check.lower !== true) { const { lower: _l, kind: _k, presetName: _p, ...values } = check; issues.push({ code: 'technique_not_serializable', sessionId: session.sessionId, exercise: id, set: i + 1, problem: 'dropSet_load_not_lower', ...values, hint: dropSetHint(check) }); }
        }
        // 709: like the validator (requireReason) — an explicit %1RM other than the automatic one needs percentReason; block
        // changes with percent1RM carry no reason of the template set, so this is reported here instead of after the preview.
        if (loadType === 'smart-rm' && set?.unit !== 'sec' && set?.dropSet !== true && Number.isFinite(set?.percent1RM) && !(typeof set.percentReason === 'string' && set.percentReason.trim())) {
          const auto = Number.isSafeInteger(set.rirTarget) ? effectivePercent1RM({ unit: set.unit, reps: set.reps, rirTarget: set.rirTarget }, presetLabel) : null;
          if (!auto || auto.percent1RM !== set.percent1RM) issues.push({ code: 'percent_reason_missing', sessionId: session.sessionId, exercise: id, set: i + 1, percent1RM: set.percent1RM, ...(auto ? { autoPercent1RM: auto.percent1RM } : {}), hint: 'Podaj percentReason (np. progresja, top set, seria przed drop setem) w szablonie albo w tej samej zmianie bloku co percent1RM.' });
        }
        // Short rest between equal rep rows is serialized as a rest-pause/cluster technique (not an error): the server derives intensity_techniques.
        const next = sets[i + 1];
        if (set?.unit !== 'sec' && set?.dropSet !== true && next && next.unit !== 'sec' && next.dropSet !== true && Number.isSafeInteger(set?.reps) && next.reps === set.reps && Number.isFinite(set?.restSeconds) && set.restSeconds <= 30) inferredTechniques.push({ sessionId: session.sessionId, exercise: id, set: i + 1 });
        if (loadType === 'smart-rm' && set?.unit !== 'sec' && Number.isSafeInteger(set?.reps) && presetRules && (set.reps < presetRules.minReps || set.reps > presetRules.maxReps)) issues.push({ code: 'preset_rep_range', sessionId: session.sessionId, exercise: id, set: i + 1, reps: set.reps, preset: presetLabel, hint: 'Ustaw smartRmPresetName (+trainingGoal) obejmujący te powtórzenia albo zmień powtórzenia; gm_coach_build_cycle robi to sam.' });
        if (set?.unit === 'sec' && set.rirTarget !== undefined) issues.push({ code: 'plan_input_invalid', sessionId: session.sessionId, exercise: id, set: i + 1, problem: 'timed_set_with_rir' });
      });
    }
    seconds = sessionWorkSeconds(session?.plan);
    const estimatedMinutes = Math.ceil(seconds / 60);
    sessionTimes.push({ sessionId: session.sessionId, estimatedWorkMinutes: estimatedMinutes });
    if (limit && estimatedMinutes > limit) issues.push({ code: 'time_budget', sessionId: session.sessionId, estimatedWorkMinutes: estimatedMinutes, maxSessionMinutes: limit });
  }
  if (inferredTechniques.length) warnings.push({ code: 'technique_inferred_from_rest', count: inferredTechniques.length, examples: inferredTechniques.slice(0, 5), hint: 'Przerwa ≤30 s między równymi seriami = rest-pause/cluster; wartość intensity_techniques wylicza serwer.' });
  // 704: science categories that the preview always requires; their status is derived by the server (skeleton in gm_coach_build_cycle).
  if (sessions.length && !Array.isArray(args?.sharedDecisionEvidence)) warnings.push({ code: 'science_categories_required', categories: ['supersets', 'recovery_context', 'intensity_techniques', 'nutrition_context'], hint: 'Każda sesja potrzebuje decyzji także dla kategorii not_used/not_applicable; gm_coach_build_cycle zwraca pełny scienceSkeleton.' });
  // 704: short result — issueGroups always, raw issues only as a bounded sample.
  return { ok: issues.length === 0, issueCount: issues.length, issueGroups: groupDraftIssues(issues), issues: issues.slice(0, 12), warnings, sessionTimes: sessionTimes.length > 30 ? sessionTimes.slice(0, 30) : sessionTimes, expansion: expansion ? { ...expansion, sessionIds: undefined, unusedTemplateBlockPairs: expansion.unusedTemplateBlockPairs?.slice(0, 10) } : expansion,
    scientificApproval: false, writeReady: false,
    note: 'Szybka kontrola szkicu bez nauki i bez konta (czas wg wzoru Speediance: 2,7 s/powt. + przerwa i 10 s na serię, 10 s na ćwiczenie, strony jednostronnych osobno). Pełna bramka działa nadal w speediance_preview_training_cycle.' };
}

// 726 (live 1.0.725: build_cycle GB 74/75/68 min, Speediance after the write 83/83/76): the old estimate (4 s a repetition +
// rests) ignored Speediance's per-set/per-exercise overhead and doubled unilateral sets. Now the same formula as the app's
// calendar durationMinute (time-budget.mjs speedianceDisplayMinutes, calibrated on 24 saved templates, and on the 11
// templates of the 1.0.725 cycle within ±1 min): 2.7 s a repetition or the timed seconds + rest after every set + 10 s a set,
// + 10 s an exercise; a catalog-unilateral exercise (isLeftRight) runs every set per side (first side rest = side transition).
export const SPEEDIANCE_TIME = Object.freeze({ secondsPerRep: 2.7, secondsPerSet: 10, secondsPerExercise: 10 });
const unilateralContext = new AsyncLocalStorage();
/** Run fn with a catalog unilateral lookup (Map groupId → boolean) visible to every session estimate inside it. */
// model 'legacy-4s' = the pre-726 estimate (4 s a repetition + rests), only for offline replays of chats recorded under it.
export function withUnilateralLookup(lookup, fn, { model } = {}) { return unilateralContext.run({ lookup: lookup instanceof Map ? lookup : new Map(), model: model === 'legacy-4s' ? model : 'speediance' }, fn); }
/** The Map of the current build (mutable: filled after the exercises are resolved); undefined outside withUnilateralLookup. */
export function currentUnilateralLookup() { return unilateralContext.getStore()?.lookup; }
// Only when the catalog flag is unknown: titles that name one side (no guessing for anything else).
const UNILATERAL_TITLE = /\b(single[- ](arm|leg|hand)|one[- ](arm|leg)|unilateral|bulgarian|split squat|side plank)\b/i;
export function exerciseIsUnilateral(exercise, lookup = currentUnilateralLookup()) {
  if (exercise?.unilateralPrescription === 'explicit-sides') return false; // explicit sides are already separate sets
  const known = lookup?.get?.(exercise?.id);
  if (typeof known === 'boolean') return known;
  if (exercise?.unilateralPrescription === 'paired-symmetric') return true;
  // 745: an alternating exercise changes sides inside the set (the catalog flags such rows as two-sided)
  return UNILATERAL_TITLE.test(String(exercise?.title ?? '')) && !/\balternating\b/i.test(exercise.title);
}
/** 713/726: the session time estimate = Speediance's displayed duration in seconds (used by time_budget and build_cycle tables). */
export function sessionWorkSeconds(plan, { lookup } = {}) {
  const map = lookup ?? currentUnilateralLookup();
  let seconds = 0;
  if (!lookup && unilateralContext.getStore()?.model === 'legacy-4s') {
    for (const exercise of Array.isArray(plan?.exercises) ? plan.exercises : []) for (const set of Array.isArray(exercise?.sets) ? exercise.sets : []) seconds += (set?.unit === 'sec' ? (set.durationSeconds ?? 30) : (set?.reps ?? 10) * 4) + (set?.restSeconds ?? 90);
    return seconds;
  }
  // 727: superset members rest as the serializer writes them (Speediance counts the wire breakTime): transition
  // (block.transitionRestSeconds, default 1 s) after a non-final member, recovery (block.recoveryRestSeconds, else the rest of the last member)
  // after the final member of every round — the members' own restSeconds are discarded by the serializer.
  const supersetRest = new Map();
  for (const block of Array.isArray(plan?.supersetBlocks) ? plan.supersetBlocks : []) {
    const members = Array.isArray(block?.members) ? block.members : [];
    if (members.length < 2) continue;
    const { transition, recovery } = supersetRests(block, plan.exercises ?? []); // 742: as the writer
    members.forEach((member, i) => { if (Number.isSafeInteger(member?.exerciseId)) supersetRest.set(member.exerciseId, i === members.length - 1 ? recovery : transition); });
  }
  for (const exercise of Array.isArray(plan?.exercises) ? plan.exercises : []) {
    const sets = Array.isArray(exercise?.sets) ? exercise.sets : [];
    if (!sets.length) continue;
    const sides = exerciseIsUnilateral(exercise, map) ? 2 : 1;
    const blockRest = supersetRest.size ? supersetRest.get(exercise.entryId) : undefined;
    seconds += SPEEDIANCE_TIME.secondsPerExercise;
    for (const set of sets) {
      const timed = set?.unit === 'sec' || set?.unit === 'seconds';
      const work = timed ? (set.durationSeconds ?? set.seconds ?? 30) : (set?.reps ?? 10) * SPEEDIANCE_TIME.secondsPerRep;
      // compiled cycle sets carry restSeconds, normalized preview plans rest
      seconds += sides * (work + SPEEDIANCE_TIME.secondsPerSet) + (blockRest ?? set?.restSeconds ?? set?.rest ?? 90) + (sides === 2 ? (exercise.sideTransitionSeconds ?? 1) : 0);
    }
  }
  return seconds;
}
/** 726: whole minutes as the Speediance calendar shows them (rounded up). */
export function sessionMinutes(plan, options) { return Math.ceil(sessionWorkSeconds(plan, options) / 60); }

// 703: organization.blocks rule of speediance_preview_training_cycle (default: two-week blocks, final one-week residual when odd).
export function organizationBlockIssues(organization, totalWeeks) {
  const issues = [];
  if (!isObj(organization)) return issues;
  const blocks = Array.isArray(organization.blocks) ? organization.blocks : null;
  if (!blocks || !blocks.length) return [{ code: 'cycle_organization_invalid', problem: 'organization_blocks_missing' }];
  if (!isObj(organization.deloadPolicy)) issues.push({ code: 'cycle_organization_invalid', problem: 'deloadPolicy_missing' });
  const covered = new Map();
  blocks.forEach((block, index) => {
    const fields = ['id', 'progression', 'rotation'].filter(key => typeof block?.[key] !== 'string' || !block[key].trim());
    if (!Number.isSafeInteger(block?.startWeek) || block.startWeek < 1) fields.push('startWeek');
    if (!Number.isSafeInteger(block?.endWeek) || block.endWeek < (block?.startWeek ?? 1) || (Number.isSafeInteger(totalWeeks) && block.endWeek > totalWeeks)) fields.push('endWeek');
    if (fields.length) { issues.push({ code: 'cycle_block_invalid', blockIndex: index, blockId: block?.id ?? null, fields }); return; }
    for (let week = block.startWeek; week <= block.endWeek; week++) {
      if (covered.has(week)) issues.push({ code: 'cycle_organization_invalid', problem: 'overlapping_blocks', week, blockId: block.id, otherBlockId: covered.get(week) });
      else covered.set(week, block.id);
    }
  });
  if (!Number.isSafeInteger(totalWeeks) || issues.some(issue => issue.code === 'cycle_block_invalid')) return issues;
  const uncovered = Array.from({ length: totalWeeks }, (_, i) => i + 1).filter(week => !covered.has(week));
  if (uncovered.length) issues.push({ code: 'cycle_organization_invalid', problem: 'weeks_without_block', weeks: uncovered });
  const expected = Array.from({ length: Math.ceil(totalWeeks / 2) }, (_, i) => [i * 2 + 1, Math.min(i * 2 + 2, totalWeeks)]);
  const actual = blocks.map(block => [block.startWeek, block.endWeek]).sort((a, b) => a[0] - b[0]);
  if (organization.userCustomAuthorized !== true && JSON.stringify(actual) !== JSON.stringify(expected)) issues.push({ code: 'cycle_organization_invalid', problem: 'default_two_week_blocks_required',
    expectedBlocks: expected.map(([startWeek, endWeek]) => ({ startWeek, endWeek })), actualBlocks: actual.map(([startWeek, endWeek]) => ({ startWeek, endWeek })),
    hint: 'Domyślny cykl: bloki dwutygodniowe (1–2, 3–4, …), przy nieparzystej liczbie tygodni ostatni blok jednotygodniowy. Deload mieści się w ostatnim bloku (nie osobny blok), chyba że użytkownik jawnie zgodził się na inną strukturę (userCustomAuthorized=true + customStructureReason).' });
  if (organization.userCustomAuthorized === true && (typeof organization.customStructureReason !== 'string' || !organization.customStructureReason.trim())) issues.push({ code: 'cycle_organization_invalid', problem: 'customStructureReason_missing' });
  return issues;
}

// 703: one row per cause (code+problem) with count and example targets, so the model fixes every cause at once.
export function groupDraftIssues(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const key = issue.code + ':' + (issue.problem ?? '');
    const group = groups.get(key) ?? { code: issue.code, ...(issue.problem ? { problem: issue.problem } : {}), count: 0, examples: [] };
    group.count++;
    const example = [issue.sessionId, issue.templateId, issue.blockId, issue.exercise !== undefined ? 'exercise:' + issue.exercise : null, issue.set !== undefined ? 'set:' + issue.set : null, issue.week !== undefined ? 'week:' + issue.week : null].filter(v => v !== null && v !== undefined).join(' ');
    if (example && group.examples.length < 5 && !group.examples.includes(example)) group.examples.push(example);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
