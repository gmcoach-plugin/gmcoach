import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isCompleteCycleJournal } from './cycle-replacement.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const queues = new Map();
const maxBytes = 4_000_000; // 744: = CYCLE_JOURNAL_MAX_BYTES of write-room.mjs
async function locked(file, operation) {
  const previous = queues.get(file) ?? Promise.resolve();
  const next = previous.then(operation, operation);
  queues.set(file, next.catch(() => {}));
  try { return await next; } finally { /* Keep settled queue to serialize followers. */ }
}
async function safe(file) {
  if (!path.isAbsolute(file)) throw new Error('Cycle journal requires absolute profile path.');
  const directory = await lstat(path.dirname(file));
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Unsafe cycle profile directory.');
  try { const stat = await lstat(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) throw new Error('Unsafe cycle journal.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const LOCKED = ['EPERM', 'EACCES', 'EBUSY'], nextOf = file => file + '.next';
/** 745: another program holds the journal. Nothing is lost: the newest state is in the journal or in the file next to it. */
function journalBusy(cause) { return Object.assign(new Error('Plik postępu zapisu planu jest zajęty przez inny program (np. antywirus, kopia zapasowa albo synchronizacja). Zapis zatrzymano bezpiecznie; to, co już jest na koncie, zostaje, a to samo wywołanie dokończy resztę bez duplikatów.', { cause }), { code: 'GM_COACH_CYCLE_JOURNAL_BUSY' }); }
const cycleStopped = () => Object.assign(new Error('Zapis planu zatrzymano na życzenie użytkownika. To, co już zapisano, zostaje na koncie.'), { code: 'GM_COACH_CYCLE_STOPPED' });
/** The journal, or the newer state that could not replace it. */
async function readNewest(file) {
  let main; try { main = await read(file); } catch (error) { throw LOCKED.includes(error?.code) ? journalBusy(error) : error; }
  if (!main) return main;
  let next = null; try { next = await read(nextOf(file)); } catch { next = null; }
  return next && next.identity === main.identity && next.seq > (main.seq ?? 0) ? next : main;
}
async function read(file) {
  await safe(file);
  let observed;
  try { observed = await lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!observed.isFile() || observed.isSymbolicLink() || observed.size > maxBytes) throw new Error('Unsafe cycle journal.');
  let handle;
  try { handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Invalid cycle journal size.');
    if (stat.dev !== observed.dev || stat.ino !== observed.ino) throw new Error('Cycle journal identity changed.');
    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (offset > maxBytes || offset !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.dev !== stat.dev || after.ino !== stat.ino) throw new Error('Cycle journal changed during read.');
    return JSON.parse(buffer.subarray(0, offset).toString('utf8'));
  } finally { await handle.close(); }
}
/** keep=false: the note "a request goes out now". When it cannot be stored, the request does not go out, so it must not be found later. */
async function save(file, record, { keep = true } = {}) {
  await safe(file); record.seq = (Number.isSafeInteger(record.seq) ? record.seq : 0) + 1;
  const data = JSON.stringify(record);
  if (Buffer.byteLength(data) > maxBytes) throw new Error('Cycle journal too large.');
  const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try { await handle.writeFile(data, 'utf8'); await handle.sync(); } finally { await handle.close(); }
  // 745: Windows refuses the rename while another program reads the journal; usually it is done in a moment
  const replace = async (target, attempts) => { for (let attempt = 1; ; attempt++) { try { return await rename(temp, target); } catch (error) { if (attempt >= attempts || !LOCKED.includes(error?.code)) throw error; await new Promise(resolve => setTimeout(resolve, 25)); } } };
  try { await replace(file, 80); try { await unlink(nextOf(file)); } catch { /* there was none, or it is older and ignored */ } }
  catch (error) { if (!LOCKED.includes(error?.code)) throw error; if (keep) await replace(nextOf(file), 80); throw journalBusy(error); }
  finally { try { await unlink(temp); } catch { /* renamed */ } }
}
function validate(record, identity, sessions, occurrences) {
  if (record?.version !== 1 || record.identity !== identity || !record.sessions || !record.occurrences || Object.keys(record.sessions).length !== sessions.length || Object.keys(record.occurrences).length !== occurrences.length) throw new Error('Cycle journal identity/schema mismatch.');
  for (const session of sessions) {
    const entry = record.sessions[session.sessionId];
    if (!entry || !['new', 'preparing', 'pending', 'verified'].includes(entry.state) || entry.executionDigest !== session.executionDigest || (entry.state === 'verified' && !/^[A-Za-z0-9._-]{1,128}$/.test(entry.templateCode ?? ''))) throw new Error('Invalid cycle session checkpoint.');
  }
  for (const row of occurrences) if (!['new', 'preparing', 'pending', 'verified'].includes(record.occurrences[row.occurrenceId]?.state)) throw new Error('Invalid occurrence checkpoint.');
}
/** Production orchestrator. Callbacks must perform real science/context checks,
 * remote mutations and readback; none of their success is inferred here. */
export async function executeTrainingCycle({ journalPath, accountFingerprint, prescriptionDigest, sessions, occurrences, continuationCheckpointFloor = null, adoptableJournals = null,
  revalidate, checkCalendar, createSession, reconcileSession, verifySession, reserve, verifyReservation, releaseReservation = null, releaseOtherReservations = null, reservationNotApplied = null, resumeWithinMs = 0, now = Date.now, stopRequested = null, isRequestNotSent = () => false, isDefinitiveCreateRejection = () => false }) {
  if (!/^[a-f0-9]{64}$/.test(accountFingerprint ?? '') || !/^[a-f0-9]{64}$/.test(prescriptionDigest ?? '') || !Array.isArray(sessions) || !sessions.length || sessions.length > 364 || !Array.isArray(occurrences) || !occurrences.length || occurrences.length > 364) throw new Error('Invalid cycle execution identity.');
  for (const fn of [revalidate, checkCalendar, createSession, reconcileSession, verifySession, reserve, verifyReservation]) if (typeof fn !== 'function') throw new Error('Missing cycle execution capability.');
  if (new Set(sessions.map(row => row.sessionId)).size !== sessions.length || new Set(occurrences.map(row => row.occurrenceId)).size !== occurrences.length) throw new Error('Duplicate cycle operation identities.');
  const sessionIds = new Set(sessions.map(row => row.sessionId));
  const referencedIds = new Set(occurrences.map(row => row.sessionId));
  if (sessions.length > occurrences.length || referencedIds.size !== sessionIds.size || [...referencedIds].some(id => !sessionIds.has(id))) throw new Error('Every cycle definition requires a matching occurrence.');
  const identity = hash({ accountFingerprint, prescriptionDigest, sessions: sessions.map(({ sessionId, executionDigest }) => ({ sessionId, executionDigest })), occurrences });
  // 745: the user withdrew the consent. Asked before every request that changes the account, never after one was sent.
  const halt = async () => { if (stopRequested && !stopRequested.hold && await stopRequested()) throw cycleStopped(); };
  return locked(journalPath, async () => {
    await halt();
    const lockPath = `${journalPath}.lock`;
    await safe(journalPath);
    let lock;
    try { lock = await open(lockPath, 'wx', 0o600); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const recoveryPath = `${lockPath}.recovery`;
      let recovery;
      try { recovery = await open(recoveryPath, 'wx', 0o600); }
      catch { throw new Error('Cycle recovery is owned or unresolved; no lock removal permitted.'); }
      try {
      await recovery.writeFile(JSON.stringify({ pid: process.pid, token: randomBytes(16).toString('hex') }), 'utf8');
      await recovery.sync();
      // Only affirmative OS evidence that the recorded process no longer exists
      // permits recovery. PID reuse blocks conservatively; age never authorizes it.
      await safe(lockPath);
      const owner = await read(lockPath);
      if (!Number.isSafeInteger(owner?.pid) || owner.pid <= 0) throw new Error('Unknown cycle lock owner; explicit local reconciliation required.');
      let dead = false;
      try { process.kill(owner.pid, 0); } catch (status) { dead = status.code === 'ESRCH'; }
      if (!dead) throw new Error('Cycle execution lock owner is live or unconfirmed; do not replay.');
      const unchanged = await read(lockPath);
      if (hash(unchanged) !== hash(owner)) throw new Error('Cycle lock changed during reconciliation.');
      await unlink(lockPath);
      lock = await open(lockPath, 'wx', 0o600);
      } finally { await recovery.close(); await unlink(recoveryPath); }
    }
    await lock.writeFile(JSON.stringify({ pid: process.pid, token: randomBytes(16).toString('hex') }), 'utf8');
    await lock.sync();
    let completed;
    try {
      let record = await readNewest(journalPath);
      if (!record) try { await unlink(nextOf(journalPath)); } catch { /* 745: none left by an archived journal */ }
      if (!record && continuationCheckpointFloor !== null) throw new Error('Original continuation journal is missing; no new journal or replay permitted.');
      // Adopt an already started journal of the same cycle (same session ids, payload digests and occurrences) so a re-prepared
      // draft resumes instead of creating duplicates; a started journal with different payloads blocks.
      if (!record && continuationCheckpointFloor === null && Array.isArray(adoptableJournals)) {
        for (const other of adoptableJournals) {
          if (other === journalPath) continue;
          let old; try { old = await readNewest(other); } catch { continue; }
          if (!old?.sessions || !old?.occurrences) continue;
          if (Object.keys(old.sessions).length !== sessions.length || !sessions.every(row => old.sessions[row.sessionId])) continue;
          const started = Object.values(old.sessions).some(entry => entry.state !== 'new') || Object.values(old.occurrences).some(entry => entry.state !== 'new');
          if (!started) continue;
          const same = sessions.every(row => old.sessions[row.sessionId].executionDigest === row.executionDigest) && Object.keys(old.occurrences).length === occurrences.length && occurrences.every(row => old.occurrences[row.occurrenceId]);
          // 742: only an UNFINISHED journal blocks another payload; a finished one belongs to a finished cycle
          if (!same && isCompleteCycleJournal(old)) continue;
          if (!same) { const created = Object.entries(old.sessions).filter(([, entry]) => entry.templateCode || entry.returnedCode).map(([id, entry]) => id + '=' + (entry.templateCode ?? entry.returnedCode)); const changed = sessions.filter(row => old.sessions[row.sessionId].executionDigest !== row.executionDigest).map(row => row.sessionId); throw Object.assign(new Error('Wcześniejszy dziennik tego cyklu ma rozpoczęte sesje z innym payloadem (zmienione: ' + changed.join(', ') + '; szablony już na koncie: ' + (created.join(', ') || 'brak') + '); nowe tworzenie zablokowano, aby uniknąć duplikatów. Decyzja użytkownika: (1) zostaw istniejące szablony i przygotuj podgląd dokładnie tego samego planu co wcześniej, żeby dokończyć zapis; (2) zastąp poprawionym planem (za zgodą użytkownika): gm_coach_reconcile_pending_program_write {confirm:true, abandon_cycle_journal:"' + String(other).split(/[\\/]/).pop() + '", replace_journal_templates:true} — usuwa tylko szablony tego dziennika i archiwizuje go; potem zapisz nowy plan.'), { cycleJournalConflict: { journal: String(other).split(/[\\/]/).pop(), changedSessions: changed, createdTemplates: created } }); }
          record = { ...old, identity };
          await save(journalPath, record);
          break;
        }
      }
      if (!record) {
        record = { version: 1, identity, sessions: Object.fromEntries(sessions.map(row => [row.sessionId, { state: 'new', executionDigest: row.executionDigest }])), occurrences: Object.fromEntries(occurrences.map(row => [row.occurrenceId, { state: 'new' }])) };
        await save(journalPath, record);
      }
      validate(record, identity, sessions, occurrences);
      if (continuationCheckpointFloor !== null) {
        validate(continuationCheckpointFloor, identity, sessions, occurrences);
        assertContinuationCheckpointFloor(continuationCheckpointFloor, record);
      }
      await revalidate(); await checkCalendar(record);
      // 745: a write resumed after a pause of Speediance does not read again what it confirmed a moment ago; the final check below reads all
      const since = at => resumeWithinMs > 0 && Number.isFinite(at) && now() - at >= 0 && now() - at < resumeWithinMs, stamp = () => resumeWithinMs > 0 ? now() : undefined;
      for (const session of sessions) {
        const entry = record.sessions[session.sessionId];
        if (entry.state === 'pending') {
          const code = await reconcileSession(session, entry);
          if (code && entry.returnedCode !== undefined && code !== entry.returnedCode) throw new Error('Uncertain cycle creation reconciliation differs from journaled response code; no POST replay.');
          if (code && Object.entries(record.sessions).some(([id, other]) => id !== session.sessionId && other.templateCode === code)) throw new Error('Uncertain cycle creation reconciled to a code owned by another session; no POST replay.');
          if (!code || !await verifySession(session, code)) throw new Error('Uncertain cycle creation remains blocked; no POST replay.');
          entry.state = 'verified'; entry.templateCode = code; entry.verifiedAt = stamp(); await save(journalPath, record);
        } else if (['new', 'preparing'].includes(entry.state)) {
          await halt(); await checkCalendar(record); await revalidate();
          entry.state = 'preparing'; await save(journalPath, record);
          // Preserve uncertainty unless the private transport capability proves this request never reached fetch.
          let code;
          try { code = await createSession(session, async baseline => { entry.baselineCodes = baseline; await save(journalPath, record); }, async () => { await halt(); entry.state = 'pending'; delete entry.returnedCode; await save(journalPath, record, { keep: false }); }, async returned => {
            // Exact code returned by this POST, journaled before any readback so an uncertain readback never needs the template list.
            if (entry.state !== 'pending' || typeof returned !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(returned)) throw new Error('Invalid create response code checkpoint.');
            const owned = Object.entries(record.sessions).some(([id, other]) => id !== session.sessionId && (other.templateCode === returned || other.returnedCode === returned));
            if (owned) throw new Error('Create response returned a code already owned by another session of this cycle; no POST replay.');
            entry.returnedCode = returned; await save(journalPath, record);
          }); }
          catch (error) {
            if (isRequestNotSent(error, 'create') === true) { entry.state = 'preparing'; await save(journalPath, record); }
            // Only server-owned provenance of an explicit API capacity refusal (no template created) re-opens the session.
            else if (entry.state === 'pending' && entry.returnedCode === undefined && isDefinitiveCreateRejection(error) === true) { entry.state = 'preparing'; entry.lastCreateRejection = 'api-template-capacity'; await save(journalPath, record); }
            throw error;
          }
          if (entry.state !== 'pending') throw new Error('Create callback omitted durable dispatch checkpoint.');
          if (entry.returnedCode !== undefined && code !== entry.returnedCode) throw new Error('Create result differs from journaled response code; no POST replay.');
          if (!code || !await verifySession(session, code)) throw new Error('Cycle creation readback failed; no POST replay.');
          entry.templateCode = code; entry.state = 'verified'; entry.verifiedAt = stamp(); delete entry.finalAt; await save(journalPath, record);
        } else if (!since(entry.verifiedAt) && !await verifySession(session, entry.templateCode)) throw new Error('Verified cycle program was removed or changed; do not recreate automatically.');
      }
      for (const row of occurrences) {
        const entry = record.occurrences[row.occurrenceId], code = record.sessions[row.sessionId]?.templateCode;
        if (!code) throw new Error('Cycle occurrence has no verified program.');
        // 742: only inside a consented swap: a lost response (never confirmed) whose date is verifiably empty may be sent again
        if (entry.state === 'pending' && reservationNotApplied && !await verifyReservation(row, code) && await reservationNotApplied(row, code, entry) === true) { entry.state = 'preparing'; await save(journalPath, record); }
        if (entry.state === 'verified' && since(entry.verifiedAt)) continue;
        if (!['new', 'preparing'].includes(entry.state)) {
          if (!await verifyReservation(row, code)) throw new Error('Pending/verified reservation missing or unavailable; no automatic resend.');
          entry.state = 'verified'; entry.verifiedAt = stamp(); await save(journalPath, record); continue;
        }
        await halt(); await checkCalendar(record); await verifySession(sessions.find(session => session.sessionId === row.sessionId), code).then(valid => { if (!valid) throw new Error('Cycle program changed before scheduling.'); });
        await revalidate(); entry.state = 'preparing'; await save(journalPath, record);
        // 742: with the user's consent the old reservation of this date goes only now, when every new template is verified
        await halt();
        try {
        // 745: the old date and the new one are one step: stopping between them would leave the day empty
        if (releaseReservation) { if (stopRequested) stopRequested.hold = true; await releaseReservation(row); }
        try { await reserve(row, code, async () => { await halt(); entry.state = 'pending'; if (reservationNotApplied) entry.dispatchedAt = new Date().toISOString(); await save(journalPath, record, { keep: false }); }); }
        catch (error) {
          if (isRequestNotSent(error) === true) { entry.state = 'preparing'; await save(journalPath, record); }
          throw error;
        }
        if (entry.state !== 'pending') throw new Error('Reservation callback omitted durable dispatch checkpoint.');
        if (!await verifyReservation(row, code)) throw new Error('Cycle calendar readback failed; no automatic resend.');
        entry.state = 'verified'; entry.verifiedAt = stamp(); await save(journalPath, record);
        } finally { if (stopRequested) stopRequested.hold = false; }
      }
      if (releaseOtherReservations) await halt();
      if (releaseOtherReservations) await releaseOtherReservations();
      // Historical checkpoints never replace current account state at completion.
      await revalidate(); await checkCalendar(record);
      // 745: this check also keeps its place, or a strict limit would never let it reach the end
      const final = async (entry, check, message) => { if (since(entry.finalAt)) return; if (!await check()) throw new Error(message); if (resumeWithinMs > 0) { entry.finalAt = now(); await save(journalPath, record); } };
      for (const session of sessions) { const entry = record.sessions[session.sessionId]; await final(entry, () => verifySession(session, entry.templateCode), 'Final cycle template readback failed.'); }
      for (const row of occurrences) await final(record.occurrences[row.occurrenceId], () => verifyReservation(row, record.sessions[row.sessionId].templateCode), 'Final cycle calendar readback failed.');
      if (resumeWithinMs > 0) { for (const entry of [...Object.values(record.sessions), ...Object.values(record.occurrences)]) { delete entry.verifiedAt; delete entry.finalAt; } await save(journalPath, record); } // a later call checks everything again
      completed = { complete: true, programs: Object.fromEntries(Object.entries(record.sessions).map(([key, entry]) => [key, { state: entry.state, executionDigest: entry.executionDigest, templateCode: entry.templateCode }])), occurrences: record.occurrences };
      return completed;
    } finally {
      try { await lock.close(); await unlink(lockPath); }
      catch { if (completed) completed.localCleanupDiagnostic = 'Verified cycle remains saved; lock cleanup failed. Do not recreate programs.'; }
    }
  });
}

/** Read only through the same bounded descriptor as the executor. Account and
 * server-derived path must be resolved by the caller; absence is never resumable. */
export async function readCycleContinuationJournal(journalPath) {
  const record = await readNewest(journalPath);
  if (!record) throw new Error('Original continuation journal is missing.');
  return record;
}
export function assertContinuationCheckpointFloor(floor, current) {
  for (const [id, old] of Object.entries(floor.sessions)) {
    const fresh = current.sessions[id];
    if (old.state === 'verified' && (fresh.state !== 'verified' || fresh.templateCode !== old.templateCode)) throw new Error('Verified continuation program checkpoint regressed.');
    if (old.state === 'pending' && !['pending','verified'].includes(fresh.state)) throw new Error('Uncertain continuation creation checkpoint regressed.');
    if (old.state === 'pending' && JSON.stringify(fresh.baselineCodes) !== JSON.stringify(old.baselineCodes)) throw new Error('Original uncertain creation baseline changed.');
    if (old.state === 'pending' && old.returnedCode !== undefined && fresh.state === 'pending' && fresh.returnedCode !== old.returnedCode) throw new Error('Original uncertain creation response code changed.');
    if (old.state === 'pending' && old.returnedCode !== undefined && fresh.state === 'verified' && fresh.templateCode !== old.returnedCode) throw new Error('Original uncertain creation response code changed.');
  }
  for (const [id, old] of Object.entries(floor.occurrences)) {
    const fresh = current.occurrences[id];
    if (['pending','verified'].includes(old.state) && !['pending','verified'].includes(fresh.state)) throw new Error('Continuation reservation uncertainty regressed.');
    if (old.state === 'verified' && fresh.state !== 'verified') throw new Error('Verified continuation reservation checkpoint regressed.');
  }
}
