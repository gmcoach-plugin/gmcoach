// 744/B: after a workout the performed sets are compared with the plan and every exercise gets one concrete suggestion for the
// next such workout: keep, add, subtract or correct the 1RM. Reps in reserve are never guessed: the API does not report them,
// so without an answer of the user there is one click question. One weaker workout never changes the plan; that needs the same
// result twice. Smart RM stays; the user sets the kg on the machine (Customize only on request).
import { titleKey } from './exercise-rotation.mjs';
import { floorKg } from './rotation-loads.mjs';
import { isOneSided } from './catalog-types.mjs';
import { currentMachine, maxOf } from './machine-limits.mjs'; // 745

export const EFFORTS = ['easier', 'as_planned', 'harder', 'dont_know'];
const LB = 2.2046226218, round = value => Math.round(value * 10) / 10;
const percentOf = label => Number(/(\d{1,3})% 1RM/.exec(String(label ?? ''))?.[1]) || null;
const loadOf = label => { const hit = /([\d.]+) (kg|lb)/.exec(String(label ?? '')); return hit ? { value: Number(hit[1]), unit: hit[2] } : null; };
const toKg = (value, unit) => unit === 'lb' ? value / LB : value;

function plannedSets(exercise) {
  return (exercise.sets ?? []).map(set => { const load = loadOf(set.displayLoad), seconds = set.unit === 'seconds' || set.unit === 'sec'; return { seconds, side: set.side ?? 0, amount: Number(set.rawWorkValue ?? set.reps ?? set.targetCount), percent: percentOf(set.displayLoad), kg: load && load.value > 0 ? toKg(load.value, load.unit) : null, unknown: !['reps', 'seconds', 'sec'].includes(set.unit) }; });
}
export function performedSets(exercise) {
  return (exercise.sets ?? []).map(set => {
    const seconds = set.unit === 'seconds' || set.unit === 'sec', value = seconds ? set.elapsedSeconds ?? set.reps : set.reps, unit = set.summaryWeightUnit ?? set.weightUnit;
    const weight = set.summaryWeight > 0 ? set.summaryWeight : set.weightMax > 0 ? set.weightMax : null;
    return { seconds, side: set.side ?? 0, amount: Number.isFinite(value) ? value : null, target: Number(set.targetCount) || null, kg: weight && ['kg', 'lb'].includes(unit) ? toKg(weight, unit) : null };
  });
}
/** Exact variant first, then the catalog exercise, then the name; every performed exercise is used once, in plan order. */
export function matchExercises(plan, performed) {
  const left = [...performed], take = test => { const index = left.findIndex(test); return index < 0 ? null : left.splice(index, 1)[0]; };
  const found = new Map();
  for (const same of [(p, d) => p.actionLibraryId > 0 && p.actionLibraryId === d.actionLibraryId, (p, d) => p.groupId > 0 && p.groupId === d.groupId, (p, d) => titleKey(p.name) && titleKey(p.name) === titleKey(d.name)])
    plan.forEach((exercise, index) => { if (!found.has(index)) { const hit = take(done => same(exercise, done)); if (hit) found.set(index, hit); } });
  return { rows: plan.map((exercise, index) => ({ exercise, done: found.get(index) ?? null })), extra: left };
}
const average = list => list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;

