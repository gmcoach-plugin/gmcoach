import { normalizeText as normalize, clausesOf, warningSymptom, symptomsOf, doctorAgreed, symptomList } from './warning-symptoms.mjs';
import { limbsIn, needsLimb } from './limb-limits.mjs';
import { readIntent, restOf } from './movement-intent.mjs';
import { painLevel, PAIN_MOVES } from './pain-levels.mjs';
import { guardBlock } from './user-override.mjs';

const movementRules = Object.freeze([
  {
    id: 'overhead_press',
    label: 'wyciskanie nad głowę / overhead press',
    aliases: ['overhead press*', 'military press*', 'shoulder press*', 'wyciskanie nad glowe', 'wyciskania nad glowe', 'wyciskac nad glowe', 'pressing overhead', 'press overhead', 'wyciskan nad glowe']
  },
  {
    // 745: "nothing overhead", "bez podnoszenia rąk nad głowę" = every overhead movement; the exercise is recognised by OVERHEAD_NAME
    id: 'overhead_any',
    label: 'ruch nad głowę / anything overhead',
    aliases: ['overhead', 'nad glowe', 'nad glowa', 'ponad glowe', 'ponad glowa']
  },
  {
    id: 'leg_press',
    label: 'leg press / wyciskanie nogami',
    aliases: ['leg press', 'leg presses', 'prasa do nog', 'prasy do nog', 'wyciskanie nogami', 'wyciskania nogami']
  },
  {
    id: 'upper_press',
    label: 'wyciskanie / upper-body press',
    aliases: [
      'bench press', 'chest press', 'floor press', 'incline press', 'decline press', 'dumbbell press',
      'barbell press', 'machine press', 'seated press', 'shoulder press', 'overhead press', 'military press', 'push up', 'push-up', 'pushup', 'push ups', 'pushups', 'bench pressing', 'pressing', 'presses', 'cant bench', 'can t bench', 'cannot bench', 'not bench', 'no bench', 'never bench', 'benching',
      'wyciska*', 'wycisnac', 'pompk*', 'pompek'
    ]
  },
  {
    id: 'row',
    label: 'wiosłowanie / row',
    aliases: ['wioslow*', 'wioslo*', 'przyciagania do brzucha', 'przyciaganie do brzucha', 'row', 'rows', 'rowing']
  },
  {
    id: 'pulldown',
    label: 'ściąganie i podciąganie / pulldown, pull-up',
    aliases: ['sciagan*', 'sciagac', 'podciagan*', 'podciagac', 'pulldown*', 'pull down*', 'pullup*', 'pull up*', 'chinup*', 'chin up*']
  },
  {
    id: 'squat',
    label: 'przysiad / squat',
    aliases: ['squat*', 'przysiad*', 'przysiasc', 'kuca*']
  },
  {
    id: 'deadlift',
    label: 'martwy ciąg / deadlift',
    aliases: ['deadlift*', 'dead lift*', 'martwy ciag', 'martwego ciagu', 'martwego', 'martwe ciagi', 'martwych ciagow', 'martwym ciagu', 'martwym ciagiem', 'martwymi ciagami', 'martwych ciagach', 'rdl', 'romanian deadlift']
  },
  {
    id: 'lunge',
    label: 'wykrok / lunge',
    aliases: ['lunge*', 'lunging', 'wykrok*', 'wypady', 'wypadow', 'wypadami', 'wypadach', 'zakrok*', 'split squat*', 'step up*', 'stepup*']
  },
  {
    id: 'running',
    label: 'bieganie / running',
    aliases: ['running', 'run', 'jogging', 'biegan*', 'biegac', 'biegam', 'biegu']
  },
  {
    id: 'jumping',
    label: 'skoki / jumping',
    aliases: ['jump*', 'skok*', 'skakan*', 'skakac', 'plyometric*', 'plyo']
  },
  {
    id: 'knee_extension',
    label: 'wyprost kolana / knee extension',
    aliases: ['knee extension', 'leg extension', 'wyprost kolana', 'prostowanie kolana']
  },
  {
    id: 'knee_flexion',
    label: 'zgięcie kolana / knee flexion',
    aliases: ['knee flexion', 'leg curl', 'hamstring curl', 'zgiecie kolana', 'zgiecia kolana', 'uginanie nog']
  },
  {
    id: 'elbow_curl',
    label: 'uginanie ramion / biceps curl',
    aliases: ['uginanie ramion', 'uginania ramion', 'uginac ramion', 'uginaniu ramion', 'biceps curl*', 'bicep curl*', 'hammer curl*', 'preacher curl*', 'spider curl*', 'zottman curl*']
  }
]);

const bodyRegionRules = Object.freeze([
  { id: 'shoulder', aliases: ['ramie', 'ramienia', 'ramieniu', 'ramieniem', 'ramiona', 'ramion', 'rotator*', 'rotatorow', 'shoulder', 'shoulders', 'bark', 'barka', 'barki', 'barku', 'barkow*', 'barkiem', 'barkach', 'barkami', 'stozek', 'stozka', 'stozku', 'podbarkow*', 'nadgrzebien*', 'sholder*', 'shouder*', 'obojczyk*', 'collarbone*', 'clavicle*'] },
  // 745: whole words — "knee*" also matched "Kneeling", "hip*" "hipertrofia"
  { id: 'knee', aliases: ['knee', 'knees', 'kolan*', 'kness', 'acl', 'mcl', 'pcl', 'lcl', 'wiezadl*', 'cruciate', 'lakotk*', 'menisc*', 'rzepk*', 'patell*', 'chondromalac*'] },
  { id: 'back', aliases: ['krzyze', 'krzyzach', 'dyskopati*', 'back', 'lower back', 'lumbar', 'plec*', 'kregoslup*', 'ledzw*', 'krzyz', 'krzyza', 'krzyzu', 'lumbago', 'dysk', 'dysku', 'dyski', 'dyskow*', 'disc', 'discs', 'slipped disk', 'herniated disk', 'bulging disk', 'rwa kulszow*', 'rwe kulszow*', 'rwy kulszow*', 'sciatic*'] },
  { id: 'elbow', aliases: ['elbow', 'elbows', 'lokiec', 'lokc*', 'epikondyl*', 'epicondyl*'] },
  { id: 'wrist', aliases: ['wrist', 'wrists', 'nadgarst*', 'carpal', 'rist', 'rists'] },
  { id: 'hip', aliases: ['pachwin*', 'groin', 'hip', 'hips', 'biodr*', 'bioder'] },
  { id: 'ankle', aliases: ['achil*', 'acchil*', 'plantar', 'fasciitis', 'podeszw*', 'ostroga', 'ostroge', 'ostrogi', 'pieta', 'piety', 'piete', 'piecie', 'heel spur*', 'heel pain', 'staw skokow*', 'ankle', 'ankles', 'kostk*', 'kostek'] },
  { id: 'neck', aliases: ['kark', 'karku', 'karkiem', 'neck', 'szyj*'] }
]);

