// 745: pain, an injury, a prohibition or an illness shapes the plan, it does not stop it. The templates of gm_coach_build_cycle get:
// another exercise for the same muscle instead of an irritating or forbidden one, a careful dose where a movement stays, the rest of the
// body unchanged, the same number of sets. The draft keeps what the user gave; this runs again on every call and says what it changed.
import { createHash } from 'node:crypto';
import { needsLimb, LIMB_PL } from './limb-limits.mjs';
import { exerciseTraits, sameBlockSetup, titleKey, pickReplacement } from './exercise-rotation.mjs';
import { isReadGatedRow } from './read-gated-accessories.mjs';
import { catalogUnit } from './catalog-units.mjs';
import { readLimitations, matchesMovementRule, nameHasRegion, withMovementAnswers, LIGHTER_MIN_RIR } from './injury-safety.mjs';
import { healthConditions, CLEARANCE_NOTE } from './health-conditions.mjs';
import { symptomsOf } from './warning-symptoms.mjs';
import { painLevel, irritates, PAIN_MOVES } from './pain-levels.mjs';

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const titleOf = row => row?.groupTitle ?? row?.title ?? '';
export const rowOf = (resolve, ref) => { let hit = null; try { hit = resolve?.(ref); } catch { hit = null; } if (hit?.status === 'resolved') return hit; const all = hit?.all ?? hit?.candidates ?? []; return hit?.status === 'ambiguous' && new Set(all.map(row => row.id)).size === 1 ? all[0] : null; };

/** What the text means for the choice of exercises. */
export function limitationContext(text) {
  const read = readLimitations(text), conditions = healthConditions(read.text);
  return { read, conditions, moves: new Set([...read.answers.moves].filter(value => value !== 'unknown')), gentle: conditions.length > 0 || read.unread.length > 0 || symptomsOf(read.text).length > 0 || (read.open.length > 0 && !read.answers.allowed.size && !read.answers.avoid.size) };
}
/** The key of a description in every answer about it (movementReview.textDigest). */
export const textDigestOf = text => createHash('sha256').update(String(text).trim().replace(/[\s.]+$/, '')).digest('hex').slice(0, 16);
const quote = clause => '„' + String(clause).slice(0, 80) + '”';
/** 3 = not wanted, 2 = irritates the sore area, 1 = careful version, 0 = as planned; with the reason in the user's language. */
export function movementState(context, name, { section = 'main' } = {}) {
  const { read, moves, gentle } = context, has = key => read.has(name, key), row = { title: name };
  if (has('lifted')) return { level: 0 };
  if (has('avoid')) return { level: 3, reason: 'tego ruchu chcesz unikać' };
  for (const { limb, clause } of read.limbs) if (needsLimb(row, limb)) return { level: 3, reason: 'oszczędzasz ' + LIMB_PL[limb].of + ': ' + quote(clause), limb };
  for (const { rule, clause, byPain } of read.forbidden) if (matchesMovementRule(name, rule)) {
    // pain at a movement is no ban: replaced as well, but without a replacement it stays in a careful version
    if (byPain) return { level: has('adapted') || has('lighter') ? 1 : 2, reason: 'przy tym ruchu boli: ' + quote(clause), rule: rule.id, named: true };
    return { level: 3, reason: 'zakaz: ' + quote(clause), rule: rule.id };
  }
  for (const { region, clause } of read.forbiddenRegion ?? []) if (nameHasRegion(name, region)) return { level: 3, reason: 'zakaz: ' + quote(clause) };
  for (const { rule } of read.unclear) if (matchesMovementRule(name, rule)) {
    if ([...read.answers.avoid].some(other => matchesMovementRule(other, rule))) return { level: 3, reason: 'tego ruchu chcesz unikać', rule: rule.id };
    if (!has('allowed')) return { level: 1, reason: 'opis każe tu uważać' };
  }
  let level = 0, reason = null, named = false;
  if (section !== 'stretching' && !has('painFree') && !read.free.some(rule => matchesMovementRule(name, rule))) for (const region of read.regions) {
    const hit = painLevel(row, region, moves); if (hit > level) { level = hit; reason = 'oszczędza bolące miejsce: ' + PAIN_MOVES[region].label; named = hit === 2 && Object.keys(PAIN_MOVES[region].moves).some(move => moves.has(move)); }
  }
  if (section === 'main' && read.limbsBack.some(({ limb }) => needsLimb(row, limb))) return { level: 1, returning: true, reason: 'powrót po przerwie: najpierw lżej' };
  if (read.recovered && level) return { level: 1, returning: level === 2, reason: 'powrót po bólu: najpierw lżej' };
  if (level === 2 && (has('adapted') || has('lighter'))) level = 1;
  if (!level && section === 'main' && (has('lighter') || gentle)) return { level: 1, reason: has('lighter') ? 'tylko z lżejszym ciężarem' : 'ostrożnie ze względu na opis zdrowia' };
  // named = the user said this movement hurts: it never stays in the plan on the server's own decision
  return { level, reason, ...(named && level === 2 ? { named } : {}) };
}
/** For the rotation between blocks, defaults and proposals: never what irritates, never more demanding for the sore area than the exercise it replaces. */
export function painExclusions(text) {
  if (!text) return [];
  const context = limitationContext(text), memo = new Map(), levelOf = title => { if (!memo.has(title)) memo.set(title, movementState(context, title).level); return memo.get(title); };
  return [{ id: 'movement_restriction:' + context.read.key + ':' + [...context.moves].sort().join('+') + [...context.read.answers.lifted, ...context.read.answers.avoid].length, label: 'ból lub ograniczenie ruchu z profilu', blocks: (c, o) => { const level = levelOf(c.title); return level >= 2 || (level > 0 && level > (o?.title ? Math.min(1, levelOf(o.title)) : 1)); } }];
}

