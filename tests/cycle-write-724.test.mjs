import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { verifyCreatedTemplateReadback } from '../plugin/saved-templates.mjs';
import { executeTrainingCycle } from '../plugin/training-cycle-executor.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const CODE = '5fcca71e5a2eaa2a140a1e47';
const hex = value => createHash('sha256').update(String(value)).digest('hex');

// Shapes from the real 1.0.721 write of "ABC9 Session A" (2026-12-18): timed no-load warmup and Smart RM %1RM rows.
function sentPayload() {
  return { name: 'ABC9 Session A', deviceType: 1, totalCapacity: 100, actionLibraryList: [
    { groupId: 9001, actionLibraryId: 9101, templatePresetId: -1, setsAndReps: '45', breakTime: '10', breakTime2: '10', sportMode: '1', leftRight: '0', selectCompletionMethod: '1', completionMethod: '2', countType: '2', weights: '0', counterweight: '', counterweight2: '', level: '0', capacity: 0 },
    { groupId: 57, actionLibraryId: 157, templatePresetId: 1, setsAndReps: '8,8', breakTime: '150,150', breakTime2: '150,150', sportMode: '3,3', leftRight: '0,0', selectCompletionMethod: '1,1', completionMethod: '1,1', countType: '1,1', weights: '74,74', counterweight: '13,13', counterweight2: '13,13', percent1rmStr: '75,75', level: '0,0', capacity: 57.2 }
  ] };
}
function serverReadback() {
  return { code: CODE, name: 'ABC9 Session A', deviceType: 1, totalCapacity: 1290, actionLibraryList: [
    { groupId: 9001, actionLibraryId: 9101, templatePresetId: -1, setsAndReps: '45', breakTime: '10', breakTime2: '10', sportMode: '1', leftRight: '0', selectCompletionMethod: '1', completionMethod: 1, countType: 2, weights: '2.0', counterweight: '', counterweight2: '', level: '0' },
    { groupId: 57, actionLibraryId: 157, templatePresetId: 1, templatePresetName: 'Gain Muscle', setsAndReps: '8,8', breakTime: '150,150', breakTime2: '150,150', sportMode: '3,3', leftRight: '0,0', selectCompletionMethod: '1,1', completionMethod: 1, countType: 2, weights: '75.0,75.0', counterweight2: '13,13', percent1rmStr: '75,75', level: '0,0' }
  ] };
}
const verify = (payload, readback) => verifyCreatedTemplateReadback({ expectedPayload: payload, readback, expectedCode: CODE });

test('724 server-computed Smart RM kg and default kg of a timed no-load warmup are equivalent', () => {
  const result = verify(sentPayload(), serverReadback());
  assert.equal(result.verified, true, JSON.stringify([...result.mismatches, ...result.unavailable]));
  assert.ok(result.acceptedDifferences.some(text => /domyślny ciężar urządzenia 2.0/.test(text)));
  assert.ok(result.acceptedDifferences.some(text => /setsAndReps\[0\] unit/.test(text)));
});

test('724 real differences still block: reps, time, %1RM, exercise, preset, sent load on timed row', () => {
  const cases = {
    reps: rb => { rb.actionLibraryList[1].setsAndReps = '10,8'; },
    time: rb => { rb.actionLibraryList[0].setsAndReps = '30'; },
    percent: rb => { rb.actionLibraryList[1].percent1rmStr = '70,70'; },
    exercise: rb => { rb.actionLibraryList[0].actionLibraryId = 9999; },
    preset: rb => { rb.actionLibraryList[1].templatePresetId = 3; },
    heavyDefault: rb => { rb.actionLibraryList[0].weights = '20'; },
    timedCountTypeLost: rb => { rb.actionLibraryList[0].countType = 1; },
    rmLevel: rb => { rb.actionLibraryList[1].counterweight2 = '10,10'; }
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const readback = serverReadback(); mutate(readback);
    assert.equal(verify(sentPayload(), readback).verified, false, name);
  }
  const loaded = sentPayload(); loaded.actionLibraryList[0].weights = '4.4';
  assert.equal(verify(loaded, serverReadback()).verified, false, 'a sent timed load is never replaced by a default');
  const reps = sentPayload(); reps.actionLibraryList[0].completionMethod = '1'; reps.actionLibraryList[0].countType = '1';
  assert.equal(verify(reps, serverReadback()).verified, false, 'device default kg is accepted only on timed no-load rows');
  const repsGetTimed = serverReadback(); repsGetTimed.actionLibraryList[0].completionMethod = 0;
  const repSent = sentPayload(); repSent.actionLibraryList[0].completionMethod = '1'; repSent.actionLibraryList[0].countType = '1';
  assert.equal(verify(repSent, repsGetTimed).verified, false, 'reps sent but timed on account blocks');
});

