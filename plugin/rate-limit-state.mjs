// 745: one shared pause and pace per Speediance account, for every process on this computer (Claude, Codex, tunnel).
// Nothing about the limit is assumed: how long a block lasts and how many requests fit is learned from the answers. The file holds
// only times and counters; its name is a hash of the account. A damaged, old or impossible file is ignored, never trusted.
import { mkdirSync, openSync, closeSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const VERSION = 1, SPAN = 6 * 60_000, BUCKET = 5_000;
export const MAX_PAUSE_MS = SPAN;
/** Retry-After of the server is respected also above the learned limit, but never blindly for days. */
const MAX_RETRY_AFTER_MS = 60 * 60_000, FIRST_PAUSE_MS = 5_000, PROBE_LEASE_MS = 35_000, FORGET_LIMIT_MS = 2 * 60 * 60_000;

/** The hosts have separate data directories, so the pause lives next to them; a test (data in the temp directory) keeps its own. */
export function sharedRateDirectory(pluginData, { env = process.env, home = os.homedir(), temp = os.tmpdir() } = {}) {
  if (env.GM_COACH_SHARED_DIR) return path.resolve(env.GM_COACH_SHARED_DIR);
  const inside = path.relative(path.resolve(temp).toLowerCase(), path.resolve(pluginData).toLowerCase());
  return !inside.startsWith('..') && !path.isAbsolute(inside) ? path.join(pluginData, 'api-cache') : path.join(home, '.gm-coach', 'rate-limit');
}
const fresh = minInterval => ({ v: VERSION, lastAt: 0, interval: minInterval, ok: 0, pauseUntil: 0, pauseMs: 0, blockStart: 0, probe: null, probeUntil: 0, restUntil: 0, learnedMs: 0, limit: 0, windowMs: 0, limitAt: 0, usedAtBlock: 0, oldestAtBlock: 0, buckets: {} });
function sane(value, now, minInterval, maxInterval) {
  const base = fresh(minInterval); if (!value || typeof value !== 'object' || value.v !== VERSION) return base;
  const number = (key, max) => Number.isFinite(value[key]) && value[key] >= 0 && value[key] <= max ? value[key] : base[key];
  const out = { ...base, lastAt: number('lastAt', now + maxInterval * 20), interval: Math.max(minInterval, number('interval', maxInterval)), ok: number('ok', 1e6), pauseUntil: number('pauseUntil', now + MAX_RETRY_AFTER_MS), pauseMs: number('pauseMs', MAX_RETRY_AFTER_MS), blockStart: number('blockStart', now), probeUntil: number('probeUntil', now + PROBE_LEASE_MS), restUntil: number('restUntil', now + MAX_PAUSE_MS),
    learnedMs: number('learnedMs', MAX_PAUSE_MS), limit: number('limit', 1e5), windowMs: number('windowMs', SPAN), limitAt: number('limitAt', now), usedAtBlock: number('usedAtBlock', 1e5), oldestAtBlock: number('oldestAtBlock', now), probe: typeof value.probe === 'string' ? value.probe : null };
  // a pause nobody touched for a long time is over, whatever it was
  if (out.pauseUntil && now - out.pauseUntil > SPAN) out.pauseUntil = out.blockStart = out.pauseMs = 0;
  for (const [key, count] of Object.entries(value.buckets && typeof value.buckets === 'object' ? value.buckets : {})) { const at = Number(key) * BUCKET; if (Number.isFinite(at) && at > now - SPAN - BUCKET && at <= now + 60_000 && Number.isSafeInteger(count) && count > 0 && count < 1e4) out.buckets[key] = count; }
  if (out.limitAt && now - out.limitAt > FORGET_LIMIT_MS) out.limit = out.windowMs = 0;
  return out;
}
const usage = (state, now, span) => Object.entries(state.buckets).map(([key, count]) => [Number(key) * BUCKET, count]).filter(([at]) => at + BUCKET > now - span).sort((a, b) => a[0] - b[0]);
const sum = rows => rows.reduce((total, row) => total + row[1], 0);

/** decide(key) → { grant, waitMs, probe } | { waitMs, reason:'pause'|'rest'|'probe', until }; report(key, ticket, outcome). */
export function createRateState({ dir = null, minIntervalMs = 300, maxIntervalMs = 3_000, now = Date.now, random = Math.random } = {}) {
  const memory = new Map(), fileOf = key => dir ? path.join(dir, 'rate-' + createHash('sha256').update('gm-coach-rate|' + key).digest('hex').slice(0, 32) + '.json') : null;
  const real = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function transact(key, change) {
    const file = fileOf(key), lock = file && file + '.lock'; let held = false;
    if (file) for (let attempt = 0; attempt < 150 && !held; attempt++) {
      try { if (!attempt) mkdirSync(dir, { recursive: true, mode: 0o700 }); closeSync(openSync(lock, 'wx', 0o600)); held = true; }
      catch (error) {
        if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) break;
        try { if (statSync(lock).mtimeMs < performance.timeOrigin + performance.now() - 5_000) unlinkSync(lock); } catch { /* released meanwhile */ }
        await real(5 + Math.random() * 10);
      }
    }
    try {
      let stored = memory.get(key); if (file) try { stored = JSON.parse(readFileSync(file, 'utf8')); } catch { /* missing or damaged: what this process knows */ }
      const state = sane(stored, now(), minIntervalMs, maxIntervalMs), result = change(state, now());
      memory.set(key, state);
      if (file) try { const temp = file + '.' + process.pid + '.' + randomBytes(3).toString('hex') + '.tmp'; writeFileSync(temp, JSON.stringify(state), { mode: 0o600 }); try { renameSync(temp, file); } catch (error) { try { unlinkSync(temp); } catch { /* gone */ } throw error; } } catch { /* the memory copy still holds in this process */ }
      return result;
    } finally { if (held) try { unlinkSync(lock); } catch { /* taken over as stale */ } }
  }
  const decide = key => transact(key, (state, at) => {
    if (state.pauseUntil) {
      if (at < state.pauseUntil) return { reason: 'pause', waitMs: state.pauseUntil - at, until: state.pauseUntil };
      if (state.probe && at < state.probeUntil) return { reason: 'probe', waitMs: Math.min(1_000, state.probeUntil - at), until: state.probeUntil };
      state.probe = randomBytes(6).toString('hex'); state.probeUntil = at + PROBE_LEASE_MS;
      return grant(state, at, state.probe);
    }
    if (state.restUntil > at) return { reason: 'rest', waitMs: state.restUntil - at, until: state.restUntil };
    if (state.limit) {
      const rows = usage(state, at, state.windowMs), used = sum(rows);
      if (state.restUntil) { state.restUntil = 0; state.limit = Math.ceil(state.limit * 1.1); } // a rest that was enough: try a little more
      if (used >= Math.floor(state.limit * 0.95)) {
        // stop before the refusal, until a quarter of the learned number is free again
        let left = used, until = at + 1_000; for (const [bucket, count] of rows) { if (left <= state.limit * 0.75) break; left -= count; until = bucket + BUCKET + state.windowMs; }
        state.restUntil = Math.min(at + MAX_PAUSE_MS, Math.max(at + 1_000, until)); return { reason: 'rest', waitMs: state.restUntil - at, until: state.restUntil };
      }
      return grant(state, at, null, used >= state.limit * 0.7 ? 600 : 0);
    }
    return grant(state, at, null);
  });
  function grant(state, at, probe, floor = 0) {
    const slot = Math.ceil(Math.max(at, state.lastAt + Math.max(state.interval, floor))), bucket = Math.floor(slot / BUCKET);
    state.lastAt = slot; state.buckets[bucket] = (state.buckets[bucket] ?? 0) + 1;
    return { grant: true, waitMs: slot - at, ticket: { at: slot, probe } };
  }
  /** outcome: 'ok' | 'refused' | 'unknown' (no answer: the next request probes again). */
  const report = (key, ticket, outcome, { retryAfterMs = null } = {}) => {
    // an ordinary success with nothing to change needs no write
    const known = memory.get(key); if (outcome === 'ok' && !ticket?.probe && known && !known.pauseUntil && known.interval <= minIntervalMs) return Promise.resolve();
    return transact(key, (state, at) => {
    const probing = Boolean(ticket?.probe) && ticket.probe === state.probe;
    if (outcome === 'refused') {
      if (state.pauseUntil && !probing && retryAfterMs === null) return; // the rest of the same wave
      const first = !state.blockStart;
      if (first) { const rows = usage(state, at, SPAN); state.blockStart = at; state.usedAtBlock = Math.max(1, sum(rows) - 1); state.oldestAtBlock = rows[0]?.[0] ?? at; state.pauseMs = state.learnedMs ? Math.max(FIRST_PAUSE_MS, state.learnedMs * 0.9) : FIRST_PAUSE_MS; }
      else if (probing) state.pauseMs = state.learnedMs && at - state.blockStart < state.learnedMs * 1.2 ? Math.max(10_000, state.learnedMs * 0.15) : Math.min(MAX_PAUSE_MS, Math.max(FIRST_PAUSE_MS, state.pauseMs) * 2);
      if (first || probing) { state.interval = Math.min(maxIntervalMs, state.interval * 2); state.ok = 0; }
      const wait = retryAfterMs === null ? Math.min(MAX_PAUSE_MS, state.pauseMs + random() * Math.min(1_000, state.pauseMs * 0.05)) : Math.min(MAX_RETRY_AFTER_MS, Math.max(1_000, retryAfterMs));
      state.pauseUntil = Math.max(retryAfterMs === null ? 0 : state.pauseUntil, at + Math.round(wait)); state.probe = null; state.probeUntil = state.restUntil = 0;
      return;
    }
    if (outcome === 'unknown') { if (probing) { state.probe = null; state.probeUntil = 0; } return; }
    if (state.pauseUntil) {
      if (!probing) return; // sent before the refusal
      const lasted = at - state.blockStart; state.learnedMs = Math.min(MAX_PAUSE_MS, lasted);
      // only a long block says something about a number of requests; a short one is about the pace
      if (lasted >= 30_000) { const seen = Math.max(30, state.usedAtBlock); state.limit = state.limit ? Math.max(30, Math.min(Math.floor(state.limit * 0.95), seen)) : seen; state.windowMs = Math.min(SPAN, Math.max(30_000, at - state.oldestAtBlock)); state.limitAt = at; }
      Object.assign(state, { pauseUntil: 0, pauseMs: 0, blockStart: 0, probe: null, probeUntil: 0 });
      return;
    }
    if (state.interval > minIntervalMs && ++state.ok >= 10) { state.ok = 0; state.interval = Math.max(minIntervalMs, state.interval * 0.8); }
  }); };
  return Object.freeze({ decide, report });
}
