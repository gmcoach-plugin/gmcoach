import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { attachCycleScienceGaps, buildCycleScienceGaps, CYCLE_SCIENCE_GAPS_CODE } from '../plugin/cycle-science-gaps.mjs';
import { classifyGuardError } from '../plugin/user-override.mjs';

// 698 (błąd 5): podgląd cyklu zatrzymany na science_gate musi wskazać dokładnie, które sesje i kategorie
// nie mają wsparcia, oraz gotowy następny krok; bramka i progi pozostają bez zmian.
const exercise = (id) => ({
  id, entryId: id, title: 'Wyciskanie ' + id, loadType: 'profile-auto', trainingGoal: 'hypertrophy',
  strengthAnchor: { oneRepMax: 100, unit: 'kg', source: 'saved-profile' },
  sets: [{ unit: 'reps', reps: 10, rirTarget: 2, calculatedLoad: 70, loadUnit: 'kg', loadEstimate: { prescribedReps: 10, targetPercent1RM: 0.7, method: 'reference-client-speediance-vbt-anchor-interpolation' }, mode: 1, rest: 90 }]
});
const omitted = { status: 'omitted_user_preference', omissionReason: 'Użytkownik pominął.', items: [] };
const plan = (id, extra = {}) => ({ name: 'S' + id, exercises: [exercise(id)], warmup: omitted, postWorkoutStretching: omitted, recoveryContext: { status: 'declined', contextDigest: 'abc' }, evidence: [], decisionEvidence: [], ...extra });
const input = () => ({ sessions: [
  { sessionId: 's0', plan: plan(101) },
  { sessionId: 's1', plan: plan(102, { evidence: [{ id: 'e1' }], decisionEvidence: [{ category: 'weekly_volume', target: 'plan' }] }) }
] });

test('698: gaps list every incomplete session, its missing categories and ready next actions', () => {
  const gaps = buildCycleScienceGaps(input(), { failedSessionId: 's0' });
  assert.equal(gaps.code, CYCLE_SCIENCE_GAPS_CODE);
  assert.equal(gaps.incompleteSessionCount, 2);
  assert.deepEqual(gaps.sessionsWithoutEvidence, ['s0']);
  const s0 = gaps.sessions.find(s => s.sessionId === 's0');
  const s1 = gaps.sessions.find(s => s.sessionId === 's1');
  assert.ok(s0.missingCategories.some(c => c.category === 'weekly_volume'));
  assert.ok(!s1.missingCategories.some(c => c.category === 'weekly_volume'), 'supplied category is not reported');
  assert.ok(s0.missingCategories.some(c => c.category === 'supersets' && c.needsSources === false), 'not_used categories need no sources');
  assert.ok(gaps.missingResearchCategories.includes('weekly_volume'));
  assert.ok(!gaps.missingResearchCategories.includes('supersets'));
  const search = gaps.nextActions.find(a => a.step === 'search_missing_categories');
  assert.equal(search.tool, 'gm_coach_search_training_research');
  assert.ok(search.args.queries.length <= 16 && search.args.queries.every(q => q.query === 'hypertrophy'));
  assert.ok(gaps.nextActions.some(a => a.tool === 'gm_coach_prepare_evidence_pack' && a.sessionId === 's0'));
  assert.equal(gaps.nextActions.at(-1).tool, 'speediance_preview_training_cycle');
  assert.equal(gaps.authorizesMutation, false);
  assert.equal(gaps.scientificApproval, false);
});

test('698: science error gets gaps plus one bounded relevant-only research call; code stays science_gate', async () => {
  const calls = [];
  const trainingResearch = { search: async (q) => { calls.push(q); return { batchId: 'b1', queries: q.queries.map(x => ({ ...x, sourceIds: x.category === 'weekly_volume' ? ['pubmed:1', 'pubmed:2'] : [] })),
    sources: [{ id: 'pubmed:1', title: 'Weekly training volume and hypertrophy in trained adults', abstract: 'Higher weekly sets increased hypertrophy.' }, { id: 'pubmed:2', title: 'Resistance training in children and adolescents', abstract: 'Training volume in youth.' }] }; } };
  const error = new Error('Podaj od 1 do 12 źródeł naukowych wspierających plan (otrzymano 0).');
  assert.equal(classifyGuardError(error), 'science_gate');
  await attachCycleScienceGaps(error, input(), { trainingResearch, isScienceError: e => classifyGuardError(e) === 'science_gate' });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].queries.length <= 16);
  const gaps = error.scienceDiagnostics.cycleScienceGaps;
  assert.equal(gaps.autoResearch.performed, true);
  const wv = gaps.autoResearch.categories.find(c => c.category === 'weekly_volume');
  assert.deepEqual(wv.relevantSources.map(s => s.sourceId), ['pubmed:1']);
  assert.equal(wv.rejectedSources[0].reason, 'population_mismatch');
  assert.match(error.message, /GM_COACH_CYCLE_SCIENCE_GAPS/);
  assert.match(error.message, /s0 \(0 źródeł\)/);
  assert.equal(classifyGuardError(error), 'science_gate', 'stable guard code unchanged');
  assert.equal(error.scienceDiagnostics.authorizesMutation, false);
});

test('698: non-science errors are untouched and research failures never mask the gate error', async () => {
  const other = new Error('Resolved cycle account changed.');
  await attachCycleScienceGaps(other, input(), { trainingResearch: { search: async () => { throw new Error('x'); } }, isScienceError: e => classifyGuardError(e) === 'science_gate' });
  assert.equal(other.scienceDiagnostics, undefined);
  assert.equal(other.message, 'Resolved cycle account changed.');
  const science = Object.assign(new Error('Brak oceny naukowej.'), { scienceDiagnostics: { code: 'GM_COACH_SCIENCE_COVERAGE_INCOMPLETE', sessionId: 's0' } });
  await attachCycleScienceGaps(science, input(), { trainingResearch: { search: async () => { throw new Error('offline'); } } });
  assert.equal(science.scienceDiagnostics.code, 'GM_COACH_SCIENCE_COVERAGE_INCOMPLETE', 'original diagnostics code kept');
  assert.equal(science.scienceDiagnostics.cycleScienceGaps.autoResearch.performed, false);
  assert.equal(science.scienceDiagnostics.cycleScienceGaps.failedSessionId, 's0');
});

test('698: cycle preview dispatch wires the gap diagnostics without bypassing the gate', () => {
  const source = fs.readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
  assert.ok(source.startsWith('#!/usr/bin/env node\n'));
  const branch = source.slice(source.indexOf("case 'speediance_preview_training_cycle': {"), source.indexOf("case 'gm_coach_review_training_cycle': {"));
  assert.match(branch, /\.catch\(async error => \{ if \(typeof attachCycleScienceGaps === 'function'\) await attachCycleScienceGaps\(error, input, [^\n]*throw error; \}\)/);
});
