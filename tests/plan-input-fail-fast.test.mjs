import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { collectPlanInputIssues, assertPlanInputIssues, PLAN_INPUT_ISSUE_CODES } from '../plugin/plan-input-issues.mjs';
import { expandExplicitDecisionGroups } from '../plugin/science-decision-groups.mjs';
import { deriveExpectedEvidenceBindings, normalizeEvidenceCoverage, normalizeEvidencePlanItems, normalizeTrainingEvidence, TRAINING_EVIDENCE_CATEGORIES } from '../plugin/training-evidence.mjs';
import { classifyGuardError, guardErrorPayload, NON_OVERRIDABLE_GUARDS } from '../plugin/user-override.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const serverSource = await readFile(path.join(root, 'mcp_server.mjs'), 'utf8');
const serverSourceCache = { 'training-evidence.mjs': await readFile(path.join(root, 'training-evidence.mjs'), 'utf8') };

// --- 1. science_decision_mismatch: all mismatching decisions in one error -------------------------------------
const EXCERPT = 'Resistance exercise improved strength after the intervention.';
const source = { id: 'e1', researchSourceId: 'pubmed:41843416', researchBatchIds: ['11111111-1111-4111-8111-111111111111'], supports: 'Zakres', coveredCategories: [...TRAINING_EVIDENCE_CATEGORIES],
  title: 'T', publicationDate: '2026', finding: 'W.', population: 'D.', limitations: 'O.', url: 'https://pubmed.ncbi.nlm.nih.gov/41843416/' };
const exercise = { id: 42, title: 'Bodyweight squat', loadType: 'bodyweight', sets: [{ unit: 'reps', reps: 8, rirTarget: 2, mode: 1, rest: 60 }, { unit: 'reps', reps: 10, rirTarget: 2, mode: 1, rest: 90 }] };
const omitted = { status: 'omitted_user_preference', omissionReason: 'Użytkownik pominął.', items: [] };
const bindings = deriveExpectedEvidenceBindings([exercise], omitted, omitted);
function decision(binding) {
  let status = binding.requiredStatus ?? 'applied'; let value = binding.value ?? 'Planowana decyzja.';
  if (!binding.requiredStatus && ['timed_exercise', 'warmup', 'post_workout_stretching'].includes(binding.category)) status = 'not_applicable';
  if (!binding.requiredStatus && ['supersets', 'intensity_techniques'].includes(binding.category)) { status = 'not_used'; value = 'not_used'; }
  const na = status === 'not_applicable';
  return { category: binding.category, target: binding.target, value, status, relationship: na ? 'not_applicable' : 'indirect', evidenceIds: na ? [] : ['e1'], supportingExcerpts: na ? [] : [{ evidenceId: 'e1', excerpt: EXCERPT }],
    ...(na ? {} : { sourceAssessments: [{ evidenceId: 'e1', reviewedValue: value, direction: 'supports', interventionMatch: 'direct', outcomeMatch: 'direct', populationMatch: 'direct', limitations: 'Brak.', rationale: 'Ocena.' }] }), reasoning: 'Uzasadnienie.' };
}
const perCategory = () => { const seen = new Set(); return bindings.map(decision).filter(item => !seen.has(item.category) && seen.add(item.category)); };

test('science_decision_mismatch zbiera WSZYSTKIE niezgodne decyzje w jednym błędzie z dokładnym value/reviewedValue', () => {
  const supplied = perCategory();
  const stale = supplied.filter(item => item.status === 'applied' && bindings.find(b => b.category === item.category && b.target === item.target)?.value !== undefined);
  assert.ok(stale.length >= 3, 'fixture needs several bound decisions');
  const wanted = stale.map(row => row.value);
  for (const row of stale) { row.value = 'stara ' + row.category; row.sourceAssessments[0].reviewedValue = row.value; }
  let caught; try { normalizeEvidenceCoverage([source], supplied, [exercise], omitted, omitted); } catch (e) { caught = e; }
  assert.equal(caught?.guardCode, 'science_decision_mismatch');
  assert.equal(classifyGuardError(caught), 'science_decision_mismatch');
  assert.match(caught.message, /^Decyzja \d+: wartość nie odpowiada znormalizowanej wartości/);
  assert.equal(caught.guardDetails.mismatchCount, stale.length);
  assert.deepEqual(caught.guardDetails.expectedDecisions.map(row => [row.category, row.target, row.value, row.reviewedValue]), stale.map((row, i) => [row.category, row.target, wanted[i], wanted[i]]));
  assert.deepEqual(caught.guardDetails.expectedDecision, { category: stale[0].category, target: stale[0].target, value: wanted[0] });
  for (const value of wanted) assert.ok(caught.message.includes(JSON.stringify(value)));
  // Values are never auto-accepted: one retry copying every expected value passes the unchanged strict gate.
  for (const row of caught.guardDetails.expectedDecisions) { const item = supplied[row.decisionIndex - 1]; item.value = row.value; item.sourceAssessments[0].reviewedValue = row.reviewedValue; }
  assert.equal(normalizeEvidenceCoverage([source], supplied, [exercise], omitted, omitted).length, bindings.length);
});