/** 745: which exercises a sore region concerns, read from the exercise name. "clear" = clearly another part of the body;
 * "direct" = loads the region even when the user already named the movements to avoid. Anything else is asked about. */
const UPPER = /\b(?:bench press|chest press|floor press|shoulder press|overhead press|military press|incline press|push ?downs?|pull ?downs?|pull ?ups?|chin ?ups?|rows?|face pulls?|fly|flyes?|flys|lateral raises?|front raises?|side raises?|shrugs?|biceps?|triceps?|(?:hammer|preacher|wrist|barbell|dumbbell|rope|cable|concentration|dual handle|single arm) curls?|skull ?crushers?|pec|chest|lats?|shoulders?|arm circles|thoracic|neck|wrists?|forearms?|crunch(?:es)?)\b/;
const LOWER = /\b(?:leg press|leg extensions?|leg curls?|hamstrings?|quads?|quadriceps|calf|calves|glutes?|hip thrusts?|hips?|belt squats?|clamshells?|ankles?|adductors?|piriformis)\b/;
const LEG_WORDS = /\b(?:kneeling|squats?|lunges?|legs?|knees?|step ?ups?|deadlifts?|jump\w*|run\w*|burpees?|clean|snatch|thrusters?|swings?|stance|bird dog|bear|crawl|climbers?)\b/;
const ARM_WORDS = /\b(?:barbell squats?|back squats?|front squats?|overhead|push|press|plank|hang\w*|carry|row\w*|pull\w*|clean|snatch|thrusters?|swings?|bird dog|bear|crawl|climbers?|burpees?)\b/;
const lowerPain = direct => ({ clear: name => UPPER.test(name) && !LEG_WORDS.test(name), direct });
const upperPain = direct => ({ clear: name => LOWER.test(name) && !ARM_WORDS.test(name.replace(/\bleg press\b/g, ' ')), direct });
const regionLoads = Object.freeze({
  knee: lowerPain(/\b(?:squats?|lunges?|leg press|leg extensions?|leg curls?|hamstring curls?|knee (?:extension|flexion)|step ?ups?|jump\w*|run\w*|burpees?|pistol|thrusters?)\b/),
  hip: lowerPain(/\b(?:squats?|lunges?|leg press|deadlifts?|rdl|good mornings?|hip thrusts?|glute bridges?|abduction|adduction|step ?ups?|leg raises?|jump\w*|run\w*|swings?)\b/),
  ankle: lowerPain(/\b(?:calf raises?|squats?|lunges?|step ?ups?|jump\w*|run\w*|burpees?)\b/),
  back: { clear: name => /\b(?:leg extensions?|leg curls?|seated calf raises?|(?:biceps?|hammer|preacher|wrist|concentration) curls?|push ?downs?|lateral raises?|chest press|bench press|pec|chest|fly|flyes?|arm circles|shoulder circles|calf stretch|ankles?|wrists?)\b/.test(name) && !/\b(?:bent over|standing|deadlift|squat)\b/.test(name),
    direct: /\b(?:deadlifts?|rdl|good mornings?|squats?|bent over|back extensions?|hyperextensions?|pull through|sit ?ups?|twists?|clean|snatch|swings?|thrusters?)\b/ },
  shoulder: upperPain(/\b(?:press|push ?ups?|dips?|fly|flyes?|flys|raises?|upright rows?|overhead|pull ?ups?|chin ?ups?|pull ?downs?|pull ?overs?|snatch|clean|thrusters?|jerk)\b/),
  elbow: upperPain(/\b(?:curls?|triceps?|extensions?|press|push ?ups?|push ?downs?|dips?|pull ?ups?|chin ?ups?|skull ?crushers?)\b/),
  wrist: upperPain(/\b(?:wrists?|curls?|press|push ?ups?|planks?|clean|snatch|front squats?|dips?)\b/),
  neck: upperPain(/\b(?:neck|shrugs?|upright rows?|overhead|shoulder press|crunch(?:es)?|sit ?ups?|back squats?|barbell squats?)\b/)
});
const REGION_NAMES = Object.freeze({ knee: 'kolano', hip: 'biodro', ankle: 'kostka', back: 'plecy', shoulder: 'bark', elbow: 'łokieć', wrist: 'nadgarstek', neck: 'szyja' });
/** Regions a named forbidden movement stands for: "ból kolana; unikać przysiadów" = the user told what hurts the knee. */
const movementRegions = Object.freeze({ squat: ['knee', 'hip', 'back', 'ankle'], lunge: ['knee', 'hip', 'ankle'], leg_press: ['knee', 'hip', 'back'], knee_extension: ['knee'], knee_flexion: ['knee'], running: ['knee', 'hip', 'ankle', 'back'], jumping: ['knee', 'hip', 'ankle', 'back'],
  deadlift: ['back', 'hip'], overhead_press: ['shoulder', 'elbow', 'neck', 'wrist', 'back'], overhead_any: ['shoulder', 'elbow', 'neck', 'wrist', 'back'], upper_press: ['shoulder', 'elbow', 'wrist'], elbow_curl: ['elbow', 'wrist'], row: ['back', 'elbow'], pulldown: ['shoulder', 'elbow'] });

