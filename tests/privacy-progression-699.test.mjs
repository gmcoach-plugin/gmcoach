import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createTrainingResearchRegistry } from '../plugin/training-research.mjs';
import { prepareEvidencePack, buildEvidencePackQueryContext, evidencePackRecoveryBinding } from '../plugin/evidence-pack.mjs';
import { compareWeeklyPrescriptions, prescriptionProgressionLevers } from '../plugin/training-cycle-prescription.mjs';
import { guardBlock, userOverrideContext, OVERRIDABLE_GUARDS, GuardBlockedError } from '../plugin/user-override.mjs';

// --- 699 pkt 1: only generic terms reach PubMed/NCBI ---
const exercise = {
  id: 42, title: 'Wyciskanie na skosie Kowalski', loadType: 'profile-auto',
  strengthAnchor: { oneRepMax: 100, unit: 'kg', source: 'saved-profile' },
  sets: [{ unit: 'reps', reps: 8, rirTarget: 2, calculatedLoad: 80, loadUnit: 'kg', loadEstimate: { prescribedReps: 8, targetPercent1RM: 0.8, method: 'reference-client-speediance-vbt-anchor-interpolation' }, mode: 1, rest: 75 }]
};
const warmup = { status: 'omitted_user_preference', omissionReason: 'Użytkownik poprosił o pominięcie rozgrzewki.', items: [] };
const postWorkoutStretching = { status: 'omitted_user_preference', omissionReason: 'Użytkownik poprosił o pominięcie rozciągania.', items: [] };
const SECRET = ['Kowalski', 'kontuzja', 'knee', 'insomnia', '2026', '12-05', 'HRV', 'Wyciskanie', 'skosie', 'hypertension'];

test('query context keeps only allowlisted generic research terms', () => {
  assert.equal(buildEvidencePackQueryContext('hypertrophy trained adults'), 'hypertrophy trained adults');
  assert.equal(buildEvidencePackQueryContext('Hypertrophy, knee pain 2026-12-05 Kowalski insomnia older adults'), 'hypertrophy older adults');
  assert.equal(buildEvidencePackQueryContext('kontuzja kolana, sen 5h, HRV 40'), 'adults');
  assert.equal(buildEvidencePackQueryContext(undefined), 'adults');
});

test('recovery binding keeps only status and digest', () => {
  assert.deepEqual(evidencePackRecoveryBinding({ status: 'reported', contextDigest: 'a'.repeat(64), limitations: ['ból kolana'], sleepHours: 5 }), { status: 'reported', contextDigest: 'a'.repeat(64) });
  assert.equal(evidencePackRecoveryBinding(null), null);
});

test('outgoing NCBI requests contain no plan, recovery, health, date or name data', async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const registry = createTrainingResearchRegistry({ fetchImpl, minRequestIntervalMs: 0, searchCacheTtlMs: 0 });
  const searches = [];
  const trainingResearch = { search: async (input) => { searches.push(structuredClone(input)); return registry.search(input); } };
  const recoveryContext = { status: 'reported', contextDigest: 'b'.repeat(64), limitations: ['knee kontuzja', 'insomnia'], note: 'HRV 40 2026-12-05' };
  const pack = await prepareEvidencePack({ exercises: [exercise], warmup, postWorkoutStretching, recoveryContext, context: 'hypertrophy Kowalski knee insomnia 2026-12-05 trained adults' }, { trainingResearch });
  assert.ok(searches.length >= 1 && urls.length >= 1);
  for (const s of searches) for (const q of s.queries) {
    assert.deepEqual(Object.keys(q).sort(), ['category', 'query']);
    assert.ok(q.query.split(' ').every(w => /^[a-z-]+$/.test(w) && !SECRET.some(s => s.toLowerCase() === w)), q.query);
  }
  const outgoing = decodeURIComponent(urls.join('\n'));
  for (const secret of SECRET) assert.ok(!outgoing.toLowerCase().includes(secret.toLowerCase()), 'leaked ' + secret);
  assert.equal(pack.queryContext, 'hypertrophy trained adults');
  assert.equal(pack.externalSearchDisclosure.planAndRecoveryProcessedLocally, true);
  const rc = pack.decisionEvidenceDraft.find(d => d.category === 'recovery_context');
  assert.match(rc.value, /^status=reported;contextDigest=b{64}$/);
});

test('tool descriptions state local processing and generic-only PubMed queries', () => {
  const src = fs.readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
  const start = src.indexOf("name: 'gm_coach_prepare_evidence_pack'");
  const block = src.slice(start, src.indexOf("name: 'gm_coach_search_training_research'"));
  assert.match(block, /Prywatność: plan, dawki i regeneracja są przetwarzane lokalnie/);
  assert.match(block, /Wystarczy \{status, contextDigest\}/);
});

