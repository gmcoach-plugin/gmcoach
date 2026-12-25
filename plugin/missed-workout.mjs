// 744/C: a planned workout that was not done → move, merge or skip, with the reason. Uses the days with training, the recovery gap
// between the same muscle groups, the user's days and time limit, the order of the sessions in the block and the deload.
// Only proposals: a date changes through speediance_schedule_saved_program (move_from) after consent.
import { classifyCalendarTemplateEntry } from './program-calendar.mjs';
import { parseTemplateName } from './cycle-template-names.mjs';

const DAY = 86_400_000, WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export const addDays = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);
const weekdayOf = date => WEEKDAYS[new Date(date + 'T00:00:00Z').getUTCDay()];
/** Same muscle group again after at least one full day of rest between the two workouts. */
export const RECOVERY_DAYS = 2;

/**
 * The one reservation a one-day copy replaces. → { others } (other entries of that day, which stay) or { problem }.
 * A second plan or a finished workout of the same day is fine; the same plan twice or an unknown entry cannot be verified afterwards.
 */
export function reservationToReplace(days, { date, code }) {
  const rows = calendarRows(days).filter(row => row.date === date), own = rows.filter(row => row.code === code && row.kind === 'custom-reservation'), others = rows.filter(row => !own.includes(row));
  if (own.length !== 1) return { problem: own.length ? 'Ten sam plan jest w kalendarzu w dniu ' + date + ' ' + own.length + ' razy. Usuń zbędny termin.' : 'W dniu ' + date + ' nie ma już terminu tego planu.' };
  if (others.some(row => row.kind === 'unknown')) return { problem: 'W dniu ' + date + ' jest wpis, którego GM Coach nie rozpoznaje, więc nie da się bezpiecznie podmienić terminu.' };
  return { others: others.map(({ kind, code: other }) => ({ kind, code: other })) };
}
/** Calendar days → flat list of entries; an entry that cannot be classified still makes its day busy. */
export function calendarRows(days) {
  return (Array.isArray(days) ? days : []).flatMap(day => (day?.trainingPlanList ?? []).map(plan => { const entry = classifyCalendarTemplateEntry(plan); return { date: day.date, code: entry?.code ?? null, kind: entry?.kind ?? 'unknown', name: [plan?.title, plan?.name, plan?.templateName].find(value => typeof value === 'string' && value.trim())?.trim() ?? null }; })).filter(row => typeof row.date === 'string').sort((a, b) => a.date.localeCompare(b.date));
}
/** A workout done this many days before its date still counts for it. */
export const EARLY_DAYS = 2;
/** A past reservation without a completed workout of the same template on that day, before its next planned day or up to two days early (when it does not count for an earlier date). */
export function findMissed(rows, { today, lookbackDays = 14 }) {
  const from = addDays(today, -lookbackDays), used = new Set(), reserved = rows.filter(row => row.kind === 'custom-reservation' && row.code);
  // in the order of the dates, also those before the period: a workout counts once, first for the earlier date
  return reserved.filter(row => row.date < today).filter(row => {
    const next = reserved.find(other => other.code === row.code && other.date > row.date)?.date ?? '9999-12-31';
    const find = (since, until) => rows.findIndex((other, index) => other.kind === 'completed' && other.code === row.code && other.date >= since && other.date < until && !used.has(index));
    let done = find(row.date, next); if (done < 0) done = find(addDays(row.date, -EARLY_DAYS), row.date);
    if (done >= 0) used.add(done);
    return done < 0;
  }).filter(row => row.date >= from).map(({ date, code, name }) => ({ date, code, name }));
}

