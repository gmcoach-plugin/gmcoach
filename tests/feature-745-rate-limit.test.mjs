// 745: Speediance limits the number of requests. Everything here runs on invented data, a synthetic API and a test clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSpeedianceThrottle, withRateBudget } from '../plugin/speediance-throttle.mjs';
import { createRateState, sharedRateDirectory } from '../plugin/rate-limit-state.mjs';
import { createPacedCalls } from '../plugin/paced-calls.mjs';
import { executeTrainingCycle } from '../plugin/training-cycle-executor.mjs';
import { loadConsent, saveConsent, CONSENT_TTL_MS } from '../plugin/cycle-consent-store.mjs';
import { withServer, saveInterview } from './fixtures/followup-744-server.mjs';
import { library, tabs, answers, limited, patient, previewPlan, reviewPlan, raw } from './fixtures/rate-limit-plan.mjs';

const W = 300_000, clock = (t = 1e12) => ({ now: () => t, sleep: async ms => { t += ms; }, set: value => { t = Math.max(t, value); } });
const temp = async run => { const dir = await mkdtemp(path.join(os.tmpdir(), 'gm-rate-')); try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } };
/** Speediance with a limit: a moving window, or a refusal that closes the account for the whole window. */
function api(c, { limit = Infinity, block = false } = {}) {
  const times = [], seen = { accepted: 0, refused: 0, run: 0, longest: [], at: [] }; let closed = 0;
  return { seen, open: () => { const at = c.now(); while (times.length && times[0] <= at - W) times.shift(); const no = at < closed || times.length >= limit;
    if (no) { if (block && at >= closed) closed = at + W; seen.refused++; seen.at.push(at); if (!seen.run++) seen.longest.push(1); else seen.longest[seen.longest.length - 1]++; } else { seen.run = 0; seen.accepted++; times.push(at); } return !no; } };
}

