// 745: how much a movement loads a sore area. 0 = leaves it alone, 1 = possible in a careful version (lighter, more reserve, painless
// range), 2 = the usual irritants: replaced by another exercise for the same muscle. A coaching default for everyone, not a diagnosis;
// the answer to "przy jakim ruchu boli" sharpens it.
import { exerciseTraits } from './exercise-rotation.mjs';

const LEVELS = {
  shoulder: { 2: ['shoulder_press', 'upright_row', 'triceps_dip', 'triceps_overhead', 'chest_fly', 'squat_overhead'], 1: ['chest_press', 'narrow_press', 'push_up', 'lateral_raise', 'front_raise', 'vertical_pull', 'straight_arm_pull', 'rear_fly', 'triceps_lying', 'plank', 'plank_dynamic', 'side_plank', 'side_plank_dynamic', 'climber'] },
  elbow: { 2: ['triceps_lying', 'triceps_overhead', 'triceps_dip', 'curl_straight', 'wrist_curl', 'wrist_extension'], 1: ['triceps_extension', 'triceps_pushdown', 'triceps_kickback', 'elbow_flexion', 'narrow_press', 'chest_press', 'shoulder_press', 'push_up', 'vertical_pull', 'horizontal_pull', 'high_row', 'rear_row'] },
  wrist: { 2: ['push_up', 'wrist_curl', 'wrist_extension', 'triceps_dip', 'curl_straight', 'front_rack', 'plank_dynamic', 'climber'], 1: ['elbow_flexion', 'chest_press', 'narrow_press', 'shoulder_press', 'upright_row', 'triceps_lying', 'plank'] },
  neck: { 2: ['shrug', 'upright_row', 'shoulder_press', 'sit_up', 'crunch', 'squat_overhead'], 1: ['back_bar', 'vertical_pull', 'high_row', 'face_pull', 'deadlift', 'lateral_raise'] },
  back: { 2: ['deadlift', 'hinge', 'sit_up', 'pull_through', 'bent_over', 'back_bar', 'oblique_rotation', 'squat_overhead'], 1: ['squat', 'squat_special', 'lunge', 'hip_thrust', 'hip_extension', 'leg_raise', 'shoulder_press', 'oblique_flexion', 'crunch', 'standing_row'] },
  hip: { 2: ['lunge', 'hip_adduction', 'hip_abduction', 'squat_special', 'leg_raise', 'squat_deep'], 1: ['squat', 'deadlift', 'hinge', 'hip_thrust', 'hip_extension', 'pull_through', 'sit_up'] },
  knee: { 2: ['lunge', 'squat_deep', 'squat_special', 'nordic', 'kneeling'], 1: ['squat', 'leg_extension', 'leg_curl', 'deadlift', 'climber'] },
  ankle: { 2: ['calf_standing', 'lunge', 'squat_special', 'climber'], 1: ['calf_raise', 'squat', 'deadlift'] }
};
/** The one question of a region: value → what then counts as the irritant (the other irritants become careful). unknown keeps the defaults. */
export const PAIN_MOVES = Object.freeze({
  shoulder: { label: 'bark lub ramię', moves: { overhead: ['nad głową', ['shoulder_press', 'triceps_overhead', 'squat_overhead', 'vertical_pull']], press: ['przy wyciskaniu', ['chest_press', 'narrow_press', 'push_up', 'shoulder_press', 'triceps_dip', 'chest_press_wide']], pull: ['przy przyciąganiu', ['vertical_pull', 'horizontal_pull', 'high_row', 'rear_row', 'straight_arm_pull', 'upright_row']], lower: ['przy unoszeniu lub opuszczaniu bokiem', ['lateral_raise', 'front_raise', 'rear_fly', 'chest_fly', 'upright_row']] } },
  elbow: { label: 'łokieć', moves: { bend: ['przy zginaniu (biceps, przyciąganie)', ['elbow_flexion', 'curl_straight', 'vertical_pull']], straighten: ['przy prostowaniu (triceps, wyciskanie)', ['triceps_lying', 'triceps_overhead', 'triceps_dip', 'triceps_extension', 'narrow_press']], grip: ['przy mocnym chwycie', ['wrist_curl', 'wrist_extension', 'deadlift', 'hinge', 'curl_straight']] } },
  wrist: { label: 'nadgarstek', moves: { support: ['przy podparciu lub wyciskaniu', ['push_up', 'plank_dynamic', 'climber', 'triceps_dip', 'chest_press_bar', 'front_rack']], bend: ['przy zginaniu nadgarstka lub uginaniu ramion', ['wrist_curl', 'wrist_extension', 'curl_straight']] } },
  neck: { label: 'szyja', moves: { overhead: ['nad głową', ['shoulder_press', 'squat_overhead', 'vertical_pull']], shrug: ['przy unoszeniu barków', ['shrug', 'upright_row']], crunch: ['przy brzuszkach', ['sit_up', 'crunch']] } },
  back: { label: 'dolne plecy', moves: { hinge: ['przy pochylaniu i podnoszeniu z ziemi', ['deadlift', 'hinge', 'pull_through', 'bent_over', 'sit_up']], squat: ['przy przysiadzie z ciężarem na plecach', ['back_bar', 'squat_overhead']], twist: ['przy skręcie lub brzuszkach', ['oblique_rotation', 'oblique_flexion', 'sit_up']] } },
  hip: { label: 'biodro', moves: { deep: ['w głębokim zgięciu (przysiad, wykrok)', ['lunge', 'squat_deep', 'squat_special', 'leg_raise']], hinge: ['przy pochylaniu (martwy ciąg)', ['deadlift', 'hinge', 'pull_through']], side: ['przy ruchu nogi w bok', ['hip_abduction', 'hip_adduction']] } },
  knee: { label: 'kolano', moves: { bend: ['w głębokim zgięciu lub klęku (przysiad, wykrok)', ['lunge', 'squat_deep', 'squat_special', 'nordic', 'kneeling']], straighten: ['przy prostowaniu nogi', ['leg_extension', 'squat_deep']], curl: ['przy uginaniu nogi', ['leg_curl', 'nordic']] } },
  ankle: { label: 'kostka', moves: { calf: ['przy wspięciach i skokach', ['calf_raise', 'calf_standing', 'climber']], bend: ['w przysiadzie lub wykroku', ['lunge', 'squat_deep', 'squat_special']] } }
});
export const MOVE_VALUES = [...new Set(Object.values(PAIN_MOVES).flatMap(row => Object.keys(row.moves))), 'unknown'];