const TEXT = {
  pl: { move: date => 'Przenieś na ' + date, merge: date => 'Połącz z treningiem ' + date, skip: 'Pomiń', other: 'Inny dzień (wpiszę datę)',
    moveWhy: (gap, pref) => 'Dzień jest wolny, ' + (gap === null ? 'nie ma w pobliżu treningu tych samych partii' : 'a najbliższy trening tych samych partii jest ' + gap + ' dni od niego') + (pref ? '; to Twój dzień treningowy.' : '.'),
    unknownMuscles: 'Partii nie udało się porównać, więc wybrano dzień z przerwą od każdego treningu.',
    mergeWhy: (list, min, limit) => 'Dołóż tylko: ' + list + ' (razem ok. ' + min + ' min' + (limit ? ', limit ' + limit + ' min' : '') + '). Reszta przepada, bo cała sesja nie zmieści się bez utraty jakości.',
    skipDeload: 'To tydzień lżejszy: opuszczona sesja tylko wydłuża odpoczynek.', skipSoon: days => 'Ta sama sesja wraca za ' + days + ' dni, więc ciągłość bodźca zostaje.', skipLast: 'Nie ma dnia, który zachowa przerwę dla tych samych partii i kolejność bloku. Jedna opuszczona sesja nie psuje cyklu.', skipPlain: 'Jedna opuszczona sesja nie psuje cyklu; plan idzie dalej bez zmian.',
    many: n => 'Opuszczone treningi: ' + n + '. Nie nadrabiaj wszystkich naraz; najpierw powiedz, czy powodem była choroba, ból lub brak czasu.', long: days => 'Przerwa trwa już ' + days + ' dni. Wróć lżejszą pierwszą sesją (ok. 10% mniej na maszynie), niczego nie nadrabiaj podwójnie.' },
  en: { move: date => 'Move to ' + date, merge: date => 'Merge with the workout on ' + date, skip: 'Skip', other: 'Another day (I will type the date)',
    moveWhy: (gap, pref) => 'The day is free and ' + (gap === null ? 'there is no workout of the same muscles nearby' : 'the nearest workout of the same muscles is ' + gap + ' days away') + (pref ? '; it is one of your training days.' : '.'),
    unknownMuscles: 'The muscle groups could not be compared, so the day has a gap from every workout.',
    mergeWhy: (list, min, limit) => 'Add only: ' + list + ' (about ' + min + ' min in total' + (limit ? ', limit ' + limit + ' min' : '') + '). The rest is dropped, the whole session does not fit without losing quality.',
    skipDeload: 'This is the lighter week: a missed session only adds rest.', skipSoon: days => 'The same session returns in ' + days + ' days, so the stimulus goes on.', skipLast: 'No day keeps the rest of the same muscles and the order of the block. One missed session does not spoil the cycle.', skipPlain: 'One missed session does not spoil the cycle; the plan goes on unchanged.',
    many: n => 'Missed workouts: ' + n + '. Do not make up for all of them; first say whether illness, pain or lack of time was the reason.', long: days => 'The break is already ' + days + ' days long. Come back with a lighter first session (about 10% less on the machine) and do not double anything.' }
};
const sharedMuscles = (a, b) => a?.muscles?.length && b?.muscles?.length ? a.muscles.filter(muscle => b.muscles.includes(muscle)) : null;

/**
 * sessions: Map code → { muscles:[…], minutes, exercises:[{name, muscles, minutes, main}] } (missing = unknown).
 * profile: { preferredWeekdays, sessionMinutes }. → { missed:[{…, options, recommended}], notes }.
 */