// ---------- 745: what the user answered ----------
// Kept in the same text, so every tool that checks the plan (preview, write, edit) sees one source. An answer names exact exercises:
// "pain-free" settles only possible pain; only "need not avoid" / "lighter only" settle an unclear direction. Nothing lifts a
// forbidden movement or a warning symptom.
const ANSWERS = Object.freeze({ painFree: 'Bez bólu potwierdzone przez użytkownika', allowed: 'Użytkownik potwierdził, że nie musi unikać', lighter: 'Użytkownik robi tylko z lżejszym ciężarem', outdated: 'Użytkownik uznał za nieaktualny zapis z profilu', noSymptoms: 'Użytkownik potwierdził brak objawów alarmowych', lifted: 'Użytkownik zniósł zakaz ruchu', avoid: 'Użytkownik unika', adapted: 'Zostaje lżej i w bezbolesnym zakresie', moves: 'Boli przy ruchu', cleared: 'Objaw zbadany, lekarz pozwolił na trening', override: 'Trening mimo objawu na wyraźne polecenie użytkownika', recovered: 'Użytkownik zgłosił, że już nie boli', read: 'Zrozumiane z rozmowy', skip: 'Użytkownik pomija na razie partię' });
const ANSWER_RE = new RegExp('(' + Object.values(ANSWERS).join('|') + '):\\s*((?:„[^”]{1,200}”[,\\s]*)+)\\.?', 'giu');
export const LIGHTER_MIN_RIR = 3;
export const movementNameKey = name => normalize(String(name ?? ''));
const shortKey = name => { let h = 0x811c9dc5; for (const c of movementNameKey(name)) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0; return '#' + h.toString(16).padStart(8, '0'); };
export function splitMovementConfirmations(injuryLimitations) {
  const answers = Object.fromEntries(Object.keys(ANSWERS).map(key => [key, new Set()]));
  const text = String(injuryLimitations ?? '').replace(ANSWER_RE, (_all, label, list) => { const key = Object.keys(ANSWERS).find(id => ANSWERS[id].toLowerCase() === label.toLowerCase()); for (const [, name] of list.matchAll(/„([^”]+)”/g)) answers[key].add(name.startsWith('#') ? name : movementNameKey(name)); return ' '; }).trim();
  const has = (name, key = 'painFree') => answers[key].has(movementNameKey(name)) || answers[key].has(shortKey(name));
  return { text, confirmed: answers.painFree, answers, has };
}
/** The restriction text with the answers ({ painFree, allowed, lighter, outdated }: names; a key left out keeps what is there);
 * null when it cannot fit the profile field (1000 characters). */
export function withMovementAnswers(injuryLimitations, given, maxLength = 1000) {
  const { text, answers } = splitMovementConfirmations(injuryLimitations), lists = Object.keys(ANSWERS).map(key => [key, [...new Set(given[key] ?? answers[key])]]).filter(([, list]) => list.length);
  if (!lists.length) return text;
  const write = value => (text ? text.replace(/[\s.;]*$/, '') + '. ' : '') + lists.map(([key, list]) => ANSWERS[key] + ': ' + list.map(name => '„' + value(String(name)) + '”').join(', ') + '.').join(' ');
  return [write(name => name.replace(/[„”]/g, '"')), write(name => name.startsWith('#') ? name : shortKey(name))].find(value => value.length <= maxLength) ?? null;
}
export const withMovementConfirmations = (injuryLimitations, names, maxLength = 1000) => withMovementAnswers(injuryLimitations, { painFree: names }, maxLength);
/** An answer about a whole description belongs to exactly that description: its key. */
export const textKey = injuryLimitations => shortKey(splitMovementConfirmations(injuryLimitations).text);
/** 745: the clauses no rule understands; the model may have read them (healthReading). Recognised symptoms, bans and pain are never among them. */
export const unreadClauses = text => { const { unread, symptom } = readLimitations(text); return symptom ? [] : unread; };
export const markRead = (text, clauses) => withMovementAnswers(text, { read: clauses.map(shortKey) }) ?? text;
/** The warning symptom that still decides, or null: a doctor's consent or the user's explicit order ends every one, "not sudden, not growing" ends a known one. */
export function openSymptom(injuryLimitations) {
  const { text, answers } = splitMovementConfirmations(injuryLimitations), key = shortKey(text);
  if (!text || answers.cleared.has(key) || answers.override.has(key) || doctorAgreed(text)) return null;
  return symptomsOf(text).find(row => !(row.watch && answers.noSymptoms.has(key))) ?? null;
}

