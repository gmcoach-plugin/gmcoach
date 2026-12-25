// 745: what a sentence about limitations says about the movement or the body part it names. A forbidden movement and an unclear
// direction are never settled by an answer about pain. Input text comes from readParts (already without denied complaints).
import { normalizeText, readParts } from './warning-symptoms.mjs';

/** "nie są zakazane", "nie ma zakazu", "nie muszę unikać" = allowed */
const DOUBLE_NEGATION = /\b(?:nie (?:sa |jest |byly |byl |mam |ma |musze |trzeba |powinienem |powinnam )?(?:juz )?(?:zakaz\w*|zabron\w*|zabran\w*|przeciwwskaz\w*|wyklucz\w*|odradz\w*|unik\w*|rezygn\w*|ogranicz\w*|omij\w*)|not (?:forbidden|prohibited|banned|contraindicated|avoid\w*)|no need to avoid|(?:don t|do not) (?:need|have) to avoid)\b/g;
const PROHIBITED = /\b(?:zakaz\w*|zabron\w*|zabran\w*|unik\w*|wyklucz\w*|przeciwwskaz\w*|odradz\w*|odpad\w*|odpuszcz\w*|odpusc\w*|odpuszcza\w*|(?:dac|dal|dala|daj)(?: \w+)? spokoj|wykresl\w*|usunac|usun|usuncie|wyrzuc\w*|leave out|leave off|remove|drop(?! sets?\b)|delete|exclude\w*|z?rezygn\w*|wstrzym\w*|odstaw\w*|omij\w*|omin\w*|pomij\w*|pomin\w*|ogranicz\w*|niewskazan\w*|niedozwolon\w*|niemozliw\w*|avoid\w*|forbid\w*|forbad\w*|prohibit\w*|banned|contraindicat\w*|ruled out|off limits|off the table|no go|(?:is|are) out|stop \w+ing|stop \w+ \w+ing|quit|przesta\w*|skip|skipping|stopped|stay (?:away|off|clear)|advised against|told against|unable|impossible|restrict\w*|refrain\w*)\b/;
const NEGATED = /\b(?:nie|nic|niczego|nothing|zero|nigdy|ani|zadn\w*|not|never|nor|none|cannot|cant|dont|doesnt|shouldnt|wont|mustnt|(?:can|don|doesn|didn|shouldn|won|mustn|couldn|isn|aren) t)\b/;
const DOUBT = /\b(?:nie wiem|nie jestem pew\w*|nie pamietam|nie lubi\w*|nie przepada\w*|not sure|(?:don t|do not) (?:know|like|remember)|unsure|moze|maybe|chyba|perhaps|might|czy|whether)\b/;
const PERMITTED = /(?<!\b(?:nie|not|t|never) )\b(?:moge|wolno|mozna|robie|wykonuje|cwicze|pozwol\w*|pozwala\w*|dozwolon\w*|zezwol\w*|zezwala\w*|lubie|chce|can(?! t\b| not\b)|allowed|able|permitted|may(?! not\b)|cleared|fine|ok|okay|safe|like|want|w porzadku|bezpieczn\w*|kocham|uwielbiam|love|without restrictions?|great|good|swietnie|super|ulubion\w*|najbardziej|bez zarzutu)\b/;
/** "zalecił unikanie" recommends the prohibition; "zalecił przysiady" allows the movement. */
const ADVISED = /(?<!\b(?:nie|not|t|never) )\b(?:wskazan\w*|zalec\w*|recommend\w*)\b/;
const CONDITION = /\b(?:tylko|jedynie|wylacznie|only|jesli|jezeli|gdy|kiedy|dopoki|if|unless|when|lekk\w*|lzej\w*|light\w*|ostroz\w*|careful\w*|uwaz\w*|czasem|czasami|sometimes|bez|without|mniej|less)\b/;
const PAIN = /\b(?:pain\w*|hurt\w*|ach(?:e|es|ing)|sore|boli|bola|bolal\w*|bolac\w*|bolesn\w*|nasil\w*|bol|bolu|bole|bolow|bolem|dokucz\w*|dolega\w*)\b/;
const RESOLVED = /\b(?:ustapil\w*|ustal\w?|minal|minela|minelo|minely|przeszedl(?! operacj)|przeszla(?! operacj)|przeszlo|(?:juz|teraz|obecnie) (?:nie|ok|dobrze|w porzadku|wszystko ok|bez bolu|sprawn\w*)|not anymore|now (?:ok|fine)|wyleczon\w*|zagojon\w*|zniknal|zniknely|zniknela|resolved|healed|is gone|went away|gone away|fully recovered|no longer)\b/;
const NOT_RESOLVED = /\b(?:nie|not|t|never|czesciowo|partly|prawie|almost|chwilowo|na chwile|czasem|sometimes)(?: \w+){0,2} (?:ustap\w*|minal|minel\w*|przesz\w*|wyleczon\w*|zagojon\w*|znik\w*|resolved|healed|gone|recovered)\b|\b(?:wraca|wrocil\w*|nawrac\w*|nawrot\w*|returns?|came back|comes back|nadal|wciaz|still)\b/;
const HEALTHY = /^(?:nie|no|none|nope|nic|nie dotyczy|n a|zadn\w*|nie choruje(?: na nic)?|(?:jestem |czuje sie )?(?:calkowicie |w pelni |bardzo )?(?:zdrow\w*|sprawn\w*|dobrze|swietnie)(?: jak \w+)?|(?:i am |i m |feeling )?(?:very |perfectly |completely )?(?:healthy|fit|fine|well|good)(?: and (?:healthy|fit|well))?|(?:brak|zadnych) (?:istotnych|uwag|zastrzezen)|(?:wszystko|everything)(?: \w+){0,3} (?:ok|normie|porzadku|dobrze|good|fine|normal)|bez uwag|zadn\w* boli|(?:mam )?wszystko (?:mam )?(?:zdrow\w*|sprawn\w*)|(?:wszystko|all) gra|(?:nigdy )?nic mi (?:nigdy )?nie dolega\w*|(?!nie )(?:\w+ ){1,2}(?:mam|sa|jest) (?:zdrow\w*|sprawn\w*)|(?:nogi|noga|rece|reka|plecy|kolana|barki|reszta)(?: ciala)? (?:zdrow\w*|sprawn\w*)|no (?:comments|notes)|wszystko (?:ok|w porzadku|dobrze)|all good|nothing|nic (?:mi|mnie) nie jest|(?:nic )?(?:mi |mnie )?nie (?:boli|dolega|dokucza)(?: mnie| mi)?(?: nic)?|(?:wszystkie )?stawy (?:mam )?(?:zdrow\w*|sprawn\w*)|nothing (?:is )?wrong|mam (?:mocn\w*|siln\w*|zdrow\w*|sprawn\w*) (?:\w+)|(?:i have |my )?(?:strong|healthy) (?:knees|back|shoulders|heart|joints|legs|hips))$/;
/** Muscle soreness after training: asked about, but not a description nobody understands. */
const SORENESS = /\b(?:zakwas\w*|doms|sore (?:muscles?|chest|legs?|arms?|glutes|quads|back|shoulders?|hamstrings?|calves) (?:after|from)|muscle soreness)\b/;
const OVER_NOW = /^(?:juz|teraz|obecnie|dzis|now) (?:nie|ok|dobrze|w porzadku|wszystko ok|fine|sprawn\w*)$|^(?:nic(?: (?:mnie|mi))?|(?:mnie|mi) nic|not anymore|no longer)$/;
/** Ordinary facts that are no complaint; used only when the sentence names no pain, body complaint or prohibition. */
const ORDINARY = /\b(?:(?:po (?:spaniu|przespaniu|snie|przebudzeniu)|przespa\w*|after sleeping|slept (?:on|wrong))(?: \w+)*|(?:trenuj\w*|cwicz\w*|training|trained|lifting|train)(?: \w+){0,3} (?:lat|lata|rok\w*|miesi\w*|tygodni\w*|years?|months?)|poczatkujac\w*|zaawansowan\w*|beginner|intermediate|advanced|rekreacyjn\w*|prac\w*(?: \w+){0,2} (?:siedzac\w*|biur\w*|fizyczn\w*)|siedzac\w* prac\w*|desk job|office job|okular\w*|soczewk\w*|glasses|contact lenses|alergi\w*|allerg\w*|ulubion\w*|favou?rite|weak point|rozbudow\w*|priorytet\w*|(?:slab\w*|mal\w*|weak|small|lagging) (?:klat\w*|chest|nog\w*|legs|plec\w*|back|bark\w*|shoulders)(?: piersiow\w*)?|wieksz\w* klat\w*|strong heart|wegetarian\w*|wegan\w*|vegetarian|vegan)\b/;
const EXCEPT = /^(?:oprocz|poza|tylko nie|except|apart from|other than|z wyjatkiem) /;
/** "boli bark, ale nie przy wyciskaniu", "przy przysiadach nic", "przysiady bez bólu": this movement does not hurt; no prohibition. */
const PAINLESS = /^(?:(?:ale|lecz) )?(?:nie (?:przy|podczas|w trakcie|w)|not (?:when|during|while|with|on)) |^(?:przy|podczas|w trakcie|when|during|with) .+ (?:nic|nie|spokoj|ok|okay|fine|nothing|dobrze|w porzadku|no pain|bez bolu|jest ok)$|\b(?:bez bolu|bezbolesn\w*|bezproblemow\w*|pain free|painless\w*|without pain|no pain|nie boli|nie bola|doesn t hurt|don t hurt)$/;
const REGION_FORBIDDEN = /\b(?:bez|no|do not|don t|dont|cannot|can t|nie (?:obciaz\w*|robi\w*|wykon\w*|moge|wolno|cwicz\w*|jestem w stanie))\b/;

