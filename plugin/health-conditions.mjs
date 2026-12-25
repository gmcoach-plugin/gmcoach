// 745: one reading of health conditions for circuits, the calibration session and the lighter day. Input goes through normalizeText and
// readParts, so "brak chorób serca" and "nie jestem w ciąży" state nothing, while "nie trenuję przez nadciśnienie" still names one.
// level: 'clearance' = a doctor's consent first; 'caution' = a gentler dose.
import { clausesOf, readParts } from './warning-symptoms.mjs';

const CONDITIONS = Object.freeze([
  { id: 'heart', level: 'clearance', re: /\b(?:zawal\w*|serc\w*|sercow\w*|serduch\w*(?: \w+)? chor\w*|chor\w* serduch\w*|hart condition|heart|cardiac\w*|cardio(?:myo|log|vasc)\w*|kardio(?:log|miop|chir|wert)\w*|wiencow\w*|coronary|stent\w*|by ?pass\w*|rozrusznik\w*|pace ?maker\w*|defibryl\w*|defibrill\w*|migotani\w*|trzepotani\w*|fibrillation|a ?fib|zastawk\w*|valve|arytmi\w*|arrhythm\w*|tachykard\w*|tachycard\w*|niedokrwi\w*|ischa?em\w*|udar\w*|(?:had|after|a|mini) stroke|tetniak\w*|aneurysm\w*|zakrzep\w*|thrombos\w*|blood (?:clots?|thinners?)|zator\w*|embolism\w*|miazdzyc\w*|atheroscl\w*|(?:niewydoln\w*|chorob\w*)(?: \w+){0,2} krazeni\w*|angina|dlawic\w*)\b/ },
  { id: 'blood_pressure', level: 'clearance', re: /\b(?:nadcisni\w*|hypertens\w*|(?:wysoki\w*|podwyzszon\w*|skacz\w*|za duze|high|elevated|raised)(?: \w+){0,2} (?:cisnieni\w*|blood pressure|bp)|(?:cisnieni\w*|blood pressure|bp)(?: \w+){0,2} (?:wysok\w*|podwyzsz\w*|skacz\w*|high|elevated)|leki?\w*(?: \w+){0,2} cisnieni\w*|(?:blood pressure|bp) (?:meds?|medication|pills|tablets)|beta ?b?lo\w*ker\w*|beta blocker\w*)\b/ },
  { id: 'pregnancy', level: 'clearance', dated: true, re: /\b(?:ciaz(?:a|e|o)|ciazy(?! (?:mi|na mnie)\b)|ciezarn\w*|pregnan\w*|expecting(?: a| our| my)?(?: \w+)? (?:baby|child|twins)|trymestr\w*|trimester|spodziewam sie (?:dziecka|blizniat))\b/ },
  { id: 'postpartum', level: 'clearance', dated: true, re: /\b(?:polog\w*|po porodzi\w*|urodzilam(?! sie)|rodzilam|post ?partum|cesar[kc]\w*|cesarski\w*|c section|gave birth|giving birth|after (?:birth|delivery)|rozejsci\w*(?: \w+)? (?:miesni\w*|kres\w*)|diastasis)\b/ },
  { id: 'surgery', level: 'clearance', dated: true, re: /\b(?:operacj\w*|operations?|operowan\w*|zabieg\w*|surger\w*|operated|artroskop\w*|arthroscop\w*|rekonstrukcj\w*|przeszczep\w*|transplant\w*|endoprotez\w*|replacement)\b/ },
  { id: 'other', level: 'caution', re: /\b(?:cukrzyc\w*|diabet\w*|padaczk\w*|epilep\w*|astm\w*|asthma\w*|pochp|copd|nowotwor\w*|onkolog\w*|cancer|chemioterap\w*|chemotherap\w*|jaskr\w*|glaucoma|przepuklin\w*|hernia\w*|osteoporo\w*|dyskopat\w*|rwa kulszow\w*|rwe kulszow\w*|sciatica|choroba przewlekla)\b/ }
]);
/** Not a condition: praise, a measured pulse, somebody else in the family. */
const HARMLESS = /\b(?:(?:strong|healthy|good) heart|(?:zdrowe|mocne|silne) serc\w*|serc\w* (?:mam |jest )?(?:zdrow\w*|mocne|silne)|heart (?:rate|is (?:fine|healthy|good|strong))|(?:z )?calego serca|tetn\w* serca|zabieg\w* kosmet\w*)\b/g;
const RELATIVE = /\b(?:ojciec|ojca|matka|matki|tata|taty|w rodzinie|rodzice|rodzicow|zona|zony|partnerka|partnerki|father|mother|dad|mom|wife|family history)\b/;
const YEARS = /\b(?:(?:\d+|kilka|pare|wiele|dwa|dwie|trzy|cztery|piec|dziesiec|several|two|three|four|five|ten|many) (?:lat|lata|years?)(?: temu| po| ago)?|lat temu|years? ago|dawno|as a child|w dziecinstwie)\b/, YEAR = /\b(?:19|20)\d\d\b/g;
const OVER = /\b(?:wyleczon\w*|zagojon\w*|healed|fully recovered|pelna sprawnosc)\b/;
const old = (text, now) => YEARS.test(text) || OVER.test(text) || (text.match(YEAR) ?? []).some(year => Number(year) < now.getFullYear() - 1);

/** Every condition the text states: [{ id, level, clause }]. */
export function healthConditions(text, { now = new Date() } = {}) {
  const found = [];
  for (const clause of clausesOf(text)) {
    const parts = readParts(clause), whole = parts.map(part => part.text).join(' ');
    for (const part of parts) {
      const own = part.text.replace(HARMLESS, ' '); if (!own.trim() || RELATIVE.test(own)) continue;
      for (const row of CONDITIONS) if (row.re.test(own) && !(row.dated && old(whole, now))) found.push({ id: row.id, level: row.level, clause });
      const pressure = /\b(?:cisnieni\w*|blood pressure|bp)\b.*?\b(\d{3})(?: \w{1,4}){0,2} (\d{2,3})\b/.exec(own);
      if (pressure && (Number(pressure[1]) >= 140 || Number(pressure[2]) >= 90)) found.push({ id: 'blood_pressure', level: 'clearance', clause });
    }
  }
  return found;
}
export const needsClearance = texts => [texts].flat().flatMap(text => healthConditions(text)).find(row => row.level === 'clearance') ?? null;
export const CLEARANCE_NOTE = Object.freeze({
  pl: 'W profilu jest stan, przy którym wysiłek najpierw uzgadnia się z lekarzem (np. choroba serca, nadciśnienie, ciąża, połóg, świeża operacja)',
  en: 'The profile names a condition for which training is first agreed with a doctor (for example heart disease, high blood pressure, pregnancy, the weeks after birth, a recent operation)' });