/** true = the text states no pain, prohibition, unclear direction or warning symptom. */
export function statesNoLimitation(injuryLimitations) {
  const { text } = splitMovementConfirmations(injuryLimitations);
  if (!text || isExplicitlyNoRestriction(text)) return true;
  return !warningSymptom(text) && clausesOf(text).every(clause => intentOf(clause).every(part => part.kind === 'neutral'));
}
/** A prohibition ends with the user's explicit words: the answer "lifted" or a later sentence ("lekarz już pozwolił na martwy ciąg"). */
const PERMIT_NOW = /\b(?:pozwolil\w*|pozwala|juz (?:moge|wolno|mozna)|znow\w* (?:moge|wolno)|moge (?:juz|znow\w*)|chce mimo|mimo zakazu|allowed me|can (?:\w+ )?again|allowed again|cleared (?:me )?(?:for|to))\b/;
function liftedRules(confirmations, clauses) {
  const later = clauses.map(clause => PERMIT_NOW.test(normalize(clause)) ? intentOf(clause).filter(part => part.kind !== 'forbidden').flatMap(part => part.rules.map(rule => rule.id)) : []);
  const over = confirmations.answers.recovered.has(shortKey(confirmations.text));
  return (rule, at, name, byPain) => (byPain === true && over) || confirmations.has(rule.id, 'lifted') || confirmations.has(name, 'lifted') || later.some((ids, index) => index > at && ids.includes(rule.id));
}
/** 745: an arm or a leg out of use; a part that also names a movement stays a statement about the movement. */
const limbsOf = part => part.rules.length || part.denied ? [] : limbsIn(normalize(part.raw));
/** Everything the plan needs to know from the text, without the exercises: sore regions, rules, and what stays unclear. */
export function readLimitations(injuryLimitations) {
  const confirmations = splitMovementConfirmations(injuryLimitations), { text, answers } = confirmations, key = shortKey(text), out = { text, key, answers, has: confirmations.has, regions: new Set(), forbidden: [], free: [], limbs: [], limbsBack: [], unclear: [], open: [], unread: [], mild: [], symptom: openSymptom(injuryLimitations), recovered: answers.recovered.has(key) };
  if (!text || isExplicitlyNoRestriction(text)) return out;
  const clauses = clausesOf(text), lifted = liftedRules(confirmations, clauses);
  for (const [at, clause] of clauses.entries()) for (const part of intentAt(clauses, at)) {
    const limbs = limbsOf(part); for (const limb of limbs) { const list = out.recovered ? out.limbsBack : out.limbs; if (!list.some(row => row.limb === limb)) list.push({ limb, clause }); }
    if (part.free) out.free.push(...part.rules);
    if (part.kind === 'neutral' || limbs.length) continue;
    if (part.kind === 'forbidden') { for (const rule of part.rules) if (!lifted(rule, at, '', part.byPain)) out.forbidden.push({ rule, clause, ...(part.byPain ? { byPain: true } : {}) }); for (const region of part.regions) if (region.aliases.some(alias => containsAlias(removeAliases(part.text, part.rules.flatMap(rule => rule.aliases)), alias))) out.regions.add(region.id); }
    // a complaint nobody understands next to a movement is never lost: the careful dose and the question about symptoms
    else if (part.kind === 'unclear') { out.unclear.push(...part.rules.map(rule => ({ rule, clause }))); if (restOf(removeAliases(part.text, part.rules.flatMap(rule => rule.aliases)))) out.unread.push(clause); }
    else if (part.kind === 'open_prohibition') out.open.push(clause);
    else if (part.kind === 'region') for (const region of part.regions) { out.regions.add(region.id); if (part.prohibited) out.forbiddenRegion = [...(out.forbiddenRegion ?? []), { region, clause }]; }
    else if (!answers.read.has(shortKey(clause))) (part.mild ? out.mild : out.unread).push(clause);
  }
  return out;
}
export const matchesMovementRule = (name, rule) => exerciseMatchesRule(name, rule);
export const nameHasRegion = (name, region) => region.aliases.some(alias => containsAlias(normalize(name), alias));
/** Something is stated that is neither "no limitation" nor a plain list of forbidden movements: the careful dose stays, whatever is confirmed. */
export function hasOpenDescription(description) {
  const { text } = splitMovementConfirmations(description); if (!text || statesNoLimitation(text)) return false;
  return Boolean(warningSymptom(text)) || clausesOf(text).some(clause => intentOf(clause).some(part => !['neutral', 'forbidden'].includes(part.kind)));
}
/**
 * The profile and the answers of this conversation read together. An answer never silently replaces a saved limitation:
 * different limitations add up; "brak urazów" against a saved one is a conflict until the user says the saved text is outdated.
 * A saved warning symptom always stays. → { text, conflict: null | { stored, given, key } }
 */
export function combinedLimitations(given, stored) {
  const clean = value => typeof value === 'string' && value.trim() ? value.trim() : null, now = clean(given), saved = clean(stored);
  if (!now || !saved) return { text: now ?? saved, conflict: null };
  const savedText = splitMovementConfirmations(saved).text, current = splitMovementConfirmations(now);
  if (statesNoLimitation(saved) || (' ' + normalize(current.text) + ' ').includes(' ' + normalize(savedText) + ' ')) return { text: now, conflict: null };
  const both = savedText.replace(/[\s.;]*$/, '') + '. ' + now, key = shortKey(savedText);
  if (warningSymptom(savedText)) return { text: both, conflict: null };
  if (current.answers.outdated.has(key)) return { text: now, conflict: null };
  return { text: both, conflict: statesNoLimitation(now) ? { stored: savedText, given: current.text, key } : null };
}
/** For the preview and the write: the text to check, or an error with the one question to ask. */
export function assertLimitationsAgree(given, stored) {
  const { text, conflict } = combinedLimitations(given, stored);
  if (conflict) throw Object.assign(new Error('W profilu jest zapisane ograniczenie „' + conflict.stored.slice(0, 200) + '”, a w tej rozmowie podano „' + conflict.given.slice(0, 120) + '”. Zapytaj użytkownika, co jest aktualne. Zapis z profilu nadal obowiązuje: pomiń intakeAnswers.injuryLimitations. Zapis nieaktualny: dopisz do intakeAnswers.injuryLimitations dokładnie: ' + ANSWERS.outdated + ': „' + conflict.key + '”. Nigdy nie odpowiadaj za użytkownika.'), { guardCode: 'injury_conflict' });
  return text ?? undefined;
}

function tokenMatches(token, aliasToken) {
  if (aliasToken.endsWith('*')) return token.startsWith(aliasToken.slice(0, -1));
  return token === aliasToken;
}

function containsAlias(text, alias) {
  const tokens = text.split(' ').filter(Boolean);
  const aliasTokens = normalize(alias).split(' ').filter(Boolean);
  if (!tokens.length || !aliasTokens.length) return false;
  for (let start = 0; start <= tokens.length - aliasTokens.length; start += 1) {
    if (aliasTokens.every((part, offset) => tokenMatches(tokens[start + offset], part))) return true;
  }
  return false;
}

function aliasesFound(text, aliases) {
  return aliases.filter((alias) => containsAlias(text, alias));
}