const MUSCLE_PL = { pecs: 'klatka', lats: 'plecy', 'front delts': 'przód barku', 'side delts': 'bok barku', 'rear delts': 'tył barku', quads: 'przód uda', glutes: 'pośladki', hamstrings: 'tył uda', calves: 'łydki', biceps: 'biceps', triceps: 'triceps', forearms: 'przedramiona', abs: 'brzuch', traps: 'kaptury' };
const PART_PL = { upper_chest: 'górna klatka', mid_chest: 'środek klatki', lower_chest: 'dolna klatka', gastrocnemius: 'łydki', soleus: 'głęboka część łydki' };
/** The nearest part when nothing trains the same one: front of the shoulder → side, side ↔ rear, glutes ↔ hamstrings. */
const NEAREST = { 'front delts': ['side delts'], 'side delts': ['rear delts'], 'rear delts': ['side delts'], glutes: ['hamstrings'], hamstrings: ['glutes'] };
export const muscleLabel = traits => PART_PL[traits.region] ?? MUSCLE_PL[traits.muscle] ?? traits.muscle ?? 'ta sama';
const ISOLATION = new Set(['chest_fly', 'lateral_raise', 'front_raise', 'rear_fly', 'face_pull', 'rear_row', 'leg_extension', 'leg_curl', 'straight_arm_pull', 'elbow_flexion', 'triceps_pushdown', 'triceps_extension', 'triceps_kickback', 'triceps_lying', 'triceps_overhead', 'calf_raise', 'hip_abduction', 'hip_adduction', 'hip_extension', 'wrist_curl', 'wrist_extension', 'upright_row']);
const sideOf = c => c.unilateral ?? (c.oneSideName ? true : null);
/** The best replacement for the same main muscle: its same part first, then the same pattern in another setting, another pattern, an isolation. */
export function substituteFor({ original, rows, context, usedIds = new Set(), usedKeys = new Set(), accessories = null, exclusions = [], inBlock = false, timed = false, oneSided = false, nearest = false, count = 1 }) {
  const o = exerciseTraits(original, 'main'), old = movementState(context, titleOf(original)), out = [], seen = new Set(), easyGrip = ['shoulder', 'elbow', 'wrist'].some(region => context.read.regions.has(region));
  if (!o.muscle) return [];
  const lift = o.family && !ISOLATION.has(o.family), hinge = ['hinge', 'deadlift', 'pull_through'].includes(o.family), nearestParts = NEAREST[o.muscle] ?? [];
  for (const row of rows) {
    if (row.kind === undefined || isReadGatedRow(row) || usedIds.has(row.actionLibraryId) || row.id === original.id) continue;
    const c = exerciseTraits(row, 'main'); if (!c.family || c.kind !== o.kind || c.plyo || c.combo || c.behindNeck || c.awkward || (c.family === 'elbow_flexion' && !['biceps', 'forearms'].includes(c.muscle)) || usedKeys.has(c.key) || c.key === o.key) continue;
    // the front of the shoulder has only presses overhead in the catalog; an incline press is the closest work for it below the head
    const near = o.muscle === 'front delts' && c.muscle === 'pecs' && c.family === 'chest_press' && c.region === 'upper_chest';
    if (nearest ? !nearestParts.includes(c.muscle) : c.muscle !== o.muscle && !near) continue;
    // a default irritant of the sore area is never brought in, whatever the user answered
    if ([...context.read.regions].some(region => !context.read.recovered && irritates({ title: titleOf(row) }, region))) continue;
    if ((c.statType === 6) !== (o.statType === 6) || (o.loaded !== null && c.loaded !== null && c.loaded !== o.loaded) || !Array.isArray(c.accessories)) continue;
    const unit = catalogUnit(row); if (unit === (timed ? 'reps' : 'sec')) continue;
    const sides = sideOf(c) === sideOf(o); if (!sides && (oneSided || sideOf(c) === null)) continue;
    if (inBlock && !sameBlockSetup(o, c)) continue;
    const { level } = movementState(context, titleOf(row)); if (level >= 2 || (old.level < 3 && level >= old.level) || exclusions.some(rule => rule.blocks(c, o))) continue;
    const main = !ISOLATION.has(c.family) && c.loaded !== false;
    if (old.rule && movementState(context, titleOf(row)).rule === old.rule) continue;
    const at = c.family === o.family ? 60 : ISOLATION.has(c.family) ? 20 : 40, owned = !accessories || c.accessories.every(id => accessories.has(id));
    // a main lift is replaced by another main lift first (dual handles, another angle), an isolation comes after all of them
    // no relief by name only: a palm-up grip loads the elbow and the wrist more, a deep squat bends the leg more than one to a box
    const twisted = ['elbow', 'wrist'].some(region => context.read.regions.has(region)) && /reverse|underhand/i.test(titleOf(row)) ? 200 : 0, boxed = ['knee', 'hip', 'ankle'].some(region => context.read.regions.has(region)) && c.family === 'squat' && /box/i.test(titleOf(row)) ? 60 : 0;
    const score = boxed - twisted + (lift && main ? 500 : 0) + (hinge && c.family === 'hip_thrust' ? 60 : 0) + (near ? -400 : 0) + (c.region === o.region ? 200 : 0) + (owned ? 150 : 0) + (level === 0 ? 50 : 0) + at + (sides ? 25 : 0) + (c.height !== null && c.height === o.height ? 15 : 0) + (c.supported ? 10 : 0) + (c.implement === o.implement ? 5 : 0) + (easyGrip && /dual/i.test(titleOf(row)) ? 12 : 0) + (easyGrip && /neutral|hammer/i.test(titleOf(row)) ? 30 : 0) + (easyGrip && c.family === o.family && o.implement === 'barbell' && /dual/i.test(titleOf(row)) ? 20 : 0) - (['squat', 'lunge', 'side_plank_dynamic'].includes(c.family) && c.family !== o.family && o.muscle === 'glutes' ? 80 : 0) - (c.position === 'bent_over' ? 15 : 0) - (c.standing && /chest/.test(c.region ?? '') ? 60 : 0) - (c.alternating ? 5 : 0);
    out.push({ row, traits: c, level, score, near, owned, ...(lift && !main ? { isolation: true } : {}), ...(nearest ? { nearest: true } : {}) });
  }
  return out.sort((a, b) => b.score - a.score || a.row.id - b.row.id || a.row.actionLibraryId - b.row.actionLibraryId).filter(item => !seen.has(item.traits.key) && seen.add(item.traits.key)).slice(0, count);
}

/**
 * How much a movement spares one sore place, by what the joint really does (COACHING DECISION): grip and hand position for the elbow and the
 * wrist, the height of the hands for the shoulder and the neck, support of the trunk for the back, body weight on the leg for hip, knee, ankle.
 */