const cache = new WeakMap();
const traitsOf = row => { if (cache.has(row)) return cache.get(row); const traits = exerciseTraits(row, 'main'); cache.set(row, traits); return traits; };
/** Family plus the settings that matter for a joint. */
function tagsOf(row) {
  const c = traitsOf(row), t = String(row.groupTitle ?? row.title ?? '').toLowerCase(), tags = new Set(c.family ? [c.family] : []), bar = /barbell/.test(t);
  if (/overhead squat|snatch|jerk|thruster/.test(t)) tags.add('squat_overhead');
  if (/overhead (?:tri|press|extension)|behind (?:the )?(?:neck|head)/.test(t) && !/squat/.test(t)) tags.add(/tri|exten/.test(t) ? 'triceps_overhead' : 'shoulder_press');
  if (/nordic/.test(t)) { tags.delete('elbow_flexion'); tags.add('nordic'); }
  if (c.family === 'squat' && !/box|quarter|half|leg press|wall sit/.test(t)) tags.add('squat_deep');
  if (['squat', 'squat_special', 'lunge'].includes(c.family) && bar && !/front|zercher|belt|goblet/.test(t)) tags.add('back_bar');
  if (/front (?:rack|squat|box squat)|clean/.test(t) && bar) tags.add('front_rack');
  if (c.position === 'bent_over' || /bent[- ]over|good morning/.test(t)) { if (!/bench|incline|supported|seated/.test(t)) tags.add('bent_over'); }
  if (c.family === 'horizontal_pull' && /standing/.test(t)) tags.add('standing_row');
  if (c.family === 'elbow_flexion' && !/neutral|hammer|rope|pinwheel/.test(t) && (bar || /reverse|overhand|straight/.test(t))) tags.add('curl_straight');
  if (c.family === 'calf_raise' && !/seated/.test(t)) tags.add('calf_standing');
  if (/chest|bench|floor/.test(t) && /press/.test(t) && bar && !/triceps push|extension/.test(t)) tags.add('chest_press_bar');
  if (c.plyo) tags.add('squat_special');
  if (/\bkneel|\bkneeing\b|\bhalf[- ]kn/.test(t)) tags.add('kneeling'); // body weight on the knee
  return tags;
}
/** 0 | 1 | 2 for a catalog row (or { title }) and one sore region; moves = the user's answers, empty or "unknown" = the careful default. */
export function painLevel(row, region, moves = new Set()) {
  const levels = LEVELS[region]; if (!levels || !row) return 0;
  const tags = tagsOf(row), has = list => list.some(tag => tags.has(tag)), own = Object.entries(PAIN_MOVES[region].moves).filter(([key]) => moves.has(key)).flatMap(([, [, list]]) => list);
  if (own.length) return has(own) ? 2 : has(levels[2]) || has(levels[1]) ? 1 : 0;
  return has(levels[2]) ? 2 : has(levels[1]) ? 1 : 0;
}
/** An irritant of this area by default, whatever the user answered: never brought in as a replacement. */
export const irritates = (row, region) => painLevel(row, region) === 2;
export { traitsOf };
