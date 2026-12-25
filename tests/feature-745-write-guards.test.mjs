// 1.0.745 A7: the write digest without equipment hints; the first parallel calls of a new account. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile, open } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as scope from '../plugin/plan-digest-scope.mjs';
import { migrateLegacyProfileSecrets } from '../plugin/profile-secret-storage.mjs';

const source = await readFile(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function planDigest('), body = source.slice(start, source.indexOf('\n}', start) + 2);
const planDigest = new Function('createHash', ...Object.keys(scope), body + '; return planDigest;')(createHash, ...Object.values(scope));
const plan = () => ({ name: 'Plan próbny', exercises: [{ entryId: 101, id: 1, sets: [{ reps: 10, percent1RM: 70, restSeconds: 90 }] }], timeBudgetAssessment: { estimatedMinutes: 40, equipmentOrder: { equipmentKnownFor: 2, proposed: [101] }, intensityTechniqueProposals: [] } });

test('745 A7a: equipment data completed between preview and save keeps the digest; a real change of the plan does not', () => {
  const before = planDigest('home', plan()), later = plan(); later.timeBudgetAssessment.equipmentOrder = { equipmentKnownFor: 9, proposed: [101, 102] }; later.timeBudgetAssessment.intensityTechniqueProposals = [{ id: 'x' }];
  assert.equal(planDigest('home', later), before);
  for (const change of [p => { p.exercises[0].sets[0].reps = 9; }, p => { p.exercises[0].sets[0].percent1RM = 73; }, p => { p.exercises[0].sets[0].restSeconds = 60; }, p => { p.exercises[0].id = 2; }, p => { p.name = 'Inny'; }, p => { p.timeBudgetAssessment.estimatedMinutes = 70; }]) { const other = plan(); change(other); assert.notEqual(planDigest('home', other), before, String(change)); }
  assert.notEqual(planDigest('other', plan()), before);
});

test('745 A7b: parallel first calls of one account migrate the password once and none fails', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gm-745-')); t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, 'speediance-config.json'), values = new Map(); let running = 0, most = 0;
  await writeFile(configPath, JSON.stringify({ email: 'fixture@example.test', region: 'EU', deviceType: 1, password: 'synthetic-only' }));
  const pause = () => new Promise(resolve => setTimeout(resolve, 3)), keyOf = (profile, slot) => profile + ':' + slot;
  const credentialStore = { getSecret: async (p, s) => { await pause(); return values.get(keyOf(p, s)) ?? null; }, setSecret: async (p, s, v) => { running++; most = Math.max(most, running); await pause(); values.set(keyOf(p, s), v); running--; }, deleteSecret: async (p, s) => values.delete(keyOf(p, s)) };
  // another reader keeps the file open, as the account reads of the parallel calls do
  const handle = await open(configPath, 'r'); setTimeout(() => handle.close(), 40);
  await Promise.all(Array.from({ length: 12 }, () => migrateLegacyProfileSecrets({ profile: 'home', configPath, tokenPath: path.join(root, 'token.json'), credentialStore })));
  assert.equal(most, 1, 'one migration at a time'); assert.ok([...values.values()].includes('synthetic-only'));
  assert.equal(JSON.parse(await readFile(configPath, 'utf8')).password, undefined);
});
