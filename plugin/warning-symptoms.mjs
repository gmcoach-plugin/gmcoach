// 745: one dictionary of warning symptoms for the plan, the lighter day, the calibration session and the exercise swap, plus the part
// that reads what the user denies ("nie mam bólu w klatce ani zawrotów głowy"). A warning symptom always stops; nothing confirms it away.
export function normalizeText(text) {
  return String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[łŁ]/g, 'l').toLocaleLowerCase('pl-PL').replace(/[^\p{L}\p{N}*]+/gu, ' ').trim().replace(/\s+/g, ' ');
}
export const clausesOf = text => String(text ?? '').replace(/\s*\(deklaracja użytkownika\)/giu, '').replace(/\?\s*(?=(?:nie|no|brak)\s*(?:[.!;\n]|$))/giu, ' ').replace(/(?<!\p{L})(anything|everything|all) but(?!\p{L})/giu, '$1 except').split(/(?:[.!?;\n]+|(?<!\p{L})(?:but|however|although|ale|jednak|jednakże|natomiast|lecz|za to|choć|chociaż)(?!\p{L}))/iu).map(part => part.trim()).filter(Boolean);
/** Comma parts of a clause; "i nie …", "a nie …" and an exception ("oprócz …") start their own part. */
export const partsOf = clause => clause.split(/[,()]+|(?<!\p{L})(?:i|a|and)\s+(?=(?:nie|not)(?!\p{L}))|(?<!\p{L})(?=(?:oprócz|oprocz|poza|tylko nie|except|apart from|other than|z wyjątkiem|z wyjatkiem)\s)/iu).map(part => part.trim()).filter(Boolean);

// ---------- typing errors ----------
// Only long key words, one letter off (two in words of ten letters and more); a word the dictionaries know already stays as it is.
const KEYWORDS = ('palpitacje palpitations kolatanie arytmia arrhythmia omdlenie omdlenia zemdlalem zemdlalam zawroty dusznosc dusznosci dretwienie dretwieje mrowienie piersiowej piersiowa dizziness fainting fainted numbness tingling breathlessness '
  + 'nadcisnienie nadcisnienia hypertension pressure pregnant pregnancy rozrusznik migotanie przedsionkow pacemaker fibrillation cisnienie '
  + 'przysiady przysiadow wykroki wykrokow wyciskanie wyciskania zabronil zabronila zabronione zabroniony zabronine zakazane zakazany wykluczone odradzil przeciwwskazane unikac forbidden prohibited deadlift deadlifts squatting contraindicated').split(' ');
const KNOWN = new Set(KEYWORDS), STEMS = /^(?:przysiad|wykrok|wycisk|zabron|zakaz|wyklucz|odradz|przeciwwsk|unik|deadlift|squat|cisnieni|nadcisnieni|dretw|zdretw|mrow|mdl|omdl|zemdl|piersi|zawrot|duszno|kolat|zabran)/;
function closeTo(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return false;
  let before = null, last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) { const row = [i]; for (let j = 1; j <= b.length; j += 1) { row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1); } before = last; last = row; }
  return last[b.length] <= most;
}
const fixTypos = text => text.split(' ').map(token => token.length < 7 || KNOWN.has(token) || STEMS.test(token) ? token : KEYWORDS.find(word => word[0] === token[0] && word.length >= 7 && closeTo(token, word, word.length >= 10 && token.length >= 10 ? 2 : 1)) ?? token).join(' ');