const LIMITS = [['60 na 5 min', { limit: 60 }], ['100 na 5 min', { limit: 100 }], ['200 na 5 min', { limit: 200 }], ['stała blokada 5 min', { limit: 100, block: true }]];
for (const [label, rule] of LIMITS) test('745 limit, ' + label + ': 20 templates and 30 dates are saved whole, once, without a wave of retries', () => temp(async dir => {
  const c = clock(), server = api(c, rule), throttle = createSpeedianceThrottle({ now: c.now, sleep: c.sleep, stateDir: dir, random: () => 0.5 }), templates = new Map(), dates = new Map(), notSent = new WeakSet(), start = c.now();
  const request = async (write, action) => { for (;;) { let ticket; try { ticket = await throttle.acquire('athlete', { write }); } catch (error) { notSent.add(error); throw error; } const ok = server.open(); await throttle.report(ticket, ok ? 'ok' : 'refused'); if (ok) return action(); } };
  const id = i => String(i).padStart(2, '0'), sessions = Array.from({ length: 20 }, (_, i) => ({ sessionId: 's' + id(i), executionDigest: id(i).repeat(32) })), occurrences = Array.from({ length: 30 }, (_, i) => ({ occurrenceId: 'o' + id(i), sessionId: 's' + id(i % 20), date: '2030-01-' + id(i + 1) }));
  let posts = 0; const write = () => executeTrainingCycle({ resumeWithinMs: 30 * 60_000, now: c.now, journalPath: path.join(dir, 'cycle.json'), accountFingerprint: 'a'.repeat(64), prescriptionDigest: 'b'.repeat(64), sessions, occurrences, revalidate: async () => {}, checkCalendar: async () => request(false, () => {}), isRequestNotSent: error => notSent.has(error),
    createSession: async (session, baseline, mark, returned) => { await baseline([...templates.values()]); await mark(); const code = await request(true, () => { posts++; const made = 'c' + posts; assert.ok(!templates.has(session.sessionId), 'a second template'); templates.set(session.sessionId, made); return made; }); await returned(code); return code; },
    reconcileSession: async (_s, entry) => entry.returnedCode ?? null, verifySession: async (session, code) => request(false, () => templates.get(session.sessionId) === code),
    reserve: async (row, code, mark) => { await mark(); await request(true, () => { posts++; assert.ok(!dates.has(row.date), 'a second reservation'); dates.set(row.date, code); }); }, verifyReservation: async (row, code) => request(false, () => dates.get(row.date) === code) });
  const paced = createPacedCalls({ now: c.now, profileOf: async () => 'athlete', timer: () => () => {}, progress: async () => { const journal = JSON.parse(await readFile(path.join(dir, 'cycle.json'), 'utf8')), rows = list => ({ total: Object.keys(list).length, verified: Object.values(list).filter(row => row.state === 'verified').length }); return { sessions: rows(journal.sessions), reservations: rows(journal.occurrences) }; } });
  let out, pauses = 0; for (let i = 0; i < 80; i++) { out = await paced.run('speediance_execute_training_cycle', { cyclePreviewId: 'p', confirm: true }, write); if (out.complete === true) break; assert.equal(out.executionStatus, 'paused'); assert.match(out.message, /Zapisano \d+ z 20 szablonów i \d+ z 30 terminów; Speediance prosi o przerwę, ciąg dalszy za ok\./); pauses++; c.set(Date.parse(out.retryAt)); }
  assert.equal(out.complete, true); assert.deepEqual([templates.size, dates.size, posts], [20, 30, 50]);
  // the first block teaches the length; later ones cost one or two questions
  assert.ok(server.seen.longest.every((row, i) => row <= (i ? 3 : 7)), JSON.stringify(server.seen.longest)); assert.ok(server.seen.refused <= server.seen.accepted * 0.1, server.seen.refused + '/' + server.seen.accepted);
  await assert.rejects(async () => { templates.delete('s03'); for (let i = 0; i < 20; i++) { const again = await paced.run('speediance_execute_training_cycle', { cyclePreviewId: 'p', confirm: true }, write); assert.equal(again.executionStatus, 'paused', 'a removed template is seen'); c.set(Date.parse(again.retryAt)); } }, /removed or changed/);
  assert.ok(pauses > 0); const ideal = (Math.ceil(server.seen.accepted / rule.limit) - 1) * W; assert.ok(c.now() - start <= ideal * 2 + 6 * 60_000, (c.now() - start) / 60_000 + ' min, ideał ' + ideal / 60_000);
}));

