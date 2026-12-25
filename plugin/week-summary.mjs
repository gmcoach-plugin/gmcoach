// 745: the week in a few lines. Pure function over data read once by the caller: calendar rows, session rows with their exercises and
// the nutrition the user has reported. Nothing is guessed: what was not read is named, and there is exactly one piece of advice.
import { addDays } from './missed-workout.mjs';
import { isLighterName } from './cycle-template-names.mjs';
import { performedSets } from './workout-correction.mjs';
import { epleyE1rm } from './body-progress.mjs';

export const weekRange = (today, week = 'current') => { const monday = addDays(today, -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) - (week === 'previous' ? 7 : 0)); return { from: monday, to: addDays(monday, 6) }; };
const PUSH = new Set(['chest_press', 'narrow_press', 'push_up', 'chest_fly', 'shoulder_press', 'lateral_raise', 'front_raise', 'triceps_overhead', 'triceps_pushdown', 'triceps_kickback', 'triceps_dip', 'triceps_lying', 'triceps_extension']);
const PULL = new Set(['vertical_pull', 'horizontal_pull', 'high_row', 'rear_row', 'straight_arm_pull', 'rear_fly', 'face_pull', 'upright_row', 'shrug', 'elbow_flexion']);
const MUSCLES = { pecs: 'klatka', chest: 'klatka', lats: 'plecy', back: 'plecy', 'upper back': 'plecy', traps: 'kaptury', 'front delts': 'barki przód', 'side delts': 'barki bok', 'rear delts': 'barki tył', shoulders: 'barki', biceps: 'biceps', triceps: 'triceps', forearms: 'przedramiona', quads: 'czworogłowe', hamstrings: 'dwugłowe uda', glutes: 'pośladki', calves: 'łydki', adductors: 'przywodziciele', abs: 'brzuch', core: 'brzuch', obliques: 'skośne' };
const TEXT = {
  pl: {
    lightWeek: 'Tydzień lżejszy, zgodnie z planem: niższych ciężarów nie liczę jako spadku formy.', lightSome: n => 'Lżejsze treningi zgodnie z planem: ' + n + '; pominięte w ocenie postępu.', lightAdvice: 'Lżejszy tydzień zrobił swoje. W następnym wróć do ciężarów z planu; świeże nogi to nie powód, by dokładać ponad plan.',
    done: (done, planned) => planned ? 'Zrobione ' + done + ' z ' + planned + ' zaplanowanych treningów.' : 'W kalendarzu nie było własnych treningów na ten tydzień.', extra: n => ' Do tego ' + n + ' poza planem.', left: n => ' Do końca tygodnia: ' + n + '.',
    advice: { none: 'Zacznij od jednego krótkiego treningu. Najtrudniejsza seria to ta z wstawaniem z kanapy.', missed: name => 'Wybierz nowy dzień dla opuszczonego treningu' + (name ? ' „' + name + '”' : '') + '. Sztanga nie obrazi się za spóźnienie.', drop: 'Kilka ćwiczeń poszło słabiej niż wcześniej: w następnym tygodniu nie dokładaj ciężaru i zadbaj o sen.', pull: 'Dodaj 2–3 serie wiosłowania albo ściągania: plecy proszą o równy podział.', push: 'Dodaj 2–3 serie wyciskania: klatka i barki dostały mniej niż plecy.', good: 'Trzymaj ten rytm i zapisany w planie progres. Nudne? Trochę. Skuteczne? Bardzo.', noData: 'Bez odczytanych serii nie oceniam postępu; spróbuj podsumowania jeszcze raz później.', going: 'Zrób to, co zostało w planie na ten tydzień, i niczego nie dokładaj na zapas.' }
  },
  en: {
    lightWeek: 'A lighter week, as planned: the lower weights are not counted as a loss of form.', lightSome: n => 'Lighter workouts, as planned: ' + n + '; left out of the progress.', lightAdvice: 'The lighter week did its job. Next week return to the planned weights; fresh legs are no reason to go beyond the plan.',
    done: (done, planned) => planned ? done + ' of ' + planned + ' planned workouts done.' : 'There were no own workouts in the calendar this week.', extra: n => ' Plus ' + n + ' outside the plan.', left: n => ' Left this week: ' + n + '.',
    advice: { none: 'Start with one short workout. The hardest set is getting off the sofa.', missed: name => 'Pick a new day for the missed workout' + (name ? ' "' + name + '"' : '') + '. The barbell does not mind waiting.', drop: 'Several exercises were weaker than before: do not add weight next week and look after your sleep.', pull: 'Add 2–3 sets of rows or pulldowns: your back asks for a fair share.', push: 'Add 2–3 sets of presses: chest and shoulders got less than your back.', good: 'Keep this rhythm and the progression of the plan. Boring? A little. Effective? Very.', noData: 'Without the sets I do not judge progress; try the summary again later.', going: 'Do what is left in this week\'s plan and do not add anything extra.' }
  }
};
const keyOf = exercise => exercise.actionLibraryId > 0 ? 'v' + exercise.actionLibraryId : exercise.groupId > 0 ? 'g' + exercise.groupId : null;