function removeAliases(text, aliases) {
  let tokens = text.split(' ').filter(Boolean);
  for (const alias of aliases) {
    const aliasTokens = normalize(alias).split(' ').filter(Boolean);
    if (!aliasTokens.length) continue;
    for (let start = 0; start <= tokens.length - aliasTokens.length;) {
      const matches = aliasTokens.every((part, offset) => tokenMatches(tokens[start + offset], part));
      if (matches) {
        tokens.splice(start, aliasTokens.length);
        continue;
      }
      start += 1;
    }
  }
  return tokens.join(' ');
}

function isExplicitlyNoRestriction(text) {
  // Remove only this exact neutral provenance suffix; medical notes remain visible.
  const declaration = text.replace(/\s*\(deklaracja użytkownika\)\s*\.?\s*$/iu, '');
  const normalized = normalize(declaration).replace(/[.!?;]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:brak|nie mam|nie zglaszam|no|none)(?: (?:uraz\w*|kontuzj\w*|ograniczen\w*|przeciwwskazan\w*|bol\w*|injur\w*|restriction\w*|limitation\w*|contraindication\w*|pain))(?: (?:ani|i|or|and) (?:uraz\w*|kontuzj\w*|ograniczen\w*|przeciwwskazan\w*|bol\w*|injur\w*|restriction\w*|limitation\w*|contraindication\w*|pain))*$/.test(normalized)) return true;
  return /^(?:brak|nie mam|nie zglaszam|no|none|n\/a)(?: (?:uraz\w*|kontuzj\w*|ograniczen\w*|przeciwwskazan\w*|bol\w*|injur\w*|restriction\w*|limitation\w*|contraindication\w*|pain))*$/.test(normalized) ||
    /^(?:nie mam|brak) (?:zadnych |żadnych )?(?:uraz\w*|kontuzj\w*|ograniczen\w*|przeciwwskazan\w*|bol\w*)$/.test(normalized) ||
    /^(?:no|none) (?:known )?(?:injur\w*|restriction\w*|limitation\w*|contraindication\w*|pain)$/.test(normalized);
}

const intentOf = clause => readIntent(clause, { rulesOf: findMovementRules, regionsOf: text => bodyRegionRules.filter(region => region.aliases.some(alias => containsAlias(text, alias))) });
/** "plecy bolą, ale martwy ciąg nie": after a complaint this may mean "it does not hurt there", so it is asked about. */
function intentAt(clauses, at) {
  const parts = intentOf(clauses[at]);
  if (at > 0 && parts.length === 1 && parts[0].kind === 'forbidden' && /\S nie$/.test(parts[0].text) && /\b(?:bol\w*|dokucza\w*|dolega\w*)\b/.test(normalize(clauses[at - 1]))) parts[0].kind = 'unclear';
  return parts;
}

function getExerciseName(exercise) {
  if (typeof exercise === 'string') return exercise.trim();
  if (!exercise || typeof exercise !== 'object') return '';
  for (const field of ['exerciseName', 'name', 'title', 'exercise', 'displayName']) {
    if (typeof exercise[field] === 'string' && exercise[field].trim()) return exercise[field].trim();
  }
  return '';
}

const OVERHEAD_NAME = /\b(?:overhead|shoulder press\w*|military press\w*|arnold press\w*|push press\w*|jerk|snatch|thrusters?|nad glow\w*)\b/;
function exerciseMatchesRule(name, rule) {
  const normalized = normalize(name);
  if (!normalized) return false;
  if (rule.id === 'overhead_any') return OVERHEAD_NAME.test(normalized);
  if (rule.id === 'upper_press' && containsAlias(normalized, 'leg press')) return false;
  if (rule.id === 'row' && /\bupright rows?\b/.test(normalized)) return false;
  return rule.aliases.some((alias) => containsAlias(normalized, alias));
}

function hasAmbiguousPressName(name, rule) {
  if (!['overhead_press', 'overhead_any', 'upper_press'].includes(rule.id)) return false;
  const normalized = normalize(name);
  if (!containsAlias(normalized, 'press')) return false;
  if (containsAlias(normalized, 'leg press')) return false;
  if (rule.id !== 'upper_press') {
    const knownHorizontal = ['bench press', 'chest press', 'floor press', 'incline press', 'decline press', 'push up', 'push-up', 'pushup'];
    if (knownHorizontal.some((alias) => containsAlias(normalized, alias))) return false;
  }
  return !exerciseMatchesRule(name, rule);
}

function findMovementRules(clause) {
  // every case of "wyciskanie … nad głowę" is the overhead press, not all pressing; "wyciskania leżąc i nad głowę" stays both
  const normalized = normalize(clause).replace(/\bwycis\w*(?: (?!(?:i|oraz|ani|lub|albo|lez\w*|na|lawce)\b)\w+){0,2} (?:po)?nad glow[ea]\b/g, 'wyciskanie nad glowe').replace(/\bpress(?:es|ing)?(?: (?!(?:and|or|nor|on|bench)\b)\w+){0,2} overhead\b/g, 'press overhead');
  const overheadAliases = movementRules.find((rule) => rule.id === 'overhead_press').aliases;
  const overheadFound = aliasesFound(normalized, overheadAliases).length > 0;
  const withoutOverhead = overheadFound ? removeAliases(normalized, overheadAliases) : normalized;
  return movementRules.filter((rule) => {
    if (rule.id === 'overhead_press') return overheadFound;
    if (rule.id === 'overhead_any') return aliasesFound(withoutOverhead.replace(/\boverhead (?=squat|triceps|extension)/g, ' '), rule.aliases).length > 0;
    const source = rule.id === 'upper_press' ? withoutOverhead.replace(/\bleg press(?:es|ing)?\b|\bwyciskani\w* nogami\b/g, ' ') : rule.id === 'row' ? normalized.replace(/\b(?:in a|upright) rows?\b/g, ' ') : normalized;
    return aliasesFound(source, rule.aliases).length > 0;
  });
}

function makeWarning(code, message, restrictionText) {
  return { code, message, ...(restrictionText ? { restrictionText } : {}) };
}