test('745 no limit: the pace stays 300 ms and nothing waits longer', async () => {
  const c = clock(), throttle = createSpeedianceThrottle({ now: c.now, sleep: c.sleep }), start = c.now(); for (let i = 0; i < 1000; i++) await throttle.report(await throttle.acquire('a'), 'ok'); assert.equal(c.now() - start, 999 * 300);
});
test('745 one pause for the whole account: parallel requests wait, one tries, the rest follow only after its success', async () => {
  const c = clock(), throttle = createSpeedianceThrottle({ now: c.now, sleep: c.sleep, random: () => 0 }); throttle.account('ola', 'EU:1'); throttle.account('ola2', 'EU:1'); throttle.account('jan', 'EU:2');
  let shut = true, sent = 0; const one = async profile => { for (;;) { const ticket = await throttle.acquire(profile); sent++; await new Promise(resolve => setImmediate(resolve)); if (sent >= 4) shut = false; const refused = shut && profile !== 'jan'; await throttle.report(ticket, refused ? 'refused' : 'ok'); if (!refused) return; } };
  await one('jan'); sent = 0; await Promise.all(['ola', 'ola2', 'ola', 'ola2', 'ola', 'ola'].map(one)); assert.ok(sent <= 11, 'żądań: ' + sent);
  const before = c.now(); await one('jan'); assert.ok(c.now() - before <= 300, 'another account does not wait');
});
test('745 two processes: one learns about the block, the other respects it; after the time exactly one of them tries', () => temp(async dir => {
  const c = clock(), make = () => createRateState({ dir, now: c.now, random: () => 0 }), a = make(), b = make();
  const first = await a.decide('k'); assert.equal(first.grant, true); await a.report('k', first.ticket, 'refused'); const wait = await b.decide('k'); assert.deepEqual([wait.reason, wait.waitMs], ['pause', 5_000]);
  c.set(c.now() + 5_000); const turns = [await b.decide('k'), await a.decide('k')]; assert.deepEqual(turns.map(row => row.grant ?? row.reason), [true, 'probe']); await b.report('k', turns[0].ticket, 'ok'); assert.equal((await a.decide('k')).grant, true);
  const names = await readdir(dir); assert.ok(names.every(name => /^rate-[a-f0-9]{32}\.json$/.test(name)), names.join()); assert.doesNotMatch(await readFile(path.join(dir, names[0]), 'utf8'), /"k"|token|user/);
}));
test('745 two real processes share one pace without losing a request of the other', { timeout: 60_000 }, () => temp(async dir => {
  const code = `import { createRateState } from ${JSON.stringify(new URL('../plugin/rate-limit-state.mjs', import.meta.url).href)}; const s = createRateState({ dir: ${JSON.stringify(dir)}, minIntervalMs: 20 }); const out = []; for (let i = 0; i < 25; i++) { const t = await s.decide('k'); out.push(t.ticket.at); await new Promise(r => setTimeout(r, t.waitMs)); } console.log(JSON.stringify(out));`;
  const runs = await Promise.all([1, 2].map(() => new Promise((resolve, reject) => { const child = spawn(process.execPath, ['--input-type=module', '-e', code], { windowsHide: true }); let text = ''; child.stdout.on('data', part => { text += part; }); child.on('close', () => { try { resolve(JSON.parse(text)); } catch (error) { reject(error); } }); })));
  const all = runs.flat().sort((x, y) => x - y); assert.equal(all.length, 50); for (let i = 1; i < all.length; i++) assert.ok(all[i] - all[i - 1] >= 20, all[i] - all[i - 1] + ' ms');
}));
test('745 a damaged, foreign or impossible file never blocks', () => temp(async dir => {
  const c = clock(), seed = createRateState({ dir, now: c.now }); await seed.decide('k'); const file = path.join(dir, (await readdir(dir))[0]);
  for (const text of ['', '{', 'null', '[]', '{"v":99,"pauseUntil":9e15}', JSON.stringify({ v: 1, pauseUntil: c.now() + 90 * 86_400_000, interval: 1e9, limit: -5, buckets: { x: 1, 5: 'a' } }), JSON.stringify({ v: 1, pauseUntil: c.now() - 86_400_000, blockStart: 1, probe: 'x' })]) { await writeFile(file, text); const turn = await createRateState({ dir, now: c.now }).decide('k'); assert.equal(turn.grant, true, text); assert.ok(turn.waitMs <= 3_000, text); }
  assert.equal(sharedRateDirectory(path.join(os.tmpdir(), 'x')), path.join(os.tmpdir(), 'x', 'api-cache')); assert.equal(sharedRateDirectory(path.resolve('/dane/gm'), { env: {}, home: path.resolve('/dom'), temp: path.resolve('/tymczasowe') }), path.join(path.resolve('/dom'), '.gm-coach', 'rate-limit'));
}));
test('745 Retry-After sets the time of the next request; a short block slows the pace, which then recovers', async () => {
  const c = clock(), state = createRateState({ now: c.now, random: () => 0 }), first = await state.decide('k'); await state.report('k', first.ticket, 'refused', { retryAfterMs: 90_000 }); assert.equal((await state.decide('k')).waitMs, 90_000);
  c.set(c.now() + 90_000); await state.report('k', (await state.decide('k')).ticket, 'ok'); await state.decide('k'); assert.equal((await state.decide('k')).waitMs >= 600, true);
  for (let i = 0; i < 80; i++) { const turn = await state.decide('k'); c.set(c.now() + turn.waitMs); await state.report('k', turn.ticket, 'ok'); } const last = await state.decide('k'); c.set(c.now() + last.waitMs); assert.equal((await state.decide('k')).waitMs, 300);
});
test('745 cache: a write drops only what it touches; old answers are given only when asked for; one exercise comes from its batch', () => temp(async dir => {
  const c = clock(), throttle = createSpeedianceThrottle({ now: c.now, cacheDir: dir }), list = '/app/v4/customTrainingTemplate/appPage?x=1', detail = '/app/v3/customTrainingTemplate/detailByCode?code=a', month = m => '/app/v5/trainingCalendar/monthNew?date=' + m + '&selectedDeviceType=1', catalog = '/app/actionLibraryTab/list?deviceType=1';
  const fill = () => { for (const item of [list, detail, month('2030-01'), month('2030-02'), catalog]) throttle.cacheSet('s', item, { code: 0, data: [item] }); }, left = () => [list, detail, month('2030-01'), month('2030-02'), catalog].map(item => Number(Boolean(throttle.cacheGet('s', item)))).join('');
  fill(); throttle.invalidate('s', { apiPath: '/app/templateReservation', method: 'POST', body: { thatDay: '2030-01-05' } }); assert.equal(left(), '11011'); fill(); throttle.invalidate('s', { apiPath: '/app/v2/customTrainingTemplate', method: 'POST', body: { name: 'x' } }); assert.equal(left(), '01111');
  fill(); throttle.invalidate('s', { apiPath: '/app/v2/customTrainingTemplate', method: 'POST', body: { id: 5 } }); assert.equal(left(), '00001'); fill(); throttle.invalidate('s', { apiPath: '/app/customTrainingTemplate?ids=5', method: 'DELETE' }); assert.equal(left(), '00001');
  fill(); c.set(c.now() + 61_000); assert.equal(left(), '00001'); assert.ok(throttle.cacheGet('s', month('2030-01'), { stale: true })); c.set(c.now() + 31 * 60_000); assert.equal(throttle.cacheGet('s', month('2030-01'), { stale: true }), null);
  throttle.cacheSet('s', '/app/actionLibraryGroup/list?ids=7&ids=8', { code: 0, data: [{ id: 7 }, { id: 8 }] }); assert.deepEqual(throttle.cacheGet('s', '/app/actionLibraryGroup/list?ids=8').data, [{ id: 8 }]); assert.equal(throttle.cacheGet('s', '/app/actionLibraryGroup/list?ids=9'), null);
  throttle.cacheSet('s', '/app/trainingInfo/cttTrainingInfoDetail/5', { code: 0, data: ['prywatne'] }); const files = await Promise.all((await readdir(dir)).map(name => readFile(path.join(dir, name), 'utf8'))); assert.ok(files.every(text => !/prywatne/.test(text)), 'sets of a workout never go to the disk');
}));
test('745 a tool never waits past the time of the host: a clean result, local data for a build, the background write resumes by itself', async () => {
  const c = clock(), throttle = createSpeedianceThrottle({ now: c.now, sleep: c.sleep, random: () => 0 }), timers = []; let kept = 0;
  const paced = createPacedCalls({ now: c.now, profileOf: async () => 'a', keepConsent: () => { kept++; }, timer: (run, ms) => { timers.push({ run, ms }); return () => { timers.length = 0; }; }, inlineMs: 50, deadlineMs: 32_000 });
  await throttle.report(await throttle.acquire('a'), 'refused', { retryAfterMs: 240_000 }); const start = c.now(), read = async () => { await throttle.acquire('a'); return { ok: true }; };
  const report = await paced.run('gm_coach_get_progress_report', {}, read); assert.deepEqual([report.status, report.retryAfterSeconds, c.now()], ['account_pause', 240, start]); assert.equal(report.retryAt, new Date(start + 240_000).toISOString());
  assert.equal((await paced.run('gm_coach_get_progress_report', {}, () => read().catch(() => ({ half: true })))).status, 'account_pause', 'half of a report is no report');
  const built = await paced.run('gm_coach_build_cycle', {}, () => read().catch(() => ({ status: 'preview' }))); assert.deepEqual([built.status, built.speedianceBreak.retryAt], ['preview', report.retryAt]);
  await assert.rejects(paced.run('speediance_create_program', { confirm: true }, read), /retryAt/);
  const args = { cyclePreviewId: 'x', confirm: true }, write = async () => { await throttle.acquire('a', { write: true }); return { complete: true }; };
  const paused = await paced.run('speediance_execute_training_cycle', args, write); assert.deepEqual([paused.executionStatus, kept, timers.length], ['paused', 1, 1]); assert.equal((await paced.run('speediance_execute_training_cycle', args, write)).executionStatus, 'paused');
  c.set(start + 240_500); timers.pop().run(); await new Promise(resolve => setTimeout(resolve, 20)); assert.equal((await paced.run('speediance_execute_training_cycle', args, () => assert.fail('a second write'))).complete, true);
  let end; const slow = () => new Promise(resolve => { end = () => resolve({ complete: true }); }), going = await paced.run('speediance_execute_training_cycle', { ...args, cyclePreviewId: 'y' }, slow); assert.equal(going.executionStatus, 'in-progress'); end(); assert.equal((await paced.run('speediance_execute_training_cycle', { ...args, cyclePreviewId: 'y' }, slow)).complete, true);
});
test('745 the user may stop a paused write; a real error of a write is not hidden behind a pause', async () => {
  const c = clock(), throttle = createSpeedianceThrottle({ now: c.now, sleep: c.sleep, random: () => 0 }), timers = [], paced = createPacedCalls({ now: c.now, profileOf: async () => 'a', timer: (run) => { timers.push(run); return () => { timers.length = 0; }; } }), args = { cyclePreviewId: 'x', confirm: true };
  await assert.rejects(paced.run('speediance_execute_training_cycle', args, async () => { throw new Error('konflikt'); }), /konflikt/);
  await throttle.report(await throttle.acquire('a'), 'refused', { retryAfterMs: 240_000 }); await paced.run('speediance_execute_training_cycle', args, () => throttle.acquire('a')); assert.equal(timers.length, 1);
  assert.equal((await paced.run('speediance_execute_training_cycle', { ...args, confirm: false }, () => assert.fail())).executionStatus, 'stopped'); assert.equal(timers.length, 0);
  await assert.rejects(withRateBudget({ maxWaitMs: 1 }, () => throttle.acquire('a')), error => error.code === 'SPEEDIANCE_RATE_LIMITED');
});

