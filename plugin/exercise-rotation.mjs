// 740: choice of exercise replacements between working blocks (live 1.0.739 on the real catalog: Belt Squat → Jump Lunge,
// oblique crunch and plank → the same leg raise twice, low-to-high press/fly → high-to-low, warm-up → Abdominal Crunch,
// and "X → X": several actionLibraryIds of one catalog group are only different coach videos of the SAME exercise).
// A replacement keeps: movement family, region of the muscle, muscle group, external load vs bodyweight, no plyometrics,
// one-/two-sided work, category, unit, equipment of the plan and the user's exclusions. It may change: grip/attachment,
// bench angle inside the region, body position, stance. Nothing suitable → the exercise stays (reported with the reason).

const fold = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/kneeing/g, 'kneeling').replace(/([a-z])-\s+([a-z])/g, '$1-$2').replace(/main fram\b/g, 'main frame').replace(/\s+/g, ' ').trim();
/** Title without the parts that do not make a different exercise (bodyweight prefix, machine position, punctuation). */
export const titleKey = value => fold(value).replace(/\(?(main frame|floor)\)?/g, m => /main/.test(m) ? ' mainframe ' : ' floor ').replace(/\bbodyweight\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

const PLYO = /\b(jump(s|ing)?|hops?|jacks?|clap|explosive|burpees?|skaters?|sprint(er)?s?|speed|running|pogo|throws?|slams?|snatch|cleans?|jerk|thrusters?|push press|high pull|swings?(?= squat)|plyo\w*|box jump|high kick)\b/;
const COMBO = /\bwith (?!(rope|wrist|handles?|hip drop|alternating|heel|arm swings)\b)|\+|\bto (?!(high|low|chest|knee|elbow)\b)|squatting|\bvita\b|row-tation/;
const has = (t, re) => re.test(t);

/** Movement family + region; null = unknown (never rotated). The muscle group of the catalog settles ambiguous names. */
function familyOf(t, muscle, category) {
  const m = fold(muscle), row = (family, region = null, extra = {}) => ({ family, region, ...extra });
  const abs = m === 'abs' || m === 'core';
  if (abs || has(t, /\bplank\b|crunch|\babs?\b|pallof|wood ?chop|russian twist|sit-?ups?\b|v-?ups?\b|dead bug|side hover/)) {
    if (has(t, /pallof|side-plank cable press/)) return row('anti_rotation', 'oblique');
    if (has(t, /side (plank|hover)/)) return row(has(t, /crunch|rotation|row|abduction|drop/) ? 'side_plank_dynamic' : 'side_plank', 'oblique');
    if (has(t, /wood ?chop|push twist|high-to-low cable pull|low-to-high cable pull/)) return row('oblique_rotation', 'oblique');
    if (has(t, /oblique|cross crunch|cross-body crunch|russian twist|heel touch|side crunch|side bend|side leg drops|hip twist/)) return row('oblique_flexion', 'oblique');
    if (has(t, /mountain climber|crawl/)) return row('climber', 'straight');
    if (has(t, /plank|bear pose|single-arm hover|hip drop|tabletop shoulder tap/)) return row(has(t, /with|alternating|tap|tuck|bird dog|single-arm|drop/) ? 'plank_dynamic' : 'plank', 'straight');
    if (has(t, /reverse crunch|leg raise|knee raise|knee to chest|flutter|scissor|toe tap|leg circles|figure eight|leg lowering/)) return row('leg_raise', 'lower_abs');
    if (has(t, /v-?ups?\b|v-?sit|sit-?ups?\b/)) return row('sit_up', 'straight');
    if (has(t, /crunch/)) return row('crunch', 'straight');
    return null;
  }
  if (has(t, /reverse fly|rear delts? fly/)) return row('rear_fly', 'rear_delt');
  if (has(t, /face pull/)) return row('face_pull', has(t, /middle delts/) || m === 'side delts' ? 'side_delt' : 'rear_delt');
  if (has(t, /upright row/)) return row('upright_row', 'side_delt');
  if (has(t, /lateral raise|side raise/)) return row('lateral_raise', 'side_delt');
  if (has(t, /front raise/)) return row('front_raise', 'front_delt');
  if (has(t, /shoulder press|overhead press|military press|\bz press|arnold|bradford/)) return row('shoulder_press', 'front_delt');
  if (has(t, /shrug/)) return row('shrug', 'traps');
  const chestRegion = has(t, /incline|low[- ]to[- ]high/) ? 'upper_chest' : has(t, /high[- ]to[- ]low|decline|\bdips?\b/) ? 'lower_chest' : 'mid_chest';
  if (has(t, /push-?ups?\b/)) return row('push_up', has(t, /decline/) ? 'upper_chest' : 'mid_chest', { narrow: has(t, /diamond|tricep|narrow|close/) });
  if (has(t, /\bfly\b|flye|crossover|pec deck/)) return row('chest_fly', chestRegion);
  if (has(t, /bench press|chest press|floor press/)) return has(t, /narrow|close-grip|triceps bench/) || m === 'triceps' ? row('narrow_press', chestRegion) : row('chest_press', chestRegion);
  if (has(t, /pull-?over|straight[- ]arm.*(pull ?down|push ?down)/)) return row('straight_arm_pull', 'lats');
  if (has(t, /pull-?down|pull-?up|chin-?up/)) return row('vertical_pull', 'lats');
  if (has(t, /\brows?\b|rowing/)) return has(t, /archer|bird dog/) ? null : m === 'rear delts' ? row('rear_row', 'rear_delt') : row(has(t, /high row/) ? 'high_row' : 'horizontal_pull', 'back');
  if (has(t, /calf raise/)) return row('calf_raise', has(t, /seated|bent knee/) ? 'soleus' : 'gastrocnemius');
  if (has(t, /leg curl|hamstring curl|single-leg curl/) || (m === 'hamstrings' && has(t, /curl/))) return row('leg_curl', 'hamstrings');
  if (has(t, /leg extension|single-leg extension|knee extension/) && !has(t, /bridge/)) return row('leg_extension', 'quads');
  if (has(t, /romanian|stiff-?leg|good morning|\brdl\b/)) return row('hinge', 'posterior_chain');
  if (has(t, /deadlift/)) return row('deadlift', 'posterior_chain');
  if (has(t, /pull ?through/)) return row('pull_through', 'glutes');
  if (has(t, /hip thrust|glute bridge|hip bridge/)) return row('hip_thrust', 'glutes');
  if (has(t, /abduction|clamshell|side step/)) return row('hip_abduction', 'glutes');
  if (has(t, /adduction/)) return row('hip_adduction', 'adductors');
  if (has(t, /kickback|donkey kick|hip extension/) && m !== 'triceps') return has(t, /tricep/) ? row('triceps_kickback', 'triceps') : row('hip_extension', 'glutes');
  if (has(t, /lunge|split squat|step-?up|bulgarian/)) return row('lunge', 'quads');
  if (has(t, /squat|leg press/) && !has(t, /squatting (?:\w+ ){0,3}curl/)) return row(has(t, /overhead|quarter|half-range|static|hold|pulse|prisoner/) ? 'squat_special' : 'squat', 'quads');
  if (has(t, /wrist/) && !has(t, /with wrist|wrist rotation/) && has(t, /curl/)) return row(has(t, /reverse/) ? 'wrist_extension' : 'wrist_curl', 'forearms');
  if (has(t, /curl/)) return row('elbow_flexion', m === 'forearms' || has(t, /overhand|reverse curl/) ? 'forearms' : 'biceps', { grip: has(t, /hammer|neutral|pinwheel/) ? 'neutral' : has(t, /overhand|reverse/) ? 'pronated' : 'supinated' });
  if (m === 'triceps' || has(t, /tricep|push ?down|skull|french press/)) {
    if (has(t, /overhead/)) return row('triceps_overhead', 'triceps');
    if (has(t, /push ?down/)) return row('triceps_pushdown', 'triceps');
    if (has(t, /kickback|bent-?over.*extension/)) return row('triceps_kickback', 'triceps');
    if (has(t, /dips?/)) return row('triceps_dip', 'triceps');
    if (has(t, /supine|table top|lying|triceps push\b/)) return row('triceps_lying', 'triceps');
    if (has(t, /extension/)) return row('triceps_extension', 'triceps');
  }
  return category === 'cardio' ? null : null;
}
/** Warm-up: the joint/region prepared, not the "main muscle" label (a thoracic rotation is filed under Pecs or Abs). */
/** Stretching: the muscle really stretched when the title says it ("Hip Flexor Stretch" is filed under Glutes, a side lunge under Hamstrings, a lying spinal twist under Lats). */
function stretchTarget(t, muscle) {
  if (has(t, /hip flexor|quad/)) return 'quads';
  if (has(t, /side lunge|adductor|inner thigh|butterfly|frog/)) return 'adductors';
  if (has(t, /spinal|spine/)) return 'spine';
  return fold(muscle) || null;
}
/** Warm-up sub-goal inside a joint: used only for ordering candidates. */
const warmupGoal = t => has(t, /flexor|greatest|deep lunge/) ? 'hip_flexor' : has(t, /bridge|thrust|hydrant|clamshell|abduction/) ? 'activation' : has(t, /circle|rotation|swings?|swirl|90\/90/) ? 'circles' : has(t, /bend|fold|inchworm/) ? 'fold' : null;
function warmupZone(t, muscle) {
  if (has(t, /thoracic|open book|thread the needle|windmill|rainbow|cat-?cow/)) return 'thoracic';
  if (has(t, /spine|tiger|child's pose/)) return 'spine';
  if (has(t, /shoulder|rotator|external rotation|arm (circles|swirl|swings?)|straight[- ]arm|single-arm circles|shrugs?|overhead press/)) return 'shoulder';
  if (has(t, /hamstring|forward (bend|fold)|high kick|inchworm|leg lowering|romanian/)) return 'hamstring';
  if (has(t, /\bhips?\b|leg swings?|fire hydrant|90\/90|greatest stretch|knee to chest|knee hug|clamshell|adduction|deep lunge/)) return 'hip';
  if (has(t, /squat|knee-bent|lunge/)) return 'knee';
  if (has(t, /ankle|calf/)) return 'ankle';
  if (has(t, /wrist|forearm/)) return 'wrist';
  if (has(t, /dead bug|bird dog|knee hip twist/)) return 'trunk';
  return muscle ? 'm:' + fold(muscle) : null;
}
const POSITION = [['half_kneeling', /half[- ]?kneel/], ['side_lying', /side-?lying/], ['kneeling', /kneel/], ['prone', /prone/], ['lying', /supine|lying|laying|table top/], ['seated', /seated|\bbench press\b/], ['bent_over', /bent-?over/], ['standing', /standing/]];
const positionOf = t => (has(t, /\bbench press\b/) ? 'lying' : POSITION.find(([, re]) => re.test(t))?.[0] ?? (has(t, /incline/) ? 'lying' : null));
const implementOf = t => has(t, /tricep rope|\brope\b/) ? 'rope' : has(t, /barbell|\bbar\b/) ? 'barbell' : has(t, /dual[- ]handle|double-handle|handles?\b|alternating/) ? 'handles' : has(t, /single-(arm|handle)/) ? 'handles' : has(t, /belt/) ? 'belt' : null;
const ONE_SIDE = /single[- ]?(arm|leg|handle)|unilateral|one[- ]?(arm|leg)|side plank|side hover|copenhagen/;
const BENCHES = new Set([1, 9]);

/** Comparable traits of a catalog row {title, groupTitle, kind, category, muscleGroup, requiredAccessoryIds, cableSetup, unilateral, dataStatType}. */
export function exerciseTraits(row, section = 'main') {
  const title = String(row?.groupTitle ?? row?.title ?? ''), t = fold(title), named = fold(title).replace(/\btriceps? (rope|bar)\b(?=.*(curl|crunch|row|pulldown|raise|squat|deadlift|pull|twist|wood|shrug|face))/g, '$1');
  const category = fold(row?.category), kind = fold(row?.kind);
  const accessories = Array.isArray(row?.requiredAccessoryIds) ? row.requiredAccessoryIds : null;
  const device = row?.cableSetup?.isUseDevice;
  const loaded = device === 1 || (accessories ?? []).some(id => !BENCHES.has(id)) ? true : device === 0 || ['bodyweight', 'recovery', 'mat'].includes(kind) ? false : null;
  const base = section === 'main' ? familyOf(named, row?.muscleGroup, kind)
    : section === 'stretching' ? (has(t, /stretch|fold|pose|opener|lunge|flexor/) ? { family: 'stretch', region: stretchTarget(t, row?.muscleGroup) } : null)
      : (() => { const zone = warmupZone(t, row?.muscleGroup); return zone ? { family: 'warmup', region: zone } : null; })();
  return { title, key: section === 'stretching' ? titleKey(title).replace(/\bstretch\b/g, '').replace(/\s+/g, ' ').trim() || titleKey(title) : titleKey(title), ...(base ?? { family: null, region: null }), muscle: (section === 'stretching' ? stretchTarget(t, row?.muscleGroup) : fold(row?.muscleGroup)) || null, goal: section === 'warmup' ? warmupGoal(t) : null, behindNeck: has(t, /bradford|behind the neck/), supported: (accessories ?? []).some(id => BENCHES.has(id)), category: category || null, kind: kind || null, loaded,
    unilateral: typeof row?.unilateral === 'boolean' ? row.unilateral : null, oneSideName: ONE_SIDE.test(t), position: positionOf(t), incline: has(t, /incline/), standing: has(t, /standing/), implement: implementOf(t),
    plyo: PLYO.test(t), combo: COMBO.test(named), alternating: has(t, /alternating/), accessories, height: Number.isFinite(row?.cableSetup?.outPositionShow) ? row.cableSetup.outPositionShow : null,
    reverseGrip: has(t, /reverse[- ]?(narrow )?grip|underhand/), awkward: has(t, /zercher|goblet|duck|z press|twist fly|zottman|good morning|overhead (biceps )?curl|squatting/) || (has(t, /reverse[- ]grip|underhand/) && ['lateral_raise', 'shoulder_press', 'chest_press'].includes(base?.family)) || (has(t, /narrow|close/) && base?.family !== 'squat'), statType: Number.isSafeInteger(row?.dataStatType) ? row.dataStatType : null };
}

// ---------- user exclusions (stored profile text, any inflection) ----------
const sentences = text => String(text ?? '').toLowerCase().split(/[.;\n]+/);
// Any body part × any body position, read from the text of whoever uses the plugin; nothing here is a default for everyone.
const EXCLUSION_GROUPS = {
  chest: { words: /klat|chest|pec/, match: c => /chest/.test(c.region ?? '') },
  lateral: { words: /unosze|lateral|barki? boczn|boczn\w* bark/, match: c => c.family === 'lateral_raise' },
  rear_delt: { words: /rear delt|tyln\w* bark|bark\w* tyln/, match: c => c.region === 'rear_delt' },
  overhead: { words: /nad głow|overhead|shoulder press/, match: c => c.family === 'shoulder_press' },
  back: { words: /plec|wiosł|\brows?\b|\bback\b/, match: c => ['back', 'lats'].includes(c.region) },
  biceps: { words: /biceps/, match: c => c.region === 'biceps' },
  triceps: { words: /triceps/, match: c => c.region === 'triceps' },
};
const EXCLUSION_POSITIONS = {
  standing: { words: /stoj|standing/, match: c => Boolean(c.standing) },
  seated: { words: /siedz|seated|sitting/, match: c => c.position === 'seated' },
  kneeling: { words: /klęcz|klecz|klęk|kneel/, match: c => ['kneeling', 'half_kneeling'].includes(c.position) },
  lying: { words: /leż|lez[aą]c|lying|supine/, match: c => c.position === 'lying' && !c.incline },
  incline: { words: /sko[sś]|incline|k[aą]t\w* [łl]awki|ławk/, match: c => Boolean(c.incline) },
};
const NEGATION = /(^|[^a-ząćęłńóśźż])(bez|nie|nigdy|żadn\w*|zadn\w*|no|not|never|without|avoid|unika\w*|wyklucz\w*|exclud\w*|zakaz\w*)(?![a-ząćęłńóśźż])/;
/** "no X" excludes X; "only X, Y" excludes every other known position; a mention without either excludes nothing. */
function excludedPositions(lines) {
  const found = new Map();
  for (const line of lines) for (const [group, { words }] of Object.entries(EXCLUSION_GROUPS)) {
    if (!words.test(line)) continue;
    const [before, ...after] = line.split(/tylko|wyłącznie|\bonly\b/), names = Object.keys(EXCLUSION_POSITIONS);
    const banned = new Set(line.split(/[,()]|tylko|wyłącznie|\bonly\b/).filter(part => NEGATION.test(part)).flatMap(part => names.filter(name => EXCLUSION_POSITIONS[name].words.test(part))));
    const allowed = names.filter(name => !banned.has(name) && EXCLUSION_POSITIONS[name].words.test(after.join(' ')));
    if (after.length && allowed.length && !NEGATION.test(before.slice(-6))) for (const name of names) if (!allowed.includes(name)) banned.add(name);
    for (const name of banned) found.set(group + '|' + name, [group, name]);
  }
  return [...found.values()];
}
/** Rules read from the user's own restriction/preference text; every rule only REMOVES candidates. */
export function rotationExclusions(...sources) {
  const texts = sources.flatMap(source => source && typeof source === 'object' ? [source.exerciseRestrictions, source.exercisePreferences] : [source]).flat().filter(value => typeof value === 'string' && value.trim());
  const all = texts.flatMap(sentences), rules = [];
  const any = (...res) => all.some(s => res.every(re => re.test(s)));
  for (const [group, position] of excludedPositions(all)) rules.push({ id: group + '_not_' + position, label: 'pozycja wykluczona w profilu', blocks: c => EXCLUSION_GROUPS[group].match(c) && EXCLUSION_POSITIONS[position].match(c) });
  if (any(/bark|unosze|lateral/, /pionow|upright/)) rules.push({ id: 'lateral_upright', label: 'unoszenia z pionowym tułowiem', blocks: c => c.family === 'lateral_raise' && (c.incline || ['lying', 'prone', 'side_lying', 'bent_over'].includes(c.position) || /leaning/i.test(c.title)) });
  if (any(/wykrok|split squat|lunge/, /bez|nie |max|najwy|limit|unika|no /)) rules.push({ id: 'lunge_limit', label: 'limit wykroków', blocks: (c, o) => c.family === 'lunge' && o.family !== 'lunge' });
  const restricted = titleKey((texts.join(' ; ')));
  rules.push({ id: 'named', label: 'nazwane w ograniczeniach', blocks: c => c.key.length > 8 && restricted.includes(c.key) });
  return rules;
}

// ---------- compatibility and score ----------
const FAMILY_MUSCLES = { shoulder_press: ['front delts', 'side delts', 'shoulders', 'shoulders_front'], hinge: ['glutes', 'hamstrings', 'glutes_hamstrings'] };
/** null = the candidate is a safe replacement; otherwise the first broken rule (diagnostics). */
export function rotationMismatch(o, c, { exclusions = [], allowedAccessories = null, timed = null } = {}) {
  if (!o.family) return 'unknown_family';
  if (c.key === o.key) return 'same_exercise';
  if (c.family !== o.family) return 'family';
  if (c.region !== o.region) return 'region';
  if (o.family !== 'warmup' && o.muscle && c.muscle && o.muscle !== c.muscle && !(FAMILY_MUSCLES[o.family]?.includes(o.muscle) && FAMILY_MUSCLES[o.family].includes(c.muscle))) return 'muscle';
  if (o.category !== c.category || o.kind !== c.kind) return 'category';
  if (o.loaded !== null && c.loaded !== null && o.loaded !== c.loaded) return 'load_kind';
  if (c.plyo && !o.plyo) return 'plyometric';
  if (c.combo && !o.combo) return 'combined_movement';
  if (c.behindNeck && !o.behindNeck) return 'behind_neck';
  if ((c.statType === 6) !== (o.statType === 6)) return 'unit';
  // 744: catalog type 1 runs on repetitions, 4/5 on seconds; the dose of the plan keeps its unit
  if ((timed === true && c.statType === 1) || (timed === false && [4, 5].includes(c.statType))) return 'unit';
  const sideOf = x => x.unilateral ?? (x.oneSideName ? true : null);
  if (sideOf(o) !== sideOf(c) && !(sideOf(o) === null && sideOf(c) === false) && !(sideOf(o) === false && sideOf(c) === null)) return 'laterality';
  if (!Array.isArray(c.accessories) || (allowedAccessories && !c.accessories.every(id => allowedAccessories.has(id)))) return 'equipment';
  // never introduced by the server, whatever the profile says: standing cable chest work, tilted lateral raises
  if (/chest/.test(c.region ?? '') && c.standing && !o.standing) return 'standing_chest';
  if (c.family === 'lateral_raise' && ((c.incline && !o.incline) || (['lying', 'prone', 'side_lying', 'bent_over'].includes(c.position) && c.position !== o.position))) return 'lateral_raise_tilt';
  const rule = exclusions.find(item => item.blocks(c, o));
  return rule ? 'user:' + rule.id : null;
}
function rotationScore(o, c, { known = false, knownWeight = 15 } = {}) {
  let score = 0;
  if (c.position === o.position) score += 40;
  if (c.incline === o.incline) score += 10;
  if (c.implement === o.implement) score += 15;
  if ((c.accessories ?? []).every(id => (o.accessories ?? []).includes(id))) score += 15;
  if (o.grip && c.grip === o.grip) score += 30;
  if (o.goal && c.goal === o.goal) score += 25;
  if (o.supported && !c.supported && ['chest_press', 'narrow_press', 'shoulder_press'].includes(o.family)) score -= 40; // a heavy press keeps its bench
  if (c.implement === 'barbell' && ['squat', 'hinge', 'deadlift', 'hip_thrust'].includes(o.family)) score += 10; // the heaviest implement for a main lift
  if (c.reverseGrip === o.reverseGrip) score += 8;
  if (o.narrow === c.narrow) score += 5;
  if (c.alternating === o.alternating) score += 5;
  if (o.muscle && c.muscle === o.muscle) score += 5;
  if (Number.isFinite(o.height) && Number.isFinite(c.height) && Math.abs(o.height - c.height) <= 4) score += 5;
  if (c.awkward && !o.awkward) score -= 60;
  if (c.position === 'bent_over' && o.position !== 'bent_over') score -= 25; // unsupported trunk: extra lower-back load
  if (known) score += knownWeight;
  return score;
}
const REGION_PL = { upper_chest: 'górna klatka', mid_chest: 'środek klatki', lower_chest: 'dolna klatka', lats: 'najszerszy', back: 'plecy', rear_delt: 'tylny bark', side_delt: 'boczny bark', front_delt: 'przedni bark', traps: 'czworoboczny', quads: 'czworogłowe', posterior_chain: 'pośladki i dwugłowe', hamstrings: 'dwugłowe uda', glutes: 'pośladki', adductors: 'przywodziciele', gastrocnemius: 'łydka (noga prosta)', soleus: 'łydka (noga ugięta)', biceps: 'biceps', forearms: 'przedramię', triceps: 'triceps', oblique: 'skośne', straight: 'prosty brzucha', lower_abs: 'dolny brzuch', thoracic: 'odcinek piersiowy', shoulder: 'barki', hip: 'biodra', hamstring: 'tył uda', knee: 'kolana/uda', ankle: 'skokowe', wrist: 'nadgarstki', trunk: 'tułów' };
const FAMILY_PL = { chest_press: 'wyciskanie', narrow_press: 'wyciskanie wąsko', chest_fly: 'rozpiętki', push_up: 'pompki', vertical_pull: 'ściąganie pionowe', horizontal_pull: 'wiosłowanie', high_row: 'wiosłowanie wysokie', rear_row: 'wiosłowanie szerokie', straight_arm_pull: 'ściąganie na prostych rękach', shoulder_press: 'wyciskanie nad głowę', lateral_raise: 'unoszenie bokiem', front_raise: 'unoszenie przodem', upright_row: 'podciąganie wzdłuż tułowia', rear_fly: 'odwrotne rozpiętki', face_pull: 'face pull', shrug: 'szrugsy', squat: 'przysiad', squat_special: 'przysiad', lunge: 'wykrok', hinge: 'martwy ciąg rumuński/zgięcie w biodrach', deadlift: 'martwy ciąg', hip_thrust: 'wypychanie bioder', pull_through: 'pull-through', leg_curl: 'uginanie nóg', leg_extension: 'prostowanie nóg', calf_raise: 'wspięcia', elbow_flexion: 'uginanie ramion', wrist_curl: 'uginanie nadgarstków', wrist_extension: 'prostowanie nadgarstków', triceps_pushdown: 'prostowanie ramion w dół', triceps_overhead: 'prostowanie nad głową', triceps_kickback: 'kickback', triceps_lying: 'prostowanie leżąc', triceps_extension: 'prostowanie ramion', triceps_dip: 'dipy', crunch: 'spięcia', sit_up: 'brzuszki', leg_raise: 'unoszenie nóg', plank: 'deska', plank_dynamic: 'deska dynamiczna', climber: 'podpór dynamiczny', side_plank: 'deska bokiem', side_plank_dynamic: 'deska bokiem dynamiczna', oblique_flexion: 'skośne spięcia', oblique_rotation: 'rotacja tułowia', anti_rotation: 'antyrotacja', hip_abduction: 'odwodzenie', hip_adduction: 'przywodzenie', hip_extension: 'wyprost biodra', warmup: 'mobilizacja', stretch: 'rozciąganie' };
const POSITION_PL = { half_kneeling: 'półklęk', side_lying: 'na boku', kneeling: 'klęk', prone: 'przodem', lying: 'leżąc', seated: 'siedząc', bent_over: 'w opadzie', standing: 'stojąc' };
const IMPLEMENT_PL = { rope: 'lina', barbell: 'sztanga', handles: 'uchwyty', belt: 'pas' };
const MUSCLE_PL = { pecs: 'klatka', 'rear delts': 'tylny bark', 'side delts': 'boczny bark', 'front delts': 'przedni bark', calves: 'łydki', abs: 'brzuch', spine: 'kręgosłup' };
/** no grip/position change recognized: the words of the new name that the old one does not have */
const variantWords = (o, c) => { const old = new Set(o.key.split(' ')), fresh = c.title.replace(/[()（）]/g, ' ').split(/\s+/).filter(word => word && !old.has(titleKey(word))).slice(0, 4).join(' '); return 'wariant ruchu' + (fresh ? ' (' + fresh + ')' : ''); };
/** One short reason for the user: what stays the same and what changes. */
export function rotationWhy(o, c) {
  const region = REGION_PL[o.region] ?? MUSCLE_PL[o.region] ?? null;
  const change = [c.implement !== o.implement && c.implement ? IMPLEMENT_PL[c.implement] : null, c.position !== o.position && c.position ? POSITION_PL[c.position] : null, c.grip && c.grip !== o.grip ? 'chwyt ' + ({ neutral: 'neutralny', supinated: 'podchwyt', pronated: 'nachwyt' })[c.grip] : null, c.reverseGrip !== o.reverseGrip ? (c.reverseGrip ? 'podchwyt' : 'nachwyt') : null, c.incline !== o.incline ? (c.incline ? 'na skosie' : 'bez skosu') : null].filter(Boolean);
  return [FAMILY_PL[o.family] ?? o.family, region, (o.unilateral ?? o.oneSideName) ? 'na stronę' : null].filter(Boolean).join(', ') + '; zmiana: ' + (change.join(', ') || variantWords(o, c));
}

/**
 * Best replacement of one position for one block.
 * used: titleKeys/ids already in the session (zero repeats); week: keys used by other sessions of the block (soft);
 * history: what this position did in earlier blocks, last item = the previous block. → { row, traits, why, returned } | { reason }.
 */
const RETURN_BELOW = 30; // a third exercise clearly further from the original than the original itself: go back instead
/** Traits o → c without any change of cable height, attachment or bench inside a superset or a circuit. */
export const sameBlockSetup = (o, c) => o.loaded === false && o.accessories?.length === 0 ? c.loaded === false && c.accessories?.length === 0
  : c.height !== null && c.height === o.height && JSON.stringify([...(c.accessories ?? [])].sort()) === JSON.stringify([...(o.accessories ?? [])].sort()) && c.incline === o.incline;
export function pickReplacement({ original, originalTraits, section = 'main', candidates, usedKeys = new Set(), usedIds = new Set(), weekKeys = new Set(), history = [], exclusions = [], allowedAccessories = null, knownOneRm = () => false, hasRamp = false, sameSetup = false, preferredIds = null, knownWeight = 15, unreliable = () => false, timed = null }) {
  const o = originalTraits;
  if (!o.family) return { reason: 'nieznany wzorzec ruchu: bez pewnego zamiennika' };
  const previousKey = history.length ? history.at(-1) : o.key, seen = new Set(history);
  const pool = [], reasons = {};
  for (const { row, traits: c } of candidates) {
    if (row.actionLibraryId === original.actionLibraryId || row.id === original.id) continue;
    let bad = rotationMismatch(o, c, { exclusions, allowedAccessories, timed });
    if (!bad && (usedKeys.has(c.key) || usedIds.has(row.actionLibraryId))) bad = 'in_session';
    // 745: a station without load has no height; it may be replaced only by another one without load and equipment
    if (!bad && sameSetup && !sameBlockSetup(o, c)) bad = 'superset_setup';
    // 742: the account computes far too few kg for it (default 1RM): never picked, whatever %1RM the plan asks for
    if (!bad && section === 'main' && unreliable(row, c)) bad = 'low_load';
    const known = section === 'main' && c.loaded !== false && knownOneRm(row);
        if (bad) { if (!['family', 'same_exercise', 'category', 'unknown_family'].includes(bad)) reasons[bad] = (reasons[bad] ?? 0) + 1; continue; }
    if (c.key === previousKey) continue;
    pool.push({ row, traits: c, known, score: rotationScore(o, c, { known, knownWeight: Math.max(knownWeight, hasRamp ? 25 : 15) }) - (hasRamp && !known && c.implement !== o.implement ? 25 : 0) - (weekKeys.has(c.key) ? 30 : 0) - (seen.has(c.key) ? 60 : 0) });
  }
  // one catalog group = one exercise (its variants are coach videos): keep the variant the plan already used, else the first
  const byKey = new Map();
  for (const item of pool) { const now = byKey.get(item.traits.key); if (!now || (preferredIds?.has?.(item.row.actionLibraryId) && !preferredIds.has(now.row.actionLibraryId))) byKey.set(item.traits.key, item); }
  const best = [...byKey.values()].sort((a, b) => b.score - a.score || a.row.id - b.row.id || a.row.actionLibraryId - b.row.actionLibraryId)[0];
  // nothing new left: going back to the exercise of an earlier block still changes it between neighbouring blocks
  if ((!best || seen.has(best.traits.key) || (section === 'main' && best.score < RETURN_BELOW)) && previousKey !== o.key) return { returned: true, why: 'powrót do ćwiczenia z pierwszego bloku (brak trzeciego dobrego wariantu)' };
  if (best) return { row: best.row, traits: best.traits, known: best.known, why: rotationWhy(o, best.traits) };
  const why = { low_load: 'konto liczy dla nich dużo za mały ciężar', equipment: 'inny sprzęt niż w planie', laterality: 'inna praca stron', plyometric: 'skoki', standing_chest: 'klatka stojąc', region: 'inna część partii', in_session: 'już jest w tej sesji', load_kind: 'inny rodzaj obciążenia', superset_setup: 'superseria wymaga tego samego ustawienia', combined_movement: 'ruch łączony', behind_neck: 'ciężar za kark', muscle: 'inna partia', lateral_raise_tilt: 'unoszenie na skosie' };
  const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([code]) => code.startsWith('user:') ? 'Twoje wykluczenia' : why[code] ?? code);
  return { reason: 'brak dobrego zamiennika w katalogu' + (top.length ? ' (pozostałe: ' + top.join(', ') + ')' : '') };
}