test('exercise_selection: lista różniących się kluczy (np. actionLibraryId) w zbiorczym błędzie', () => {
  const supplied = perCategory();
  const row = supplied.find(item => item.category === 'exercise_selection');
  const wanted = JSON.parse(row.value);
  row.value = JSON.stringify({ ...wanted, actionLibraryId: 999 }); row.sourceAssessments[0].reviewedValue = row.value;
  const dose = supplied.find(item => item.category === 'exercise_dose');
  dose.value = 'zła dawka'; dose.sourceAssessments[0].reviewedValue = dose.value;
  assert.throws(() => normalizeEvidenceCoverage([source], supplied, [exercise], omitted, omitted), e => e.guardDetails.mismatchCount === 2
    && e.guardDetails.expectedDecisions[0].differingKeys.includes('actionLibraryId') && /różniące się klucze: actionLibraryId/.test(e.message));
});

test('ścieżka grupowa zbiera wszystkie niezgodne wartości naraz', () => {
  const groupBindings = [{ category: 'exercise_selection', target: 'exercise:1', value: 'A' }, { category: 'set_load', target: 'set:1:1', value: 'B' }, { category: 'set_rest_interval', target: 'set:1:1', value: 'C' }];
  assert.throws(() => expandExplicitDecisionGroups([{ category: 'exercise_selection', target: 'exercise:1', value: 'x' }, { category: 'set_load', target: 'set:1:1', value: 'B' }, { category: 'set_rest_interval', target: 'set:1:1', value: 'y' }], [], groupBindings),
    e => e.guardCode === 'science_decision_mismatch' && e.guardDetails.mismatchCount === 2 && e.guardDetails.expectedDecisions.map(r => r.value).join() === 'A,C'
      && e.guardDetails.expectedDecisions.every(r => r.reviewedValue === r.value) && /oczekiwano value="A", otrzymano "x"/.test(e.message));
});

// --- 2. plan-input issues: stable codes, collected together -------------------------------------------------
test('niezależne błędy danych planu wracają razem, każdy ze stałym kodem', () => {
  const args = {
    warmup: { status: 'included', items: [{ kind: 'mobility', activity: 'a', dosage: 'b', executionRef: 1 }, { kind: 'general', activity: 'a', dosage: 'b', executionRef: 2 }, { kind: 'cardio', activity: 'a', dosage: 'b', executionRef: 3 }] },
    evidence: [{ id: 'e1' }, { id: 'src2' }],
    exercises: [
      { id: 1, sideTransitionSeconds: 45, sideTransitionRationale: 'x', sets: [{}, {}] },
      { id: 2, unilateralPrescription: 'explicit-sides', sets: [{ side: 1 }, { side: 2 }, { side: 1 }] },
      { id: 3, sideTransitionRationale: 'x', sets: [{}] },
      { id: 4, sets: [{ side: 1 }] }
    ]
  };
  const issues = collectPlanInputIssues(args);
  assert.deepEqual(issues.map(issue => issue.code), ['warmup_kind_invalid', 'warmup_kind_invalid', 'evidence_id_format', 'side_transition_invalid', 'unilateral_sides_incomplete', 'side_transition_rationale_without_seconds', 'unilateral_sides_incomplete']);
  for (const issue of issues) assert.ok(Object.hasOwn(PLAN_INPUT_ISSUE_CODES, issue.code));
  assert.deepEqual(issues[0].allowed, ['general', 'dynamic_mobility', 'ramp_up_set', 'skill_rehearsal']);
  assert.throws(() => assertPlanInputIssues(args), e => e.guardCode === 'plan_input_invalid' && classifyGuardError(e) === 'plan_input_invalid'
    && e.guardDetails.inputIssueCount === 7 && /7 niezależnych błędów/.test(e.message) && guardErrorPayload('plan_input_invalid').overridable === false);
});