const SMALL = /\b(?:mnie|mi|mam|sie|moj\w*|my|i|me|a|an|the|to|of|for|and|or|oraz|albo|lub|w|we|z|ze|na|do|od|po|przy|podczas|trakcie|ruchu|ruchy|ruch|cwiczeni\w*|cwicz\w*|exercis\w*|movement\w*|robi\w*|robie\w*|wykon\w*|do|doing|did|while|during|when|with|in|on|at|it|is|are|be|been|tez|takze|also|bardzo|very|raczej|rather|troche|a bit|bit|little|juz|jeszcze|yet|still|nadal|teraz|now|zawsze|always|ciezk\w*|heavy|gleboki\w*|deep|duz\w*|mal\w*|small|big|ciezar\w*|weights?|obciazeni\w*|load|serii|serie|sets?|reps?|powtorze\w*|zakres\w*|range|dzien|day|trening\w*|training|workout\w*|plan\w*|lekarz\w*|doctor|fizjo\w*|physio\w*|powiedzial\w*|mowi\w*|said|says|kazal\w*|powinien\w*|powinnam|should|musze|must|trzeba|sztang\w*|barbell|hantl\w*|dumbbells?|maszyn\w*|machine|nogami|leg|legs|lezac|siedzac|stojac|bench|lawce|lawk\w*|glow\w*|overhead|wag\w*|kg|\d+)\b/g;
/** 745: what is left of a sentence about a movement besides the movement and ordinary words: "zatyka mnie przy przysiadach" → "zatyka". */
export const restOf = text => [PROHIBITED, NEGATED, DOUBT, PERMITTED, ADVISED, CONDITION, PAIN].reduce((rest, words) => rest.replace(new RegExp(words.source, 'g'), ' '), text).replace(SMALL, ' ').split(' ').filter(word => word.length > 3).join(' ');

