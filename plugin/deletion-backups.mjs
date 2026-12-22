// 744/A: a local copy of every template or reservation before GM Coach deletes it, and the choice what can be restored.
// One folder per profile (deletion-backups): entry-<id>.json = what was removed and when, content-<sha256>.json = the template
// as read (shared by entries with the same content). Never a token, e-mail or password; the account is only a fingerprint.
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, statfs, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

// One cycle write may remove up to 120 reservations and 100 templates: all of its copies fit, so none pushes out another.
export const BACKUP_LIMITS = { entries: 600, bytes: 64 * 1024 * 1024, contentBytes: 8 * 1024 * 1024, entryBytes: 1024 * 1024, reuseMs: 10 * 60_000 };
const ENTRY = /^entry-(\d{14}-[a-f0-9]{12})\.json$/, CONTENT = /^content-([a-f0-9]{64})\.json$/;
const CODE = /^[A-Za-z0-9._-]{1,128}$/, DATE = /^\d{4}-\d{2}-\d{2}$/, HEX = /^[a-f0-9]{64}$/;
const PRIVATE = /token|passw|e-?mail|authori[sz]ation|cookie|secret/i;
const sha = text => createHash('sha256').update(text).digest('hex');
const folder = dir => path.join(dir, 'deletion-backups');

async function safeFolder(dir, create = false) {
  const target = folder(dir);
  if (create) await mkdir(target, { recursive: true, mode: 0o700 });
  let stat; try { stat = await lstat(target); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Folder kopii usuniętych planów nie jest zwykłym katalogiem.');
  return target;
}
async function writeOnce(file, text) {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    await rename(temp, file);
    if (await readFile(file, 'utf8') !== text) throw new Error('Kopia na dysku różni się od zapisanej.');
  } finally { try { await unlink(temp); } catch { /* renamed */ } }
}
async function readRegular(file, limit = BACKUP_LIMITS.contentBytes) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('Plik kopii ma nieoczekiwany typ albo rozmiar.');
  return readFile(file, 'utf8');
}
function assertNoPrivateKeys(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 12) return;
  for (const [key, item] of Object.entries(value)) {
    if (PRIVATE.test(key)) throw new Error('Kopia odrzucona: treść zawiera pole prywatne.');
    assertNoPrivateKeys(item, depth + 1);
  }
}
const validEntry = entry => entry?.version === 1 && ['template', 'reservation'].includes(entry.kind) && CODE.test(entry.code ?? '') && HEX.test(entry.account ?? '') && Array.isArray(entry.reservationDates) && entry.reservationDates.every(date => DATE.test(date));

async function listFiles(target) {
  const rows = [];
  for (const name of await readdir(target)) {
    if (!ENTRY.test(name) && !CONTENT.test(name)) continue;
    const stat = await lstat(path.join(target, name));
    if (stat.isFile() && !stat.isSymbolicLink()) rows.push({ name, size: stat.size });
  }
  return rows;
}
/** Newest first. Broken files are skipped and counted, never repaired silently. */
export async function readBackups(dir, { account } = {}) {
  const target = await safeFolder(dir);
  if (!target) return { entries: [], unreadable: 0 };
  const entries = []; let unreadable = 0;
  for (const { name } of await listFiles(target)) {
    const id = ENTRY.exec(name)?.[1];
    if (!id) continue;
    try { const entry = JSON.parse(await readRegular(path.join(target, name), BACKUP_LIMITS.entryBytes)); if (!validEntry(entry) || entry.id !== id) throw new Error('invalid'); if (!account || entry.account === account) entries.push(entry); }
    catch { unreadable++; }
  }
  return { entries: entries.sort((a, b) => b.id.localeCompare(a.id)), unreadable };
}
/** The template exactly as it was read; the digest proves the file was not changed. */
export async function readBackupContent(dir, entry) {
  if (!entry?.contentAvailable || !HEX.test(entry.contentHash ?? '')) return null;
  const target = await safeFolder(dir);
  const text = await readRegular(path.join(target ?? folder(dir), `content-${entry.contentHash}.json`));
  if (sha(text) !== entry.contentHash) throw new Error('Kopia treści jest uszkodzona (inna suma kontrolna); nie użyto jej.');
  return JSON.parse(text);
}

