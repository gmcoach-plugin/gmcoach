// 710: previous programs of the cycle before startDate (server-side, read-only) for gm_coach_build_cycle: templates without
// warm-up/stretching take them from the matching WORKING program, and section doses are compared with it (regressions).
// Live 1.0.709: the calendar of the start month held only the deload week (W6 … DELOAD); the working week W5 was never
// read, so the deload was the only candidate. Now: calendar entries newest first (the 12-code cap keeps the latest), and
// for every deload program its working twin from the saved list (same name without the deload word and week number,
// the latest earlier week) is read too.
import { parseTemplateName, splitCopyDate } from './cycle-template-names.mjs';
import { classifyCalendarTemplateEntry } from './program-calendar.mjs';
export const DELOAD_NAME = /deload|odci[aą][zż]|roztrenow|regenerac/i;
const CODE = /^[A-Za-z0-9._-]{1,128}$/;
const weekOf = name => { const hit = /(?:^|[^A-Za-z])(?:W|T|week|tydz(?:ień)?\.?)\s*(\d{1,2})(?![0-9])/i.exec(String(name ?? '')); return hit ? Number(hit[1]) : null; };
const twinKey = name => String(name ?? '').replace(/\S*(?:deload|odci[aą][zż]|roztrenow|regenerac)\S*/gi, ' ').replace(/(?:^|[^A-Za-z])(?:W|T|week|tydz(?:ień)?\.?)\s*\d{1,2}(?![0-9])/gi, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

/** Working twins [{deload, code}]: same name key, not deload, the latest week before the deload week (else highest id). */
export function workingTwins(deloadPrograms, savedPrograms) {
  const saved = (Array.isArray(savedPrograms) ? savedPrograms : []).filter(row => row && typeof row.code === 'string' && CODE.test(row.code) && !DELOAD_NAME.test(String(row.name ?? '')));
  const out = [];
  for (const program of deloadPrograms) {
    const key = twinKey(program.name), week = weekOf(program.name);
    if (!key) continue;
    const candidates = saved.filter(row => twinKey(row.name) === key && (week === null || weekOf(row.name) === null || weekOf(row.name) < week));
    candidates.sort((a, b) => (weekOf(b.name) ?? 0) - (weekOf(a.name) ?? 0) || (Number(b.id) || 0) - (Number(a.id) || 0));
    if (candidates[0]) out.push({ deload: program.code, code: candidates[0].code });
  }
  return out;
}

/** Compact saved-baseline rows (setCount + firstSet/lastSet) or full rows (sets[]) → sets[] for the section reader. */
export function baselineSets(row) {
  if (Array.isArray(row?.sets)) return row.sets;
  const count = Number.isSafeInteger(row?.setCount) ? row.setCount : 0;
  if (!row?.firstSet || count < 1) return [];
  return Array.from({ length: count }, (_, i) => i === count - 1 && row.lastSet ? row.lastSet : i === 0 ? row.firstSet : row.lastSet && count === 2 ? row.lastSet : { ...row.firstSet, set: i + 1 });
}

/**
 * deps.dispatch(tool, args) → tool result (calendar, saved list, baselines). Returns { programs, codes, twins } — programs
 * ordered newest first (rank 0 = newest), each { code, name, rank, deload, exercises:[{actionLibraryId, name, sets:[…]}] }.
 */
/** 726: from saved templates named by the cycle scheme (any language, also legacy week names): the newest cycle (by the
 * highest template id) and in it the last working week (deload skipped), one template per session. [] when no names parse. */
export function previousCycleByName(savedPrograms, { excludeTags = new Set() } = {}) {
  const rows = (Array.isArray(savedPrograms) ? savedPrograms : []).map(row => ({ row, parsed: parseTemplateName(row?.name) })).filter(({ row, parsed }) => parsed && !parsed.copyDate && row && typeof row.code === 'string' && !excludeTags.has(parsed.cycleTag));
  if (!rows.length) return [];
  const newest = [...rows].sort((a, b) => (Number(b.row.id) || 0) - (Number(a.row.id) || 0))[0];
  const cycle = rows.filter(({ parsed }) => parsed.cycleTag === newest.parsed.cycleTag && !parsed.deload);
  const lastWeek = Math.max(...cycle.map(({ parsed }) => parsed.weekTo ?? 0));
  const bySession = new Map();
  for (const item of cycle.filter(({ parsed }) => (parsed.weekTo ?? 0) === lastWeek).sort((a, b) => (Number(b.row.id) || 0) - (Number(a.row.id) || 0))) if (!bySession.has(item.parsed.session)) bySession.set(item.parsed.session, item.row);
  return [...bySession.values()];
}

export async function loadPreviousCyclePrograms({ startDate, profile, dispatch, excludeCodes = new Set(), excludeTags = new Set(), today = new Date().toISOString().slice(0, 10) }) {
  // 725: excludeCodes = templates of the cycle being written now (in-progress journals); they are never the "previous plan".
  // 726: excludeTags = cycle tag(s) of the cycle being built (template names of the naming scheme), also without a journal.
  const excluded = excludeCodes instanceof Set ? excludeCodes : new Set(Array.isArray(excludeCodes) ? excludeCodes : []);
  const tags = excludeTags instanceof Set ? excludeTags : new Set(Array.isArray(excludeTags) ? excludeTags : []);
  const tagExcluded = name => { const parsed = parseTemplateName(name); return Boolean(parsed && tags.has(parsed.cycleTag)); };
  if (typeof dispatch !== 'function') return { programs: [], codes: [], twins: [] };
  const start = typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : new Date().toISOString().slice(0, 10);
  const startUtc = new Date(start + 'T00:00:00Z');
  const months = [...new Set([0, 1, 2].map(back => new Date(Date.UTC(startUtc.getUTCFullYear(), startUtc.getUTCMonth() - back, 1)).toISOString().slice(0, 7)))];
  // 745: what was really trained before the start; a month counts as read only when its whole structure came back
  const entries = [], history = { monthsRead: [], completed: [], missed: [], lastCompleted: null, lastPlanned: null };
  const walk = (value, date, depth = 0) => {
    if (depth > 8 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const item of value) walk(item, date, depth + 1); return; }
    const day = typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date) ? value.date : date;
    for (const [field, inner] of Object.entries(value)) {
      if ((field === 'code' || field === 'templateCode') && typeof inner === 'string' && CODE.test(inner)) entries.push({ code: inner, date: day ?? '', title: typeof value.title === 'string' ? value.title : null });
      else walk(inner, day, depth + 1);
    }
  };
  for (const month of months) { try {
    const read = await dispatch('speediance_get_training_calendar', { profile, month });
    walk(read?.calendar, null);
    if (read?.calendarCoverage?.structuralMonthComplete === true) history.monthsRead.push(month);
    for (const day of Array.isArray(read?.calendar) ? read.calendar : []) for (const plan of Array.isArray(day?.trainingPlanList) ? day.trainingPlanList : []) {
      if (typeof day.date !== 'string' || day.date >= start) continue;
      const entry = classifyCalendarTemplateEntry(plan), title = String(plan?.title ?? plan?.name ?? '');
      if (entry?.kind === 'completed' || plan?.isFinish === 1) { history.lastCompleted = history.lastCompleted > day.date ? history.lastCompleted : day.date; if (entry?.code) history.completed.push({ date: day.date, code: entry.code, deload: DELOAD_NAME.test(title) }); }
      else if (day.date < today && entry?.kind === 'custom-reservation' && entry.code) history.missed.push({ date: day.date, code: entry.code, deload: DELOAD_NAME.test(title) });
      else if (day.date >= today && entry?.kind === 'custom-reservation') history.lastPlanned = history.lastPlanned > day.date ? history.lastPlanned : day.date;
    }
  } catch { /* month unavailable */ } }
  history.completed = history.completed.sort((a, b) => a.date.localeCompare(b.date)).slice(-40);
  history.missed = history.missed.sort((a, b) => a.date.localeCompare(b.date)).slice(-40);
  // Newest first, only before the start date; the cap keeps the latest codes (1.0.709 kept the oldest).
  const before = entries.filter(row => !row.date || row.date < start).sort((a, b) => b.date.localeCompare(a.date));
  let calendarCodes = [...new Set(before.filter(row => !tagExcluded(row.title)).map(row => row.code))].filter(code => !excluded.has(code));
  const titles = new Map(before.filter(row => row.title).map(row => [row.code, row.title]));
  let twins = [], source = 'calendar';
  // 725 (live 1.0.724): once the last reservation before startDate was done/removed the calendar held no template code, so
  // the continuation silently lost its previous plan (no ramp-up, no %1RM carry-over). Fallback: the newest saved templates
  // (by id, deterministic), never those of the cycle being written now, plus working twins of their deload weeks.
  let saved = null;
  const savedList = async () => { if (saved === null) { try { saved = ((await dispatch('speediance_list_saved_programs', { profile }))?.programs ?? []).filter(row => row && typeof row.code === 'string' && CODE.test(row.code) && !excluded.has(row.code) && !tagExcluded(row.name)); const names = new Set(saved.map(row => splitCopyDate(row.name)).filter(row => !row.copyDate).map(row => row.base)); saved = saved.filter(row => { const { base, copyDate } = splitCopyDate(row.name); return !copyDate || !(parseTemplateName(row.name) || names.has(base)); }); } catch { saved = []; } } return saved; };
  // 744: a one-day copy (exercise swap, name ending with a date) never stands for the plan of the cycle
  if (calendarCodes.some(code => splitCopyDate(titles.get(code)).copyDate)) {
    const names = new Set([...(await savedList()).map(row => String(row.name ?? '').trim()), ...titles.values()].map(name => splitCopyDate(name)).filter(row => !row.copyDate).map(row => row.base));
    calendarCodes = calendarCodes.filter(code => { const title = titles.get(code), { base, copyDate } = splitCopyDate(title); return !copyDate || !(parseTemplateName(title) || names.has(base)); });
  }
  if (!calendarCodes.length) {
    // 726: by name first — the last working week of the newest named cycle, one template per session.
    const named = previousCycleByName(await savedList(), { excludeTags: tags });
    if (named.length) { for (const row of named.slice(0, 8)) { calendarCodes.push(row.code); titles.set(row.code, row.name); } source = 'saved-list-by-name'; }
  }
  if (!calendarCodes.length) {
    const newest = [...await savedList()].sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0) || a.code.localeCompare(b.code)).slice(0, 4);
    for (const row of newest) { calendarCodes.push(row.code); if (typeof row.name === 'string') titles.set(row.code, row.name); }
    if (newest.length) source = 'saved-list-fallback';
  }
  if (calendarCodes.some(code => DELOAD_NAME.test(titles.get(code) ?? ''))) {
    twins = workingTwins(calendarCodes.filter(code => DELOAD_NAME.test(titles.get(code) ?? '')).map(code => ({ code, name: titles.get(code) })), await savedList()).filter(row => !calendarCodes.includes(row.code));
  }
  // 740 (live 1.0.739: the week before startDate held only "Dół A" of the saved cycle, so the other three sessions had no
  // previous plan: no kg, no %1RM, no ramp-up): the missing sessions of the same cycle and week range come from the saved list.
  if (source === 'calendar' && calendarCodes.length) {
    const named = calendarCodes.map(code => parseTemplateName(titles.get(code))).filter(parsed => parsed?.scheme === 'gm-726' && !parsed.deload);
    const newest = named[0];
    if (newest) {
      const present = new Set(named.filter(parsed => parsed.cycleTag === newest.cycleTag && parsed.weekTo === newest.weekTo).map(parsed => parsed.session));
      const siblings = (await savedList()).map(row => ({ row, parsed: parseTemplateName(row.name) })).filter(({ row, parsed }) => parsed && !parsed.deload && parsed.cycleTag === newest.cycleTag && parsed.weekTo === newest.weekTo && !present.has(parsed.session) && !calendarCodes.includes(row.code)).sort((a, b) => (Number(b.row.id) || 0) - (Number(a.row.id) || 0));
      const at = calendarCodes.findIndex(code => parseTemplateName(titles.get(code))?.cycleTag === newest.cycleTag) + 1;
      const add = []; for (const { row, parsed } of siblings) { if (present.has(parsed.session)) continue; present.add(parsed.session); titles.set(row.code, row.name); add.push(row.code); }
      if (add.length) { calendarCodes.splice(at, 0, ...add); source = 'calendar+saved-siblings'; }
    }
  }
  // Calendar order (newest first), each working twin right after its deload program; at most 12 codes.
  const list = [];
  for (const code of calendarCodes) {
    if (list.length >= 12) break;
    if (!list.includes(code)) list.push(code);
    for (const twin of twins.filter(row => row.deload === code)) if (list.length < 12 && !list.includes(twin.code)) list.push(twin.code);
  }
  const twinCodes = twins.map(row => row.code);
  const read = new Map();
  const readCodes = async program_codes => {
    const out = await dispatch('gm_coach_get_saved_plan_baselines', { profile, program_codes, output_view: 'full' });
    for (const program of out?.programs ?? []) read.set(program.code, { code: program.code, name: program.name, exercises: (program.exercises ?? []).map(row => ({ actionLibraryId: row.actionLibraryId, name: row.name, sets: baselineSets(row).map(set => ({ unit: set.unit, rawWorkValue: set.rawWorkValue, restSeconds: set.restSeconds, side: set.side, ...(typeof set.displayLoad === 'string' && /% 1RM/.test(set.displayLoad) ? { displayLoad: set.displayLoad.slice(0, 80) } : {}) })) })) });
  };
  for (let i = 0; i < list.length; i += 4) { try { await readCodes(list.slice(i, i + 4)); } catch { for (const code of list.slice(i, i + 4)) { try { await readCodes([code]); } catch { /* not a saved custom template */ } } } }
  const programs = list.filter(code => read.has(code)).map((code, rank) => ({ ...read.get(code), rank, ...(twinCodes.includes(code) ? { twinOfDeload: true } : {}) }));
  return { programs, codes: list, twins: twinCodes, source, history, ...(excluded.size ? { excludedCurrentCycleCodes: [...excluded].sort() } : {}) };
}