/** Facts only, no advice. kgRatio near 0.5 or 2 means one cable against both, so it is not read as a different weight. */
export function compareExercise(exercise, done) {
  const plan = plannedSets(exercise), sets = done ? performedSets(done) : [], worked = sets.filter(set => set.amount > 0);
  const unclear = plan.some(set => set.unknown || !(set.amount > 0)) || worked.some(set => set.seconds !== plan[0]?.seconds);
  const facts = { exercise: exercise.name, actionLibraryId: exercise.actionLibraryId ?? null, groupId: exercise.groupId ?? null, unit: plan[0]?.seconds ? 'seconds' : 'reps', plannedSets: plan.length, doneSets: worked.length, skippedSets: Math.max(0, plan.length - worked.length), percent1RM: plan.map(set => set.percent).find(Boolean) ?? null };
  const planned = plan.map(set => set.kg).filter(Boolean), used = worked.map(set => set.kg).filter(Boolean);
  const plannedKg = average(planned), usedKg = average(used), ratio = plannedKg && usedKg ? usedKg / plannedKg : null;
  const perCable = ratio !== null && (Math.abs(ratio - 0.5) <= 0.03 || Math.abs(ratio - 2) <= 0.12);
  // sets are compared in order inside each side: a skipped last set never moves the others
  let short = 0, over = 0, firstShort = false; const bySide = new Map();
  for (const set of plan) bySide.set(set.side, [...(bySide.get(set.side) ?? []), set]);
  for (const [side, list] of bySide) { const own = worked.filter(set => set.side === side), real = own.length || side === 0 ? own : worked.filter(set => set.side === 0);
    list.forEach((set, index) => { const got = real[index]; if (!got) return; const gap = set.amount - got.amount, limit = set.seconds ? set.amount * 0.1 : Math.max(1, set.amount * 0.1); if (gap > limit) { short++; if (index === 0) firstShort = true; } else if (gap < -limit) over++; }); }
  return { ...facts, plannedWork: plan.map(set => set.amount), doneWork: worked.map(set => set.amount), shortSets: short, overSets: over, firstSetShort: firstShort,
    plannedKg: plannedKg && round(plannedKg), usedKg: usedKg && round(usedKg), kgComparison: ratio === null ? 'unknown' : perCable ? 'one-vs-both-cables' : ratio > 1.07 ? 'heavier' : ratio < 0.93 ? 'lighter' : 'as-planned',
    result: !done || !worked.length ? 'skipped' : unclear ? 'unclear' : short || worked.length < plan.length ? 'short' : 'done' };
}