/**
 * Conservatively checks user-provided movement limitations against planned exercise names.
 * This is a lexical safety gate, not a diagnosis or a substitute for clinician review.
 * `injuryLimitations` is the current profile's free-text field; `plannedExercises` accepts
 * exercise-name strings or objects with an exerciseName/name/title/exercise/displayName.
 */
export function validateMovementRestrictions(injuryLimitations, plannedExercises) {
  if (injuryLimitations === undefined || injuryLimitations === null || injuryLimitations === '') {
    return { status: 'allowed', canProceed: true, blocks: [], warnings: [] };
  }
  if (typeof injuryLimitations !== 'string') {
    return {
      status: 'review-required', canProceed: false, blocks: [],
      warnings: [makeWarning('invalid_restriction_text', 'Ograniczenia nie są tekstem; wymagany jest przegląd przed planowaniem.')]
    };
  }

  const confirmations = splitMovementConfirmations(injuryLimitations);
  const rawText = confirmations.text;
  if (!rawText || isExplicitlyNoRestriction(rawText)) {
    return { status: 'allowed', canProceed: true, blocks: [], warnings: [] };
  }

  const warnings = [];
  const blocks = [];
  if (!Array.isArray(plannedExercises)) {
    return {
      status: 'review-required', canProceed: false, blocks,
      warnings: [makeWarning('planned_exercises_missing', 'Podaj ćwiczenia planu, aby porównać je z ograniczeniami.', rawText)]
    };
  }
  if (plannedExercises.length === 0) {
    return {
      status: 'review-required', canProceed: false, blocks,
      warnings: [makeWarning('planned_exercises_missing', 'Lista planowanych ćwiczeń jest pusta; nie można sprawdzić ograniczeń.', rawText)]
    };
  }

  const exercises = plannedExercises.map((exercise, index) => ({ exercise, index, name: getExerciseName(exercise) }));
  const missingNames = exercises.filter(({ name }) => !name);
  if (missingNames.length) {
    warnings.push(makeWarning('exercise_name_missing', 'Co najmniej jedno ćwiczenie nie ma czytelnej nazwy; wymagany jest przegląd.', rawText));
  }

  const ownKey = shortKey(rawText), clauses = clausesOf(rawText), flagged = openSymptom(injuryLimitations), redFlags = flagged ? [flagged.clause] : [];
  const sore = new Set(), specified = new Set(), unclear = [], unread = []; // 745: what the remaining exercises are compared with
  const directions = new Map(); // exercise index → why the direction must be asked (never about pain)
  const settled = (name) => confirmations.has(name, 'allowed') || confirmations.has(name, 'lighter');
  const idOf = (exercise) => exercise && typeof exercise === 'object' && exercise.id !== undefined ? { exerciseId: exercise.id } : {};
  const addBlock = ({ exercise, index, name }, restrictionText, matchedMovement, matchedLabel) => blocks.push({ exerciseIndex: index, ...idOf(exercise), exerciseName: name, restrictionText, matchedMovement, matchedLabel });
  const askDirection = ({ index, name }, movement, clause) => { if (!settled(name) && !directions.has(index)) directions.set(index, { movement, clause }); };
  const lifted = liftedRules(confirmations, clauses);
  const ended = confirmations.answers.recovered.has(shortKey(rawText));
  for (const [at, clause] of clauses.entries()) for (const part of intentAt(clauses, at)) {
    const limbs = limbsOf(part); if (!ended) for (const limb of limbs) for (const row of exercises) if (row.name && !confirmations.has(row.name, 'lifted') && needsLimb({ title: row.name }, limb)) addBlock(row, clause, 'limb:' + limb, limb);
    if (part.kind === 'neutral' || limbs.length) continue;
    if (part.kind === 'forbidden') {
      for (const rule of part.rules) for (const region of movementRegions[rule.id] ?? []) specified.add(region);
      for (const row of exercises) {
        if (!row.name) continue;
        for (const rule of part.rules) if (exerciseMatchesRule(row.name, rule) && !lifted(rule, at, row.name, part.byPain) && !(part.byPain && confirmations.has(row.name, 'adapted'))) addBlock(row, clause, rule.id, rule.label);
        const ambiguous = part.rules.find((rule) => hasAmbiguousPressName(row.name, rule));
        if (ambiguous && !settled(row.name)) {
          askDirection(row, ambiguous.label, clause);
          warnings.push({ ...makeWarning('exercise_movement_name_ambiguous', 'Nazwa ćwiczenia zawiera „press”, ale nie pozwala jednoznacznie określić jego wariantu; wymagany jest przegląd.', clause), exerciseIndex: row.index, ...idOf(row.exercise), exerciseName: row.name });
        }
      }
      const rest = removeAliases(part.text, part.rules.flatMap((rule) => rule.aliases)), regions = part.regions.filter((region) => region.aliases.some((alias) => containsAlias(rest, alias)));
      for (const region of regions) sore.add(region.id);
      if (regions.length) warnings.push(makeWarning('broad_region_requires_review', 'Ograniczenie wymienia także obszar ciała (' + regions.map((region) => region.id).join(', ') + '); inne ruchy obciążające ten obszar wymagają ręcznego przeglądu.', clause));
    } else if (part.kind === 'unclear') {
      for (const row of exercises) for (const rule of part.rules) if (row.name && (exerciseMatchesRule(row.name, rule) || hasAmbiguousPressName(row.name, rule))) askDirection(row, rule.label, clause);
      warnings.push(makeWarning('restriction_direction_ambiguous', 'Opis wymienia ruch, ale nie mówi jasno, czy go unikać; trzeba zapytać użytkownika.', clause));
    } else if (part.kind === 'open_prohibition') {
      for (const row of exercises) if (row.name) askDirection(row, null, clause);
      warnings.push(makeWarning('restriction_mapping_ambiguous', 'Opis zakazuje czegoś, czego nie da się dopasować do nazw ćwiczeń; trzeba zapytać użytkownika, których unikać.', clause));
    } else if (part.kind === 'region') {
      for (const region of part.regions) sore.add(region.id);
      if (part.prohibited) for (const row of exercises) for (const region of part.regions) if (row.name && region.aliases.some((alias) => containsAlias(normalize(row.name), alias))) addBlock(row, clause, 'named_region:' + region.id, 'nazwa ćwiczenia zawiera obszar ' + region.id);
      warnings.push(makeWarning('broad_region_requires_review', 'Ograniczenie dotyczy obszaru ciała (' + part.regions.map((region) => region.id).join(', ') + '), ale sama nazwa nie pozwala bezpiecznie sklasyfikować wszystkich ćwiczeń; wymagany jest przegląd.', clause));
    } else {
      unclear.push(clause); if (!part.mild) unread.push(clause);
      warnings.push(makeWarning(part.kind === 'complaint' ? 'restriction_mapping_ambiguous' : 'restriction_text_unclassified', 'Nie da się jednoznacznie dopasować tego opisu do ćwiczeń; wymagany jest przegląd przed planowaniem.', clause));
    }
  }
  for (const row of exercises) if (row.name && confirmations.has(row.name, 'avoid') && !confirmations.has(row.name, 'lifted')) addBlock(row, 'użytkownik unika: ' + row.name, 'named', row.name);
  // "lighter only" is kept by the plan itself: enough repetitions in reserve in every main set
  for (const row of exercises) if (row.name && confirmations.has(row.name, 'lighter') && (row.exercise?.section ?? 'main') === 'main' && Array.isArray(row.exercise?.sets) && row.exercise.sets.some((set) => Number.isFinite(set?.rirTarget) && set.rirTarget < LIGHTER_MIN_RIR)) addBlock(row, 'tylko z lżejszym ciężarem', 'lighter_only', 'zapas co najmniej ' + LIGHTER_MIN_RIR + ' powtórzenia w każdej serii');

  const uniqueBlocks = [];
  const seenBlocks = new Set();
  for (const block of blocks) {
    const key = `${block.exerciseIndex}|${block.matchedMovement}|${normalize(block.restrictionText)}`;
    if (seenBlocks.has(key)) continue;
    seenBlocks.add(key);
    uniqueBlocks.push(block);
  }
  const uniqueWarnings = [];
  const seenWarnings = new Set();
  for (const warning of warnings) {
    const key = `${warning.code}|${warning.exerciseIndex ?? ''}|${warning.exerciseName ?? ''}|${normalize(warning.restrictionText || '')}`;
    if (seenWarnings.has(key)) continue;
    seenWarnings.add(key);
    uniqueWarnings.push(warning);
  }

  // 745: the review is per exercise. A region already explained by a forbidden movement ("ból kolana; unikać przysiadów") leaves
  // only the other exercises that load it; a region alone leaves everything that is not clearly another part of the body.
  const blockedIndexes = new Set(uniqueBlocks.map((block) => block.exerciseIndex));
  const needsDirection = exercises.filter(({ index, exercise }) => directions.has(index) && !blockedIndexes.has(index) && !exercise?.coveredBy).map(({ index, name, exercise }) => ({ exerciseIndex: index, ...idOf(exercise), exerciseName: name, movement: directions.get(index).movement, restrictionText: directions.get(index).clause }));
  const needsConfirmation = exercises.filter(({ name, index }) => name && !blockedIndexes.has(index) && (redFlags.length > 0 || !confirmations.has(name) || (unread.length > 0 && !confirmations.answers.noSymptoms.has(ownKey)))).flatMap(({ name, index, exercise }) => {
    if (exercise?.coveredBy) return []; // the exercise it points to is checked under its own name
    const normalizedName = normalize(name);
    const regions = [...sore].filter((region) => specified.has(region) ? regionLoads[region].direct.test(normalizedName) : !regionLoads[region].clear(normalizedName));
    if (!regions.length && !unclear.length && !redFlags.length) return [];
    return [{ exerciseIndex: index, ...(exercise && typeof exercise === 'object' && exercise.id !== undefined ? { exerciseId: exercise.id } : {}), exerciseName: name, regions, ...(unread.length ? { symptomsToo: true } : {}), why: regions.length ? 'może obciążać: ' + regions.map((region) => REGION_NAMES[region]).join(', ') : 'opis ograniczenia jest niejasny: „' + (unclear[0] ?? redFlags[0]).slice(0, 120) + '”' }];
  });
  if (redFlags.length) uniqueWarnings.unshift(makeWarning('red_flag_symptom', 'Opis zawiera objaw alarmowy („' + redFlags[0].slice(0, 120) + '”): najpierw konsultacja z lekarzem lub fizjoterapeutą. Potwierdzenie ćwiczeń nie odblokuje planu.', redFlags[0]));
  // a warning stays only while an exercise is still open (or blocked); missing names always stop the plan
  const openWarnings = uniqueBlocks.length || needsConfirmation.length || needsDirection.length ? uniqueWarnings : uniqueWarnings.filter((warning) => warning.code === 'exercise_name_missing');
  const status = uniqueBlocks.length ? 'blocked' : openWarnings.length ? 'review-required' : 'allowed';
  return {
    status,
    canProceed: status === 'allowed',
    blocks: uniqueBlocks,
    warnings: openWarnings,
    needsConfirmation: redFlags.length ? [] : needsConfirmation,
    needsDirection: redFlags.length ? [] : needsDirection,
    ...(redFlags.length ? { redFlag: redFlags[0], symptom: { id: flagged.id, watch: flagged.watch === true } } : {})
  };
}