function easing(c, text, region) {
  const calm = c.position && ['seated', 'lying', 'prone', 'side_lying'].includes(c.position) || /\b(?:seated|supine|lying|incline bench)\b/.test(text), handles = /dual|rope/.test(text) ? 1 : 0, neutral = /neutral|hammer/.test(text) ? 1 : 0, wristWork = ['wrist_curl', 'wrist_extension'].includes(c.family);
  if (region === 'shoulder' || region === 'neck') return (/high[- ]to[- ]low/.test(text) ? 2 : 0) + handles + neutral + (['horizontal_pull', 'triceps_pushdown', 'elbow_flexion'].includes(c.family) ? 1 : 0) - (/overhead|shoulder press|arnold/.test(text) ? 2 : 0) - (/low[- ]to[- ]high|incline|wide|cross|twist|upright/.test(text) ? 1 : 0);
  if (region === 'elbow' || region === 'wrist') return wristWork ? 0 : handles + neutral * 2 - (/reverse|overhand|overhead|lying|skull/.test(text) ? 1 : 0);
  if (region === 'back') return (['hip_thrust', 'leg_curl', 'leg_extension', 'hip_abduction'].includes(c.family) ? 3 : ['hinge', 'deadlift', 'pull_through'].includes(c.family) ? -2 : 0) + (calm || c.supported ? 2 : 0) + (/belt/.test(text) ? 1 : 0) - (c.position === 'bent_over' || /bent[- ]over/.test(text) ? 2 : 0) - (['squat', 'squat_special', 'lunge'].includes(c.family) && /barbell/.test(text) && !/front|zercher|belt|goblet/.test(text) ? 2 : 0) - (/twist|rotation|sit[- ]?up/.test(text) ? 1 : 0);
  return (calm ? 2 : 0) + (/box|quarter|half[- ]range/.test(text) ? 1 : 0) - (['lunge', 'squat_special'].includes(c.family) || /split|single[- ]leg|curtsy/.test(text) ? 1 : 0) - (/kneel|kneeing/.test(text) ? 2 : 0) - (c.plyo ? 2 : 0);
}
/**
 * Every movement of a muscle hurts or irritates, none is forbidden: the gentlest other one, so the muscle still works. Neutral or dual handles,
 * cables under the height of the shoulder, support and little load on the sore place first. null = nothing is clearly easier: the exercise itself stays in the mild dose.
 */
export function mildestFor({ original, rows, context, usedIds = new Set(), usedKeys = new Set(), accessories = null, exclusions = [], timed = false }) {
  const o = exerciseTraits(original, 'main'), regions = [...context.read.regions]; if (!o.muscle) return null;
  const list = [];
  for (const row of rows) {
    if (row.kind === undefined || isReadGatedRow(row) || usedIds.has(row.actionLibraryId) || row.id === original.id || !Array.isArray(row.requiredAccessoryIds)) continue;
    const c = exerciseTraits(row, 'main'), name = titleOf(row), text = name.toLowerCase();
    if (!c.family || c.key === o.key || usedKeys.has(c.key) || c.muscle !== o.muscle || c.kind !== o.kind || c.plyo || c.combo || c.behindNeck || c.awkward || c.statType !== o.statType || (o.loaded !== null && c.loaded !== o.loaded) || catalogUnit(row) === (timed ? 'reps' : 'sec') || exclusions.some(rule => rule.blocks(c, o))) continue;
    const state = movementState(context, name); if (state.level >= 3) continue;
    const owned = !accessories || row.requiredAccessoryIds.every(id => accessories.has(id)), byDefault = regions.filter(region => irritates({ title: name }, region)).length;
    // only what is clearly easier for every sore place: another name of the same work (Romanian → stiff-leg deadlift) is no relief
    const gains = regions.map(region => easing(c, text, region) - easing(o, titleOf(original).toLowerCase(), region)); if (!gains.length || gains.some(gain => gain < 1)) continue;
    const score = gains.reduce((sum, gain) => sum + gain, 0) * 15 - (state.named ? 30 : 0) - byDefault * 20 + (owned ? 12 : 0) - (sideOf(c) === true ? 10 : 0) - (c.alternating ? 5 : 0) + (/seated|supported/.test(text) || c.supported ? 4 : 0);
    list.push({ row, traits: c, level: 1, score, owned, mild: true });
  }
  return list.sort((a, b) => b.score - a.score || a.row.id - b.row.id || a.row.actionLibraryId - b.row.actionLibraryId)[0] ?? null;
}
/** About half to two thirds of the sets, 12 repetitions with at least 4 in reserve, short rest, no drop sets, load from its own 1RM. */
const MILD_DOSE = { reps: 12, rir: 4, restSec: 75 };
const mildSets = count => Math.max(1, Math.round(count * 0.6));
function mildDose(raw) {
  const count = Array.isArray(raw.rows) ? raw.rows.filter(row => row?.technique !== 'dropSet' && row?.dropSet !== true).reduce((sum, row) => sum + (Number.isSafeInteger(row?.sets) ? row.sets : 1), 0) : Number.isSafeInteger(raw.sets) ? raw.sets : 3, timed = isTimed(raw);
  const out = without(raw, ['rows', 'technique', 'dropSet', 'percent1RM', 'percentReason', 'preset', 'mode', 'loadType', 'superset', ...KG]);
  return timed ? { ...out, sets: mildSets(count), durationSec: Math.max(15, Math.round((raw.durationSec ?? raw.rows?.[0]?.durationSec ?? 30) * 0.6 / 5) * 5) } : { ...out, sets: mildSets(count), ...MILD_DOSE };
}

/** Titles of 1–2 replacements for a plan written outside build_cycle (named in the refusal). */
export function painSubstitutes(name, read, resolve, plan) {
  const own = rowOf(resolve, name), context = { read, conditions: [], moves: new Set([...read.answers.moves].filter(value => value !== 'unknown')), gentle: false }; if (!own) return [];
  const inPlan = (plan?.exercises ?? []).map(row => rowOf(resolve, row.actionLibraryId ?? row.title)).filter(Boolean);
  return substituteFor({ original: own, rows: resolve.rows().filter(row => Array.isArray(row.requiredAccessoryIds)), context, usedIds: new Set(inPlan.map(row => row.actionLibraryId)), usedKeys: new Set(inPlan.map(row => titleKey(titleOf(row)))), accessories: new Set(inPlan.flatMap(row => row.requiredAccessoryIds ?? [])), count: 2 }).map(item => titleOf(item.row));
}

/** Is this entry kept in a careful version? A rotated copy ("A-r2") keeps the state of its template. */
export const carefulEntry = (set, templateId, entryId) => set?.size > 0 && [templateId, String(templateId).replace(/-r\d+$/, '')].some(id => set.has(id + '|' + entryId));

