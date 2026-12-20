import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deriveExpectedEvidenceBindings } from '../plugin/training-evidence.mjs';
import { expandWildcardDecisionTargets, hasWildcardDecisionTargets, expandSharedCycleDecisionEvidence, expandExplicitDecisionGroups } from '../plugin/science-decision-groups.mjs';
import { expandCycleTemplatesCollect, checkPlanDraft, organizationBlockIssues, groupDraftIssues } from '../plugin/cycle-session-templates.mjs';
import { createCycleDraftRefStore, mergeCycleDraftPatch, sharedEvidenceFillsEmpty, buildCycleRepairReport, attachCycleDraftRefToError } from '../plugin/cycle-repair.mjs';
import { compactToolResult, compactBaselines } from '../plugin/compact-results.mjs';
import { createScienceAssessmentCache, reusableAssessmentsFromPlan, assessmentSubjectsForPlan, proposeReusableAssessments } from '../plugin/science-assessment-cache.mjs';
import { COACH_INITIALIZE_INSTRUCTIONS as init } from '../plugin/initialize-instructions.mjs';
import { describeGuard, classifyGuardError } from '../plugin/user-override.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const omitted = { status: 'omitted_user_preference', omissionReason: 'Synthetic preference.', items: [] };
const strength = (id, sets = 2) => ({ id, entryId: id, title: 'Row ' + id, loadType: 'bodyweight', actionLibraryId: 100 + id, sets: Array.from({ length: sets }, (_, i) => ({ unit: 'reps', reps: 10 - i, rirTarget: 2, mode: 1, rest: 90 })) });
const cardio = id => ({ id, entryId: id, title: 'Bike ' + id, loadType: 'cardio', actionLibraryId: 200 + id, sets: [{ unit: 'sec', durationSeconds: 60, intensity: 5, mode: 1, rest: 30 }] });
const group = (category, status = 'applied') => { const { target: _t, ...rest } = decision(category, 'plan', status); return rest; };
const decision = (category, target, status = 'applied') => ({ category, target, status, relationship: status === 'applied' ? 'direct' : 'not_applicable', evidenceIds: status === 'applied' ? ['e1'] : [], supportingExcerpts: status === 'applied' ? [{ evidenceId: 'e1', excerpt: 'Synthetic five word excerpt here.' }] : [], sourceAssessments: status === 'applied' ? [{ evidenceId: 'e1', direction: 'supports' }] : [], reasoning: 'Synthetic.' });

