// 742 (live 1.0.741): a corrected plan could only be saved after the 16 working templates were deleted. Now: the new
// templates are written and verified first, then every date is swapped on its own (old reservation out, new one in, both read
// back), the old templates are never deleted here. The list of old reservations is on disk before the first removal, so an
// interrupted swap is resumed by the same call and nothing is lost from sight.
import { randomBytes } from 'node:crypto';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { foreignCalendarReservations } from './program-calendar.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/, CODE = /^[A-Za-z0-9._-]{1,128}$/;
export function normalizeReplacedReservations(list) {
  if (!Array.isArray(list) || !list.length || list.length > 120) throw new Error('replace_reservations: podaj 1–120 pozycji {date, program_code} z calendarConflict.');
  const seen = new Set();
  return list.map(row => {
    if (!row || typeof row !== 'object' || Object.keys(row).some(key => !['date', 'program_code'].includes(key)) || !DATE.test(row.date ?? '') || !CODE.test(row.program_code ?? '')) throw new Error('replace_reservations: każda pozycja to {"date":"RRRR-MM-DD","program_code":"<kod z kalendarza>"}.');
    const key = row.date + '|' + row.program_code;
    if (seen.has(key)) throw new Error('replace_reservations: powtórzona pozycja ' + row.date + '.');
    seen.add(key);
    return { date: row.date, code: row.program_code };
  });
}
async function readRecord(file) {
  let stat; try { stat = await lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1_000_000) throw new Error('Niebezpieczny plik podmiany rezerwacji; niczego nie zmieniono.');
  const record = JSON.parse(await readFile(file, 'utf8'));
  if (record?.version !== 1 || !Array.isArray(record.reservations) || record.reservations.some(row => !DATE.test(row?.date ?? '') || !CODE.test(row?.code ?? ''))) throw new Error('Uszkodzony plik podmiany rezerwacji; niczego nie zmieniono.');
  return record;
}
async function writeRecord(file, record) {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(record), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try { await rename(temp, file); } finally { try { await unlink(temp); } catch { /* renamed */ } }
}
/**
 * readDay(date) → trainingPlanList of a complete calendar read (throws when unreadable); remove({date, code}) → outcome of the
 * reservation removal with calendarReadbackVerified. approved = normalized list of this call; null = only a stored swap is resumed.
 */
export async function createReservationSwap({ file, approved = null, readDay, remove, profile = null, now = () => new Date().toISOString() }) {
  let record = await readRecord(file);
  if (!approved && !record) return null;
  const wanted = new Map((record?.reservations ?? []).map(row => [row.date + '|' + row.code, { ...row }]));
  for (const row of approved ?? []) if (!wanted.has(row.date + '|' + row.code)) wanted.set(row.date + '|' + row.code, { ...row, name: null, state: 'approved' });
  const rows = [...wanted.values()].sort((a, b) => a.date.localeCompare(b.date));
  const at = date => rows.filter(row => row.date === date);
  let started = Boolean(record);
  const save = () => writeRecord(file, record = { version: 1, profile, createdAt: record?.createdAt ?? now(), updatedAt: now(), reservations: rows });
  const booked = async row => foreignCalendarReservations(await readDay(row.date)).find(item => item.code === row.code) ?? null;
  const start = async () => {
    if (started) return;
    // the whole list (date, code, name) is stored before the first removal
    for (const row of rows) { const hit = await booked(row); if (hit) { row.name = hit.name; row.state = 'booked'; } else row.state = 'absent'; }
    await save(); started = true;
  };
  return {
    approves: (date, code) => at(date).some(row => row.code === code),
    async release(date) {
      if (!at(date).length) return;
      await start();
      for (const row of at(date)) {
        const hit = await booked(row);
        if (!hit) { if (row.state !== 'released') { row.state = row.state === 'removing' ? 'released' : 'absent'; await save(); } continue; }
        row.name = hit.name ?? row.name; row.state = 'removing'; await save();
        let outcome; try { outcome = await remove({ date: row.date, code: row.code }); }
        catch (error) { if (['SPEEDIANCE_RATE_LIMITED', 'GM_COACH_CYCLE_STOPPED'].includes(error?.code)) { row.state = 'booked'; await save(); } throw error; } // 745: refused or withdrawn before it was sent
        if (outcome?.calendarReadbackVerified !== true) throw new Error('Nie potwierdzono zwolnienia terminu ' + row.date + ' (' + (row.name ?? row.code) + '). ' + (outcome?.note ?? ''));
        row.state = 'released'; await save();
      }
    },
    /** dates of the old plan that the new one does not use */
    async releaseOthers(dates) { const used = new Set(dates); for (const date of [...new Set(rows.map(row => row.date))]) if (!used.has(date)) await this.release(date); },
    started: () => started,
    summary: () => ({ released: rows.filter(row => row.state === 'released').map(({ date, code, name }) => ({ date, code, name })), stillBooked: rows.filter(row => ['booked', 'removing', 'approved'].includes(row.state)).map(({ date, code, name, state }) => ({ date, code, name, state })), oldTemplates: [...new Map(rows.map(row => [row.code, { code: row.code, name: row.name }])).values()] })
  };
}
/** Journals of a finished write (every template and every reservation verified) protect nothing: a changed plan is a new cycle. */
export function isCompleteCycleJournal(journal) {
  const sessions = Object.values(journal?.sessions ?? {}), occurrences = Object.values(journal?.occurrences ?? {});
  return sessions.length > 0 && occurrences.length > 0 && sessions.every(entry => entry?.state === 'verified') && occurrences.every(entry => entry?.state === 'verified');
}