const KG = ['weight', 'weightUnit'], OLD_TEXT = ['title', 'activity', 'target', 'instructions', 'percentReason', 'preset'];
const without = (row, keys) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
const easyPercent = value => Math.max(30, Math.floor(value * 0.9 / 5) * 5);
/** Lighter, more in reserve, no drop sets, no sets to failure; the number of sets stays. */
function carefulRow(row, { fill = true } = {}) {
  const out = without(row, ['technique', 'dropSet']);
  if (row.technique === 'none') out.technique = 'none';
  if (row.durationSec === undefined && (fill || row.rir !== undefined)) out.rir = Math.min(5, Math.max(LIGHTER_MIN_RIR, Number.isFinite(row.rir) ? row.rir + 1 : LIGHTER_MIN_RIR));
  if (Number.isFinite(row.percent1RM)) { out.percent1RM = easyPercent(row.percent1RM); out.percentReason = 'ostrożnie: lżej o ok. 10%'; }
  if (Number.isFinite(row.weight)) out.weight = Math.floor(row.weight * 0.9 * 2) / 2;
  if (['2', '3', 2, 3, 'chain', 'eccentric', 'Chain', 'Eccentric'].includes(row.mode)) out.mode = 1;
  return out;
}
/** A main lift replaced by an isolation: the sets stay, the dose is one of an isolation (12 repetitions, own load, short rest). */
const ISOLATION_DOSE = { reps: 12, rir: 2, restSec: 75 };
function isolationDose(raw) {
  const own = row => { const out = without(row, ['percent1RM', 'percentReason', 'preset', 'mode', ...KG]); if (row.durationSec === undefined && (row.reps !== undefined || !Array.isArray(row.rows))) out.reps = Math.max(10, Number.isSafeInteger(row.reps) && row.reps >= 10 ? row.reps : ISOLATION_DOSE.reps); if (row.rir !== undefined || !Array.isArray(row.rows)) out.rir = Math.max(ISOLATION_DOSE.rir, Number.isFinite(row.rir) ? row.rir : 0); if (row.restSec === undefined || row.restSec > ISOLATION_DOSE.restSec) out.restSec = ISOLATION_DOSE.restSec; return out; };
  return Array.isArray(raw.rows) ? { ...without(raw, ['percent1RM', 'percentReason', 'loadType']), rows: raw.rows.map(row => isObj(row) ? own(row) : row) } : without(own(raw), ['loadType']);
}
const careful = raw => Array.isArray(raw.rows) ? { ...without(carefulRow(raw, { fill: false }), []), rows: raw.rows.map(row => isObj(row) ? carefulRow(row) : row) } : carefulRow(raw);
const isTimed = raw => [raw, ...(Array.isArray(raw.rows) ? raw.rows : [])].some(row => row?.durationSec !== undefined);
const hasKg = raw => [raw, ...(Array.isArray(raw.rows) ? raw.rows : [])].some(row => Number.isFinite(row?.weight));

export const IF_IT_HURTS = 'Gdy zaboli w trakcie: przerwij serię, zmniejsz ciężar i zakres. Gdy nadal boli, pomiń to ćwiczenie i napisz, przy którym ruchu boli; wymienię je. Ból ostry, nagły albo narastający z dnia na dzień pokaż lekarzowi lub fizjoterapeucie.';
export const WAY_BACK = 'Gdy ok. 2 tygodnie treningów miną bez bólu, powiedz „już nie boli”: zamienione ruchy wrócą najpierw lżej, a potem do zwykłej dawki.';