/**
 * Checks the complete movement-bearing plan sections that GM Coach previews and writes.
 * Warmup activity and stretch target/method are included because they are prescribed actions too.
 */
export function validatePlanMovementRestrictions(injuryLimitations, plan) {
  // 745: a warm-up/stretching item that points to an exercise of the plan is asked about once, as that exercise
  const titles = new Map((Array.isArray(plan?.exercises) ? plan.exercises : []).map((exercise) => [exercise?.entryId ?? exercise?.id, getExerciseName(exercise)]));
  const covered = (item) => item?.executionRef !== undefined && titles.get(item.executionRef) ? { coveredBy: titles.get(item.executionRef) } : {};
  const plannedExercises = [
    ...(Array.isArray(plan?.exercises) ? plan.exercises : []),
    ...(plan?.warmup?.status === 'included' && Array.isArray(plan.warmup.items)
      ? plan.warmup.items.map((item) => ({ name: item?.activity, ...covered(item) }))
      : []),
    ...(plan?.postWorkoutStretching?.status === 'included' && Array.isArray(plan.postWorkoutStretching.items)
      ? plan.postWorkoutStretching.items.map((item) => ({ name: `${item?.method || ''} ${item?.target || ''}`.trim(), ...covered(item) }))
      : [])
  ];
  return validateMovementRestrictions(injuryLimitations, plannedExercises);
}