/** Oldest reservation copies go first, then the oldest template copies; the entry just written always stays. */
export function entriesToPrune(entries, sizes, keepId, limits = BACKUP_LIMITS) {
  const order = [...entries].filter(entry => entry.id !== keepId).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'reservation' ? -1 : 1) || a.id.localeCompare(b.id));
  const alive = new Map(entries.map(entry => [entry.id, entry])), drop = [];
  const bytes = () => { let sum = 0; const seen = new Set(); for (const entry of alive.values()) { sum += sizes.get(entry.id) ?? 0; if (entry.contentHash && !seen.has(entry.contentHash)) { seen.add(entry.contentHash); sum += sizes.get(entry.contentHash) ?? 0; } } return sum; };
  while (order.length && (alive.size > limits.entries || bytes() > limits.bytes)) { const oldest = order.shift(); alive.delete(oldest.id); drop.push(oldest.id); }
  return drop;
}
async function prune(dir, keepId, limits) {
  const target = await safeFolder(dir), files = await listFiles(target), { entries } = await readBackups(dir);
  const sizes = new Map(files.map(({ name, size }) => [ENTRY.exec(name)?.[1] ?? CONTENT.exec(name)[1], size]));
  const drop = new Set(entriesToPrune(entries, sizes, keepId, limits));
  for (const id of drop) await unlink(path.join(target, `entry-${id}.json`));
  // a broken entry may still point at a content file: then nothing is collected
  if ((await readBackups(dir)).unreadable) return;
  const used = new Set(entries.filter(entry => !drop.has(entry.id)).map(entry => entry.contentHash));
  for (const { name } of files) { const hash = CONTENT.exec(name)?.[1]; if (hash && !used.has(hash)) await unlink(path.join(target, name)); }
}

/**
 * Before the first change on the account: can `count` copies be written? A trial file is written and read back, and the free
 * space is checked, so a full or read-only disk stops the whole operation, never its middle.
 */
export async function preflightBackups(dir, count, { freeBytes = async target => { const info = await statfs(target); return info.bavail * info.bsize; } } = {}) {
  const target = await safeFolder(dir, true), probe = path.join(target, 'probe-' + randomBytes(6).toString('hex') + '.tmp');
  try { await writeOnce(probe, 'probe'); } finally { await unlink(probe).catch(() => {}); }
  const free = await freeBytes(target).catch(() => null), needed = 5 * 1024 * 1024 + Math.min(count * 256 * 1024, BACKUP_LIMITS.bytes);
  if (Number.isFinite(free) && free < needed) throw new Error('za mało miejsca na dysku: wolne ' + Math.floor(free / 1048576) + ' MB, potrzebne ' + Math.ceil(needed / 1048576) + ' MB');
}

/**
 * input: { kind, account, code, name, template (snapshot as read, or null), baseDigest, unavailableReason, reservationDates, calendar, coachNote }.
 * Written and read back before it returns; any problem throws and the caller must not delete.
 */
export async function saveBackup(dir, input, { now = new Date(), limits = BACKUP_LIMITS } = {}) {
  const dates = [...new Set(input.reservationDates ?? [])].sort();
  const draft = { version: 1, kind: input.kind, account: input.account, code: String(input.code ?? ''), name: String(input.name ?? '').slice(0, 200), reservationDates: dates };
  if (!validEntry(draft)) throw new Error('Kopia wymaga rodzaju, konta, kodu i dat.');
  let contentHash = null;
  assertNoPrivateKeys(input.template);
  // the coach note is an addition: one that cannot be kept is left out, it never stops the removal
  let coachNote = input.coachNote ?? null;
  try { assertNoPrivateKeys(coachNote); if (Buffer.byteLength(JSON.stringify(coachNote)) > limits.entryBytes / 2) coachNote = null; } catch { coachNote = null; }
  const text = input.template ? JSON.stringify(input.template) : null;
  if (text) {
    if (Buffer.byteLength(text) > limits.contentBytes) throw new Error('Treść planu przekracza limit kopii.');
    contentHash = sha(text);
  }
  // the same removal repeated or retried within minutes keeps one copy
  const recent = (await readBackups(dir, { account: input.account })).entries.find(entry => entry.kind === draft.kind && entry.code === draft.code && entry.contentHash === contentHash && JSON.stringify(entry.reservationDates) === JSON.stringify(dates) && !entry.restoredAs && now - Date.parse(entry.savedAt) < limits.reuseMs && now >= Date.parse(entry.savedAt));
  if (recent) return { ...recent, reused: true };
  const target = await safeFolder(dir, true);
  if (contentHash) {
    const file = path.join(target, `content-${contentHash}.json`);
    let same = false; try { same = sha(await readRegular(file)) === contentHash; } catch { same = false; }
    if (!same) await writeOnce(file, text);
  }
  const id = now.toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomBytes(6).toString('hex');
  const entry = { ...draft, id, savedAt: now.toISOString(), contentAvailable: Boolean(contentHash), contentHash,
    ...(input.baseDigest ? { baseDigest: input.baseDigest } : {}), ...(contentHash ? {} : { unavailableReason: input.unavailableReason ?? 'not-read' }),
    calendar: input.calendar ?? null, ...(coachNote ? { coachNote } : {}) };
  await writeOnce(path.join(target, `entry-${id}.json`), JSON.stringify(entry));
  await prune(dir, id, limits).catch(() => {}); // keeping too much is safe; losing the new copy is not
  return entry;
}
export async function markBackupRestored(dir, id, restoredAs) {
  const target = await safeFolder(dir), file = path.join(target, `entry-${id}.json`), entry = JSON.parse(await readRegular(file, BACKUP_LIMITS.entryBytes));
  await writeOnce(file, JSON.stringify({ ...entry, restoredAs }));
}