/** → { input, text, report|null }. text = the limitations with the marker of movements kept in a careful version. */
export function adaptToLimitations(input, { text, resolve, exclusions = [], deloadWeek = input?.deload?.week } = {}) {
  const same = { input, text, report: null };
  if (!text || !Array.isArray(input?.templates) || typeof resolve?.rows !== 'function') return same;
  const context = limitationContext(text); if (!context.read.text) return same;
  const rows = resolve.rows().filter(row => Array.isArray(row.requiredAccessoryIds));
  const templates = input.templates.map((t, ti) => isObj(t) && Array.isArray(t.exercises) ? { ...t, exercises: t.exercises.map((e, i) => isObj(e) && !Number.isSafeInteger(e.entryId) ? { ...e, entryId: (ti + 1) * 100 + i + 1 } : e) } : t);
  const accessories = new Set(templates.flatMap(t => (t?.exercises ?? []).filter(isObj).flatMap(e => rowOf(resolve, e.exercise)?.requiredAccessoryIds ?? [])));
  const changes = [], kept = new Map(), notes = [], adapted = new Set(), touched = new Map(), returning = [], heirs = new Set(), mild = new Map(), hinges = [], lostNames = new Set();
  const keep = (name, reason, note) => { if (!kept.has(name)) kept.set(name, { name, reason, ...(note ? { note } : {}) }); };
  for (const t of templates) {
    if (!isObj(t) || !Array.isArray(t.exercises)) continue;
    const list = t.exercises, facts = new Map(list.filter(isObj).map(raw => [raw, rowOf(resolve, raw.exercise)])), section = raw => raw.section ?? 'main';
    const usedIds = new Set([...facts.values()].map(row => row?.actionLibraryId)), usedKeys = new Set([...facts.values()].filter(Boolean).map(row => titleKey(titleOf(row)))), swapped = new Map(), next = new Map(), gone = new Set(), split = new Set();
    for (const raw of list) {
      const row = facts.get(raw); if (!row || section(raw) !== 'main') continue;
      const name = titleOf(row), state = movementState(context, name); if (!state.level) continue;
      const key = t.templateId + '|' + raw.entryId, traits = exerciseTraits(row, 'main');
      if (state.level >= 2) {
        const ask = (inBlock, nearest = false) => substituteFor({ nearest, original: row, rows, context, usedIds, usedKeys, accessories, exclusions, inBlock, timed: isTimed(raw), oneSided: raw.unilateral !== undefined })[0];
        const group = raw.superset?.group, skipped = context.read.answers.skip.has(String(traits.muscle)), lift = ['hinge', 'deadlift', 'pull_through'].includes(traits.family), pick = swapped.get(row.actionLibraryId) ?? (group ? ask(true) ?? ask(false) : ask(false)) ?? (state.named ? ask(false, true) : null)
          ?? (state.level === 2 && !skipped ? mildestFor({ original: row, rows, context, usedIds, usedKeys, accessories, exclusions, timed: isTimed(raw) }) : null)
          ?? (state.level === 2 && !skipped && lift ? ask(false, true) : null); // a hinge without a calmer one: the isolation of the same chain (leg curl)
        if (pick) {
          swapped.set(row.actionLibraryId, pick); usedIds.add(pick.row.actionLibraryId); usedKeys.add(pick.traits.key);
          if (group && !sameBlockSetup(traits, pick.traits)) { split.add(group); notes.push(`${t.templateId}: ${titleOf(pick.row)} ma inne ustawienie maszyny niż superseria, więc te ćwiczenia robisz osobno.`); }
          let own = { ...without(raw, OLD_TEXT), exercise: pick.row.actionLibraryId };
          if (raw.percent1RM !== undefined && raw.percentReason !== undefined) own.percentReason = 'ten sam % własnego 1RM po zamianie ćwiczenia';
          if (pick.isolation) own = isolationDose(own);
          if (pick.mild) { own = mildDose(own); if (group) split.add(group); heirs.add(t.templateId + '|' + raw.entryId); mild.set(key, { muscle: traits.muscle, part: muscleLabel(traits), name: titleOf(pick.row) }); }
          // kg of the old exercise say nothing about the new one: its load comes from its own 1RM or Smart RM
          if (hasKg(raw)) { own = without(own, [...KG, 'loadType']); if (Array.isArray(own.rows)) own.rows = own.rows.map(set => isObj(set) ? without(set, KG) : set); }
          if (sideOf(pick.traits) !== true) own = without(own, ['unilateral', 'sideTransitionSec', 'sideTransitionRationale']);
          next.set(raw, pick.level && !pick.mild ? careful(own) : own);
          touched.set(key, { careful: pick.level > 0, swapped: true, isolation: pick.isolation === true, mild: pick.mild === true });
          if (['hinge', 'deadlift'].includes(traits.family) && !['hinge', 'deadlift', 'leg_curl'].includes(pick.traits.family)) hinges.push({ t, raw, name, to: titleOf(pick.row) });
          const label = muscleLabel(traits);
          changes.push({ ...(state.named ? { named: true } : {}), templateId: t.templateId, entryId: raw.entryId, from: name, to: titleOf(pick.row), toId: pick.row.actionLibraryId, muscle: traits.muscle, part: label, forbidden: state.level === 3, ...(pick.level ? { careful: true } : {}),
            line: `${name} → ${titleOf(pick.row)}, ta sama partia: ${label}${pick.nearest ? ' → najbliższa: ' + muscleLabel(pick.traits) + ' (na tę samą część nie ma ruchu, który nie drażni)' : pick.near ? ' (razem z górną klatką; samego przodu barku poniżej głowy katalog nie ma)' : !pick.nearest && pick.traits.region !== traits.region && PART_PL[pick.traits.region] ? ' (inna część: ' + PART_PL[pick.traits.region] + ')' : ''}, powód: ${state.reason}${pick.isolation ? '; dawka izolacji: co najmniej 10 powtórzeń' : ''}${pick.mild ? `; najłagodniejszy wariant: ${next.get(raw).sets} serie, zapas co najmniej 4, krótki bezbolesny zakres` : pick.level ? '; na początek lżej, w bezbolesnym zakresie' : ''}${pick.owned ? '' : '; sprawdź, czy masz potrzebne akcesorium'}` });
          if (pick.level) adapted.add(titleOf(pick.row));
          continue;
        }
        if (state.level === 3 || skipped) {
          // nothing for this muscle: its sets go to another exercise of the same muscle in the plan
          const own = Number.isSafeInteger(raw.sets) ? raw.sets : Array.isArray(raw.rows) ? raw.rows.length : 0, heir = [t, ...templates.filter(other => other !== t)].filter(isObj).flatMap(other => (other.exercises ?? []).filter(isObj).map(e => ({ other, e }))).find(({ e }) => { const hit = e !== raw && (e.section ?? 'main') === 'main' && Number.isSafeInteger(e.sets) && e.sets + own <= 8 && rowOf(resolve, e.exercise); return hit && exerciseTraits(hit, 'main').muscle === traits.muscle && movementState(context, titleOf(hit)).level < 2; });
          gone.add(raw);
          if (heir && own) { heirs.add(heir.other.templateId + '|' + heir.e.entryId); heir.e.sets += own; if (next.has(heir.e)) next.get(heir.e).sets = heir.e.sets; notes.push(`${name} wypada (${state.reason}); zamiennika na tę partię (${muscleLabel(traits)}), który nie drażni, nie ma, więc ${own} serie dostaje ${titleOf(rowOf(resolve, heir.e.exercise))} w sesji ${heir.other.templateId}.`); }
          else if (state.level < 3 && context.read.answers.skip.has(String(traits.muscle))) notes.push(`${name} wypada: partia ${muscleLabel(traits)} pominięta na Twoją prośbę (w tygodniu ${own} serii mniej). Gdy przestanie boleć, powiedz „już nie boli”.`);
          else notes.push(`${name} wypada (${state.reason}); zamiennika na tę partię (${muscleLabel(traits)})${state.named ? ', który nie drażni,' : ''} nie ma w katalogu, więc w tygodniu ubywa ${own} serii tej partii.`);
          continue;
        }
        // nothing is clearly easier: the exercise itself, about half of the sets, reserve 4, a short painless range
        adapted.add(name); keep(name, state.reason, 'spokojniejszego zamiennika na tę partię nie ma: mniej serii, zapas co najmniej 4, krótki bezbolesny zakres');
        if (state.named) context.namedOut = true;
        mild.set(key, { muscle: traits.muscle, part: muscleLabel(traits), name, same: true }); heirs.add(key); if (group) split.add(group);
        next.set(raw, mildDose(raw)); touched.set(key, { careful: true, mild: true }); continue;
      } else keep(name, state.reason);
      if (state.returning) returning.push({ templateId: t.templateId, entryId: raw.entryId, raw });
      next.set(raw, careful(raw)); touched.set(key, { careful: true });
    }
    for (const raw of list) {
      const row = facts.get(raw); if (!row || section(raw) === 'main') continue;
      const pick = swapped.get(row.actionLibraryId), name = titleOf(row), dropped = [...gone].some(other => facts.get(other)?.actionLibraryId === row.actionLibraryId);
      if (pick) { if (hasKg(raw)) gone.add(raw); else next.set(raw, { ...without(raw, OLD_TEXT), exercise: pick.row.actionLibraryId }); continue; }
      if (dropped) { gone.add(raw); continue; }
      const state = movementState(context, name, { section: section(raw) }); if (state.level < 2 || adapted.has(name)) continue;
      const traits = exerciseTraits(row, section(raw)), found = traits.family ? pickReplacement({ original: row, originalTraits: traits, section: section(raw), candidates: rows.filter(item => !isReadGatedRow(item)).map(item => ({ row: item, traits: exerciseTraits(item, section(raw)) })).filter(item => item.traits.family === traits.family && movementState(context, titleOf(item.row), { section: section(raw) }).level < 2), usedIds, usedKeys, exclusions, timed: isTimed(raw) }) : {};
      if (found.row) { usedIds.add(found.row.actionLibraryId); next.set(raw, { ...without(raw, OLD_TEXT), exercise: found.row.actionLibraryId }); notes.push(`${section(raw) === 'warmup' ? 'Rozgrzewka' : 'Rozciąganie'}: ${name} → ${titleOf(found.row)} (${state.reason}).`); }
      else { gone.add(raw); notes.push(`${section(raw) === 'warmup' ? 'Rozgrzewka' : 'Rozciąganie'}: bez ${name} (${state.reason}).`); }
    }
    const refs = new Map(changes.filter(row => row.templateId === t.templateId).flatMap(row => { const raw = list.find(e => e?.entryId === row.entryId), old = facts.get(raw); return [raw.exercise, old?.actionLibraryId, old?.title, old?.groupTitle].filter(value => value !== undefined).map(value => [String(value).toLowerCase(), row.toId]); }));
    if (Array.isArray(t.circuit?.stations) && refs.size) t.circuit = { ...t.circuit, stations: t.circuit.stations.map(s => isObj(s) ? { ...s, exercise: refs.get(String(s.exercise).toLowerCase()) ?? s.exercise } : refs.get(String(s).toLowerCase()) ?? s) };
    t.exercises = list.filter(raw => !gone.has(raw)).map(raw => { const own = next.get(raw) ?? raw; if (own.superset && split.has(own.superset.group)) { const { superset: _s, ...rest } = own; return rest; } return own; });
    t.oldRefs = new Map(list.filter(isObj).map(raw => [raw.entryId, new Set([raw.entryId, raw.ref, raw.exercise, facts.get(raw)?.actionLibraryId, facts.get(raw)?.title, facts.get(raw)?.groupTitle].filter(value => value !== undefined).map(value => String(value).toLowerCase()))])); t.goneIds = new Set([...gone].map(raw => raw.entryId)); t.lostMain = [...gone].filter(raw => section(raw) === 'main').length; for (const raw of gone) if (section(raw) === 'main') lostNames.add(titleOf(facts.get(raw)));
  }
  if (!changes.length && !kept.size && !notes.length) return context.gentle ? { ...same, report: reportOf(context, changes, kept, notes) } : same;
  // a hinge also trains the hamstrings: its replacement does not, so a leg curl of the plan gets sets or the loss is told
  for (const { raw, name, to } of hinges) {
    const own = Number.isSafeInteger(raw.sets) ? raw.sets : Array.isArray(raw.rows) ? raw.rows.length : 3, curl = templates.filter(isObj).flatMap(t => (t.exercises ?? []).filter(e => isObj(e) && (e.section ?? 'main') === 'main' && Number.isSafeInteger(e.sets)).map(e => ({ t, e, row: rowOf(resolve, e.exercise) }))).find(({ row }) => row && exerciseTraits(row, 'main').family === 'leg_curl' && movementState(context, titleOf(row)).level < 2);
    const add = curl ? Math.min(2, 5 - curl.e.sets, own) : 0;
    if (add > 0) { curl.e.sets += add; heirs.add(curl.t.templateId + '|' + curl.e.entryId); notes.push(`${name} pracował też na tył uda, a ${to} prawie nie: ${titleOf(curl.row)} w sesji ${curl.t.templateId} dostaje +${add} serie.`); }
    else notes.push(`${name} pracował też na tył uda, a ${to} prawie nie: tył uda ma w tygodniu ok. ${own} serie mniej${curl ? '' : '. Dołożyć uginanie nóg (np. Floor Leg Curl)?'}`);
  }
  // block changes follow the entry: no kg of a replaced exercise, never below the reserve of a careful one
  const blocks = Array.isArray(input.blocks) ? input.blocks.map(block => !isObj(block) || !Array.isArray(block.changes) ? block : { ...block, changes: block.changes.flatMap(change => {
    if (!isObj(change)) return [change];
    const targets = templates.filter(t => isObj(t) && t.oldRefs && (change.templateId === undefined || change.templateId === t.templateId)).flatMap(t => [...t.oldRefs].filter(([id, names]) => (change.exercise === undefined || names.has(String(change.exercise).toLowerCase())) && (change.exercise !== undefined || (t.exercises.find(e => e?.entryId === id)?.section ?? 'main') === 'main')).map(([id]) => ({ t, id, state: touched.get(t.templateId + '|' + id), gone: t.goneIds.has(id) })));
    if (!targets.some(row => row.state || row.gone)) return [change];
    return targets.filter(row => !row.gone).flatMap(({ t, id, state }) => {
      let own = { ...change, templateId: t.templateId, exercise: id };
      if (state?.swapped) own = without(own, KG);
      if (state?.mild) own = without(own, ['sets', 'setsFactor', 'reps', 'durationSec', 'rir', 'percent1RM', 'percentReason', 'preset', 'mode', 'technique', 'setIndexes', 'restSec']);
      if (state?.isolation) { own = without(own, ['percent1RM', 'percentReason', 'preset', 'mode', 'technique']); if (Number.isSafeInteger(own.reps) && own.reps < 10) delete own.reps; if (own.restSec > ISOLATION_DOSE.restSec) delete own.restSec; }
      if (state?.careful) { if (own.rir !== undefined) own.rir = Math.max(LIGHTER_MIN_RIR, own.rir); if (Number.isFinite(own.percent1RM)) { own.percent1RM = easyPercent(own.percent1RM); own.percentReason = 'ostrożnie: lżej o ok. 10%'; } if (own.technique && own.technique !== 'none') delete own.technique; if (own.mode !== undefined) delete own.mode; }
      return Object.keys(own).some(key => !['templateId', 'exercise', 'setIndexes', 'percentReason'].includes(key)) ? [own] : [];
    });
  }) }) : input.blocks;
  if (returning.length && Array.isArray(blocks)) {
    const working = blocks.filter(block => isObj(block) && Array.isArray(block.weeks) && block.weeks.length && !block.weeks.every(week => week === deloadWeek)).sort((a, b) => Math.min(...a.weeks) - Math.min(...b.weeks));
    for (const block of working.slice(1)) for (const { templateId, entryId, raw } of returning) if (!block.templateIds?.length || block.templateIds.includes(templateId)) if (!(block.changes ?? []).some(change => change?.exercise === entryId && change.templateId === templateId && change.rir !== undefined)) block.changes = [...(block.changes ?? []), { templateId, exercise: entryId, rir: Number.isSafeInteger(raw.rir) ? raw.rir : 2, ...(Number.isFinite(raw.percent1RM) ? { percent1RM: raw.percent1RM, percentReason: 'powrót do zwykłej dawki po bólu' } : {}) }];
  }
  // 745: a session that lost its main work is filled with what is allowed (other muscles, isolation, core), so the plan never ends here
  const filled = fillFromAllowed({ templates, resolve, rows, context, accessories, exclusions });
  context.liftNames = [...new Set([...lostNames, ...changes.filter(row => row.forbidden).map(row => row.from)])].slice(0, 20);
  // a session without any main exercise left out of the week, as long as another one stays
  const empty = new Set(templates.filter(t => isObj(t) && t.goneIds?.size && t.lostMain > 0 && !t.exercises.some(e => (e?.section ?? 'main') === 'main')).map(t => t.templateId));
  const left = empty.size && empty.size < templates.length ? templates.filter(t => !empty.has(t?.templateId)) : templates;
  if (empty.size) notes.push(`Sesja ${[...empty].join(', ')} zostaje bez ćwiczeń głównych${left.length < templates.length ? ', więc wypada z tygodnia' : ''}: zaproponuj ćwiczenia innej partii na ten dzień.`);
  if (left !== templates && Array.isArray(blocks)) for (const [index, block] of blocks.entries()) if (isObj(block)) blocks[index] = { ...block, ...(Array.isArray(block.templateIds) ? { templateIds: block.templateIds.filter(id => !empty.has(id)) } : {}), ...(Array.isArray(block.changes) ? { changes: block.changes.filter(change => !empty.has(change?.templateId)) } : {}) };
  for (const t of templates) if (isObj(t)) { delete t.oldRefs; delete t.goneIds; delete t.lostMain; }
  const nothingLeft = empty.size > 0 && empty.size === templates.length;
  const names = [...adapted], marked = names.length ? withMovementAnswers(text, { adapted: [...context.read.answers.adapted, ...names] }) ?? text : text;
  return { input: { ...input, templates: left, ...(blocks ? { blocks } : {}) }, text: marked, report: { ...reportOf(context, changes, kept, notes, filled, [...mild.values()]), mildEntries: new Set(mild.keys()), ...(nothingLeft ? { nothingLeft: nothingLeftOf(context) } : {}), heirs, carefulEntries: new Set([...touched].filter(([, state]) => state.careful).map(([key]) => key)) } };
}
function reportOf(context, changes, kept, notes, filled = [], mild = []) {
  const lines = [...new Set(changes.map(row => row.line))], stay = [...kept.values()], pain = context.read.regions.size > 0, prohibited = (changes.some(row => row.forbidden) || notes.some(note => /zakaz/.test(note))) && (context.read.forbidden.some(row => !row.byPain) || context.read.forbiddenRegion?.length > 0 || context.read.answers.avoid.size > 0);
  return { changes, carefulNames: stay.map(row => row.name), out: {
    ...(lines.length ? { replaced: lines.slice(0, 14) } : {}), ...(stay.length ? { careful: 'Lżej, z zapasem co najmniej ' + LIGHTER_MIN_RIR + ' powtórzeń, wolniejsze opuszczanie, tylko bezbolesny zakres, bez drop setów: ' + [...new Set(stay.map(row => row.name + (row.note ? ' (' + row.note + ')' : '')))].slice(0, 14).join(', ') + '.' } : {}), ...(notes.length ? { notes: notes.slice(0, 8) } : {}),
    ...(pain && !context.read.recovered ? { ifItHurts: IF_IT_HURTS, wayBack: WAY_BACK + ' (movementReview.recovered:true)' } : {}),
    ...(context.namedOut || changes.some(row => row.named) ? { keepAnyway: 'Ruch wskazany jako bolesny wraca tylko na wyraźną prośbę, lżej: movementReview {textDigest, avoid:{lighter:[<nazwa ćwiczenia>], userConfirmed:true}}.' } : {}),
    ...(mild.length ? { mildest: mildestOut(context, mild) } : {}),
    ...(filled.length ? { fallback: fallbackOf(context, filled) } : {}),
    ...(context.read.limbs.length ? { advice: 'O obciążanie pozostałych części ciała zapytaj lekarza prowadzącego; ćwicz tylko to, przy czym chora kończyna nie pracuje i nie boli.', wayBack: `Gdy lekarz pozwoli obciążać tę kończynę, powiedz „${LIMB_PL[context.read.limbs[0].limb].back} już zdrowa”: pominięte ćwiczenia wrócą, najpierw lżej. (movementReview.recovered:true)` } : {}),
    ...(prohibited ? { liftBan: 'Zakaz obowiązuje do zmiany: gdy użytkownik mówi „lekarz już pozwolił” albo „chcę mimo to”, wyślij movementReview {textDigest, lifted:[<nazwa ćwiczenia>], userConfirmed:true} i zaproponuj poprawkę w profilu. „Bez bólu” zakazu nie zdejmuje.' } : {}),
    ...(context.gentle ? { advice: (context.conditions.some(row => row.level === 'clearance') ? CLEARANCE_NOTE.pl + '. ' : 'Opis zdrowia wymaga ostrożności. ') + 'Plan jest łagodniejszy; skonsultuj go z lekarzem prowadzącym przed startem.' } : {}),
    say: 'Pokaż to użytkownikowi po ludzku obok planu: co zamieniono i dlaczego oraz co zrobić, gdy zaboli.' } };
}

