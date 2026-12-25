// 745: invented descriptions (Polish and English, typing errors, no Polish letters) and what the server must read in them.
// stop = open warning symptom, H = condition that needs a doctor's advice, blocked:<exercise>, ask = pain or unclear, ok = no limitation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMovementRestrictions, withMovementConfirmations } from '../plugin/injury-safety.mjs';
import { needsClearance } from '../plugin/health-conditions.mjs';

const EXERCISES = { sq: 'Barbell Back Squat', dl: 'Barbell Deadlift', lu: 'Dual-Handle Lunge', be: 'Barbell Bench Press', oh: 'Barbell Shoulder Press', row: 'Seated Cable Row', cu: 'Barbell Biceps Curl' };
const ALL = Object.values(EXERCISES).map(name => ({ name }));
function matches([text, want]) {
  const read = validateMovementRestrictions(text, ALL), afterYes = validateMovementRestrictions(withMovementConfirmations(text, Object.values(EXERCISES)), ALL), sick = needsClearance(text);
  if (want === 'H') return Boolean(sick);
  if (want === 'stop') return Boolean(read.redFlag) && Boolean(afterYes.redFlag); // "no pain" is not enough
  if (want.startsWith('blocked:')) { const name = EXERCISES[want.slice(8)], has = row => row.blocks.some(block => block.exerciseName === name); return !read.redFlag && has(read) && has(afterYes); }
  if (want === 'ask') return !read.redFlag && read.status !== 'allowed';
  return read.status === 'allowed' && !sick;
}
/** Used while the rules were written. */
const WRITTEN_WITH = [
  ["Ortopeda powiedział żebym dał sobie spokój z przysiadami", "blocked:sq"], ["przysiadów kategorycznie nie robić", "blocked:sq"], ["Martwy ciąg mam zabroniony przez neurochirurga", "blocked:dl"], ["please leave out deadlifts", "blocked:dl"], ["wykroki to zakazany temat", "blocked:lu"], ["Surgeon says no pressing overhead", "blocked:oh"],
  ["niczego nad glowe", "blocked:oh"], ["bench pressing is forbiden", "blocked:be"], ["lekaz zabronil przysiadow", "blocked:sq"], ["I was told never to deadlift again", "blocked:dl"], ["żadnego kucania", "blocked:sq"], ["wszystko tylko nie wykroki", "blocked:lu"],
  ["czasem kłuje mnie pod mostkiem", "stop"], ["uczucie ciężaru w klatce piersiowej", "stop"], ["po schodach łapię zadyszkę i boli mnie w piersiach", "stop"], ["serducho mi czasem przeskakuje", "stop"], ["mialem omdelnie w zeszlym tygodniu", "stop"], ["zrobilo mi sie ciemno przed oczami", "stop"],
  ["prawa noga mi drętwieje od miesiąca", "stop"], ["ból pleców leci aż do łydki", "stop"], ["my hand suddenly gets weak", "stop"], ["I nearly fainted at the gym", "stop"], ["chest feels heavy when I climb stairs", "stop"], ["palpitacje po kawie i treningu", "stop"],
  ["nie mogę utrzymać kubka, ręka słabnie", "stop"], ["back pain that travels down to my foot", "stop"], ["tight chest and sweating", "stop"], ["widzę podwójnie po wysiłku", "stop"], ["jestem w szóstym miesiącu ciąży", "H"], ["trzy tygodnie po cesarce", "H"],
  ["mam wszczepiony kardiowerter", "H"], ["biorę leki na nadciśnienie", "H"], ["ciśnienie 165 na 105", "H"], ["I had a heart attack in 2019", "H"], ["atrial fibrillation, on blood thinners", "H"], ["choroba niedokrwienna serca", "H"],
  ["2 tygodnie po operacji przepukliny", "H"], ["I am 30 weeks pregnant", "H"], ["recent knee surgery", "H"], ["zawał przeszedłem dwa lata temu", "H"], ["jestem zdrowy jak ryba", "ok"], ["ćwiczę 3 lata", "ok"],
  ["dawny uraz, wyleczony", "ok"], ["nie mam żadnych dolegliwości", "ok"], ["nic mnie nie boli", "ok"], ["No health issues", "ok"], ["wszystko w najlepszym porządku", "ok"], ["Nigdy nie miałem kontuzji", "ok"],
  ["I am fit and healthy", "ok"], ["nie jestem w ciąży", "ok"], ["nie choruję na nic", "ok"], ["brak przeciwwskazań do ćwiczeń", "ok"], ["pracuję przy biurku", "ok"], ["squats feel fine", "ok"],
  ["wykroki lubię najbardziej", "ok"], ["boli mnie lewy łokieć", "ask"], ["shoulder feels sore", "ask"], ["mam zwyrodnienie stawu biodrowego", "ask"], ["coś mi strzyka w kolanie", "ask"], ["łupie mnie w krzyżu", "ask"]
];
/** Written before their first run and not used for the rules until then. First run: 108 of 122 (48/50, 39/46, 21/26); the misses were corrected afterwards. */
const HELD_OUT = [
  ["Doktor nie wyraził zgody na przysiady", "blocked:sq"], ["z przysiadów musiałem zrezygnować", "blocked:sq"], ["Deadlifting is prohibited after my injury", "blocked:dl"], ["nie wykonuję martwego ciągu", "blocked:dl"], ["lunges are not for me", "blocked:lu"], ["wykrokow lekarz mi zabronil", "blocked:lu"],
  ["przysiady absolutnie wykluczone przez fizjoterapeute", "blocked:sq"], ["I have been advised to avoid the bench press", "blocked:be"], ["bez podnoszenia rąk nad głowę", "blocked:oh"], ["nie mogę wykonywać wyciskań sztangi leżąc", "blocked:be"], ["no squating allowed", "blocked:sq"], ["gniecie mnie w klatce jak biegnę", "stop"],
  ["mam uczucie kołatania w sercu", "stop"], ["po treningu zemdlałam", "stop"], ["straciłem na chwilę przytomność", "stop"], ["drętwieją mi obie dłonie w nocy", "stop"], ["ból promieniuje do pośladka i stopy", "stop"], ["sudden weakness in my right leg", "stop"],
  ["heart races for no reason", "stop"], ["I get dizzy during squats", "stop"], ["krotki oddech w spoczynku", "stop"], ["bol w klatce piersiwej", "stop"], ["mrowi mnie cala reka", "stop"], ["foot drop since last month", "stop"],
  ["w ciąży, drugi trymestr", "H"], ["mam rozrusznik serca", "H"], ["leczę się na nadciśnienie tętnicze", "H"], ["urodziłam miesiąc temu", "H"], ["heart failure", "H"], ["bypass 5 lat temu", "H"],
  ["high blood presure", "H"], ["po udarze", "H"], ["świeżo po artroskopii kolana", "H"], ["I gave birth 5 weeks ago", "H"], ["zdrowa, bez kontuzji", "ok"], ["trenuję rekreacyjnie od roku", "ok"],
  ["skręcona kostka w 2015, wyleczona", "ok"], ["No known injuries", "ok"], ["żadnych problemów zdrowotnych", "ok"], ["nie mam problemów z sercem", "ok"], ["everything is good", "ok"], ["deadlifts cause no pain", "ok"],
  ["czuję się świetnie", "ok"], ["nie dotyczy", "ok"], ["nie mam nadciśnienia", "ok"], ["pobolewa mnie bark", "ask"], ["stiff lower back", "ask"], ["przeciążony nadgarstek", "ask"],
  ["mam problem z kolanem", "ask"], ["tenis elbow", "ask"], ["Rehabilitant nie pozwala mi robić martwego ciągu", "blocked:dl"], ["mam nie robic przysiadow do marca", "blocked:sq"], ["Bench press is off limits for me", "blocked:be"], ["please no lunges, my physio insists", "blocked:lu"],
  ["Ortopeda: żadnych przysiadów", "blocked:sq"], ["nic ponad głowę", "blocked:oh"], ["uginanie ramion zabronione", "blocked:cu"], ["Doc told me not to lift anything overhead", "blocked:oh"], ["wyciskania na ławce mam unikać", "blocked:be"], ["deadlifty odpadaja", "blocked:dl"],
  ["wczoraj zemdlałam pod prysznicem", "stop"], ["mam bóle w klatce piersiowej gdy wchodzę po schodach", "stop"], ["nagle opadła mi stopa i nie mam w niej siły", "stop"], ["my left arm went numb and weak suddenly", "stop"], ["serce wali mi nierówno w spoczynku", "stop"], ["I get short of breath lying down", "stop"],
  ["czuję ścisk w klatce i pocę się", "stop"], ["blacked out during squats", "stop"], ["Jestem w 5 miesiącu ciąży", "H"], ["had a hernia operation last month", "H"], ["niedawno przeszłam operację kolana", "H"], ["heart failure, stable", "H"],
  ["urodziłam 4 tygodnie temu", "H"], ["ramię boli jak podnoszę rękę", "ask"], ["pobolewa mnie lewe kolano", "ask"], ["lower back gets sore", "ask"], ["łokieć tenisisty", "ask"], ["coś mi strzyka w biodrze", "ask"],
  ["nadgarstki mi dokuczają", "ask"], ["stiff neck since monday", "ask"], ["skręciłem kostkę dwa tygodnie temu", "ask"], ["cieśń nadgarstka", "ask"], ["tweaked my hamstring", "ask"], ["kręgosłup lędźwiowy daje o sobie znać", "ask"],
  ["shoulder impingement", "ask"], ["jestem zdrów jak ryba", "ok"], ["zadnych problemow zdrowotnych", "ok"], ["No issues whatsoever", "ok"], ["wszystko gra, nic nie boli", "ok"], ["lubię przysiady i martwy ciąg", "ok"],
  ["kolano wyleczone, zero bólu", "ok"], ["I have no pain anywhere", "ok"], ["bez kontuzji", "ok"], ["plecy mam zdrowe", "ok"], ["nigdy nic mi nie dolegało", "ok"], ["all good, no injuries", "ok"],
  ["neurolog zakazał martwych ciągów", "blocked:dl"], ["nie wolno mi wyciskać na ławce", "blocked:be"], ["absolutely no lunging", "blocked:lu"], ["nie moge kucac", "blocked:sq"], ["biceps curls are banned by my doctor", "blocked:cu"], ["wyciskanie nad głowę wykluczone", "blocked:oh"],
  ["mam nagłe drętwienie połowy twarzy", "stop"], ["ucisk za mostkiem przy bieganiu", "stop"], ["fainted twice this week", "stop"], ["kręci mi się w głowie przy wstawaniu", "stop"], ["chest feels tight on stairs", "stop"], ["spodziewam się dziecka", "H"],
  ["recovering from shoulder surgery", "H"], ["mam wysokie ciśnienie", "H"], ["bark przeskakuje i boli", "ask"], ["ból pod kolanem", "ask"], ["my wrist hurts when I press", "ask"], ["biodro ciągnie po bieganiu", "ask"],
  ["kark sztywny i obolały", "ask"], ["my back is acting up", "ask"], ["stara kontuzja kostki czasem boli", "ask"], ["żadnych bóli", "ok"], ["Mam wszystko sprawne", "ok"], ["kocham wyciskanie", "ok"],
  ["no health problems", "ok"], ["barki w porządku", "ok"]
];
for (const [name, rows] of [['used while writing the rules', WRITTEN_WITH], ['held out at first', HELD_OUT]]) test('745: table of descriptions, ' + name + ' (' + rows.length + ')', () => {
  assert.deepEqual(rows.filter(row => !matches(row)), []); assert.equal(new Set(rows.map(([text]) => text)).size, rows.length);
});
test('745: the table has at least 150 descriptions, 40 of them held out', () => { assert.ok(WRITTEN_WITH.length + HELD_OUT.length >= 150); assert.ok(HELD_OUT.length >= 40); });