test('poprawne dane planu nie dają żadnych uwag (brak fałszywych alarmów)', () => {
  assert.deepEqual(collectPlanInputIssues({
    warmup: { status: 'included', items: [{ kind: 'ramp_up_set' }] }, evidence: [{ id: 'e12' }],
    exercises: [{ id: 1, sideTransitionSeconds: 10, sideTransitionRationale: 'Przepięcie uchwytu.', sets: [{}, {}] }, { id: 2, unilateralPrescription: 'explicit-sides', sets: [{ side: 1 }, { side: 2 }] }]
  }), []);
});

test('pojedyncze walidatory też mają stałe kody (rozgrzewka, ID źródła)', () => {
  assert.throws(() => normalizeEvidencePlanItems({ status: 'included', items: [{ kind: 'mobility', activity: 'a', dosage: 'b', executionRef: 1 }] }, omitted),
    e => e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'warmup_kind_invalid' && /otrzymano "mobility"/.test(e.message));
  assert.throws(() => normalizeTrainingEvidence('Uzasadnienie.', [{ ...source, id: 'e13' }]),
    e => e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'evidence_id_format' && /"e1"/.test(e.message));
});

test('limit 25 słów i osobny fragment: wszystkie problemy cytatów w jednym błędzie evidence_anchor', () => {
  const block = serverSource.includes("softGuard('evidence_anchor'") ;
  assert.ok(block, 'evidence anchor stays behind the existing overridable evidence_anchor guard');
  const te = readFileSyncText('training-evidence.mjs');
  assert.match(te, /anchorIssues\.push\(`Źródło \$\{sourceId\}: łączna liczba unikalnych cytowanych słów przekracza limit 25/);
  assert.match(te, /guardCode: 'evidence_anchor', guardDetails: \{ anchorIssues \}/);
});
function readFileSyncText(name) { return serverSourceCache[name]; }

test('normalizePlan uruchamia zbiorczą walidację na samym początku, a schemat opisuje enum kind rozgrzewki', () => {
  assert.match(serverSource, /function normalizePlan\([^)]*\{ allowQuickTest = false, savedPlan = false \} = \{\}\) \{\n  \/\/ Fail fast[^\n]*\n  \/\/ typeof guard[^\n]*\n  if \(typeof assertPlanInputIssues === 'function'\) assertPlanInputIssues\(args\);/);
  assert.match(serverSource, /^import \{ assertPlanInputIssues, planInputIssue, planInputIssuesError \} from '\.\/plan-input-issues\.mjs';$/m);
  assert.match(serverSource, /kind: \{ type: 'string', enum: \['general', 'dynamic_mobility', 'ramp_up_set', 'skill_rehearsal'\], description: 'Dokładnie jedna z: general/);
  assert.ok(serverSource.startsWith('#!'), 'shebang stays first');
});

// --- 3. cycle preview: unknown raw session fields before any work; bounded preparation ------------------------
function extract(name) {
  const start = serverSource.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  // Exact declaration boundary: the first column-0 closing brace after the start.
  const end = serverSource.indexOf('\n}\n', start);
  return serverSource.slice(start, end + 2);
}

test('nieznane pola planów sesji cyklu: wszystkie sesje w jednym błędzie z miejscem profile/intakeAnswers', () => {
  const keysLine = /const CYCLE_TOP_LEVEL_PLAN_FIELDS = [^\n]+/.exec(serverSource)[0];
  const ctx = { cycleSessionPlanPropertyKeys: ['name', 'exercises', 'warmup'] };
  vm.runInNewContext(`${keysLine.replace('const ', 'var ')}\n${extract('assertCycleSessionPlanKeys')}\nthis.f = assertCycleSessionPlanKeys;`, ctx);
  assert.throws(() => ctx.f([{ sessionId: 'A', plan: { name: 'x', profile: 'p', intakeAnswers: {} } }, { sessionId: 'B', plan: { name: 'y', intakeAnswers: {} } }, { sessionId: 'C', plan: { name: 'z' } }]),
    e => e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'cycle_session_plan_unknown_fields'
      && e.guardDetails.inputIssues.length === 2 && e.guardDetails.removeFields.join() === 'profile,intakeAnswers'
      && e.guardDetails.topLevelPlacement.profile === 'top-level profile' && /A=\[profile, intakeAnswers\]; B=\[intakeAnswers\]/.test(e.message));
  ctx.f([{ sessionId: 'C', plan: { name: 'z', exercises: [] } }]);
  // Runs inside validateCyclePreviewInput, which precedes resolveProfile and prepareTrainingCycle.
  const validate = extract('validateCyclePreviewInput');
  assert.ok(validate.indexOf('assertCycleSessionPlanKeys(input.sessions)') > 0 && validate.indexOf('assertCycleSessionPlanKeys(input.sessions)') < validate.indexOf('for (const session of input.sessions)'));
  assert.match(extract('validateScalablePart'), /if \(kind === 'sessions'\) assertCycleSessionPlanKeys\(items\);/);
  assert.match(serverSource, /for \(const key of \['profile', 'intakeAnswers', 'scheduleDate'\]\) delete schema\.properties\[key\];/);
  assert.match(serverSource, /cycleExactKeys\(input, \['profile', 'intakeAnswers',/);
});

test('podgląd cyklu ma ograniczony czas z kodem cycle_preview_timeout; ścieżka zapisu nie jest objęta', async () => {
  const consts = /const CYCLE_PREVIEW_BASE_TIMEOUT_MS = [^\n]+/.exec(serverSource)[0].replace('const ', 'var ');
  const ctx = { process: { env: {} }, setTimeout, clearTimeout, Promise };
  vm.runInNewContext(`${consts}\n${extract('cyclePreviewTimeoutMs')}\n${extract('boundCyclePreviewPreparation')}\nthis.bound = boundCyclePreviewPreparation; this.ms = cyclePreviewTimeoutMs;`, ctx);
  assert.equal(ctx.ms(1), 48 * 60 * 60_000);
  assert.equal(ctx.ms(1000), 48 * 60 * 60_000);
  // The production timer is unref'd (it must never keep a finished process alive); hold the loop open explicitly here.
  const keepAlive = setInterval(() => {}, 5);
  try { await assert.rejects(ctx.bound(new Promise(() => {}), 1, 20), e => e.guardCode === 'cycle_preview_timeout' && /bez zapisu/.test(e.message)); } finally { clearInterval(keepAlive); }
  assert.equal(await ctx.bound(Promise.resolve('ok'), 1, 1000), 'ok');
  assert.ok(Object.hasOwn(NON_OVERRIDABLE_GUARDS, 'cycle_preview_timeout'));
  const preview = serverSource.slice(serverSource.indexOf("case 'speediance_preview_training_cycle': {"), serverSource.indexOf("case 'gm_coach_review_training_cycle': {"));
  assert.match(preview, /await boundCyclePreviewPreparation\(prepareTrainingCycle\(input, profile, \{ previewCache: true, progress: previewProgress \}\), input\.sessions\.length, undefined, previewProgress\)/);
  const executeBranch = serverSource.slice(serverSource.indexOf("case 'speediance_execute_training_cycle': {"), serverSource.indexOf("case 'gm_coach_export_saved_portable_source':"));
  assert.ok(!executeBranch.includes('previewCache'), 'write-time revalidation never uses the preview cache');
  const keep2 = setInterval(() => {}, 5);
  try { await assert.rejects(ctx.bound(new Promise(() => {}), 5, 20, { ready: 2 }), e => e.guardCode === 'cycle_preview_timeout' && /Gotowe sesje: 2\/5/.test(e.message) && /ponowienie tego samego wywołania/.test(e.message)); } finally { clearInterval(keep2); }
  const execute = serverSource.slice(serverSource.indexOf("case 'speediance_execute_training_cycle': {"));
  assert.ok(!execute.slice(0, 4000).includes('boundCyclePreviewPreparation'), 'write path keeps its no-replay semantics untouched');
});

test('stdio: speediance_preview_training_cycle odrzuca profile/intakeAnswers w planie sesji natychmiast, bez konta', async () => {
  const pluginData = await mkdtemp(path.join(os.tmpdir(), 'gm-coach-failfast-'));
  const child = spawn(process.execPath, [path.join(root, 'mcp_server.mjs')], { env: { ...process.env, PLUGIN_DATA: pluginData }, stdio: ['pipe', 'pipe', 'pipe'] });
  child.on('error', () => {}); child.stderr.resume();
  const closed = new Promise(resolve => child.once('close', resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
    await lines.next();
    const started = Date.now();
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'speediance_preview_training_cycle', arguments: {
      startDate: '2027-01-04', totalWeeks: 2, sessions: [{ sessionId: 'A', plan: { name: 'A', profile: 'x', intakeAnswers: {}, exercises: [] } }, { sessionId: 'B', plan: { name: 'B', intakeAnswers: {}, exercises: [] } }],
      occurrences: [{ occurrenceId: 'o1', sessionId: 'A', date: '2027-01-04' }, { occurrenceId: 'o2', sessionId: 'B', date: '2027-01-06' }] } } }) + '\n');
    let response;
    for (;;) { const line = await lines.next(); assert.equal(line.done, false); const parsed = JSON.parse(line.value); if (parsed.id === 2) { response = parsed; break; } }
    assert.ok(Date.now() - started < 10_000);
    const text = JSON.stringify(response);
    assert.match(text, /cycle_session_plan_unknown_fields/);
    assert.match(text, /plan_input_invalid/);
    assert.match(text, /intakeAnswers → top-level intakeAnswers/);
    assert.match(text, /A=\[profile, intakeAnswers\]; B=\[intakeAnswers\]/);
  } finally {
    child.stdin.end(); child.kill();
    await closed;
    await rm(pluginData, { recursive: true, force: true });
  }
});

test('podgląd cyklu przy limicie listy API 50 (konto >50 szablonów): częściowe sloty z ujawnieniem, bez błędu, bez propozycji usuwania i bez zapisu', async () => {
  const { getSavedCustomTemplates: strict, getSavedCustomTemplatesForRead: observedReader } = await import('../plugin/saved-template-list.mjs');
  const rows = Array.from({ length: 50 }, (_, i) => ({ id: 1400000 + i, code: 'c' + String(i).padStart(23, '0'), name: 'T' + i, createTime: '2026-01-' + String(1 + (i % 28)).padStart(2, '0') }));
  const calls = [];
  // Actual capped envelope observed on a real account: unbounded list and page 1 return 50 rows with total=0, page 2 empty.
  const api = async (_profile, url, options) => { calls.push({ url, method: options?.method ?? 'GET' }); if (url.includes('pageSize=-1') || url.includes('pageNo=1&pageSize=50')) return { code: 0, data: structuredClone(rows), total: 0 }; if (url.includes('pageNo=2&pageSize=50')) return { code: 0, data: [], total: 0 }; throw new Error('unexpected ' + url); };
  const ctx = { getSavedCustomTemplates: (profile, device) => strict(profile, device, api), readSavedCustomTemplatesForRead: observedReader, speedianceApiRequest: api, detectedTemplateLimits: new Map() };
  vm.runInNewContext(`${extract('isCappedTemplateListError')}\nasync ${extract('cycleTemplateSlotsWithProposal')}\nthis.f = cycleTemplateSlotsWithProposal;`, ctx);
  const slots = await ctx.f('p', 1, 4, ['2026-12-10']);
  assert.equal(slots.templateListStatus, 'partial-api-list-cap'); assert.equal(slots.moreTemplatesMayExist, true); assert.equal(slots.observedCount, 50);
  assert.equal(slots.used, null); assert.equal(slots.limit, null); assert.equal(slots.shortage, 0); assert.equal(slots.requiredNewTemplates, 4);
  assert.equal(slots.identityMode, 'create-response-code-plus-exact-readback'); assert.equal(slots.automaticDeletion, false);
  assert.equal(slots.deletionProposal, undefined); assert.match(slots.note, /więcej/); assert.match(slots.note, /Nic nie trzeba usuwać/);
  assert.ok(calls.every(call => call.method === 'GET')); assert.ok(!calls.some(call => /trainingCalendar/.test(call.url)));
  const other = { getSavedCustomTemplates: async () => { throw new Error('network'); } };
  vm.runInNewContext(`${extract('isCappedTemplateListError')}\nasync ${extract('cycleTemplateSlotsWithProposal')}\nthis.f = cycleTemplateSlotsWithProposal;`, other);
  await assert.rejects(other.f('p', 1, 4, []), /^Error: network$/);
  // Other incomplete shapes (e.g. hasMore=true) stay strict errors.
  const hasMore = { getSavedCustomTemplates: async () => { throw Object.assign(new Error('has more'), { guardCode: 'saved_template_list_incomplete', issue: { code: 'has_more' } }); } };
  vm.runInNewContext(`${extract('isCappedTemplateListError')}\nasync ${extract('cycleTemplateSlotsWithProposal')}\nthis.f = cycleTemplateSlotsWithProposal;`, hasMore);
  await assert.rejects(hasMore.f('p', 1, 4, []), /has more/);
});