// ---------- what is denied ----------
const NEGATOR = /^(?:nigdy )?(?:zadn(?:ych|ego|ej|e|a)|zero|nie (?:jestem w|choruje na|cierpie na|mam|ma|mialem|mialam|odczuwam|czuje|miewam|zglaszam|wystepuj\w*|stwierdzono|bylo)|brak|bez|without|no|never|denies|deny|not in|not|cannot|(?:do|does|did|have|has) not|(?:don|doesn|didn|haven|hasn) t|dont|doesnt)(?= |$)/;
const POLISH = /^(?:nigdy|zadn|zero|nie|brak|bez)/;
const PROBLEM = /^(?:bol|bole|bolu|bolow|bolami|bolem|pains?|aches?|uraz\w*|kontuzj\w*|injur\w*|ograniczen\w*|restrictions?|limitations?|przeciwwskazan\w*|contraindications?|problem\w*|issues?|dolegliwosc\w*|objaw\w*|symptoms?|zawrot\w*|dizz\w*|omdl\w*|faint\w*|duszno\w*|breathless\w*|kolatan\w*|palpitations?|kluci\w*|ucisk\w*|dretwien\w*|mrowien\w*|numb\w*|tingling|zlaman\w*|fractures?|niedowlad\w*|oslabien\w*|weakness|hurt|hurts|klopot\w*|chorob\w*|schorze\w*|disease\w*|conditions?|zawal\w*|arytmi\w*|arrhythmi\w*|nadcisnieni\w*|hypertension|ciaz\w*|pregnan\w*|operacj\w*|surger\w*|cukrzyc\w*|diabetes|astm\w*|asthma|nudnosc\w*|nausea)$/;
const FILLER = /^(?:zadn\w*|nigdy|ever|any|known|current|currently|obecnie|teraz|juz|aktualnie|ani|i|lub|albo|oraz|or|nor|and|w|we|of|in|the|my|to|have|had|has|feel|get|experience|glow\w*|klat\w*|piersiow\w*|chest|serc\w*|heart|stawow\w*|joint|miesni\w*|muscle|kolan\w*|knees?|bark\w*|shoulders?|plec\w*|lower|back|kregoslup\w*|lokc\w*|lokiec|elbows?|nadgarst\w*|wrists?|biod\w*|hips?|kost\w*|ankles?|szyi|neck|nocn\w*|night|zdrowotn\w*|health|ruchow\w*|przewlekl\w*|chronic|powazn\w*|serious|major|istotn\w*|wiekszych|high|blood|pressure|a|z|ze|on|na)$/;
/** Nominative = a new statement, not a denied one: "nie mam urazów i ból w klatce". */
const NOMINATIVE = /^(?:bol|bole|zawroty|omdlenie|omdlenia|dusznosc|kolatanie|klucie|ucisk|dretwienie|mrowienie|niedowlad|zlamanie|zawal|arytmia|nadcisnienie|ciaza)$/, GENITIVE = /^(?:bolu|bolow|zawrotow|omdlen|kolatania|klucia|dretwienia|mrowienia|urazow|kontuzji|ograniczen|przeciwwskazan|problemow|dolegliwosci)$/;
const LINK = /^(?:ani|or|nor|lub|albo)$/, AND = /^(?:i|oraz|and)$/;
/** Whole phrases that deny a complaint by a verb. */
const DENIED_VERB = /\b(?:(?:nic )?nie (?:mnie |mi |juz |sie |nic )*(?:pobolewa\w*|bol(?:i|a|al|ala|alo|aly)|kluj\w*|dretwiej\w*|mdlej\w*|trace (?:czucia|przytomnosci)|promieniuj\w*)|nie (?:sprawia\w*|powoduj\w*|wywoluj\w*|daj\w*|robi\w*)(?: mi)?(?: zadn\w+)? (?:bol\w*|problem\w*|dolegliwosci|klopot\w*)|(?:don t|doesn t|do not|does not|never) (?:cause|give)(?: me)?(?: any)? (?:pain|problems?|issues?|trouble)|(?:cause|causes|gives?)(?: me)? no (?:pain|problems?|issues?|trouble)|nothing (?:hurts|is wrong)|(?:doesn t|does not|don t|do not|didn t|did not|never|no longer|not) hurt(?:s|ing)?|pain free|(?:nic mi nie|nic nie) (?:dolega|boli))\b/g;
function consume(tokens, start, { polish, carried = false }) {
  let at = start, end = start, problem = false;
  for (; at < tokens.length; at += 1) {
    const token = tokens[at], linked = LINK.test(tokens[at - 1] ?? '');
    if (PROBLEM.test(token)) { if (polish && NOMINATIVE.test(token) && (problem || carried) && !linked) break; if (!polish && problem && tokens[at - 1] === 'and') break; problem = true; end = at + 1; }
    else if (FILLER.test(token)) { if (problem && !LINK.test(token) && !AND.test(token)) end = at + 1; }
    else break;
  }
  return problem ? end : start;
}
/** The parts of one clause without what the user denies: [{ raw, text, denied }]. */
export function readParts(clause) {
  const raw = partsOf(clause), normal = raw.map(part => fixTypos(normalizeText(part).replace(/\s*\*\s*/g, ' '))); let carry = null;
  return raw.map((part, index) => {
    let text = normal[index], denied = false;
    const verbless = text.replace(DENIED_VERB, ' '); if (verbless !== text) { denied = true; text = verbless.trim().replace(/\s+/g, ' '); }
    // "ból w klatce: nie", "zawroty głowy nie występują"
    const after = /^(.*\S) (?:nie(?: wystepuj\w+| mam| ma| dotycz\w+)?|brak|no|none)$/.exec(text);
    if (after) { const tokens = after[1].split(' '); if (consume(tokens, 0, { polish: false }) === tokens.length) return { raw: part, text: '', denied: true }; }
    const tokens = text.split(' ').filter(Boolean), kept = []; let open = null;
    if (carry && tokens.length) {
      const first = tokens.find(token => PROBLEM.test(token)), listed = normal.slice(index).some(row => /\b(?:ani|or|nor|lub)\b/.test(row));
      if (listed || GENITIVE.test(first ?? '')) { const end = consume(tokens, 0, { ...carry, carried: !listed }); if (end) { tokens.splice(0, end); denied = true; if (!tokens.length) open = carry; } }
    }
    for (let i = 0; i < tokens.length;) {
      const hit = NEGATOR.exec(tokens.slice(i).join(' '));
      if (hit) {
        const next = i + hit[0].split(' ').length, polish = POLISH.test(hit[0]), end = consume(tokens, next, { polish });
        if (end > next) { denied = true; i = end; if (i >= tokens.length) open = { polish }; continue; }
      }
      kept.push(tokens[i]); i += 1;
    }
    carry = open;
    return { raw: part, text: kept.join(' '), denied };
  });
}