const PART_OF = { pecs: 'klatka', lats: 'plecy', 'front delts': 'barki', 'side delts': 'barki', 'rear delts': 'barki', quads: 'nogi (przód)', glutes: 'pośladki', hamstrings: 'nogi (tył)', calves: 'łydki', biceps: 'biceps', triceps: 'triceps', forearms: 'przedramiona', abs: 'brzuch', adductors: 'przywodziciele' };
const BIG = new Set(['pecs', 'lats', 'quads', 'glutes', 'hamstrings']);
const FILL = { sets: 3, reps: 12, rir: 2, restSec: 75 };
/** Sessions that lost main exercises get allowed ones: at least 3 (or as many as there were, up to 5). → [{ templateId, titles }] */
function fillFromAllowed({ templates, resolve, rows, context, accessories, exclusions }) {
  const isMain = e => isObj(e) && (e.section ?? 'main') === 'main', out = [], traitsOfRef = ref => { const row = rowOf(resolve, ref); return row ? exerciseTraits(row, 'main') : null; };
  const lost = templates.filter(t => isObj(t) && t.goneIds?.size && t.lostMain > 0 && t.exercises.filter(isMain).length < Math.min(2, t.lostMain + t.exercises.filter(isMain).length));
  if (!lost.length) return out;
  const pool = rows.filter(row => row.kind !== undefined && !isReadGatedRow(row) && ['strength', 'bodyweight', 'recovery'].includes(String(row.kind).toLowerCase())).map(row => ({ row, c: exerciseTraits(row, 'main'), level: movementState(context, titleOf(row)).level }))
    .filter(({ row, c, level }) => c.family && PART_OF[c.muscle] && level < 2 && !c.plyo && !c.combo && !c.awkward && !c.behindNeck && Array.isArray(c.accessories) && !/stretch|warm-?up|dynamic|mobili|jacks/i.test(titleOf(row)) && !exclusions.some(rule => rule.blocks(c, c))).map(item => ({ ...item, owned: item.c.accessories.every(id => accessories.has(id)) }));
  const usedKeys = new Set(templates.flatMap(t => (t?.exercises ?? []).filter(isMain).map(e => traitsOfRef(e.exercise)?.key).filter(Boolean))), week = new Map();
  for (const t of templates) for (const e of (t?.exercises ?? []).filter(isMain)) { const muscle = traitsOfRef(e.exercise)?.muscle; if (muscle) week.set(muscle, (week.get(muscle) ?? 0) + 1); }
  for (const t of lost) {
    const wanted = Math.max(3, Math.min(5, t.lostMain + t.exercises.filter(isMain).length)), here = new Map(), titles = []; let id = Math.max(0, ...t.exercises.map(e => Number(e?.entryId) || 0), ...[...t.oldRefs.keys()]) + 1, at = t.exercises.findIndex(e => e?.section === 'stretching'); if (at < 0) at = t.exercises.length;
    for (const e of t.exercises.filter(isMain)) { const muscle = traitsOfRef(e.exercise)?.muscle; here.set(muscle, (here.get(muscle) ?? 0) + 1); }
    while (t.exercises.filter(isMain).length < wanted) {
      const score = ({ row, c, level, owned }) => (owned ? 0 : -28) + (c.loaded ? 30 : 0) + (BIG.has(c.muscle) ? 25 : ['abs', 'forearms'].includes(c.muscle) ? 5 : 12) - (here.get(c.muscle) ?? 0) * 60 - (week.get(c.muscle) ?? 0) * 12 - level * 20 - (sideOf(c) === true ? 15 : 0) - (c.standing && context.read.limbs.length ? 5 : 0) - (row.kind === 'recovery' ? 8 : 0) + (c.supported ? 4 : 0);
      const best = pool.filter(item => !usedKeys.has(item.c.key) && (here.get(item.c.muscle) ?? 0) < 2).sort((a, b) => score(b) - score(a) || a.row.id - b.row.id || a.row.actionLibraryId - b.row.actionLibraryId)[0]; if (!best) break;
      const timed = catalogUnit(best.row) === 'sec', { reps: _r, rir: _i, ...rest } = FILL;
      let entry = { exercise: best.row.actionLibraryId, entryId: id++, ...(timed ? { ...rest, durationSec: 30 } : FILL), }; if (best.level) entry = careful(entry);
      t.exercises.splice(at++, 0, entry); usedKeys.add(best.c.key); here.set(best.c.muscle, (here.get(best.c.muscle) ?? 0) + 1); week.set(best.c.muscle, (week.get(best.c.muscle) ?? 0) + 1); titles.push(titleOf(best.row) + (best.owned ? '' : ' (sprawdź, czy masz potrzebne akcesorium)'));
    }
    if (titles.length) out.push({ templateId: t.templateId, titles });
  }
  return out;
}
/** One sentence and the ways on; the plan itself is ready. */
function fallbackOf(context, filled) {
  const textDigest = textDigestOf(context.read.text), limb = context.read.limbs[0]?.limb, own = context.read.forbidden.filter(row => !row.byPain), call = args => ({ tool: 'gm_coach_build_cycle', arguments: args });
  return { text: 'Zapisane ograniczenia wykluczają prawie wszystkie główne ćwiczenia tego planu, więc ułożyłem go z tego, co wolno: ' + filled.map(row => row.templateId + ': ' + row.titles.join(', ')).join('; ') + '.',
    question: { text: 'Jak dalej?', options: [{ value: 'keep', label: 'Zostaw ten plan' }, { value: 'goal', label: 'Zmień cel na wytrzymałość i utrzymanie formy', call: call({ goal: 'Wytrzymałość siłowa' }) },
      ...(limb ? [{ value: 'recovered', label: context.read.limbs.length > 1 ? 'Ręce i nogi są już sprawne, lekarz pozwolił je obciążać' : LIMB_PL[limb].ok, call: call({ movementReview: { textDigest, recovered: true, userConfirmed: true } }) }] : own.length ? [{ value: 'lifted', label: 'Zakaz już nie obowiązuje albo chcę ćwiczyć mimo niego', call: call({ movementReview: { textDigest, lifted: context.liftNames ?? [], userConfirmed: true } }) }] : [])] } };
}
/** Not one allowed exercise in the catalog: a question with ways on, never a plan error. */
function nothingLeftOf(context) {
  const { question } = fallbackOf(context, []);
  return { status: 'needs_answer', missing: ['movementReview'], question: { field: 'movementReview', text: 'Zapisane ograniczenia (' + quote(context.read.text) + ') nie zostawiają żadnego ćwiczenia, które mogę bezpiecznie ułożyć. Co jest aktualne?', options: [
    ...question.options.filter(row => ['recovered', 'lifted'].includes(row.value)), { value: 'narrow', label: 'Opiszę dokładniej, czego nie wolno, a co mogę robić' }, { value: 'pause', label: 'Robię przerwę od treningu, plan ułożymy po zgodzie lekarza' }] },
    nextAction: 'Zadaj to jedno pytanie klikanymi opcjami. „narrow”: zapisz nowy opis w intakeAnswers.injuryLimitations. Nie odpowiadaj za użytkownika.' };
}
/** One sentence about the gentlest version and the way to leave the muscle out. */
function mildestOut(context, mild) {
  const textDigest = textDigestOf(context.read.text), parts = [...new Map(mild.map(row => [row.muscle, row])).values()];
  return { text: parts.map(row => row.same ? `${row.name} zostaje w najłagodniejszej wersji (partia ${row.part}), bo spokojniejszego ruchu na nią nie ma` : `${row.name}: najłagodniejszy wariant na partię ${row.part}`).join('; ') + '. Jeśli zaboli, przerwij i wybierz pominięcie. Mniej serii na start; reszta wróci, gdy powiesz, że już nie boli.',
    question: { text: 'Zostawić te ćwiczenia?', options: [{ value: 'keep', label: 'Tak, spróbuję najłagodniejszego wariantu' }, ...parts.map(row => ({ value: 'skip_' + row.muscle.replace(/\s+/g, '_'), label: 'Pomiń tę partię: ' + row.part, call: { tool: 'gm_coach_build_cycle', arguments: { movementReview: { textDigest, userConfirmed: true, skipMuscles: [...context.read.answers.skip, row.muscle] } } } }))] } };
}
