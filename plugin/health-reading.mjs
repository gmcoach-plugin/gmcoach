// 745: the model that talks with the user understands the description; the dictionary only guards it. healthReading is that reading in
// fixed values with the user's words. It becomes plain sentences next to the stored text, so every later check (plan, preview, write,
// circuit) reads both: the result is the sum, the more careful one wins, and the field can never silence what the dictionary found.
import { readLimitations, unreadClauses, markRead } from './injury-safety.mjs';
import { healthConditions } from './health-conditions.mjs';

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const PLACES = { shoulder: 'bark', elbow: 'łokieć', wrist: 'nadgarstek', neck: 'kark', back: 'plecy', hip: 'biodro', knee: 'kolano', ankle: 'kostka' };
const MOVES = { squat: 'przysiad', lunge: 'wykroki', deadlift: 'martwy ciąg', press: 'wyciskanie', overhead_press: 'wyciskanie nad głowę', row: 'wiosłowanie', pulldown: 'ściąganie drążka', curl: 'uginanie ramion', leg_press: 'leg press', leg_extension: 'wyprost kolana', leg_curl: 'uginanie nóg', running: 'bieganie', jumping: 'skoki' };
const CONDITIONS = { heart: 'Choroba serca', blood_pressure: 'Nadciśnienie', pregnancy: 'Ciąża', postpartum: 'Połóg', surgery: 'Po operacji', diabetes: 'Cukrzyca', epilepsy: 'Padaczka', asthma: 'Astma', other: 'Choroba przewlekła' };
const LIMBS = { arm: 'Ręka unieruchomiona', leg: 'Noga unieruchomiona' };
const list = (values, max = 8) => ({ type: 'array', maxItems: max, items: { type: 'string', enum: Object.keys(values) } });
export const HEALTH_READING_SCHEMA = { type: 'object', additionalProperties: false, required: ['quote'], properties: { quote: { type: 'string', minLength: 1, maxLength: 300 }, pain: list(PLACES), painMoves: list(MOVES, 13), painlessMoves: list(MOVES, 13), bannedMoves: list(MOVES, 13), limbOut: list(LIMBS, 2), conditions: list(CONDITIONS), symptom: { type: 'string', enum: ['yes', 'no', 'unsure'] } },
  description: 'Twój odczyt słów użytkownika o bólu i zdrowiu (quote = dosłowny cytat). symptom = objaw alarmowy; limbOut = kończyna w gipsie lub do oszczędzania. Dodaje się do zapisu, nie odblokowuje.' };

const known = (values, table) => [...new Set(Array.isArray(values) ? values : [])].filter(value => table[value]);
const contentOf = reading => ['pain', 'painMoves', 'bannedMoves', 'limbOut', 'conditions'].some(key => Array.isArray(reading[key]) && reading[key].length);
/** Does the dictionary itself find something in the words? Then they always stay. */
const recognised = quote => { const read = readLimitations(quote); return Boolean(read.symptom || read.regions.size || read.forbidden.length || read.limbs.length || read.unclear.length || read.open.length || healthConditions(quote).length); };
const flat = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** → sentences added to the description, or ''. base = the text the dictionary already reads. */
export function healthReadingText(reading, base = '') {
  if (!isObj(reading)) return '';
  const quote = String(reading.quote ?? '').replace(/[„”"]/g, '').replace(/[.!?;\n]+/g, ',').replace(/[,\s]+$/, '').trim().slice(0, 300), read = base ? readLimitations(base) : null, out = [];
  const told = quote && base.toLowerCase().replace(/[.!?;\n]+/g, ',').includes(quote.toLowerCase());
  if (reading.symptom === 'yes' || reading.symptom === 'unsure') out.push((reading.symptom === 'yes' ? 'Objaw alarmowy: ' : 'Objaw do wyjaśnienia: ') + quote); else if (quote && !told && (!contentOf(reading) || recognised(quote))) out.push(quote);
  for (const place of known(reading.pain, PLACES)) out.push('Boli ' + PLACES[place]);
  for (const move of known(reading.painMoves, MOVES)) out.push('Boli przy: ' + MOVES[move]);
  for (const move of known(reading.bannedMoves, MOVES)) out.push('Zakaz: ' + MOVES[move]);
  for (const limb of known(reading.limbOut, LIMBS)) out.push(LIMBS[limb]);
  for (const id of known(reading.conditions, CONDITIONS)) out.push(CONDITIONS[id]);
  // "does not hurt there" only sharpens a place the field itself brought in; against the stored text the careful reading stays
  if (!read?.regions.size && !read?.forbidden.length) for (const move of known(reading.painlessMoves, MOVES).filter(move => !(reading.painMoves ?? []).includes(move) && !(reading.bannedMoves ?? []).includes(move))) out.push('Przy ruchu ' + MOVES[move] + ' nie boli');
  return out.length ? out.join('. ') + '.' : '';
}
/** The description with the reading added. */
export function withHealthReading(text, reading) {
  const base = typeof text === 'string' ? text.trim() : '', more = healthReadingText(reading, base);
  // words only the model understood, quoted, with a stated content and no warning symptom: nothing is left to ask about them
  if (more && isObj(reading) && reading.symptom === 'no' && contentOf(reading) && base) { const mine = unreadClauses(base).filter(clause => flat(String(reading.quote)).includes(flat(clause))); if (mine.length) return markRead(base.replace(/[\s.;]*$/, '') + '. ' + more, mine); }
  return more ? (base ? base.replace(/[\s.;]*$/, '') + '. ' : '') + more : text;
}
/** The same for the tools that read the stored profile (lighter day, calibration, swap). */
export const profileWithReading = (profileData, reading) => isObj(reading) ? { ...profileData, injuryLimitations: withHealthReading(profileData?.injuryLimitations, reading) } : profileData;