test('703/1: wildcard targets expand to every binding with server value/reviewedValue; explicit wins; status partitions', () => {
  const exercises = [strength(1, 3), strength(2, 2), cardio(3)];
  const bindings = deriveExpectedEvidenceBindings(exercises, omitted, omitted);
  const wild = [decision('set_work_dose', 'set:*'), decision('set_resistance_mode', 'set:*'), decision('set_resistance_mode', 'set:*', 'not_applicable'), decision('exercise_dose', 'exercise:*')];
  const explicit = { ...decision('set_work_dose', 'set:1:1'), value: 'unit=reps;reps=10', sourceAssessments: [{ evidenceId: 'e1', reviewedValue: 'unit=reps;reps=10' }] };
  assert.ok(hasWildcardDecisionTargets(wild));
  const expanded = expandWildcardDecisionTargets([explicit, ...wild], bindings);
  for (const category of ['set_work_dose', 'set_resistance_mode', 'exercise_dose']) {
    const expected = bindings.filter(b => b.category === category);
    const got = expanded.filter(d => d.category === category);
    assert.equal(got.length, expected.length, category + ' każdy cel osobno');
    for (const binding of expected) {
      const row = got.find(d => d.target === binding.target);
      assert.equal(row.value, binding.value);
      if (row.status === 'applied') assert.ok(row.sourceAssessments.every(a => a.reviewedValue === binding.value));
      assert.equal(row.status, binding.requiredStatus);
    }
  }
  assert.equal(expanded.filter(d => d.category === 'set_work_dose' && d.target === 'set:1:1').length, 1, 'jawna decyzja wygrywa');
  // the expanded list passes the unchanged exact group/mismatch guard
  assert.doesNotThrow(() => expandExplicitDecisionGroups(expanded, [], bindings));
  assert.throws(() => expandWildcardDecisionTargets([decision('set_load', 'set:*'), decision('set_load', 'set:*')], bindings), /shared_decision_invalid.*Duplicate/);
  assert.match(server, /const expandedDecisions = wildcardDecisions \? expandWildcardDecisionTargets\(args\.decisionEvidence, deriveExpectedEvidenceBindings/); // 704: then fillMissingDecisionValues
  assert.ok(server.indexOf('expandWildcardDecisionTargets(args.decisionEvidence') < server.indexOf('normalizeEvidenceCoverage(evidence, rawDecisions'), 'rozwinięcie przed bramką');
});

test('703/1: sharedDecisionEvidence accepts *, *.block, one target and wildcard targets; errors carry a code', () => {
  const sessions = ['A.b1', 'B.b1', 'A.b2'].map(sessionId => ({ sessionId, plan: { decisionEvidence: [] } }));
  const out = expandSharedCycleDecisionEvidence(sessions, [{ ...group('set_work_dose'), targets: [{ sessionId: '*', target: 'set:*' }] }, { ...group('exercise_dose'), targets: [{ sessionId: '*.b1', target: 'exercise:*' }] }]);
  assert.deepEqual(out.map(s => s.plan.decisionEvidence.length), [2, 2, 1]);
  assert.doesNotThrow(() => expandSharedCycleDecisionEvidence(sessions, [{ ...group('set_load'), value: 'x', targets: [{ sessionId: 'A.b1', target: 'set:1:1' }] }]), 'grupa z jednym celem');
  const both = expandSharedCycleDecisionEvidence(sessions, [{ ...group('set_resistance_mode'), targets: [{ sessionId: '*', target: 'set:*' }] }, { ...group('set_resistance_mode', 'not_applicable'), targets: [{ sessionId: '*', target: 'set:*' }] }]);
  assert.equal(both[0].plan.decisionEvidence.length, 2, 'dwa wildcardy różnych statusów');
  for (const [bad, pattern] of [[[{ ...group('x'), targets: [] }], /1–364/], [[{ ...group('x'), targets: [{ sessionId: 'nope', target: 'set:*' }] }], /Unknown shared decision session/], [[{ ...group('x'), targets: [{ sessionId: 'A.b1', target: 'sets:*' }] }], /Invalid shared decision address/]]) {
    try { expandSharedCycleDecisionEvidence(sessions, bad); assert.fail('expected error'); } catch (error) { assert.match(error.message, /^\[shared_decision_invalid\]/); assert.match(error.message, pattern); assert.equal(classifyGuardError(error), 'plan_input_invalid'); }
  }
  const templated = expandCycleTemplatesCollect({ startDate: '2026-12-07', totalWeeks: 2, sessionTemplates: [{ templateId: 'A', dayOffset: 0, plan: { exercises: [strength(1)] } }, { templateId: 'B', dayOffset: 2, plan: { exercises: [strength(2)] } }], blocks: [{ blockId: 'b1', weeks: [1, 2] }], sharedDecisionEvidence: [{ ...group('set_load'), targets: [{ sessionId: '*', target: 'set:*' }] }] });
  assert.deepEqual(templated.args.sharedDecisionEvidence[0].targets.map(t => t.sessionId).sort(), ['A.b1', 'B.b1']);
  assert.match(server, /minItems: 1, maxItems: 364, uniqueItems: true, items: \{ type: 'object', additionalProperties: false, required: \['sessionId', 'target'\]/);
  assert.match(server, /exercise:\\\\\*\|set:\\\\\*\|warmup:\\\\\*\|stretch:\\\\\*/);
  assert.match(server, /\.filter\(key => key !== 'value'\)/, 'value opcjonalne przy wildcardzie');
});

test('703/2: sharedEvidence also fills evidence: [] without own applied sources', () => {
  assert.equal(sharedEvidenceFillsEmpty({ evidence: [] }), true);
  assert.equal(sharedEvidenceFillsEmpty({ evidence: [], decisionEvidence: [decision('supersets', 'plan', 'not_used')] }), true);
  assert.equal(sharedEvidenceFillsEmpty({ evidence: [], decisionEvidence: [decision('set_load', 'set:1:1')] }), false);
  assert.equal(sharedEvidenceFillsEmpty({ evidence: [{ id: 'e1' }] }), false);
  const body = server.slice(server.indexOf("case 'speediance_preview_training_cycle': {"), server.indexOf("case 'gm_coach_review_training_cycle': {"));
  assert.match(body, /!Object\.hasOwn\(session\.plan, 'evidence'\) \|\| \(typeof sharedEvidenceFillsEmpty === 'function' && sharedEvidenceFillsEmpty\(session\.plan\)\)/);
});

test('703/3: cycleDraftRef stores 48 h per profile+account, merges only changed fields and revalidates', async () => {
  let now = 1_000;
  const store = createCycleDraftRefStore({ now: () => now });
  const full = { profile: 'p', startDate: '2026-12-07', totalWeeks: 2, organization: { blocks: [] }, sessionTemplates: [{ templateId: 'A', plan: { name: 'a' } }, { templateId: 'B', plan: { name: 'b' } }], blocks: [{ blockId: 'b1', weeks: [1, 2] }], sharedEvidence: [{ id: 'e1' }] };
  const ref = store.save(full, { profile: 'p', fingerprint: 'f' });
  assert.match(ref.cycleDraftRef, /^[a-f0-9]{32}$/);
  const merged = await store.merge({ cycleDraftRef: ref.cycleDraftRef, sharedDecisionEvidence: [{ x: 1 }], sessionTemplates: [{ templateId: 'B', plan: { name: 'b2' } }], sharedEvidence: null }, () => ({ profile: 'p', fingerprint: 'f' }));
  assert.deepEqual(merged.sessionTemplates.map(t => t.plan.name), ['a', 'b2']);
  assert.deepEqual(merged.sharedDecisionEvidence, [{ x: 1 }]);
  assert.equal(merged.sharedEvidence, undefined);
  assert.equal(merged.cycleDraftRef, undefined);
  await assert.rejects(store.merge({ cycleDraftRef: ref.cycleDraftRef }, () => ({ profile: 'p', fingerprint: 'other' })), /cycle_draft_ref_invalid.*innego profilu lub konta/);
  now += 48 * 60 * 60 * 1000 + 1;
  assert.throws(() => store.peek(ref.cycleDraftRef), /wygasł/);
  assert.deepEqual(mergeCycleDraftPatch({ blocks: [{ blockId: 'x', weeks: [1] }] }, { blocks: [{ blockId: 'x' }] }).blocks, [], '{blockId} usuwa blok');
  const error = attachCycleDraftRefToError(new Error('science'), { cycleDraftRef: 'a'.repeat(32), expiresAt: 'x' }, { summary: 'Zbiorczy raport', sharedDecisionEvidenceSkeleton: [{ category: 'set_load' }] });
  assert.equal(error.guardDetails.cycleDraftRef, 'a'.repeat(32));
  assert.match(error.message, /cycleDraftRef=a{32}/);
  const body = server.slice(server.indexOf("case 'speediance_preview_training_cycle': {"), server.indexOf("case 'gm_coach_review_training_cycle': {"));
  assert.ok(body.indexOf('cycleDraftRefStore.merge') < body.indexOf('validateCyclePreviewInput('), 'scalanie przed pełną walidacją');
  assert.match(body, /cycleDraftRef: draftRef\.cycleDraftRef/);
  assert.match(body, /attachCycleDraftRefToError\(error, draftRef, report\)/);
  assert.match(server, /cycleDraftRef: \{ type: 'string', pattern: '\^\[a-f0-9\]\{32\}\$'/);
});

test('703/4: one repair report lists organization, categories per block, fresh searches, rules and a wildcard skeleton', () => {
  const timed = { id: 3, entryId: 3, title: 'Plank', loadType: 'bodyweight', actionLibraryId: 303, sets: [{ unit: 'sec', durationSeconds: 30, mode: 1, restSeconds: 60 }] };
  const plan = exercises => ({ name: 'S', exercises, warmup: omitted, postWorkoutStretching: omitted, decisionEvidence: [decision('exercise_selection', 'exercise:*')] });
  const args = { startDate: '2026-12-07', totalWeeks: 5, organization: { blocks: [{ id: 'a', startWeek: 1, endWeek: 2, progression: 'p', rotation: 'r' }, { id: 'b', startWeek: 3, endWeek: 4, progression: 'p', rotation: 'r' }, { id: 'c', startWeek: 5, endWeek: 5, progression: 'p', rotation: 'r' }], deloadPolicy: {} },
    sessionTemplates: [{ templateId: 'A', dayOffset: 0, plan: plan([strength(1)]) }, { templateId: 'B', dayOffset: 3, plan: plan([strength(2), timed]) }], blocks: [{ blockId: 'b1', weeks: [1, 2] }, { blockId: 'b2', weeks: [3, 4] }, { blockId: 'dl', weeks: [5] }] };
  const report = buildCycleRepairReport(args, { preflight: p => p.exercises.map(e => ({ ...e, sets: e.sets.map(s => ({ ...s, rest: s.rest ?? s.restSeconds })) })) });
  assert.equal(report.organizationIssues.length, 0);
  assert.deepEqual(report.sessionsWithoutEvidence.length, 6);
  const categories = report.missingCategories.map(row => row.category);
  for (const category of ['set_work_dose', 'set_load', 'exercise_dose', 'supersets', 'weekly_volume']) assert.ok(categories.includes(category), category);
  assert.ok(!categories.includes('exercise_selection'), 'wildcard pokrywa kategorię');
  assert.ok(report.requiredFreshSearches.includes('timed_exercise'));
  const setDose = report.sharedDecisionEvidenceSkeleton.find(row => row.category === 'set_work_dose');
  assert.deepEqual(setDose.targets, [{ sessionId: '*', target: 'set:*' }]);
  assert.equal(setDose.value, undefined, 'value wylicza serwer');
  assert.ok(report.rules.some(rule => /qualifies/.test(rule)) && report.rules.some(rule => /nutrition_context/.test(rule)));
  assert.match(report.summary, /Zbiorczy raport braków/);
  const bad = buildCycleRepairReport({ ...args, organization: { ...args.organization, blocks: [{ id: 'a', startWeek: 1, endWeek: 4, progression: 'p', rotation: 'r' }, { id: 'd', startWeek: 5, endWeek: 5, progression: 'p', rotation: 'r' }] } }, {});
  assert.ok(bad.organizationIssues.some(issue => issue.problem === 'default_two_week_blocks_required'));
  const body = server.slice(server.indexOf("case 'speediance_preview_training_cycle': {"), server.indexOf("case 'gm_coach_review_training_cycle': {"));
  assert.match(body, /\['science_gate', 'science_decision_mismatch', 'plan_input_invalid', null\]\.includes\(code\)/);
});

test('703/5: compact results stay under ~25 KB on a large fixture', () => {
  const raw = 'r'.repeat(400);
  const set = i => ({ set: i, reps: 10, side: 0, weightMin: 20, weightMax: 22, weightUnit: 'kg', observedLoadAnchor: { status: 'reported-set-range', channels: [{ channel: 'left-cable', lower: 20, upper: 22, unit: 'kg' }, { channel: 'right-cable', lower: 20, upper: 22, unit: 'kg' }] }, reportedCableSum: { status: 'bounded-cable-sum-envelope', lower: 40, upper: 44, unit: 'kg', basis: raw }, nativeExecutionEvidence: { raw, samples: Array.from({ length: 60 }, (_, k) => k) }, observedRepLoadEvidence: Array.from({ length: 10 }, () => ({ raw })), reportedLoadChannels: [{ raw }], reportedSettingCodes: { sportMode: 1 } });
  const detail = { planningView: true, weightUnit: 'kg', exerciseCount: 8, setCount: 40, exercises: Array.from({ length: 8 }, (_, e) => ({ name: 'Exercise ' + e, actionLibraryId: 1000 + e, sets: Array.from({ length: 5 }, (_, i) => set(i + 1)) })) };
  const recentSessionDetails = { results: Array.from({ length: 4 }, (_, i) => ({ status: 'complete', key: { training_id: String(100 + i), date: '2026-11-0' + (i + 1) }, detail })), requestedCount: 4, completeCount: 4, partial: false };
  const programStructure = { version: 1, programCount: 4, weeksObserved: [1, 2, 3, 4], weeks: [], blocks: [{ kind: 'working', weeks: [1, 2] }], deload: { weeks: [] }, techniquesUsed: [], suggestedBaseline: { week: 4 }, progression: Array.from({ length: 30 }, (_, e) => ({ sessionLabel: 'A', name: 'E' + e, actionLibraryId: e, occurrence: 1, techniques: [], weeks: Array.from({ length: 6 }, (_, w) => ({ week: w + 1, setCount: 4, sets: Array.from({ length: 4 }, () => ({ reps: 10, load: 20, raw: 'x'.repeat(60) })), changedFromPreviousWeek: w ? ['reps'] : undefined })) })) };
  const baselines = { programSummary: [], programStructure, programs: Array.from({ length: 4 }, (_, p) => ({ code: 'c' + p, name: 'n', baseDigest: 'd', exercises: Array.from({ length: 8 }, (_, e) => ({ groupId: e, actionLibraryId: e, name: 'x', sets: Array.from({ length: 5 }, () => ({ reps: 10, raw: 'y'.repeat(200) })) })) })) };
  const fullInputs = { profile: 'p', trainingProfile: { x: 1 }, athlete: { rawHistory: 'z'.repeat(50_000) }, baselines, recentSessionDetails };
  const fullBytes = Buffer.byteLength(JSON.stringify(fullInputs));
  const compact = compactToolResult('gm_coach_prepare_plan_inputs', fullInputs);
  const bytes = Buffer.byteLength(JSON.stringify(compact));
  assert.ok(fullBytes > 150_000, 'fixture jest duży: ' + fullBytes);
  assert.ok(bytes < 25_000, 'prepare_plan_inputs compact: ' + bytes);
  assert.equal(compact.recentSessionDetails.rows.length, 32);
  assert.match(compact.recentSessionDetails.rows[0][3], /^40-44kg\(Σ\)×10 m1/);
  const base = compactToolResult('gm_coach_get_saved_plan_baselines', baselines);
  assert.ok(Buffer.byteLength(JSON.stringify(base)) < 25_000, 'baselines compact');
  assert.equal(base.programStructure.compact, true);
  assert.equal(base.programStructure.progression[0].setCountsByWeek, '1:4 2:4 3:4 4:4 5:4 6:4');
  assert.deepEqual(base.programStructure.progression[0].changedWeeks, [2, 3, 4, 5, 6]);
  assert.deepEqual(compactBaselines({ programs: [] }).programs, []);
  const pack = { evidence: Array.from({ length: 12 }, (_, i) => ({ id: 'e' + i, title: 'T' })), sourceHints: Array.from({ length: 12 }, (_, i) => ({ evidenceId: 'e' + i, researchSourceId: 'pubmed:' + i, abstract: 'a'.repeat(3000), populationHint: 'adults' })), rejectedSources: Array.from({ length: 40 }, () => ({ sourceId: 's', reason: 'population_mismatch', title: 't'.repeat(200) })), decisionEvidenceDraft: [] };
  const compactPack = compactToolResult('gm_coach_prepare_evidence_pack', pack);
  assert.ok(Buffer.byteLength(JSON.stringify(compactPack)) < 25_000, 'evidence pack compact');
  assert.deepEqual(compactPack.rejectedSources, { count: 40, byReason: { population_mismatch: 40 } });
  assert.equal(compactPack.sourceHints[0].abstractExcerpt.length, 700);
  assert.equal(compactPack.sourceHints[0].abstractTruncated, true);
});

test('703/6: check_plan_draft validates organization.blocks, groups issues and warns about evidence: []', () => {
  const tpl = id => ({ templateId: id, dayOffset: id === 'A' ? 0 : 3, plan: { evidence: [], exercises: [{ id: 1, actionLibraryId: 101, sets: [{ unit: 'reps', reps: 10, restSeconds: 20 }, { unit: 'reps', reps: 10, restSeconds: 20 }, { unit: 'reps', reps: 10, restSeconds: 20 }] }] } });
  const result = checkPlanDraft({ startDate: '2026-12-07', totalWeeks: 6, sessionTemplates: [tpl('A'), tpl('B')], blocks: [{ blockId: 'b1', weeks: [1, 2, 3, 4, 5] }, { blockId: 'del', weeks: [6] }],
    organization: { deloadPolicy: {}, blocks: [{ id: 'B1', startWeek: 1, endWeek: 2, progression: 'p', rotation: 'r' }, { id: 'B2', startWeek: 3, endWeek: 4, progression: 'p', rotation: 'r' }, { id: 'B3', startWeek: 5, endWeek: 5, progression: 'p', rotation: 'r' }, { id: 'DEL', startWeek: 6, endWeek: 6, progression: 'p', rotation: 'r' }] } });
  const org = result.issues.find(issue => issue.problem === 'default_two_week_blocks_required');
  assert.ok(org);
  assert.deepEqual(org.expectedBlocks.at(-1), { startWeek: 5, endWeek: 6 });
  // 704: short rest between equal rep rows is a server-derived rest-pause/cluster technique (warning), not an error.
  const group = result.warnings.find(row => row.code === 'technique_inferred_from_rest');
  assert.equal(group.count, 8, "2 szablony × 2 bloki × 2 serie");
  assert.ok(group.examples.length >= 1 && group.examples.length <= 5);
  assert.deepEqual(result.warnings[0].ids, ['A', 'B']);
  assert.equal(result.warnings[0].code, 'empty_evidence_array');
  assert.deepEqual(organizationBlockIssues({ deloadPolicy: {}, blocks: [{ id: 'a', startWeek: 1, endWeek: 2, progression: 'p', rotation: 'r' }, { id: 'b', startWeek: 3, endWeek: 3, progression: 'p', rotation: 'r' }] }, 3), []);
  assert.deepEqual(groupDraftIssues([{ code: 'x', sessionId: 's1' }, { code: 'x', sessionId: 's2' }]), [{ code: 'x', count: 2, examples: ['s1', 's2'] }]);
  assert.match(server, /Oczekiwane organization\.blocks \(startWeek–endWeek\)/);
});

test('703/7: assessment cache keeps reviewed assessments 30 days per category+catalog exercise, keys without personal data', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gm-703-'));
  try {
    let now = 5_000;
    const file = path.join(dir, 'science-assessments.json');
    const cache = createScienceAssessmentCache({ file, now: () => now });
    const plan = { exercises: [strength(1), strength(2)], evidence: [{ id: 'e1', researchSourceId: 'pubmed:123', title: 'Study', url: 'https://pubmed.ncbi.nlm.nih.gov/123/', publicationDate: '2024', finding: 'f', population: 'adults', limitations: 'l' }],
      decisionEvidence: [{ ...decision('set_work_dose', 'set:*'), sourceAssessments: [{ evidenceId: 'e1', reviewedValue: 'v', direction: 'supports', populationMatch: 'match' }] }, decision('exercise_selection', 'exercise:2'), decision('supersets', 'plan', 'not_used')] };
    const entries = reusableAssessmentsFromPlan(plan);
    assert.deepEqual(entries.map(e => e.category + '|' + e.subject).sort(), ['exercise_selection|action:102', 'set_work_dose|action:101', 'set_work_dose|action:102']);
    assert.equal(entries[0].sourceAssessments[0].reviewedValue, undefined, 'bez wartości starej dawki');
    assert.equal(cache.record(entries), 3);
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    for (const key of Object.keys(stored.entries)) assert.match(key, /^[a-z_]+\|(action:\d+|group:\d+|plan|warmup|stretch)\|pubmed:\d+$/);
    const reopened = createScienceAssessmentCache({ file, now: () => now });
    assert.equal(reopened.lookup([{ category: 'set_work_dose', subject: 'action:101' }]).length, 1);
    now += 30 * 24 * 60 * 60 * 1000 + 1;
    assert.equal(createScienceAssessmentCache({ file, now: () => now }).lookup([{ category: 'set_work_dose', subject: 'action:101' }]).length, 0, 'wygasa po 30 dniach');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const packCase = server.slice(server.indexOf("case 'gm_coach_prepare_evidence_pack': {"), server.indexOf("case 'gm_coach_search_training_research': {"));
  assert.match(packCase, /attachReusableAssessments\(pack, packArgs/);
  assert.match(server, /recordPlanScienceAssessments\(plan, 'preview'\)/);
  assert.match(server, /science-assessments\.json/);
});

test('703/8: continuation proposes previous saved-plan assessments for unchanged category+exercise only', () => {
  const previous = { exercises: [strength(1)], evidence: [{ id: 'e1', researchSourceId: 'pubmed:9', title: 'Old' }], decisionEvidence: [decision('set_work_dose', 'set:1:1'), decision('exercise_dose', 'exercise:1')] };
  const entries = reusableAssessmentsFromPlan(previous, { origin: 'saved-plan:CODE1' });
  const next = [strength(1, 3), strength(5)];
  const subjects = assessmentSubjectsForPlan(next, deriveExpectedEvidenceBindings(next, omitted, omitted));
  const result = proposeReusableAssessments(subjects, entries, { currentSourceIds: new Set(['pubmed:9']) });
  const reused = result.proposals.map(p => p.category + '|' + p.subject).sort();
  assert.deepEqual(reused, ['exercise_dose|action:101', 'set_work_dose|action:101']);
  assert.ok(result.proposals.every(p => p.origin === 'saved-plan:CODE1' && p.sourcesInCurrentBatches === true));
  assert.equal(result.proposals.find(p => p.category === 'set_work_dose').suggestedTarget, 'set:*');
  assert.ok(result.needsNewAssessment.some(row => row.subject === 'action:105'), 'nowe ćwiczenie wymaga oceny');
  assert.match(result.note, /To nie jest zgoda/);
  const helper = server.slice(server.indexOf('async function attachReusableAssessments('), server.indexOf('function preflightEvidenceExercises('));
  assert.match(helper, /historicalReviewForDisplay\(await readReviewedPlanRecord\(profilePaths\(resolved\)\.dir, code\), savedIdentityAccountFingerprint\(config\), code\)/);
  assert.match(server, /previousProgramCodes: \{ type: 'array', maxItems: 8/);
});

test('703/9: instructions carry the 703 order, ban scripts, forbid "passed" on failure and fix the per-category sentence', () => {
  assert.ok(Buffer.byteLength(init, 'utf8') < 12000, 'initialize ≤ 12000 B');
  for (const fragment of ['derive_evidence_bindings → jeden prepare_evidence_pack', 'jeden preview_training_cycle', 'cycleDraftRef', 'Nie twórz skryptów ani plików (Python, PowerShell)', 'nie pisz, że przeszło', 'bez pytania „dokończyć?”', 'exercise:*/set:*/warmup:*/stretch:*']) assert.ok(init.includes(fragment), fragment);
  for (const file of ['../plugin/skills/coach/SKILL.md', '../plugin/skills/speediance-coach/references/tools-reference.md']) {
    const text = read(file);
    for (const fragment of ['## Cykl 703', 'JEDEN `gm_coach_prepare_evidence_pack`', 'Nie twórz skryptów ani plików', '`cycleDraftRef`', 'Jedna decyzja na kategorię” dotyczy jednej sesji', 'nie pisz, że plan „przeszedł kontrolę”', 'dokończyć?']) assert.ok(text.includes(fragment), file + ': ' + fragment);
  }
  assert.match(describeGuard('science_gate'), /W KAŻDEJ sesji: użyj sharedDecisionEvidence z target exercise:\*/);
  assert.match(read('../plugin/skills/speediance-coach/instructions-cycle.md'), /\(703\) Dotyczy to każdej sesji osobno/);
  const files = read('../plugin/scripts/plugin-files.txt').split(/\r?\n/);
  for (const file of ['cycle-repair.mjs', 'science-assessment-cache.mjs', 'tests/speed-703.test.mjs']) assert.ok(files.includes(file), file);
  for (const file of ['cycle-repair.mjs', 'science-assessment-cache.mjs']) assert.ok(existsSync(new URL('../plugin/' + file, import.meta.url)));
});