/** A cycle has up to 52 weeks: the month of today and the 12 after it hold every date it can have. */
export const CALENDAR_MONTHS = 13;
export const monthKeys = (today, count = CALENDAR_MONTHS) => { const [year, month] = today.split('-').map(Number); return Array.from({ length: count }, (_, i) => new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7)); };
/** Reads the months, at most three at once and each once. An unreadable month is named, never taken for an empty one. */
export async function readMonths(readMonth, keys, { parallel = 3 } = {}) {
  const found = new Map(), errors = new Map(), queue = [...new Set(keys)];
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let key; (key = queue.shift());) try { const days = await readMonth(key); if (!Array.isArray(days)) throw new Error('Kalendarz ' + key + ' jest nieczytelny.'); found.set(key, days); } catch (error) { errors.set(key, String(error?.message ?? error).slice(0, 200)); }
  }));
  const unreadMonths = [...errors.keys()].sort(), read = [...found.keys()].sort(), last = read.at(-1);
  return { days: read.flatMap(key => found.get(key)), monthsChecked: read.length, unreadMonths, unreadReason: errors.get(unreadMonths[0]) ?? null, checkedUntil: last ? new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5)), 0)).toISOString().slice(0, 10) : null };
}
/** Dates of one template in the whole horizon, whatever the gaps between them. */
export async function collectReservationDates(readMonth, { code, today, classify, maxMonths = CALENDAR_MONTHS }) {
  const { days, ...coverage } = await readMonths(readMonth, monthKeys(today, maxMonths));
  const dates = days.filter(day => (day?.trainingPlanList ?? []).some(plan => { const entry = classify(plan); return entry?.isReservation && entry.code === code; })).map(day => day.date);
  return { dates: [...new Set(dates)].sort(), ...coverage };
}

/** Short row for the user. */
export function describeBackup(entry) {
  return { backup_id: entry.id, savedAt: entry.savedAt, kind: entry.kind, name: entry.name, program_code: entry.code, reservationDates: entry.reservationDates,
    restorable: entry.kind === 'reservation' || entry.contentAvailable, ...(entry.contentAvailable ? {} : { note: 'Speediance nie pozwolił odczytać serii, więc treści planu nie da się odtworzyć; zapisano nazwę, kod i daty.' }),
    ...(entry.kind === 'template' && entry.calendar?.unreadMonths?.length ? { calendarNote: 'Nie odczytano miesięcy: ' + entry.calendar.unreadMonths.join(', ') + ', więc lista terminów może być niepełna.' } : entry.kind === 'template' && !entry.reservationDates.length && entry.calendar?.checkedUntil ? { calendarNote: 'Brak terminów do ' + entry.calendar.checkedUntil + ' (dotąd sprawdzono kalendarz).' } : {}),
    ...(entry.restoredAs ? { restoredAs: entry.restoredAs } : {}) };
}
/** What a restore may do. current: { exists, digest } of the original template; sameName: templates with that name now. */
export function planRestore(entry, { today, current, sameName = [] }) {
  const future = entry.reservationDates.filter(date => date >= today), past = entry.reservationDates.filter(date => date < today);
  if (current?.exists) {
    if (!entry.baseDigest || !current.digest) return { action: 'blocked', code: 'content_not_verified', message: 'Plan nadal jest na koncie, ale nie da się sprawdzić, czy jego treść jest ta sama. Dodaj termin w aplikacji Speediance.', past };
    if (current.digest !== entry.baseDigest) return { action: 'blocked', code: 'template_changed', message: 'Plan nadal jest na koncie, ale od czasu kopii się zmienił. Sam termin dodaj zwykłą drogą: speediance_preview_saved_program_schedule.', past };
    return future.length ? { action: 'reservations', code: entry.code, dates: future, past } : { action: 'blocked', code: 'nothing_to_restore', message: 'Plan jest na koncie, a wszystkie zapisane terminy już minęły.', past };
  }
  if (!entry.contentAvailable) return { action: 'blocked', code: 'content_unavailable', message: 'Tej treści nie da się odtworzyć: Speediance nie pozwolił jej odczytać przed usunięciem. Znane są tylko nazwa, kod i daty; plan trzeba ułożyć od nowa.', past };
  if (sameName.length) return { action: 'blocked', code: 'duplicate_name', message: 'Na koncie jest już plan o tej nazwie (' + sameName.join(', ') + '). Nie utworzono duplikatu.', past };
  return { action: 'template', dates: future, past };
}