// ---------- warning symptoms ----------
const F = '(?: (?:mnie|mi|mam|miewam|czuje|odczuwam|pojawia|sie|w|we|za|z|na|okolic\\w*|obrebie|srodku|lewej|prawej|stronie|czasem|czasami|czesto|bardzo|troche|lekko|lekki|silny|silnie|uczucie|feeling|sensation|rwie|pod|za|mocno|nagly|nagle|ciagle|znowu|dzis|wczoraj|strasznie|kiedys|piersiowa|piersiowej|in|my|the|is|feels?|on|across|behind|between|a|of|i|have|get|had|some|sometimes|often|really|very))';
const HURT = '(?:bol(?:i|a|al|ala|alo|u|e|ow|em|esny|esna|esnosc)?|kluj\\w*|kuj(?:e|a)|kulo|klul\\w*|ciezar\\w*|heav\\w*|sciesk\\w*|sciesn\\w*|kluci\\w*|piecze|pieczeni\\w*|pali|pala|palil\\w*|palac\\w*|paleni\\w*|burn\\w*|crush\\w*|ci?sni\\w*|cisnie\\w*|rozpier\\w*|ucisk\\w*|uciska\\w*|scisk\\w*|gniec\\w*|dlawi\\w*|dyskomfort\\w*|pressure|tight\\w*|squeez\\w*|hurt\\w*|ach(?:e|es|ing)|pain\\w*|discomfort)';
const CHEST = '(?:klat(?:ka|ki|ce|ke|a|y|e)|klacie|piersiach|piersi(?! (?:mies|dziec|kurcz|indy))|mostk\\w*|sternum|breast ?bone|serc\\w*|serduch\\w*|heart|chest(?! (?:press|fly|flyes?|flys|day|exercis\\w*|muscles?|supported|workout\\w*|dips?)))';
const LIMB = '(?:rek\\w*|barku? i rek\\w*|lydk\\w*|przedrami\\w*|posladk\\w*|calf|calves|rece|ramion\\w*|ramieni\\w*|nog\\w*|stop\\w*|dlon\\w*|palc\\w*|arms?|legs?|hands?|foot|feet|fingers?|toes?)';
export const WARNING_SYMPTOMS = Object.freeze([
  { id: 'chest_pain', pl: 'ból, ucisk lub kłucie w klatce piersiowej', en: 'chest pain, pressure or tightness', re: new RegExp(`\\b(?:${HURT}${F}{0,5} ${CHEST}|${CHEST}${F}{0,5} ${HURT}|angina|dlawica|(?:ucisk\\w*|scisk\\w*|pressure|tight\\w*)(?: \\w+){0,2} (?:zadysz\\w*|duszno\\w*|breathless\\w*)|(?:zadysz\\w*|duszno\\w*)(?: \\w+){0,2} (?:ucisk\\w*|scisk\\w*))\\b`) },
  { id: 'palpitations', pl: 'kołatanie serca', en: 'palpitations', re: /\b(?:kolata\w*(?: \w+){0,2} serc\w*|serduch\w*(?: \w+){0,3} (?:przeskak\w*|wali|kolacz\w*|stan\w*)|serc\w*(?: \w+){0,3} (?:przeskak\w*|staje|zamiera|gubi)|arytmi\w*|arrhythm\w*|niemiarow\w*|heart(?: \w+)? (?:races|racing|skips?|skipping|jumps)|serc\w*(?: \w+){0,2} (?:kolacz\w*|kolata\w*|wali|trzepocz\w*)|kolacz\w*(?: \w+){0,2} serc\w*|kolatani\w*|nierown\w*(?: \w+)? serc\w*|palpitation\w*|palpitacj\w*|serc\w*(?: \w+){0,3} (?:nierown\w*|dziwnie)|(?:nierown\w*|dziwnie)(?: \w+){0,3} serc\w*|(?:racing|irregular|fluttering) heart\w*|heart(?: is)? (?:racing|flutter\w*|pounding|skips))\b/ },
  { id: 'fainting', pl: 'omdlenie lub zawroty głowy', en: 'fainting or dizziness', re: /\b(?:omdl\w*|omdlew\w*|z?emdl\w*|mdlej\w*|mdlal\w*|zaslab\w*|slabo mi|(?:robi|zrobilo|jest) mi sie slabo|faint\w*|(?:pass|passed|passing|black|blacked) out|blackouts?|light ?headed\w*|(?:utrat\w*|trac\w*|strac\w*)(?: \w+){0,2} przytomnosc\w*|(?:loss of|lost|losing) consciousness|zawrot\w*|mroczk\w*|kreci (?:mi )?sie(?: mi)? w glowie|(?:widz\w*|widzenie) podwojn\w*|(?:zaburzeni\w*|utrat\w*) widzeni\w*|trac\w* wzrok|(?:double|blurred|blurry|tunnel) vision|(?:ciemno|czarno)(?: \w+){0,4} (?:przed oczami|w oczach)|(?:robi|zrobilo)(?: \w+){0,2} (?:ciemno|czarno)|(?:ciemno|czarno)(?: \w+){0,2} (?:robi|zrobilo)|(?:goes|went|going|turns?) (?:black|dark)|(?:see|seeing|saw) stars|krec\w*(?: \w+){0,2} (?:glow\w*|w glowie)|dizz\w*|vertigo|zamrocz\w*|film(?: \w+){0,2} urwal\w*)\b/ },
  { id: 'breathlessness', pl: 'duszność', en: 'shortness of breath', re: /\b(?:duszno\w*|dusze sie|brak\w*(?: mi)? (?:tchu|oddechu|powietrza)|nie moge (?:zlapac|zaczerpnac) (?:tchu|oddechu|powietrza)|(?:trudno|ciezko)(?: mi)?(?: sie)? oddych\w*|(?:trudnosci|problem\w*) z oddychaniem|short\w* of breath|breathless\w*|out of breath at rest|zadysz\w*(?: \w+){0,2} (?:w spoczynku|bez wysilku|na lezaco)|zatyka mnie|(?:brakuje|braklo)(?: \w+){0,2} (?:tchu|oddechu|powietrza)|krotki\w* oddech\w*|splycon\w* oddech\w*|(?:trouble|difficulty|problems?) breathing|(?:can t|cannot|can not) (?:breathe|catch my breath))\b/ },
  { id: 'pain_to_left_arm', listed: false, pl: 'ból idący do lewej ręki lub żuchwy', en: 'pain going to the left arm or the jaw', re: /\b(?:bol\w*|pain|ache)(?: \w+){0,4} (?:lew\w* (?:rek\w*|rami\w*)|zuchw\w*|szczek\w*|left arm|jaw)\b|\b(?:szczek\w*|zuchw\w*|jaw)(?: \w+){0,4} (?:bol\w*|hurts?|pain|ache\w*)\b(?<!\b(?:w|in) (?:my |the )?(?:lew\w* (?:rek\w*|rami\w*)|left arm))/ },
  { id: 'lost_feeling', listed: false, pl: 'nagła utrata czucia ręki lub nogi', en: 'sudden loss of feeling in an arm or a leg', re: new RegExp(`\\b(?:brak\\w* czucia|(?:utrat\\w*|trac\\w*|strac\\w*) czuci\\w*|nie (?:mam|czuje) (?:czucia|${LIMB})|(?:loss of|lost|losing|no) (?:feeling|sensation)|(?:can t|cannot|can not|don t) feel (?:my )?${LIMB})\\b`) },
  { id: 'numbness', watch: true, pl: 'drętwienie, mrowienie lub utrata czucia', en: 'numbness, tingling or loss of feeling', re: new RegExp(`\\b(?:z?dretw\\w*|s?cierpn\\w*|mrowien\\w*|mrowi\\w*|numb\\w*|tingl\\w*|pins and needles|brak\\w* czucia|(?:utrat\\w*|trac\\w*|strac\\w*|zaburzeni\\w*) czuci\\w*|nie (?:mam|czuje) (?:czucia|${LIMB})|(?:loss of|lost|losing|no) (?:feeling|sensation)|(?:can t|cannot|can not|don t) feel (?:my )?${LIMB})\\b`) },
  { id: 'weakness', pl: 'nagłe osłabienie lub niedowład', en: 'sudden weakness or paralysis', re: new RegExp(`\\b(?:niedowlad\\w*|paraliz\\w*|paralys\\w*|paralyz\\w*|nagl\\w* (?:oslabien\\w*|utrat\\w*)|oslabien\\w* (?:w )?${LIMB}|sudden weakness|${LIMB} weakness|weakness in(?: \\w+){0,2} ${LIMB}|${LIMB}(?: \\w+){0,3} (?:slabni\\w*|oslabl\\w*|trac\\w* sil\\w*|odmawi\\w*|gets? weak|goes weak|gave (?:way|out)|gives? (?:way|out))|slabni\\w*(?: \\w+){0,2} ${LIMB}|opad\\w*(?: \\w+){0,2} stop\\w*|stop\\w* opada\\w*|(?:foot|wrist) drop|nog\\w*(?: \\w+)? ucieka\\w*|trac\\w* sil\\w*(?: \\w+)? ${LIMB}|(?:can t|cannot) (?:move|lift) my ${LIMB}|nagl\\w* slab\\w*|${LIMB}(?: \\w+)? (?:suddenly|went|goes) (?:\\w+ )?weak|(?:face|facial)(?: \\w+)? droop\\w*|droop\\w* face|opad\\w*(?: \\w+)? (?:kacik\\w*|twarz\\w*))\\b`) },
  { id: 'cauda_equina', pl: 'utrata kontroli pęcherza lub jelit, drętwienie krocza', en: 'loss of bladder or bowel control, numbness in the groin', re: /\b(?:nietrzyman\w*|incontinen\w*|popuszcz\w*(?: \w+){0,2} (?:mocz\w*|kal\w*|stolec)|(?:wet|wetting|soil\w*) my ?self|(?:nie (?:kontroluj\w*|trzymam|panuj\w*|czuje)|trac\w*|utrat\w*|strac\w*|brak\w*)(?: \w+){0,3} (?:pecherz\w*|jelit\w*|moczu|mocz|stolc\w*|kalu)|(?:loss|lost|losing|no|can t|cannot)(?: \w+){0,3} (?:bladder|bowels?)|(?:pecherz\w*|jelit\w*|bladder|bowels?)(?: \w+){0,3} (?:nie dziala\w*|bez kontroli|not working)|saddle (?:numb\w*|an\w*esthesia)|(?:dretw\w*|brak\w* czucia|numb\w*)(?: \w+){0,3} (?:kroc\w*|posladk\w*|siodel\w*|groin|crotch|saddle|genital\w*)|(?:kroc\w*|groin|crotch)(?: \w+){0,3} (?:dretw\w*|numb\w*))\b/ },
  { id: 'clot', pl: 'spuchnięta, gorąca łydka', en: 'a swollen, hot calf', re: /\b(?:lydk\w*(?: \w+){0,3} (?:spuch\w*|opuch\w*|goraca|czerwona)|(?:spuch\w*|opuch\w*|goraca)(?: \w+){0,2} lydk\w*|(?:calf|calves)(?: \w+){0,3} (?:swollen|hot|red)|(?:swollen|hot)(?: \w+){0,2} (?:calf|calves))\b/ },
  { id: 'blood', pl: 'krew w moczu', en: 'blood in the urine', re: /\b(?:krew|krwi|krwist\w*|blood)(?: \w+){0,3} (?:mocz\w*|sikach|urine|pee)\b/ },
  { id: 'reported', listed: false, pl: 'objaw alarmowy', en: 'a warning symptom', re: /\bobjaw alarmowy\b/ },
  { id: 'reported_unsure', listed: false, watch: true, pl: 'objaw do wyjaśnienia', en: 'a symptom to check', re: /\bobjaw do wyjasnienia\b/ },
  { id: 'radiating_pain', watch: true, pl: 'ból promieniujący', en: 'radiating pain', re: new RegExp(`\\b(?:bol\\w*(?: \\w+){0,3} (?:idzie|schodzi|leci|ciagnie|przechodzi|strzela|biegnie|ucieka)(?: \\w+){0,3} ${LIMB}|(?:pain|ache)(?: \\w+){0,3} (?:goes|going|runs|running|travels|travelling|moves|spreads|shooting)(?: \\w+){0,3} ${LIMB})\\b|` + /\b(?:promieni\w*|radiat\w*|(?:pain|bol\w*)(?: \w+){0,3} (?:spread\w*|shoot\w*|rozchodz\w*)|pain (?:down|into) (?:my |the )?(?:left |right )?(?:arms?|legs?|jaw)|shooting pains?)\b/.source) },
  { id: 'night_pain', watch: true, pl: 'ból nocny', en: 'pain at night', re: /\b(?:bol\w*(?: \w+){0,3} (?:nocn\w*|noc|nocy|noca|budz\w*)|nocn\w* bol\w*|(?:w nocy|noca)(?: \w+){0,3} bol\w*|budz\w*(?: \w+){0,3} bol\w*|night(?: time)? pains?|pain\w*(?: \w+){0,3} (?:at|every|during the) night|(?:pain|hurts)(?: \w+){0,2} wakes?|wakes? me(?: \w+){0,3} pain)\b/ },
  { id: 'severe_headache', pl: 'nagły, silny ból głowy lub wymioty', en: 'a sudden severe headache or vomiting', re: /\b(?:wymiot\w*|vomit\w*|(?:siln\w*|nagl\w*|gwaltown\w*|najgorsz\w*|najsilniejsz\w*|piorunuj\w*) bol\w* glowy|bol\w* glowy(?: \w+){0,2} (?:przy|podczas|po) (?:wysilk\w*|trening\w*|cwicz\w*)|(?:sudden|severe|thunderclap|worst)(?: \w+)? headache\w*|headaches?(?: \w+)? (?:when|during|after) (?:i )?(?:exercis\w*|train\w*|exertion|lift\w*))\b/ },
  { id: 'fracture', watch: true, pl: 'złamanie lub obrzęk po urazie', en: 'a fracture or swelling after an injury', re: /\b(?:zlaman\w*|zlamal\w*|fractur\w*|broken (?:bone|arm|leg|wrist|ankle|rib|foot|hand)s?|(?:obrzek\w*|opuchl\w*|opuchni\w*|spuch\w*)(?: \w+){0,3} po (?:uraz\w*|kontuzj\w*|upadku)|(?:swelling|swollen)(?: \w+){0,3} after (?:an |the |my )?(?:injury|fall))\b/ }
]);
const HEALED = /\b(?:wyleczon\w*|zagojon\w*|zrosni\w*|zrosl\w*|healed|fully recovered)\b/, NOT_HEALED = /\b(?:nie|not|never|niedo\w*|czesciowo|partly|prawie|almost)(?: \w+){0,2} (?:wyleczon\w*|zagojon\w*|zrosni\w*|zrosl\w*|healed|recovered)\b/;
/** The first warning symptom the text states, or null: { id, clause }. Denied symptoms and a healed fracture do not count. */
/** A limb that fell asleep is no warning symptom. */
const SLEPT_ON = /\b(?:po (?:spaniu|przespaniu|snie|lezeniu|siedzeniu|przebudzeniu)|przespa\w*|przeleza\w*|zasiedzi\w*|(?:after|from) sleep\w*|slept (?:on|funny|wrong)|sleeping on)\b/;
/** Every warning symptom: watch = known and stable it only needs care, so the user is asked once; the others stop loading by default. */
export function symptomsOf(text) {
  const out = [];
  for (const clause of clausesOf(text)) {
    const parts = readParts(clause), whole = parts.map(part => part.text).join(' '), healed = HEALED.test(whole) && !NOT_HEALED.test(whole);
    for (const part of parts) for (const row of WARNING_SYMPTOMS) if (row.re.test(part.text) && !(row.id === 'fracture' && healed) && !(row.id === 'numbness' && SLEPT_ON.test(whole))) out.push({ id: row.id, clause, ...(row.watch ? { watch: true } : {}) });
  }
  return out.sort((x, y) => Number(x.watch === true) - Number(y.watch === true));
}
/** The most serious one, or null. */
export const warningSymptom = text => symptomsOf(text)[0] ?? null;
/** "Zbadane, lekarz pozwolił na trening": the user's own words that a doctor agreed. */
const AGREED = /\b(?:(?:lekarz|kardiolog|ortopeda|neurolog|fizjoterapeut\w*|specjalist\w*)(?: \w+){0,3} (?:pozwol\w*|pozwala\w*|zgodzi\w*|zgadza\w*|dopusci\w*)|(?:mam zgode|za zgoda|ze zgoda|zgoda) (?:od )?(?:lekarz\w*|kardiolog\w*|ortoped\w*|neurolog\w*|specjalist\w*)|(?:cleared|approved) by (?:my |a |the )?(?:doctor|physician|cardiologist|gp)|(?:doctor|physician|cardiologist|gp)(?: \w+){0,2} (?:cleared|allowed|approved|allows))\b/;
export const doctorAgreed = text => clausesOf(text).some(clause => { const plain = normalizeText(clause); return AGREED.test(plain) && !/\b(?:nie|bez|brak|not|no|without|never|didn t|hasn t)\b/.test(plain); });
/** The same list as a sentence for the questions of the swap. */
export const symptomList = language => WARNING_SYMPTOMS.filter(row => row.listed !== false).map(row => language === 'en' ? row.en : row.pl).join(', ');