/** Another program that opens the file and does not let anybody replace it (antivirus, backup, synchronisation). */
async function holder(file) {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$f=[IO.File]::Open($env:GM_HOLD,'Open','Read','ReadWrite'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Close()"], { env: { ...process.env, GM_HOLD: file }, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('close', () => reject(new Error('holder ended'))); }); child.removeAllListeners('close');
  return () => new Promise(resolve => { child.once('close', resolve); child.stdin.end('\n'); });
}
const HOLDS = [['briefly', 'after', 700], ['for good, just after a template was created', 'after', null], ['for good, just before a request', 'before', null], ['for good, after a reservation', 'reserved', null]];
for (const [label, moment, releaseMs] of HOLDS) test('745 journal held by another process ' + label + ': nothing twice, and the same call finishes', { skip: process.platform !== 'win32' && 'only Windows refuses to replace an open file', timeout: 60_000 }, () => temp(async dir => {
  const file = path.join(dir, 'cycle.json'), templates = [], dates = [], timers = []; let release = null, held = 0; const hold = async () => { if (held++) return; const free = await holder(file); if (releaseMs === null) release = free; else setTimeout(free, releaseMs); };
  const sessions = ['s1', 's2', 's3'].map((sessionId, i) => ({ sessionId, executionDigest: String(i).repeat(64) })), occurrences = sessions.map((row, i) => ({ occurrenceId: 'o' + i, sessionId: row.sessionId, date: '2030-01-0' + (i + 1) }));
  const write = () => executeTrainingCycle({ resumeWithinMs: 60_000, journalPath: file, accountFingerprint: 'a'.repeat(64), prescriptionDigest: 'b'.repeat(64), sessions, occurrences, revalidate: async () => {}, checkCalendar: async () => {},
    createSession: async (session, baseline, mark, returned) => { await baseline([]); if (moment === 'before' && session.sessionId === 's2') await hold(); await mark(); templates.push(session.sessionId); if (moment === 'after' && session.sessionId === 's2') await hold(); await returned('c-' + session.sessionId); return 'c-' + session.sessionId; },
    reconcileSession: async (_s, entry) => entry.returnedCode ?? null, verifySession: async (session, code) => code === 'c-' + session.sessionId && templates.includes(session.sessionId),
    reserve: async (row, _code, mark) => { await mark(); dates.push(row.date); if (moment === 'reserved' && row.occurrenceId === 'o1') await hold(); }, verifyReservation: async row => dates.includes(row.date) });
  const paced = createPacedCalls({ profileOf: async () => 'a', timer: run => { timers.push(run); return () => {}; } }), args = { cyclePreviewId: 'x', confirm: true };
  let out = await paced.run('speediance_execute_training_cycle', args, write);
  if (releaseMs === null) { assert.equal(out.executionStatus, 'paused', JSON.stringify(out)); assert.match(out.message, /plik postępu .* zajęty przez inny program/); assert.match(out.nextStep, /nic nie zapisze się dwa razy/); assert.deepEqual([templates.length, dates.length], moment === 'before' ? [1, 0] : moment === 'after' ? [2, 0] : [3, 2]); await release(); timers.pop()(); out = await paced.run('speediance_execute_training_cycle', args, () => assert.fail('a second write')); }
  assert.equal(out.complete, true, JSON.stringify(out)); assert.deepEqual([templates, dates], [['s1', 's2', 's3'], ['2030-01-01', '2030-01-02', '2030-01-03']]); assert.deepEqual((await readdir(dir)).filter(name => !/^cycle\.json$/.test(name)), [], 'no leftovers');
}));
test('745 a process killed in the middle of a write leaves its lock: the next one takes over and finishes once', () => temp(async dir => {
  const file = path.join(dir, 'cycle.json'), made = [], booked = []; const dead = await new Promise(resolve => { const child = spawn(process.execPath, ['-e', ''], { windowsHide: true }); child.once('close', () => resolve(child.pid)); }); let stop = true;
  const run = () => executeTrainingCycle({ resumeWithinMs: 60_000, journalPath: file, accountFingerprint: 'a'.repeat(64), prescriptionDigest: 'b'.repeat(64), sessions: [{ sessionId: 's1', executionDigest: '1'.repeat(64) }, { sessionId: 's2', executionDigest: '2'.repeat(64) }], occurrences: [{ occurrenceId: 'o1', sessionId: 's1', date: '2030-01-01' }, { occurrenceId: 'o2', sessionId: 's2', date: '2030-01-02' }], revalidate: async () => {}, checkCalendar: async () => {},
    createSession: async (session, baseline, mark, returned) => { await baseline([]); await mark(); made.push(session.sessionId); await returned('c-' + session.sessionId); if (session.sessionId === 's2' && stop) throw new Error('killed'); return 'c-' + session.sessionId; }, reconcileSession: async (_s, entry) => entry.returnedCode ?? null, verifySession: async (session, code) => code === 'c-' + session.sessionId, reserve: async (row, _c, mark) => { await mark(); booked.push(row.date); }, verifyReservation: async row => booked.includes(row.date) });
  await assert.rejects(run(), /killed/); await writeFile(file + '.lock', JSON.stringify({ pid: dead, token: 'x' })); stop = false; assert.equal((await run()).complete, true); assert.deepEqual([made, booked], [['s1', 's2'], ['2030-01-01', '2030-01-02']]);
}));
test('745 kept consent: only the same profile, account, time and an existing journal; a changed file is refused', () => temp(async dir => {
  const id = 'c'.repeat(48), journal = 'cycle-' + 'd'.repeat(64) + '.json', who = { profile: 'a', fingerprint: 'f' }, now = Date.now(), draft = { input: { x: 1 }, review: { y: 1 }, prepared: { contextDigest: 'k', facts: { prescriptionDigest: 'p' } } };
  assert.equal(await saveConsent(dir, id, { ...who, journal, consentAt: now, draft }), true); assert.equal(await loadConsent(dir, id, who), null, 'no journal'); await writeFile(path.join(dir, journal), '{}'); assert.deepEqual((await loadConsent(dir, id, who)).input, { x: 1 });
  for (const other of [{ ...who, profile: 'b' }, { ...who, fingerprint: 'g' }]) assert.equal(await loadConsent(dir, id, other), null); assert.equal(await loadConsent(dir, id, who, now + CONSENT_TTL_MS), null); assert.equal(await loadConsent(dir, '../plugin/x', who), null);
  const file = path.join(dir, 'cycle-consent-' + id + '.json'); await writeFile(file, (await readFile(file, 'utf8')).replace('"x":1', '"x":2')); assert.equal(await loadConsent(dir, id, who), null);
}));

test('745 server: 20 templates and 32 dates with 60 requests in 5 minutes and a restart during the pause – whole, no duplicates, one consent', { timeout: 1_800_000 }, () => withServer({ science: true, library, tabs }, async ({ call, rpc, readState, accountDir, restart }) => {
  const base = path.resolve(accountDir('x'), '../../..'); let moved = 0, pauses = 0, restarted = 0; const wait = { onPause: async (out, at) => { if (!at) return new Promise(resolve => setTimeout(resolve, 500)); pauses++; if (out.value?.executionStatus === 'paused' && out.value.progress?.sessions.verified > 0 && !restarted++) await restart(); moved += (out.value?.retryAfterSeconds ?? 60) * 1000 + 1_500; await writeFile(path.join(base, 'clock.json'), String(moved)); await new Promise(resolve => setTimeout(resolve, 200)); } };
  const interview = await saveInterview(call, answers); assert.equal(interview.failed, false, interview.text); const ready = await previewPlan(call, wait); await reviewPlan(rpc, ready, wait);
  // from here only the same consented call, also after the restart
  const args = { profile: 'athlete', cyclePreviewId: ready.value.cyclePreviewId, confirm: true }, saved = await patient(() => raw(rpc, 'speediance_execute_training_cycle', args), wait); assert.equal(saved.value?.complete, true, saved.text.slice(0, 2000)); assert.ok(restarted > 0);
  const state = await readState(); assert.deepEqual([state.templates.length, new Set(state.templates.map(row => row.name)).size, state.calendar.length, new Set(state.calendar.map(row => row.date)).size], [20, 20, 32, 32]);
  const seen = JSON.parse(await readFile(path.join(base, 'limit.json'), 'utf8')); assert.ok(seen.refused >= 1 && seen.refused <= 20 && seen.longest <= 7, JSON.stringify({ ...seen, times: 0 })); assert.ok((await readdir(accountDir('athlete'))).every(name => !/^cycle-consent-/.test(name)), 'the consent is used up');
  await restart(); assert.equal((await raw(rpc, 'speediance_execute_training_cycle', args)).failed, true, 'a finished consent writes nothing more');
}, { replyMs: 400_000, preload: limited({ limit: 60 }) }));