export function planMissed(rows, missed, { today, sessions = new Map(), profile = {}, language = 'pl', horizonDays = 7 }) {
  const t = TEXT[language] ?? TEXT.pl, busy = new Map(), limit = profile.sessionMinutes > 0 ? profile.sessionMinutes : null;
  for (const row of rows) if (row.kind !== 'custom-reservation' || row.date >= today) busy.set(row.date, [...(busy.get(row.date) ?? []), row]);
  const upcoming = rows.filter(row => row.kind === 'custom-reservation' && row.code && row.date >= today);
  const preferred = new Set(profile.preferredWeekdays ?? []), results = [];
  for (const item of [...missed].sort((a, b) => a.date.localeCompare(b.date))) {
    const name = parseTemplateName(item.name), info = sessions.get(item.code), options = [];
    const sameCycle = row => { const other = parseTemplateName(row.name); return Boolean(name?.cycleTag && other?.cycleTag === name.cycleTag); };
    const again = upcoming.find(row => row.code === item.code || (sameCycle(row) && parseTemplateName(row.name).session === name.session));
    // never behind the same session of the next week, a later block or the start of the deload
    const later = upcoming.find(row => sameCycle(row) && ((parseTemplateName(row.name).deload && !name.deload) || (name.weekTo && parseTemplateName(row.name).weekFrom > name.weekTo)));
    const barrier = [again?.date, later?.date].filter(Boolean).sort()[0] ?? null;
    let best = null;
    if (!name?.deload) for (let i = 0; i < horizonDays; i++) {
      const date = addDays(today, i);
      if (busy.has(date) || (barrier && date >= barrier)) continue;
      let blocked = false, nearest = null, compared = true;
      for (const [day, list] of busy) { const gap = Math.abs(daysBetween(date, day)); if (gap > 7) continue;
        for (const row of list) { const shared = row.code === item.code ? ['same'] : sharedMuscles(info, sessions.get(row.code)); if (shared === null) compared = false; if (shared === null || shared.length) { nearest = nearest === null ? gap : Math.min(nearest, gap); if (gap < RECOVERY_DAYS) blocked = true; } } }
      if (blocked) continue;
      const wanted = preferred.has(weekdayOf(date)), score = (preferred.size && !wanted ? 10 : 0) + i;
      if (!best || score < best.score) best = { date, score, wanted, nearest, compared };
    }
    if (best) options.push({ value: 'move', label: t.move(best.date), date: best.date, reason: t.moveWhy(best.nearest, best.wanted) + (best.compared ? '' : ' ' + t.unknownMuscles) });
    // merge: only main exercises whose muscles the next session does not train, inside the time limit
    const next = upcoming.find(row => row.date > addDays(today, -1) && row.code !== item.code && daysBetween(today, row.date) <= 4 && !parseTemplateName(row.name)?.deload), nextInfo = next && sessions.get(next.code);
    if (!name?.deload && next && info?.exercises?.length && nextInfo?.minutes > 0) {
      const add = []; let minutes = nextInfo.minutes;
      for (const exercise of info.exercises) { if (add.length === 2) break; if (!exercise.main || !exercise.muscles?.length || !(exercise.minutes > 0) || exercise.muscles.some(muscle => nextInfo.muscles.includes(muscle))) continue; if (minutes + exercise.minutes > (limit ?? nextInfo.minutes + 15)) continue;
        // the added muscles also need their gap from the days around
        const clash = [...busy].some(([day, list]) => day !== next.date && Math.abs(daysBetween(next.date, day)) < RECOVERY_DAYS && list.some(row => (sessions.get(row.code)?.muscles ?? exercise.muscles).some(muscle => exercise.muscles.includes(muscle))));
        if (!clash) { add.push(exercise); minutes += exercise.minutes; } }
      if (add.length) options.push({ value: 'merge', label: t.merge(next.date), date: next.date, program_code: next.code, exercises: add.map(row => row.name), minutes: Math.ceil(minutes), reason: t.mergeWhy(add.map(row => row.name).join(', '), Math.ceil(minutes), limit) });
    }
    const soon = again ? daysBetween(today, again.date) : null;
    options.push({ value: 'skip', label: t.skip, reason: name?.deload ? t.skipDeload : soon !== null && soon <= 3 ? t.skipSoon(soon) : options.length ? t.skipPlain : t.skipLast });
    const recommended = name?.deload || missed.length > 2 || (soon !== null && soon <= 3) ? 'skip' : options[0].value;
    if (recommended === 'move') busy.set(best.date, [...(busy.get(best.date) ?? []), { date: best.date, code: item.code, name: item.name, kind: 'custom-reservation' }]);
    results.push({ ...item, deload: Boolean(name?.deload), options: options.sort((a, b) => (b.value === recommended) - (a.value === recommended)), recommended, otherDay: t.other });
  }
  const lastDone = rows.filter(row => row.kind === 'completed' && row.date <= today).at(-1)?.date, notes = [];
  if (missed.length > 2) notes.push(t.many(missed.length));
  if (missed.length && lastDone && daysBetween(lastDone, today) >= 10) notes.push(t.long(daysBetween(lastDone, today)));
  return { missed: results, notes };
}