const TEXT = {
  pl: {
    keep: 'utrzymaj', add: 'dołóż', subtract: 'odejmij', fix_1rm: 'popraw 1RM', none: 'bez oceny',
    skipped: 'Ćwiczenie pominięte: ciężar bez zmian, bo nie ma czego ocenić.', unclear: 'Speediance nie podał serii w tej samej jednostce co plan; bez oceny.',
    ask: 'Serie zrobione zgodnie z planem. O dołożeniu zdecyduje zapas powtórzeń, którego Speediance nie zapisuje.',
    askShort: 'Zabrakło powtórzeń albo serii. Nie wiadomo, czy przez ciężar.',
    lighterPlan: 'Lżejszy trening, zgodnie z planem: na jego podstawie nie zmieniaj ciężaru. W następnym zwykłym treningu wróć do ciężaru z planu.',
    asPlanned: 'Plan wykonany i zapas zgodny z planem: ciężar jest dobry, dalszą progresję daje plan.',
    atLimit: max => 'Zapas większy niż w planie, ale maszyna daje najwyżej ' + max + ' kg: zostaw ciężar i dołóż 1–2 powtórzenia.',
    easier: kg => 'Zapas większy niż w planie: następnym razem ustaw na maszynie ' + (kg ? 'ok. ' + kg + ' kg' : 'o 2,5–5% więcej') + '.',
    harderDone: 'Powtórzenia zrobione, ale zapas mniejszy niż w planie: następnym razem nie dokładaj.',
    once: 'Jeden słabszy trening to nie powód do zmiany planu. Powtórz ten sam ciężar; jeśli pierwsza seria znów będzie za ciężka, odejmij 5% na maszynie.',
    twice: kg => 'Drugi raz z rzędu poniżej planu: ustaw ' + (kg ? 'ok. ' + kg + ' kg' : 'o 5% mniej') + ' i zostaw resztę planu.',
    fixUp: (kg, rm) => 'Zrobione z planowanym zapasem przy wyraźnie większym ciężarze, więc 1RM na koncie jest za niskie. Szacunek z tego treningu: ok. ' + rm + ' kg 1RM; do czasu poprawy ustawiaj ręcznie ok. ' + kg + ' kg.',
    fixDown: (kg, rm) => 'Drugi raz z rzędu ciężar musiał być mniejszy niż z %1RM, więc 1RM na koncie jest za wysokie. Szacunek: ok. ' + rm + ' kg 1RM; ustawiaj ok. ' + kg + ' kg.',
    lighterOnce: 'Ciężar był mniejszy niż w planie. Jednorazowo to nie powód do zmiany; następnym razem spróbuj planowanego.',
    noLoad: 'Ćwiczenie bez ciężaru: trzymaj dawkę z planu.',
    question: 'Ile powtórzeń zapasu zostało w ostatnich seriach względem planu?', options: ['Więcej niż w planie (mogłem zrobić 2+ więcej)', 'Tyle, ile w planie', 'Mniej albo do upadku', 'Nie pamiętam'],
    scope: 'Odpowiedź dotyczy ćwiczeń z needsAnswer; różne odpowiedzi podaj osobno.', unknownEffort: 'Bez informacji o zapasie: utrzymaj ciężar i zwróć uwagę na zapas następnym razem.'
  },
  en: {
    keep: 'keep', add: 'add', subtract: 'subtract', fix_1rm: 'correct 1RM', none: 'not rated',
    skipped: 'Exercise skipped: the weight stays, there is nothing to rate.', unclear: 'Speediance did not report the sets in the unit of the plan; not rated.',
    ask: 'Sets done as planned. Whether to add weight depends on the reps in reserve, which Speediance does not store.',
    askShort: 'Reps or sets were missing. It is not known whether the weight was the reason.',
    lighterPlan: 'A lighter workout, as planned: do not change the weight because of it. Return to the planned weight in the next normal workout.',
    asPlanned: 'Plan done with the planned reserve: the weight is right, the plan itself gives the progression.',
    atLimit: max => 'More reserve than planned, but the machine gives at most ' + max + ' kg: keep the weight and add 1–2 reps.',
    easier: kg => 'More reserve than planned: next time set ' + (kg ? 'about ' + kg + ' kg' : '2.5–5% more') + ' on the machine.',
    harderDone: 'Reps done, but with less reserve than planned: do not add weight next time.',
    once: 'One weaker workout is no reason to change the plan. Repeat the same weight; if the first set is too heavy again, take 5% off on the machine.',
    twice: kg => 'Below the plan twice in a row: set ' + (kg ? 'about ' + kg + ' kg' : '5% less') + ' and leave the rest of the plan.',
    fixUp: (kg, rm) => 'Done with the planned reserve at a clearly higher weight, so the account 1RM is too low. Estimate from this workout: about ' + rm + ' kg 1RM; until it is corrected set about ' + kg + ' kg by hand.',
    fixDown: (kg, rm) => 'The weight had to be lower than the %1RM twice in a row, so the account 1RM is too high. Estimate: about ' + rm + ' kg 1RM; set about ' + kg + ' kg.',
    lighterOnce: 'The weight was lower than planned. Once is no reason for a change; try the planned weight next time.',
    noLoad: 'Exercise without weight: keep the planned dose.',
    question: 'How many reps in reserve were left in the last sets compared with the plan?', options: ['More than planned (I could do 2+ more)', 'As planned', 'Fewer or to failure', 'I do not remember'],
    scope: 'The answer covers the exercises with needsAnswer; give different answers separately.', unknownEffort: 'Without information about the reserve: keep the weight and watch the reserve next time.'
  }
};
const weak = facts => facts && ['short'].includes(facts.result), light = facts => facts?.kgComparison === 'lighter';