/** What to tell the user about an open warning symptom: why, what now, and every way on. */
export function symptomStopText(symptom, language = 'pl') {
  const urgent = !symptom.watch, quoted = '„' + String(symptom.clause ?? '').slice(0, 120) + '”';
  if (language === 'en') return (urgent ? 'The description names a warning symptom: ' + quoted + '. For now I do not plan any load, because it may need a doctor first. If it is happening now, call 112.' : 'The description names a symptom to check: ' + quoted + '. Is it sudden, new or growing?') + ' The plan goes on when it has been examined or has passed and a doctor agrees, or on your explicit order.';
  return (urgent ? 'W opisie jest objaw alarmowy: ' + quoted + '. Na razie nie układam obciążenia, bo najpierw powinien to ocenić lekarz. Jeśli trwa to teraz, zadzwoń pod 112.' : 'W opisie jest objaw do wyjaśnienia: ' + quoted + '. Czy jest nagły, nowy albo narasta?') + ' Plan rusza, gdy objaw jest zbadany lub minął i lekarz pozwolił, albo na Twoje wyraźne polecenie.';
}
/** Before a preview or a write. Pain never refuses the whole plan: an irritating exercise is named together with its replacement for the same
 * muscle. A forbidden movement and an open symptom stop until the user changes that (words below) or gives userOverride with the code. */
export function assertPlanMovementRestrictionsAllowed(injuryLimitations, plan, { suggest = null } = {}) {
  const result = validatePlanMovementRestrictions(injuryLimitations, plan), read = readLimitations(injuryLimitations), key = '„' + read.key + '”';
  if (result.warnings.some((warning) => warning.code === 'exercise_name_missing')) throw new Error('Plan zablokowany: co najmniej jedno ćwiczenie nie ma nazwy. Podaj nazwy z katalogu i powtórz.');
  const ready = (names) => { const lines = typeof suggest === 'function' ? names.map((name) => { let list = []; try { list = suggest(name, read) ?? []; } catch { list = []; } return list.length ? name + ' → ' + list.join(' albo ') : null; }).filter(Boolean) : []; return lines.length ? ' Zamienniki na tę samą partię: ' + lines.join('; ') + '.' : ' Zamiennik na tę samą partię poda gm_coach_swap_exercise (reason=pain), a gm_coach_build_cycle zamieni sam.'; };
  if (read.symptom) guardBlock('warning_symptom', symptomStopText(read.symptom) + (read.symptom.watch ? ' Nie = dopisz do intakeAnswers.injuryLimitations dokładnie: ' + ANSWERS.noSymptoms + ': ' + key + '.' : '') + ' Lekarz pozwolił = dopisz: ' + ANSWERS.cleared + ': ' + key + '. Wyraźne polecenie mimo ryzyka = userOverride z kodem warning_symptom. Samo „bez bólu” nie wystarcza; nigdy nie odpowiadaj za użytkownika.');
  const heavy = [...new Set(result.blocks.filter((block) => block.matchedMovement === 'lighter_only').map((block) => block.exerciseName))], banned = [...new Set(result.blocks.filter((block) => block.matchedMovement !== 'lighter_only').map((block) => block.exerciseName))];
  if (banned.length) guardBlock('movement_restriction', `Plan zablokowany: zapisany zakaz ruchu pasuje do ćwiczeń: ${banned.join(', ')}.${ready(banned)} Zakaz zdejmuje użytkownik („lekarz już pozwolił”, „chcę mimo to”): dopisz do intakeAnswers.injuryLimitations dokładnie: ${ANSWERS.lifted}: „<nazwa ćwiczenia>”. Odpowiedź „bez bólu” go nie zdejmuje. Nigdy nie potwierdzaj za użytkownika.`);
  if (heavy.length) guardBlock('movement_restriction', `Za mały zapas: ${heavy.join(', ')} użytkownik robi tylko lżej. Ustaw w każdej serii zapas co najmniej ${LIGHTER_MIN_RIR} powtórzenia i powtórz.`);
  const sore = [...new Set((Array.isArray(plan?.exercises) ? plan.exercises : []).filter((exercise) => (exercise?.section ?? 'main') === 'main').map(getExerciseName))].filter((name) => name && !read.recovered && !['painFree', 'adapted', 'lighter', 'lifted'].some((answer) => read.has(name, answer)) && !read.free.some((rule) => exerciseMatchesRule(name, rule)) && [...read.regions].some((region) => painLevel({ title: name }, region, read.answers.moves) === 2));
  if (sore.length) guardBlock('movement_pain', `Te ćwiczenia mogą drażnić bolące miejsce (${[...read.regions].map((region) => PAIN_MOVES[region].label).join(', ')}): ${sore.join(', ')}.${ready(sore)} Zamień je i powtórz; reszta planu zostaje. Gdy użytkownik robi któreś bez bólu, dopisz do intakeAnswers.injuryLimitations dokładnie: ${ANSWERS.painFree}: „<nazwa ćwiczenia>”. Gdy ma zostać lżej (zapas co najmniej ${LIGHTER_MIN_RIR}): ${ANSWERS.lighter}: „<nazwa ćwiczenia>”. Nigdy nie potwierdzaj za użytkownika.`);
  return result;
}
