// 744 (live 1.0.742: a full notes file stopped a cycle write after 9 of 16 templates): everything a cycle write has to keep on
// this computer is measured in the preview and once more before the first change on the account.
/** Bound of training-cycle-executor.mjs: 364 sessions with the codes of a full account fit. */
export const CYCLE_JOURNAL_MAX_BYTES = 4_000_000;
const MB = 1024 * 1024;
const size = value => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
/** Largest journal of this cycle: every session with the codes of a full account, every date with its marks. */
export const journalUpperBound = (sessions, occurrences) => 1000 + sessions * (700 + 100 * 44) + occurrences * 700;
/** Notes of one session as they will be stored; identityOf may refuse (then the plan and payload are the measure). */
export function noteBytes(session, identityOf = () => null) {
  const plan = session?.plan ?? {}; let identity = null;
  try { identity = identityOf(session); } catch { identity = null; }
  return 400 + size({ warmup: plan.warmup, postWorkoutStretching: plan.postWorkoutStretching, savedPlanIdentity: identity ?? { exercises: plan.exercises, supersetBlocks: plan.supersetBlocks, payload: session?.payload } });
}
/** Sessions of this cycle whose notes a started write already keeps: they are inside notesUsed. journals: read cycle journals; notes: code → note. */
export function sessionsWithNotes(sessions, journals, notes) {
  const kept = new Set();
  for (const journal of journals) for (const { sessionId, executionDigest } of sessions) { const entry = journal?.sessions?.[sessionId], code = entry?.templateCode ?? entry?.returnedCode; if (executionDigest && entry?.executionDigest === executionDigest && code && notes?.[code]) kept.add(sessionId); }
  return kept;
}
/** → [] or [{ what, message }]. freeBytes null = unknown (no decision). */
export function cycleWriteProblems({ notesUsed = 0, notesNew = 0, notesMax, sessions = 0, occurrences = [], journalMax, freeBytes = null, copies = 0 }) {
  const out = [], mb = value => (value / MB).toFixed(1).replace('.', ',') + ' MB';
  if (notesUsed + notesNew > notesMax) out.push({ what: 'notes', message: `notatki planów nie zmieszczą się w pliku (jest ${mb(notesUsed)}, dojdzie ${mb(notesNew)}, limit ${mb(notesMax)}); usuń stare zapisane plany przez GM Coach` });
  const journal = journalUpperBound(sessions, occurrences.length);
  if (journal > journalMax) out.push({ what: 'journal', message: `dziennik zapisu przekroczyłby limit ${mb(journalMax)}; podziel cykl na krótsze` });
  const seen = new Set(), twice = new Set(); for (const { date } of occurrences) { if (seen.has(date)) twice.add(date); seen.add(date); }
  if (twice.size) out.push({ what: 'calendar', message: 'kalendarz przyjmuje jeden trening tego cyklu dziennie, a dwa są w dniach: ' + [...twice].slice(0, 10).join(', ') });
  const needed = 10 * MB + 2 * (notesUsed + notesNew) + 2 * journal + Math.min(copies * 256 * 1024, 64 * MB);
  if (Number.isFinite(freeBytes) && freeBytes < needed) out.push({ what: 'disk', message: `za mało miejsca na dysku (wolne ${mb(freeBytes)}, potrzebne ${mb(needed)})` });
  return out;
}
export const writeRoomError = problems => Object.assign(new Error('Zapis cyklu nie zmieści się lokalnie, więc niczego nie wysłano na konto: ' + problems.map(row => row.message).join('; ') + '.'), { guardCode: 'local_write_room', guardDetails: { problems: problems.map(row => row.what) } });
