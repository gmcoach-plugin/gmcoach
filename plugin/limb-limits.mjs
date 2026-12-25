// 745: an arm or a leg that must not work at all ("noga w gipsie", "nie mogę ćwiczyć rękami"). It is no unread text and no pain question:
// every exercise that needs this limb is left out, the rest of the body trains. Coaching rule read from the exercise name; not a diagnosis.
import { exerciseTraits } from './exercise-rotation.mjs';

const ARM = '(?:rek(?:a|e|i|ami|ach|om)?|rak|rece|ramion\\w*|ramie\\w*|przedrami\\w*|dlon\\w*|nadgarst\\w*|lokie\\w*|lokc\\w*|arms?|hands?|wrists?|elbows?|forearms?)';
const LEG = '(?:nog(?:a|e|i|ami|ach|om)?|stop(?:a|e|y|ami)|udo|udzie|podudzi\\w*|kostk\\w*|kolan\\w*|golen\\w*|legs?|foot|feet|ankles?|knees?|shin)';
const FIXED = '(?:gips\\w*|ortez\\w*|temblak\\w*|unieruchom\\w*|zlaman\\w*|zlamal\\w*|amputo\\w*|amputac\\w*|cast|plaster|splint|sling|broken|fractur\\w*|immobili[sz]ed|amputat\\w*)';
const UNABLE = '(?:nie (?:moge|wolno|jestem w stanie|dam rady)(?: \\w+){0,2} (?:cwicz\\w*|trenowa\\w*|obciaza\\w*|uzywa\\w*|rusza\\w*|pracowa\\w*)|(?:zakaz|bez|unikac) (?:obciazani\\w*|uzywani\\w*|cwicze\\w*|trenowani\\w*|obciazen\\w*)|(?:can t|cannot|can not|unable to|not allowed to)(?: \\w+)? (?:use|train|load|move|exercise)|no (?:load|weight) on)';
const HEALED = /\b(?:temu|ago|byl\w*|bylo|mial\w*|zdjet\w*|zdjal\w*|zdjel\w*|wyleczon\w*|zagojon\w*|zros\w*|healed|removed|used to|was|were|had|dawn\w*|kiedys)\b/, DENIED = /\b(?:nie (?:mam|jest|sa)|bez|not in|no) (?:juz )?(?:\w+ )?(?:gips\w*|ortez\w*|zlaman\w*|cast)\b/, DOUBT = /\b(?:czasem|codziennie|czesto|moze|maybe|chyba|sometimes|every day|daily|za (?:duzo|ciezko)|jednoczesnie)\b/;
const near = (limb, words) => new RegExp(`\\b${limb}\\b(?: \\w+){0,4} ${words}\\b|\\b${words}(?: \\w+){0,3} ${limb}\\b`);
// a joint alone ("nie mogę obciążać kolana") stays a sore region; only the whole limb is out
const RULES = [['arms', near(ARM, FIXED), near('(?:rek(?:a|e|i|ami|ach)|rak|rece|arms?|hands?)', UNABLE)], ['legs', near(LEG, FIXED), near('(?:nog(?:a|e|i|ami|ach)|nog|legs?|foot|feet)', UNABLE)]];
/** One clause → ['arms'|'legs'] that are out of use now. Input already normalised (no accents, small letters). */
export function limbsIn(text) {
  if (HEALED.test(text) || DENIED.test(text) || DOUBT.test(text)) return [];
  return RULES.filter(([, fixed, unable]) => fixed.test(text) || unable.test(text)).map(([limb]) => limb);
}
export const LIMB_PL = Object.freeze({ arms: { of: 'ręce', back: 'ręka', ok: 'Ręka jest już sprawna, lekarz pozwolił ją obciążać' }, legs: { of: 'nogi', back: 'noga', ok: 'Noga jest już sprawna, lekarz pozwolił ją obciążać' } });

const HANDS = /\b(?:barbell|bar|dual[- ]handles?|handles?|rope|dumbbell|kettlebell|single[- ]arms?|arms?|hands?|elbows?|push|press|row|curls? to press|planks?|hovers?|climbers?|bird dog|bear|crawl|pull|overhead|shoulder|wrists?|biceps?|triceps?|chest|thoracic|goblet|dips?|floor touch|bridge row|scapula\w*|rotator|lat|burpees?|cobra|cat|downward|quadruped|sweep|snow|raise and)\b/i;
const LEG_WORK = new Set(['squat', 'squat_special', 'lunge', 'calf_raise', 'leg_extension', 'leg_curl', 'hip_abduction', 'hip_adduction', 'hip_thrust', 'hip_extension', 'leg_raise', 'crunch', 'sit_up', 'oblique_flexion']);
const TRUNK = new Set(['crunch', 'sit_up', 'oblique_flexion']);
const LEGS = /\b(?:legs?|knees?|hips?|squats?|lunges?|calf|calves|deadlifts?|good morning|planks?|hovers?|climbers?|bridges?|standing|kneel\w*|kneeing|half[- ]?kn\w*|bent[- ]?over|jumps?|hops?|run\w*|step\w*|bird dog|bear|crawl|floor seated|ankles?|foot|feet|heels?|toes?|hamstrings?|quads?|quadriceps|glutes?|thighs?|adductors?|groin|piriformis|forward fold|butterfly|90 90|lower body|push ups?|dips?|burpees?|cobbler|frog|pigeon|downward)\b/i;
/** Does this exercise need the limb? Unknown exercises count as needing it. */
export function needsLimb(row, limb) {
  const title = String(row?.groupTitle ?? row?.title ?? row?.name ?? ''), text = title.replace(/[-_/()]+/g, ' ').replace(/\s+/g, ' '), c = exerciseTraits({ ...row, title }, 'main');
  if (limb === 'arms') return HANDS.test(text) || !(LEG_WORK.has(c.family) || (!c.family && /\b(?:stretch|circles?|legs?|hips?|ankles?|calf|hamstrings?|quads?)\b/i.test(text)));
  if (TRUNK.has(c.family) && c.loaded === false && !/\b(?:legs?|knees?|hips?|standing|bicycle|twist)\b/i.test(text)) return false;
  if (LEGS.test(text) || (LEG_WORK.has(c.family) && !TRUNK.has(c.family))) return true;
  return !(['lying', 'seated', 'prone', 'side_lying', 'incline'].includes(c.position) || /\b(?:seated|supine|lying|laying|incline|bench press|spider|preacher)\b/i.test(text) || (!c.family && /\b(?:chest|shoulders?|arms?|wrists?|triceps?|biceps?|neck)\b.*\bstretch/i.test(text)));
}