test('724 single create and cycle verifiers share the fix (production wiring)', async () => {
  const server = await readFile(path.join(root, 'mcp_server.mjs'), 'utf8');
  const start = server.indexOf('function verifyCreatedMachineManagedReadback(options) {');
  const end = server.indexOf('\nfunction ', start + 10);
  assert.ok(start > 0 && end > start);
  const context = vm.createContext({ verifyCreatedTemplateReadback, Set, Number, Array });
  vm.runInContext(server.slice(start, end), context);
  assert.equal(context.verifyCreatedMachineManagedReadback({ expectedPayload: sentPayload(), readback: serverReadback(), expectedCode: CODE }).verified, true);
  const changed = serverReadback(); changed.actionLibraryList[1].setsAndReps = '6,6';
  assert.equal(context.verifyCreatedMachineManagedReadback({ expectedPayload: sentPayload(), readback: changed, expectedCode: CODE }).verified, false);
  for (const fragment of ['cycleJournalSummaries', 'describeCycleContextDrift', 'cycleWritesInProgress', 'error.partialCycleWrite = partial', 'Podgląd zachowano (plan bez zmian)']) assert.ok(server.includes(fragment), fragment);
});

const sessions = Array.from({ length: 16 }, (_, i) => ({ sessionId: `S${i}`, executionDigest: hex(`payload-${i}`) }));
const occurrences = sessions.map((row, i) => ({ occurrenceId: `w${i}`, sessionId: row.sessionId, date: `2026-12-${String(21 + (i % 9)).padStart(2, '0')}` }));

function fakeAccount({ failFirstReadback }) {
  const templates = new Map(), reservations = new Set();
  let posts = 0, verifyCalls = 0;
  const api = {
    get posts() { return posts; }, templates, reservations,
    revalidate: async () => {}, checkCalendar: async () => {},
    createSession: async (session, checkpointBaseline, markDispatch, checkpointReturnedCode) => {
      await checkpointBaseline([...templates.keys()]);
      await markDispatch();
      posts++;
      const code = `code${String(posts).padStart(3, '0')}`;
      templates.set(code, session.sessionId);
      await checkpointReturnedCode(code);
      if (failFirstReadback && posts === 1) throw new Error('Zapis programu został wysłany, ale GM Coach nie potwierdził go w odczycie zwrotnym (mismatch: readback.actionLibraryList[0].weights).');
      return code;
    },
    reconcileSession: async (session, entry) => entry.returnedCode ?? null,
    verifySession: async (session, code) => { verifyCalls++; return templates.get(code) === session.sessionId; },
    reserve: async (row, code, markDispatch) => { await markDispatch(); reservations.add(`${row.date}|${code}`); },
    verifyReservation: async (row, code) => reservations.has(`${row.date}|${code}`)
  };
  return api;
}

test('724 readback failure leaves a resolvable journal and resume after 1/16 creates no duplicate', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gm-724-'));
  try {
    const account = fakeAccount({ failFirstReadback: true });
    const first = path.join(dir, `cycle-${hex('first')}.json`);
    const base = { accountFingerprint: hex('acct'), sessions, occurrences };
    await assert.rejects(executeTrainingCycle({ ...base, journalPath: first, prescriptionDigest: hex('p1'), ...account }), /odczycie zwrotnym/);
    const journal = JSON.parse(await readFile(first, 'utf8'));
    assert.equal(journal.sessions.S0.state, 'pending');
    assert.equal(journal.sessions.S0.returnedCode, 'code001', 'the created template code is durable after the readback mismatch');
    assert.equal(account.posts, 1);

    // New preview of the same plan => new dossier digest/journal path; the started journal is adopted.
    const healed = { ...account, createSession: (...args) => account.createSession(...args) };
    const second = path.join(dir, `cycle-${hex('second')}.json`);
    const done = await executeTrainingCycle({ ...base, journalPath: second, prescriptionDigest: hex('p2'), adoptableJournals: [first, second], ...healed });
    assert.equal(done.complete, true);
    assert.equal(account.posts, 16, 'only the 15 missing templates were created');
    assert.equal(done.programs.S0.templateCode, 'code001', 'existing ABC9-like template reused, not duplicated');
    assert.equal(new Set(Object.values(done.programs).map(row => row.templateCode)).size, 16);
    assert.equal(account.reservations.size, 16);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('724 a changed plan never silently reuses or duplicates a partial cycle: user decides', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gm-724b-'));
  try {
    const account = fakeAccount({ failFirstReadback: true });
    const first = path.join(dir, `cycle-${hex('a')}.json`);
    await assert.rejects(executeTrainingCycle({ accountFingerprint: hex('acct'), sessions, occurrences, journalPath: first, prescriptionDigest: hex('p1'), ...account }));
    const changed = sessions.map((row, i) => i === 0 ? { ...row, executionDigest: hex('other') } : row);
    const error = await executeTrainingCycle({ accountFingerprint: hex('acct'), sessions: changed, occurrences, journalPath: path.join(dir, `cycle-${hex('b')}.json`), prescriptionDigest: hex('p2'), adoptableJournals: [first], ...account }).catch(e => e);
    assert.match(error.message, /S0=code001/);
    assert.match(error.message, /zostaw istniejące/);
    assert.match(error.message, /zastąp/);
    assert.deepEqual(error.cycleJournalConflict.changedSessions, ['S0']);
    assert.equal(account.posts, 1, 'no POST after the conflict');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