/** effort: one of EFFORTS or undefined; earlier: facts of the same exercise in earlier workouts, newest first. */
export function adviseExercise(facts, { effort, earlier = [], language = 'pl' } = {}) {
  const t = TEXT[language] ?? TEXT.pl, out = (verdict, reason, extra = {}) => ({ verdict, label: t[verdict], reason, planChange: false, ...extra });
  if (facts.result === 'skipped') return out('none', t.skipped);
  if (facts.result === 'unclear') return out('none', t.unclear);
  if (!facts.percent1RM && !facts.plannedKg && !facts.usedKg) return out('keep', t.noLoad);
  const base = facts.usedKg ?? facts.plannedKg, prior = earlier.find(row => row && !['skipped', 'unclear'].includes(row.result));
  const oneRm = facts.usedKg && facts.percent1RM ? floorKg(facts.usedKg * 100 / facts.percent1RM) : null, shown = facts.usedKg ? floorKg(facts.usedKg) : null;
  if (facts.result === 'short') {
    if (effort === 'easier') return out('keep', t.once); // ended early for another reason than the weight
    if (weak(prior)) return out('subtract', t.twice(base ? floorKg(base * 0.95) : null), { planChange: true, ...(base ? { nextKg: floorKg(base * 0.95) } : {}) });
    return effort === undefined && !facts.firstSetShort && facts.shortSets === 0 ? out('keep', t.once + ' ' + t.askShort) : out('keep', t.once);
  }
  if (light(facts)) {
    if (light(prior) && oneRm && effort !== 'easier') return out('fix_1rm', t.fixDown(shown, oneRm), { estimatedOneRepMaxKg: oneRm, nextKg: shown, planChange: false });
    return out('keep', t.lighterOnce);
  }
  if (effort === undefined) return out('keep', t.ask, { needsAnswer: true });
  if (effort === 'dont_know') return out('keep', t.unknownEffort);
  if (effort === 'harder') return out('keep', t.harderDone);
  if (facts.kgComparison === 'heavier' && oneRm) return out('fix_1rm', t.fixUp(shown, oneRm), { estimatedOneRepMaxKg: oneRm, nextKg: shown });
  if (effort === 'easier') { const max = maxOf(currentMachine(), isOneSided(facts.groupId) || facts.oneSided === true), next = base ? Math.max(floorKg(base * 1.05), floorKg(base) + (base <= 10 ? 0.5 : 1)) : null;
    if (next > max) return out('keep', t.atLimit(max), { nextKg: Math.min(max, floorKg(base)) }); // 745: not above the machine
    return out('add', t.easier(next), { ...(next ? { nextKg: next } : {}), planChange: prior?.result === 'done' && prior.overSets > 0 }); }
  return out('keep', t.asPlanned);
}

/**
 * plan: exercises of the saved template (baseline view); performed/earlier: planning views of the workout and of earlier ones, newest first.
 * effort: answer for all; efforts: {[actionLibraryId]: answer}.
 */
export function reviewWorkout({ plan, performed, earlier = [], effort, efforts = {}, lighter = false, language = 'pl' }) {
  const t = TEXT[language] ?? TEXT.pl, now = matchExercises(plan, performed), before = earlier.map(list => matchExercises(plan, list).rows);
  const rows = now.rows.map(({ exercise, done }, index) => {
    const facts = compareExercise(exercise, done), past = before.map(list => list[index].done ? compareExercise(exercise, list[index].done) : null);
    // 745: a deload or a lighter day is easier on purpose; it says nothing about the weight of the next normal workout
    if (lighter && !['skipped', 'unclear'].includes(facts.result)) return { ...facts, verdict: 'keep', label: t.keep, reason: t.lighterPlan, planChange: false };
    return { ...facts, ...adviseExercise(facts, { effort: efforts[exercise.actionLibraryId] ?? effort, earlier: past, language }) };
  });
  const asked = rows.filter(row => row.needsAnswer);
  return { rows, extraExercises: now.extra.map(row => row.name), summary: { plannedSets: rows.reduce((sum, row) => sum + row.plannedSets, 0), doneSets: rows.reduce((sum, row) => sum + row.doneSets, 0), skippedExercises: rows.filter(row => row.result === 'skipped').map(row => row.exercise) },
    ...(asked.length ? { question: { text: t.question, exercises: asked.map(row => row.exercise), note: t.scope, options: EFFORTS.map((value, index) => ({ value, label: t.options[index] })) } } : {}) };
}