/** The best result of one exercise in one session and its number of sets (a round of both sides = one set). */
function sessionExercise(exercise) {
  const sets = performedSets(exercise).filter(set => set.amount > 0), sides = new Map();
  for (const set of sets) sides.set(set.side, (sides.get(set.side) ?? 0) + 1);
  const loaded = sets.filter(set => !set.seconds && set.kg > 0), top = loaded.length ? Math.max(...loaded.map(set => set.kg)) : null, e1 = Math.max(0, ...loaded.map(set => epleyE1rm(set.kg, set.amount) ?? 0)) || null;
  return { sets: sides.size ? Math.max(...sides.values()) : 0, kg: top === null ? null : Math.round(top * 10) / 10, reps: top === null ? null : Math.max(...loaded.filter(set => set.kg === top).map(set => set.amount)), e1 };
}

/**
 * calendar: rows of calendarRows() for the week; sessions: [{date, kind, name, exercises|null, partial}] from historyFrom to the end of
 * the week, each read once; traitsOf(exercise) → {muscle, family, title}|null.
 */
export function buildWeekSummary({ week, today, historyFrom, calendar = [], sessions = [], traitsOf = () => null, nutrition = null, sessionsKnown = true, unreadSessions = 0, language = 'pl' }) {
  const t = TEXT[language] ?? TEXT.pl, inWeek = row => row.date >= week.from && row.date <= week.to, mine = sessions.filter(inWeek), before = sessions.filter(row => row.date < week.from);
  const own = calendar.filter(inWeek), finished = own.filter(row => row.kind === 'completed'), open = own.filter(row => row.kind === 'custom-reservation'), missed = open.filter(row => row.date < today), ahead = open.filter(row => row.date >= today);
  const planned = finished.length + open.length, total = sessionsKnown ? Math.max(mine.length, finished.length) : finished.length, extra = Math.max(0, total - finished.length);
  const read = mine.filter(row => row.exercises), unread = mine.length - read.length, muscles = new Map(), side = { push: 0, pull: 0 }, best = new Map(); let unknownSets = 0;
  // a deload or a lighter day is easier on purpose: its sets count as work, its weights neither as a drop nor as the reference of the next week
  const namesOf = session => session.name ? [session.name] : calendar.filter(row => row.date === session.date && row.kind === 'completed').map(row => row.name);
  const isLight = session => { const list = namesOf(session); return list.length > 0 && list.every(isLighterName); };
  const planDone = sessionsKnown ? mine.filter(row => row.kind === 'program') : finished, lightDone = planDone.filter(isLight), lightWeek = lightDone.length > 0 && lightDone.length === planDone.length && open.every(row => isLighterName(row.name));
  const earlier = new Map();
  for (const session of before) if (!isLight(session)) for (const exercise of session.exercises ?? []) { const key = keyOf(exercise), row = key && sessionExercise(exercise); if (!row || (!row.e1 && !row.kg)) continue; const old = earlier.get(key) ?? { kg: 0, e1: 0, last: null }; earlier.set(key, { kg: Math.max(old.kg, row.kg ?? 0), e1: Math.max(old.e1, row.e1 ?? 0), last: !old.last || session.date >= old.last.date ? { date: session.date, e1: row.e1 } : old.last }); }
  for (const session of read) for (const exercise of session.exercises) {
    const row = sessionExercise(exercise), traits = traitsOf(exercise), key = keyOf(exercise); if (!row.sets) continue;
    if (traits?.muscle) { const name = language === 'en' ? traits.muscle : MUSCLES[traits.muscle] ?? traits.muscle; muscles.set(name, (muscles.get(name) ?? 0) + row.sets); } else unknownSets += row.sets;
    if (PUSH.has(traits?.family)) side.push += row.sets; if (PULL.has(traits?.family)) side.pull += row.sets;
    if (!key || !row.kg || isLight(session)) continue;
    const old = best.get(key); best.set(key, { name: traits?.title ?? exercise.name, kg: Math.max(old?.kg ?? 0, row.kg), reps: !old || row.kg > old.kg ? row.reps : old.reps, e1: Math.max(old?.e1 ?? 0, row.e1 ?? 0) });
  }
  const compared = [...best].map(([key, row]) => ({ ...row, was: earlier.get(key) })).filter(row => row.was);
  const records = compared.filter(row => row.kg > row.was.kg || (row.e1 > 0 && row.was.e1 > 0 && row.e1 > row.was.e1 * 1.005)).map(row => ({ exercise: row.name, best: row.kg + ' kg × ' + row.reps, kind: row.kg > row.was.kg ? 'weight' : 'estimated_1rm', previousBestKg: row.was.kg }));
  const trend = compared.filter(row => row.e1 > 0 && row.was.last?.e1 > 0).map(row => ({ name: row.name, change: Math.round((row.e1 / row.was.last.e1 - 1) * 1000) / 10 })), up = trend.filter(row => row.change >= 1).sort((a, b) => b.change - a.change), down = trend.filter(row => row.change <= -3);
  const all = side.push + side.pull, enough = all >= 10, over = ahead.length === 0;
  const advice = missed.length ? ['missed_workout', t.advice.missed(missed[0].name)] : !total && !ahead.length ? ['start', t.advice.none] : total && !read.length ? ['no_data', t.advice.noData] : lightWeek && !ahead.length ? ['light_week', t.lightAdvice] : down.length >= 2 && down.length > up.length ? ['recover', t.advice.drop] : over && enough && side.push > side.pull * 1.6 ? ['more_pull', t.advice.pull] : over && enough && side.pull > side.push * 1.6 ? ['more_push', t.advice.push] : ahead.length ? ['finish_week', t.advice.going] : ['keep', t.advice.good];
  const gaps = [...(!sessionsKnown ? ['Raport treningów Speediance był niedostępny; liczby pochodzą tylko z kalendarza.'] : []), ...(unread ? ['Bez serii (Speediance ich nie zwrócił): ' + unread + ' trening(i) tygodnia.'] : []), ...(read.some(row => row.partial) ? ['Część serii jest niepełna; liczby serii mogą być zaniżone.'] : []), ...(unknownSets ? ['Bez rozpoznanej partii: ' + unknownSets + ' serii.'] : []),
    ...(!before.some(row => row.exercises && !isLight(row)) && read.some(row => !isLight(row)) ? ['Brak wcześniejszych treningów do porównania, więc bez postępu i rekordów.'] : []), ...(unreadSessions ? ['Pominięto ' + unreadSessions + ' starszych treningów, by nie obciążać Speediance.'] : []), ...(nutrition ? [] : ['Brak danych o żywieniu podanych przez użytkownika.'])];
  return { week, headline: t.done(finished.length, planned) + (extra ? t.extra(extra) : '') + (ahead.length ? t.left(ahead.length) : ''),
    ...(lightDone.length ? { lighterNote: lightWeek ? t.lightWeek : t.lightSome(lightDone.length) } : {}),
    workouts: { planned, doneFromPlan: finished.length, outsidePlan: extra, missed: missed.map(row => ({ date: row.date, name: row.name })), stillAhead: ahead.map(row => ({ date: row.date, name: row.name })) },
    setsPerMuscle: read.length ? Object.fromEntries([...muscles].sort((a, b) => b[1] - a[1])) : null, balance: all ? { pushSets: side.push, pullSets: side.pull } : null,
    progress: compared.length ? { comparedExercises: compared.length, up: up.slice(0, 3).map(row => row.name + ' +' + row.change + '%'), down: down.slice(0, 3).map(row => row.name + ' ' + row.change + '%'), basis: 'szacowane 1RM względem ostatniego wcześniejszego treningu' } : null,
    records: records.slice(0, 5), ...(compared.length ? { recordsScope: 'najlepszy wynik od ' + historyFrom + ', nie rekord życiowy' } : {}), advice: { code: advice[0], text: advice[1] }, nutrition, missingData: gaps };
}