/**
 * One clause → [{ raw, text, rules, regions, kind, prohibited }].
 * kind: forbidden | unclear (movement named, direction unclear) | region | open_prohibition | complaint | neutral | unknown
 */
export function readIntent(clause, { rulesOf, regionsOf }) {
  const parts = readParts(clause).map(({ raw, text, denied }) => {
    const rules = rulesOf(text), regions = regionsOf(text), row = { raw, text, rules, regions, kind: null, prohibited: false };
    const agreed = text.replace(DOUBLE_NEGATION, ' allowed ').replace(/\bno ((?:\w+ ){1,3})(?:allowed|permitted)\b/, 'not $1'), plain = agreed.replace(/\bunik\w* (?=bol)/g, ' ');
    const strong = PROHIBITED.test(plain) || EXCEPT.test(plain), doubt = DOUBT.test(plain), pain = PAIN.test(plain), permitted = PERMITTED.test(plain);
    const free = plain.replace(/\b(?:bez|without|no)\b(.*)$/, (all, rest) => rulesOf(rest).length ? ' not ' + rest : all), negated = NEGATED.test(free);
    if (EXCEPT.test(plain)) row.except = true;
    row.mild = SORENESS.test(text);
    // the denied words are already gone from the text ("przysiady bez bólu" → "przysiady"), so the raw part is read
    if (rules.length && !PROHIBITED.test(plain) && !doubt && PAINLESS.test(normalizeText(raw)) && !/\b(?:tylko|jedynie|only|jesli|jezeli|o ile|if|unless|dopoki)\b/.test(normalizeText(raw)) && !/\b(?:zabron\w*|zakaz\w*|wolno|moge)\b/.test(text)) { row.kind = 'neutral'; row.free = true; return row; }
    if (/^(?:\S+ ){1,3}nie dotycz[ya]$/.test(text) || !text || OVER_NOW.test(text) || HEALTHY.test(text)) row.kind = 'neutral';
    else if (RESOLVED.test(text) && !NOT_RESOLVED.test(text) && !strong && !(negated && !/\bno longer\b/.test(text))) row.kind = 'neutral';
    // "ból kolana po bieganiu": running and jumping are no exercises of the plan, the sore knee is what counts
    else if (rules.length && regions.length && !strong && !negated && !permitted && !doubt && rules.every(rule => ['running', 'jumping'].includes(rule?.id ?? rule))) { row.kind = pain ? 'forbidden' : 'region'; row.byPain = pain; if (!pain) row.rules = []; }
    else if (rules.length) {
      if (doubt) row.kind = 'unclear';
      else if (strong || negated) row.kind = permitted ? 'unclear' : 'forbidden';
      else if (pain) { row.kind = permitted ? 'unclear' : 'forbidden'; row.byPain = true; } // not a ban: it ends when it no longer hurts
      else if (CONDITION.test(plain)) row.kind = 'unclear';
      else if (permitted || denied || ADVISED.test(plain)) row.kind = 'neutral';
      else row.kind = 'named';
    } else if (regions.length) {
      row.prohibited = strong || REGION_FORBIDDEN.test(plain);
      row.kind = row.prohibited || pain ? 'region' : (denied || permitted) && !CONDITION.test(plain) ? 'neutral' : 'named';
    } else if (ORDINARY.test(plain) && !strong && !pain && !doubt) row.kind = 'neutral';
    else if (doubt) { row.kind = 'complaint'; row.onlyDoubt = !pain; }
    else if (strong || negated || REGION_FORBIDDEN.test(plain)) row.kind = 'open_prohibition';
    else if (pain) row.kind = 'complaint';
    else if ((denied || permitted) && !CONDITION.test(plain)) row.kind = 'neutral';
    else row.kind = 'unknown';
    return row;
  });
  // "Bolało mnie kolano, już nie", "dawny uraz, wyleczony": the closing words end the complaint before them, never a prohibition
  parts.forEach((row, index) => { if (index && row.kind === 'neutral' && !row.rules.length && !row.regions.length && (RESOLVED.test(row.text) || /^(?:juz|teraz|obecnie|now|not anymore)\b/.test(row.text)) && !NOT_RESOLVED.test(row.text)) for (const earlier of parts.slice(0, index)) if (['region', 'complaint', 'unknown', 'named'].includes(earlier.kind) && !earlier.rules.length && !earlier.prohibited) earlier.kind = 'neutral'; });
  // a list shares its verb: "zakaz: przysiady, wykroki", "przysiady, wykroki i martwy ciąg są zabronione", "przysiady, nie"
  const kinds = parts.map(row => row.kind), used = new Set();
  parts.forEach((row, index) => {
    if (row.except && row.rules.length && index && ['forbidden', 'open_prohibition'].includes(kinds[index - 1])) { row.kind = 'unclear'; return; }
    if (row.kind !== 'named') return;
    if (row.rules.length && /^(?:nie|no|not)$/.test(parts[index + 1]?.text ?? '')) { row.kind = 'forbidden'; return; }
    const usable = at => kinds[at] !== 'named' && kinds[at] !== 'unknown';
    let from = index - 1; while (from >= 0 && !usable(from)) from -= 1;
    if (from < 0) { from = index + 1; while (from < parts.length && !usable(from)) from += 1; }
    const source = parts[from], kind = kinds[from];
    if (row.rules.length) {
      const words = row.text.split(' ').length, shares = source && (kind === 'open_prohibition' || (kind === 'forbidden' && (words <= 4 || PROHIBITED.test(source.text) || NEGATED.test(source.text))));
      if (shares) { row.kind = 'forbidden'; used.add(from); } else row.kind = kind === 'neutral' && PERMITTED.test(source.text) ? 'neutral' : 'unclear';
    } else if (kind === 'neutral' && source.text === '' && from < index) row.kind = 'neutral';
    else { row.kind = 'region'; row.prohibited = kind === 'open_prohibition' || (kind === 'forbidden' && PROHIBITED.test(source.text)); if (kind === 'open_prohibition') used.add(from); }
  });
  for (const at of used) if (parts[at].kind === 'open_prohibition') parts[at].kind = 'neutral';
  // words next to an understood restriction ("Ból kolana, od roku") add nothing; alone they are asked about
  if (parts.some(row => ['forbidden', 'unclear', 'region', 'open_prohibition'].includes(row.kind))) for (const row of parts) if (row.kind === 'unknown' || row.onlyDoubt) row.kind = 'neutral';
  return parts;
}
