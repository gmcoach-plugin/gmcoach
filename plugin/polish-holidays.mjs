// 712: Polish public holidays and common days off (fixed dates + Easter-based) for a non-blocking calendar warning.
// Local calendar arithmetic only (UTC dates, no time zones); nothing here reads the account or blocks a plan.

/** Easter Sunday (Gregorian, anonymous algorithm) as YYYY-MM-DD. */
export function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const FIXED = [['01-01', 'Nowy Rok'], ['01-06', 'Trzech Króli'], ['05-01', 'Święto Pracy'], ['05-03', 'Święto Konstytucji 3 Maja'], ['08-15', 'Wniebowzięcie NMP'],
  ['11-01', 'Wszystkich Świętych'], ['11-11', 'Święto Niepodległości'], ['12-24', 'Wigilia'], ['12-25', 'Boże Narodzenie'], ['12-26', 'Boże Narodzenie (2. dzień)']];
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

/** Map YYYY-MM-DD → name of Polish public holidays and days off in the given year. */
export function polishHolidays(year) {
  const out = new Map(FIXED.map(([md, name]) => [`${year}-${md}`, name]));
  const easter = easterSunday(year);
  out.set(easter, 'Wielkanoc');
  out.set(shift(easter, 1), 'Poniedziałek Wielkanocny');
  out.set(shift(easter, 49), 'Zielone Świątki');
  out.set(shift(easter, 60), 'Boże Ciało');
  return out;
}

/**
 * Sessions that fall on a holiday, each with a proposed date: the nearest day (+1..+3, then −1..−3) that is neither a
 * holiday nor already used by another session. occurrences: [{date, sessionId}]. Advisory only.
 */
export function holidayConflicts(occurrences = []) {
  const rows = (Array.isArray(occurrences) ? occurrences : []).filter(row => typeof row?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date));
  const used = new Set(rows.map(row => row.date));
  const cache = new Map();
  const holiday = date => { const year = Number(date.slice(0, 4)); if (!cache.has(year)) cache.set(year, polishHolidays(year)); return cache.get(year).get(date); };
  const out = [];
  for (const row of rows) {
    const name = holiday(row.date);
    if (!name) continue;
    let proposal = null;
    for (const days of [1, 2, 3, -1, -2, -3]) { const date = shift(row.date, days); if (!used.has(date) && !holiday(date)) { proposal = date; used.add(date); break; } }
    out.push({ date: row.date, holiday: name, sessionId: row.sessionId, ...(proposal ? { proposedDate: proposal } : {}) });
  }
  return out;
}
