import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRateState } from './rate-limit-state.mjs';

/** Shared Speediance transport throttle: per-profile serialized limiter, a shared pause after 2001 (rate-limit-state.mjs) and TTL read cache (memory + disk). */
export const DEFAULT_CACHE_TTLS = Object.freeze([
  // constant data of Speediance: hours, and on disk
  [/^\/app\/accessories\/list/, 6 * 60 * 60_000],
  [/^\/app\/actionLibraryGroup\/userActionStatPage/, 10 * 60_000, { memoryOnly: true }],
  [/^\/app\/actionLibraryGroup\//, 6 * 60 * 60_000],
  [/^\/app\/actionLibraryTab\/list/, 6 * 60 * 60_000],
  // a finished workout does not change; its sets stay in memory only
  [/^\/app\/trainingInfo\//, 30 * 60_000, { memoryOnly: true }],
  // plans and dates: at most a minute, and gone after every write that touches them
  [/^\/app\/v4\/customTrainingTemplate\/appPage/, 60_000],
  [/^\/app\/v3\/customTrainingTemplate\/detailByCode/, 60_000],
  [/^\/app\/v5\/trainingCalendar\/monthNew/, 60_000]
]);
const DISK_MIN_TTL = 10 * 60_000;
/** How old an answer may be while Speediance asks for a break. Only for building and previewing, never for a write. */
const STALE = [[/^\/app\/(?:accessories\/list|actionLibraryTab\/list|actionLibraryGroup\/(?!userActionStatPage))/, 7 * 24 * 60 * 60_000], [/^\/app\/userinfo\/info/, 6 * 60 * 60_000], [/^\/app\/v[345]\/(?:customTrainingTemplate|trainingCalendar)\//, 30 * 60_000]];
const DYNAMIC = /^\/app\/v[345]\/(?:customTrainingTemplate|trainingCalendar)\//, GROUP_LIST = /^\/app\/actionLibraryGroup\/list\?ids=/;
/** What one tool call may wait for; the host gives up after about a minute. deadline: ms or null; maxWaitMs: for one pause. */
const budgets = new AsyncLocalStorage();
export const withRateBudget = (budget, run) => budgets.run(budget, run);
export const currentRateBudget = () => budgets.getStore() ?? null;
const hash = value => createHash('sha256').update(value).digest('hex');

export function isSpeedianceRateLimited(envelope) {
  if (!envelope || typeof envelope !== 'object') return false;
  const message = [envelope.message, envelope.msg].find(value => typeof value === 'string') ?? '';
  return Number(envelope.code) === 2001 || /request too frequent/i.test(message);
}
/** 2001 "Request too frequent" is a gateway rejection before execution; only then may a write be retried. */
export function isRejectedBeforeExecution(envelope) {
  const message = [envelope?.message, envelope?.msg].find(value => typeof value === 'string') ?? '';
  return Number(envelope?.code) === 2001 && /request too frequent/i.test(message);
}

export function createSpeedianceThrottle({ minIntervalMs = 300, maxAttempts = 5, baseDelayMs = 1500, maxDelayMs = 20_000, cooldownMs = 60_000, maxWaitMs = 20_000, stateDir = null, random = Math.random, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), cacheDir = null, ttls = DEFAULT_CACHE_TTLS, maxEntries = 500 } = {}) {
  const tails = new Map(), memory = new Map(), accounts = new Map(), probes = new Map(), groups = new Map();
  const rate = createRateState({ dir: stateDir, minIntervalMs, now, random });
  /** Two profiles of one account share its limit. */
  const account = (profile, id) => { accounts.set(profile, String(id)); }, keyOf = profile => accounts.get(profile) ?? String(profile);
  /** Waits for the turn of this account; a pause longer than the budget of the call ends in a clean error instead of a silent wait. Nothing has been sent then. */
  async function acquire(profile, { write = false } = {}) {
    const key = keyOf(profile), previous = tails.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const tail = previous.then(() => gate);
    tails.set(key, tail);
    await previous;
    try {
      for (;;) {
        const budget = budgets.getStore();
        // 745: a withdrawn write is not repeated after a refusal and does not wait for its turn; a sent one is still read back
        if (budget?.stopRequested && write && !budget.stopRequested.hold && await budget.stopRequested()) throw Object.assign(new Error('Zapis zatrzymano na życzenie użytkownika przed wysłaniem tego żądania.'), { code: 'GM_COACH_CYCLE_STOPPED' });
        const turn = await rate.decide(key);
        if (turn.grant) {
          if (turn.waitMs > 0) await sleep(turn.waitMs);
          const ticket = { ...turn.ticket, key }; if (ticket.probe) { let done; probes.set(key, new Promise(resolve => { done = resolve; })); ticket.done = done; }
          return ticket;
        }
        const own = probes.get(key); if (turn.reason === 'probe' && own) { await own; continue; } // one request tries, the others wait for its answer
        const stopping = turn.reason !== 'probe' && turn.waitMs > 3_000 && budget?.stopRequested && await budget.stopRequested();
        const left = stopping ? 0 : Math.min(budget?.maxWaitMs ?? maxWaitMs, budget?.deadline ? Math.max(3_000, budget.deadline - now()) : Infinity);
        if (turn.reason !== 'probe' && turn.waitMs > left) { const error = rateLimitError(0, write, turn.until); if (budget) budget.limited = error; throw error; }
        await sleep(turn.waitMs);
      }
    } finally { release(); if (tails.get(key) === tail) tails.delete(key); }
  }
  /** Every request that got a turn says how it ended: 'ok', 'refused' (2001, HTTP 429) or 'unknown'. Only the first word counts. */
  async function report(ticket, outcome, options) {
    if (!ticket || ticket.settled) return; ticket.settled = true;
    try { await rate.report(ticket.key, ticket, outcome, options); } finally { if (ticket.done) { probes.delete(ticket.key); ticket.done(); } }
  }
  const delay = attempt => Math.round(Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) * (0.5 + random() * 0.5));
  const rule = apiPath => ttls.find(([pattern]) => pattern.test(apiPath)) ?? [null, 0], ttlFor = apiPath => rule(apiPath)[1], graceFor = apiPath => (STALE.find(([pattern]) => pattern.test(apiPath)) ?? [null, 0])[1];
  const onDisk = apiPath => ttlFor(apiPath) >= DISK_MIN_TTL && !rule(apiPath)[2]?.memoryOnly;
  /** The catalog is read in batches; one exercise of a batch does not need its own request. */
  function noteGroups(scope, apiPath, value, expiresAt) {
    if (!GROUP_LIST.test(apiPath) || !Array.isArray(value?.data)) return;
    const asked = new URLSearchParams(apiPath.split('?')[1]).getAll('ids'); if (asked.length < 2) return;
    const rows = groups.get(scope) ?? new Map(); groups.set(scope, rows);
    for (const id of asked) { const own = value.data.filter(row => String(row?.id) === id); if (own.length === 1) rows.set(id, { value: { ...value, data: own }, expiresAt }); }
  }
  const singleGroup = (scope, apiPath, time) => { const id = /^\/app\/actionLibraryGroup\/list\?ids=(\d+)$/.exec(apiPath)?.[1], row = id && groups.get(scope)?.get(id); return row && row.expiresAt > time ? structuredClone(row.value) : null; };
  const fileFor = (scope, apiPath) => cacheDir ? path.join(cacheDir, hash(scope + '\n' + apiPath) + '.json') : null;
  /** stale: also an answer after its time, for a call that may build on it while Speediance asks for a break. */
  function cacheGet(scope, apiPath, { stale = false } = {}) {
    const ttl = ttlFor(apiPath), extra = stale ? Math.max(0, graceFor(apiPath) - ttl) : 0; if (!ttl && !extra) return null;
    const key = scope + '\n' + apiPath, time = now();
    const hit = memory.get(key);
    if (hit && hit.expiresAt + extra > time) return structuredClone(hit.value);
    if (hit && hit.expiresAt + graceFor(apiPath) <= time) memory.delete(key);
    const single = singleGroup(scope, apiPath, time - extra); if (single) return single;
    const file = onDisk(apiPath) ? fileFor(scope, apiPath) : null;
    if (!file) return null;
    try {
      const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (stored.key !== hash(key) || !(stored.expiresAt + extra > time)) return null;
      memory.set(key, { value: stored.value, expiresAt: stored.expiresAt, scope }); noteGroups(scope, apiPath, stored.value, stored.expiresAt);
      return structuredClone(stored.value);
    } catch { return null; }
  }
  function cacheSet(scope, apiPath, value) {
    const ttl = ttlFor(apiPath); if (!ttl && !graceFor(apiPath)) return;
    const key = scope + '\n' + apiPath, expiresAt = now() + ttl;
    memory.delete(key); memory.set(key, { value: structuredClone(value), expiresAt, scope }); noteGroups(scope, apiPath, value, expiresAt);
    while (memory.size > maxEntries) memory.delete(memory.keys().next().value);
    const file = onDisk(apiPath) ? fileFor(scope, apiPath) : null;
    if (!file) return;
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      const temp = file + '.' + process.pid + '.tmp';
      fs.writeFileSync(temp, JSON.stringify({ key: hash(key), scope: hash(scope), expiresAt, value }));
      fs.renameSync(temp, file);
    } catch { /* cache is best effort */ }
  }
  /** What a write touches: a reservation = its month; a new plan = the list; an edited or deleted plan = list, details and dates. Unknown = all of them. */
  function touched({ apiPath = '', method = 'POST', body = null } = {}) {
    if (/^\/app\/templateReservation/.test(apiPath) && /^\d{4}-\d{2}-\d{2}$/.test(body?.thatDay ?? '')) return item => /\/trainingCalendar\//.test(item) && item.includes('date=' + body.thatDay.slice(0, 7));
    if (/^\/app\/v2\/customTrainingTemplate/.test(apiPath) && method.toUpperCase() === 'POST' && body && !body.id) return item => /\/customTrainingTemplate\/appPage/.test(item);
    return item => DYNAMIC.test(item);
  }
  /** Any write for a profile/account drops its short-lived template/calendar entries. */
  function invalidate(scope, write) { const hit = touched(write); for (const [key, entry] of memory) if (entry.scope === scope && hit(key.slice(key.indexOf('\n') + 1))) memory.delete(key); }
  /** 744: a deletion, restore or swap must not trust a read up to a minute old. */
  function invalidateProfile(profile) { for (const [key, entry] of memory) if (entry.scope?.startsWith(profile + ':') && DYNAMIC.test(key.slice(key.indexOf('\n') + 1))) memory.delete(key); }
  function rateLimitError(attempts, write, until = now() + cooldownMs) {
    const seconds = Math.max(1, Math.ceil((until - now()) / 1000)), retryAt = new Date(until).toISOString();
    const error = new Error(`API Speediance prosi o przerwę: za dużo zapytań w krótkim czasie (kod 2001, limit liczby żądań). Spróbuj ponownie za około ${seconds} s (retryAt: ${retryAt}).${attempts ? ` Ponowiono ${attempts} razy.` : ''}${write ? ' To żądanie zapisu zostało odrzucone przed wykonaniem; niczego nie zapisano.' : ''}`);
    error.code = 'SPEEDIANCE_RATE_LIMITED'; error.retryAfterSeconds = seconds; error.retryAt = retryAt;
    return error;
  }
  return Object.freeze({ account, acquire, report, delay, sleep, maxAttempts, cacheGet, cacheSet, invalidate, invalidateProfile, ttlFor, rateLimitError, isRateLimited: isSpeedianceRateLimited, isRejectedBeforeExecution });
}