// --- 699 pkt 3: cycle_progression_missing ---
const src = fs.readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
const start = src.indexOf('function validateCycleExecutableChanges(');
const end = start + src.slice(start).search(/\n\}\r?\n/) + 2;
const validate = new Function('compareWeeklyPrescriptions', 'prescriptionProgressionLevers', 'guardBlock', 'return (' + src.slice(start, end).trim() + ')')(compareWeeklyPrescriptions, prescriptionProgressionLevers, guardBlock);
const ex = (id, reps, rir, sets = 3, mode = 1) => ({ catalogId: id, entryId: id, section: 'main', actionLibraryId: id * 10, loadType: 'smart-rm', unilateralPrescription: 'bilateral', localPrescribedSets: sets,
  sets: Array.from({ length: sets }, (_, i) => ({ localSetIndex: i + 1, unit: 'reps', amount: reps, side: 'unknown', mode, restSeconds: 90, rirTarget: rir })) });
const row = (week, exercises) => ({ week, date: '2026-11-' + String(week * 2 + 1).padStart(2, '0'), occurrenceId: 'o' + week, sessionId: 's' + week, exercisePrescriptions: exercises });
function make(byWeek, blocks, weeks) {
  return [{ startDate: '2026-11-02', organization: { deloadPolicy: { strategy: 'scheduled' }, blocks }, deload: { week: weeks.at(-1), baselineWeek: weeks.at(-2) } },
    { weeks: weeks.map(w => ({ week: w, sessionCount: 1 })), occurrences: weeks.map(w => row(w, byWeek[w])) }];
}
const single = [{ id: 'A', startWeek: 1, endWeek: 4, progressionLevers: ['reps'] }];

test('OVERRIDABLE_GUARDS registers cycle_progression_missing', () => {
  assert.ok(Object.hasOwn(OVERRIDABLE_GUARDS, 'cycle_progression_missing'));
});

test('single 4-week block with identical working dose blocks with code and exercise list', () => {
  const same = [ex(1, 10, 2), ex(2, 12, 2)];
  const [input, facts] = make({ 1: same, 2: same, 3: same, 4: [ex(1, 8, 3, 2), ex(2, 10, 3, 2)] }, single, [1, 2, 3, 4]);
  assert.throws(() => validate(input, facts), error => error instanceof GuardBlockedError && error.guardCode === 'cycle_progression_missing'
    && /Ćwiczenia bez progresji \(catalogId\): 1, 2/.test(error.message) && /rozpisz progresję między blokami/.test(error.message)
    && error.guardDetails.nextAction === 'rozpisz progresję między blokami' && error.guardDetails.exercisesWithoutProgression.length === 2);
});

test('week-to-week progression passes and lists only static exercises as warning', () => {
  const [input, facts] = make({ 1: [ex(1, 8, 2), ex(2, 12, 2)], 2: [ex(1, 9, 2), ex(2, 12, 2)], 3: [ex(1, 10, 1), ex(2, 12, 2)], 4: [ex(1, 8, 3, 2), ex(2, 10, 3, 2)] }, single, [1, 2, 3, 4]);
  const result = validate(input, facts);
  assert.equal(result.cycleProgressionCheck.severity, 'warning');
  assert.deepEqual(result.cycleProgressionCheck.exercisesWithoutProgression, [2]);
  assert.deepEqual(result.cycleProgressionCheck.workingWeeks, [1, 2, 3]);
});

test('resistance mode change alone counts as progression', () => {
  const [input, facts] = make({ 1: [ex(1, 10, 2)], 2: [ex(1, 10, 2)], 3: [ex(1, 10, 2, 3, 2)], 4: [ex(1, 8, 3, 2, 2)] }, single, [1, 2, 3, 4]);
  assert.equal(validate(input, facts).cycleProgressionCheck, undefined);
});

test('user-authorized unchanged dose and userOverride turn the block into a warning', () => {
  const same = [ex(1, 10, 2)];
  const byWeek = { 1: same, 2: same, 3: same, 4: [ex(1, 8, 3, 2)] };
  const [input, facts] = make(byWeek, [{ ...single[0], unchangedDoseReason: 'Użytkownik chce utrzymać dawkę.', progressionOverrideUserAuthorized: true }], [1, 2, 3, 4]);
  assert.equal(validate(input, facts).cycleProgressionCheck.severity, 'warning');
  const [input2, facts2] = make(byWeek, single, [1, 2, 3, 4]);
  const state = { override: { reason: 'tak chcę', codes: new Set(['cycle_progression_missing']) }, overridden: [] };
  const result = userOverrideContext.run(state, () => validate(input2, facts2));
  assert.equal(result.cycleProgressionCheck.severity, 'block');
  assert.equal(state.overridden[0].code, 'cycle_progression_missing');
});

test('two-week cycle is out of scope', () => {
  const same = [ex(1, 10, 2)];
  const [input, facts] = make({ 1: same, 2: [ex(1, 8, 3, 2)] }, [{ id: 'A', startWeek: 1, endWeek: 2, progressionLevers: ['reps'] }], [1, 2]);
  assert.equal(validate(input, facts).cycleProgressionCheck, undefined);
});

test('three weeks with only two working weeks before deload stay out of scope', () => {
  const same = [ex(1, 10, 2)];
  const [input, facts] = make({ 1: same, 2: same, 3: [ex(1, 8, 3, 2)] }, [{ id: 'A', startWeek: 1, endWeek: 3, progressionLevers: ['reps'] }], [1, 2, 3]);
  assert.equal(validate(input, facts).cycleProgressionCheck, undefined);
});
