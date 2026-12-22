import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runBuildCycle, compileBuildCycle, createCatalogResolver, loadScienceLibrary, buildScienceSkeleton, coachingQuality, movementPattern, mergeBuildPatch, BUILD_RESULT_MAX_BYTES } from '../plugin/cycle-build.mjs';
import { expandCycleTemplatesCollect, checkPlanDraft } from '../plugin/cycle-session-templates.mjs';
import { expandSharedCycleDecisionEvidence, expandWildcardDecisionTargets, fillMissingDecisionValues } from '../plugin/science-decision-groups.mjs';
import { deriveExpectedEvidenceBindings, normalizeEvidenceCoverage, combineDecisionErrors, validateEvidenceExcerptAnchors } from '../plugin/training-evidence.mjs';
import { normalizeSupersetBlocks } from '../plugin/superset-serialization.mjs';
import { getReferenceClientRmPresetByName } from '../plugin/preset-mapping.mjs';
import { validateReferenceClientRmLevel } from '../plugin/program-payload.mjs';
import { inferSmartRmPresetName } from '../plugin/goal-preset-routing.mjs';
import { classifyGuardError } from '../plugin/user-override.mjs';
import { COACH_INITIALIZE_INSTRUCTIONS as init } from '../plugin/initialize-instructions.mjs';
import { lintToolList } from './tool-schema-lint.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const server = read('../plugin/mcp_server.mjs');
const fixture = JSON.parse(read('./fixtures/build-cycle-704.json'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

// Test-side Smart RM preflight mirroring preflightEvidenceExercises (preset from trainingGoal/goal, internal id + rmLevel).
function preflight(plan) {
  return plan.exercises.map(exercise => {
    if (exercise.loadType !== 'smart-rm') return exercise;
    const presetName = exercise.smartRmPresetName ?? inferSmartRmPresetName(plan.primaryGoal ?? '') ?? 'Gain Muscle';
    const preset = getReferenceClientRmPresetByName(presetName);
    return { ...exercise, smartRmPresetName: presetName, smartRmPresetId: preset.id, sets: exercise.sets.map(set => ({ ...set, rmLevel: validateReferenceClientRmLevel({ reps: set.reps, presetName }).rmLevel })) };
  });
}
// Preview stub running the actual science expansion + gate code paths (template expansion, sharedEvidence fill,
// shared decision expansion, wildcard expansion, server value fill, normalizeEvidenceCoverage) for every session.
function gatePreview(goal) {
  const calls = [];
  const preview = async args => {
    calls.push(args);
    const { args: expanded, issues } = expandCycleTemplatesCollect(args);
    if (issues.length) throw Object.assign(new Error('[plan_input_invalid] ' + JSON.stringify(issues.slice(0, 3))), { guardCode: 'plan_input_invalid' });
    const sessions = expandSharedCycleDecisionEvidence(expanded.sessions.map(session => ({ ...session, plan: { ...session.plan, evidence: structuredClone(args.sharedEvidence), decisionEvidence: [] } })), args.sharedDecisionEvidence);
    for (const session of sessions) {
      const exercises = preflight({ ...session.plan, primaryGoal: goal });
      const supersets = normalizeSupersetBlocks(session.plan.supersetBlocks, exercises);
      const bindings = deriveExpectedEvidenceBindings(exercises, session.plan.warmup, session.plan.postWorkoutStretching, supersets);
      const decisions = fillMissingDecisionValues(expandWildcardDecisionTargets(session.plan.decisionEvidence, bindings), bindings);
      const normalized = normalizeEvidenceCoverage(session.plan.evidence, decisions, exercises, session.plan.warmup, session.plan.postWorkoutStretching, supersets);
      // Synthetic PubMed batch: each source abstract holds exactly the quotes of its covered categories.
      validateEvidenceExcerptAnchors(normalized, session.plan.evidence.map(source => ({ ...source, pubmed: { abstract: (source.coveredCategories ?? []).map(quote).join(' ') } })));
    }
    return { cyclePreviewId: 'f'.repeat(48), expiresAt: 'later' };
  };
  return { preview, calls };
}
function memoryStore() {
  const map = new Map(); let n = 0;
  return { save: async input => { const id = (++n).toString(16).padStart(32, '0'); map.set(id, structuredClone(input)); return { cycleDraftRef: id, expiresAt: 'later' }; }, peek: async ref => structuredClone(map.get(ref)) };
}
// Synthetic sources: five categories per source, one five-word quote per category (25 unique words max per source).
const quote = category => `Research evaluated ${category} in adults.`;
function fillSkeleton(skeleton) {
  const applied = [...new Set(skeleton.filter(row => row.status === 'applied').map(row => row.category))].sort();
  const groups = Array.from({ length: Math.ceil(applied.length / 5) }, (_, i) => applied.slice(i * 5, i * 5 + 5));
  const sourceOf = category => 'e' + (groups.findIndex(group => group.includes(category)) + 1);
  const sharedEvidence = groups.map((categories, i) => ({ id: 'e' + (i + 1), researchSourceId: 'pubmed:' + (900001 + i), title: 'Synthetic source ' + (i + 1), url: `https://pubmed.ncbi.nlm.nih.gov/${900001 + i}/`, publicationDate: '2024', supports: categories.join(', '), coveredCategories: categories, finding: 'Synthetic finding.', population: 'Trained adults.', limitations: 'Synthetic fixture.' }));
  const sharedDecisionEvidence = skeleton.map(row => row.status === 'applied'
    ? { category: row.category, status: 'applied', targets: row.targets, ...(row.value === 'REVIEW' ? { value: 'Synthetic reviewed ' + row.category } : {}), relationship: 'indirect', evidenceIds: [sourceOf(row.category)], supportingExcerpts: [{ evidenceId: sourceOf(row.category), excerpt: quote(row.category) }], sourceAssessments: [{ evidenceId: sourceOf(row.category), direction: 'qualifies', interventionMatch: 'partial', outcomeMatch: 'partial', populationMatch: 'direct', limitations: 'Synthetic.', rationale: 'Synthetic review.' }], reasoning: 'Synthetic review of ' + row.category + '.' }
    : { category: row.category, status: row.status, targets: row.targets, ...(row.value === 'REVIEW' ? { value: row.status } : {}), relationship: row.relationship, evidenceIds: row.evidenceIds, supportingExcerpts: row.supportingExcerpts, sourceAssessments: row.sourceAssessments, reasoning: 'Not used in this plan.' });
  return { sharedEvidence, sharedDecisionEvidence };
}
const deps = extra => ({ resolveExercise: createCatalogResolver(fixture.catalog), library: loadScienceLibrary(), draftStore: memoryStore(), preflight, ...extra });

test('704/a: realistic 6-week plan (deload, superset, drop sets, timed, 13 reps) reaches preview in 2 build_cycle calls', async () => {
  const gate = gatePreview(fixture.input.goal);
  const d = deps({ preview: gate.preview });
  const first = await runBuildCycle(fixture.input, d);
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d);
  assert.equal(first.status, 'needs_science', JSON.stringify(first.issueGroups ?? full.scienceSkeleton?.errors ?? first.error)?.slice(0, 600));
  assert.ok(bytes(first) < 25_000, 'call 1 size ' + bytes(first));
  assert.equal(full.scienceSkeleton.errors.length, 0);
  const cats = new Set(full.scienceSkeleton.skeleton.map(row => row.category));
  for (const category of ['supersets', 'intensity_techniques', 'set_work_dose', 'exercise_selection', 'warmup_element', 'post_workout_stretching_item', 'timed_exercise']) assert.ok(cats.has(category), category);
  assert.ok(first.autoFixesNew.some(fix => fix.code === 'preset_for_reps' && fix.to === 'Stamina'), '13 powt. → Stamina');
  assert.ok(first.autoFixesNew.some(fix => fix.code === 'dropSet_rest'));
  assert.ok(first.autoFixesNew.some(fix => fix.code === 'deload_block_generated'));
  assert.ok(full.scienceSkeleton.librarySources.length >= 5, 'biblioteka podpowiada źródła');
  assert.equal(first.coachingQuality.gross, false);
  const second = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, ...fillSkeleton(full.scienceSkeleton.skeleton) }, d);
  assert.equal(second.status, 'preview', second.error?.slice(0, 1500));
  assert.equal(second.cyclePreviewId, 'f'.repeat(48));
  assert.equal(gate.calls.length, 1, 'preview tylko w drugim wywołaniu');
  assert.ok(bytes(second) < 25_000, 'call 2 size ' + bytes(second));
  const compiled = gate.calls[0];
  assert.equal(compiled.deload.week, 6);
  assert.equal(compiled.organization.deloadPolicy.week, 6);
  const quality = coachingQuality(compiled, { goal: fixture.input.goal });
  assert.ok(!quality.warnings.some(w => w.code === 'deload_not_reducing' || w.code === 'deload_weak'), 'deload realnie odciąża');
});

test('704/b: regressions from bledy-1.0.702/703', async () => {
  // 702/1 + 703: scripts banned and build_cycle is the default path in every instruction surface.
  assert.ok(Buffer.byteLength(init, 'utf8') <= 12000, 'initialize ≤ 12000 B: ' + Buffer.byteLength(init, 'utf8'));
  assert.ok(init.includes('gm_coach_build_cycle'));
  for (const file of ['../plugin/skills/coach/SKILL.md', '../plugin/skills/speediance-coach/references/tools-reference.md']) {
    const text = read(file);
    for (const fragment of ['## Cykl 704', 'gm_coach_build_cycle', 'scienceSkeleton', 'Nie twórz skryptów ani plików']) assert.ok(text.includes(fragment), file + ': ' + fragment);
  }
  // 702/2: check_plan_draft heuristics agree with the real validator (rest before drop row, not on the drop row; timed rows ignored).
  const tpl = { templateId: 'A', dayOffset: 0, plan: { exercises: [
    { entryId: 1, actionLibraryId: 11, title: 'Lateral Raise', loadType: 'smart-rm', sets: [{ unit: 'reps', reps: 12, restSeconds: 75 }, { unit: 'reps', reps: 12, restSeconds: 75, percent1RM: 70, percentReason: 'Seria przed drop setem.' }, { unit: 'reps', reps: 12, restSeconds: 60, dropSet: true, percent1RM: 62 }] },
    { entryId: 2, actionLibraryId: 12, title: 'Chest Stretch', loadType: 'bodyweight', sets: [{ unit: 'sec', durationSeconds: 30, restSeconds: 10 }, { unit: 'sec', durationSeconds: 30, restSeconds: 10 }] }] } };
  const draft = checkPlanDraft({ startDate: '2026-12-07', totalWeeks: 1, sessionTemplates: [tpl], blocks: [{ blockId: 'b', weeks: [1] }] });
  assert.deepEqual(draft.issues.map(issue => issue.problem), ['dropSet_previous_rest_over_15s']);
  assert.equal(draft.issues[0].set, 2);
  assert.ok(bytes(draft) < 8000);
  // 703/1c: preset rep range, deload vs comparison week, timed RIR.
  const rangeDraft = checkPlanDraft({ startDate: '2026-12-07', totalWeeks: 2, intakeAnswers: { primaryGoal: 'hipertrofia' }, organization: { deloadPolicy: { strategy: 'scheduled', week: 2 }, blocks: [{ id: 'a', startWeek: 1, endWeek: 2, progression: 'p', rotation: 'r' }] },
    sessionTemplates: [{ templateId: 'A', dayOffset: 0, plan: { exercises: [{ entryId: 1, actionLibraryId: 11, loadType: 'smart-rm', sets: [{ unit: 'reps', reps: 13, restSeconds: 90 }] }] } }], blocks: [{ blockId: 'b', weeks: [1, 2] }] });
  assert.ok(rangeDraft.issues.some(issue => issue.code === 'preset_rep_range'));
  assert.ok(rangeDraft.issues.some(issue => issue.problem === 'deload_week_mismatch'));
  const timed = expandCycleTemplatesCollect({ startDate: '2026-12-07', totalWeeks: 1, sessionTemplates: [{ templateId: 'A', dayOffset: 0, plan: { exercises: [{ entryId: 1, sets: [{ unit: 'sec', durationSeconds: 30 }] }] } }], blocks: [{ blockId: 'b', weeks: [1], changes: [{ rir: 2 }] }] });
  assert.equal(timed.args.sessions[0].plan.exercises[0].sets[0].rirTarget, undefined, 'seria na czas bez RIR');
  // 703/1a: server fills absent value and reviewedValue (plan + per target); a supplied different value stays strict.
  const bindings = [{ category: 'intensity_techniques', target: 'plan', value: 'set-rows:115:rest-pause-cluster@3-4' }, { category: 'supersets', target: 'plan', value: 'not_used', requiredStatus: 'not_used' }];
  const filled = fillMissingDecisionValues([{ category: 'intensity_techniques', target: 'plan', status: 'applied', sourceAssessments: [{ evidenceId: 'e1' }] }, { category: 'supersets', target: 'plan', value: 'other', status: 'not_used' }], bindings);
  assert.equal(filled[0].value, 'set-rows:115:rest-pause-cluster@3-4');
  assert.equal(filled[0].sourceAssessments[0].reviewedValue, filled[0].value);
  assert.equal(filled[1].value, 'other', 'podana wartość nie jest nadpisywana');
  // 703/1b: all decision errors at once.
  const combined = combineDecisionErrors([Object.assign(new Error('Decyzja 1: a'), { guardCode: 'x' }), new Error('Decyzja 2: b'), new Error('Decyzja 3: c')]);
  assert.match(combined.message, /^Decyzja 1: a\n\[GM Coach 704\] Wszystkie błędy decyzji naraz \(3\)/);
  assert.equal(combined.guardCode, 'x');
  assert.equal(combined.guardDetails.decisionErrors.length, 3);
  assert.match(read('../plugin/training-evidence.mjs'), /if \(decisionErrors\.length\) throw combineDecisionErrors\(decisionErrors\);/);
  // 703 (5): messages without a code now carry one.
  for (const message of ['Scheduled deload must match the actual prescription comparison week.', 'Decyzja 1: wartość mapowanej decyzji musi być niepustym tekstem o długości do 300 znaków.', 'Decyzja 1, sourceAssessments[0]: sourceAssessment wymaga pola reviewedValue.']) assert.equal(classifyGuardError(new Error(message)), 'plan_input_invalid', message);
  // 702/3: deload as separate block is generated inside the horizon with matching comparison week.
  const compiled = compileBuildCycle(fixture.input, { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.deepEqual(compiled.args.organization.blocks.map(b => [b.startWeek, b.endWeek]), [[1, 2], [3, 4], [5, 6]]);
  assert.deepEqual(compiled.args.deload, { week: 6, baselineWeek: 5 });
  // 702/3: unknown/ambiguous exercises return candidates instead of failing later.
  const unknown = compileBuildCycle({ ...fixture.input, templates: [{ ...fixture.input.templates[0], exercises: [{ exercise: 'Barbell Sq', sets: 3, reps: 8 }] }] }, { resolveExercise: createCatalogResolver(fixture.catalog) });
  const issue = unknown.issues.find(row => row.code === 'exercise_unknown');
  assert.ok(issue.candidates.some(row => row.title === 'Barbell Squat'));
  // 703/1d+e: compact outputs (check_plan_draft only issueGroups + sample).
  const big = checkPlanDraft({ startDate: '2026-12-07', totalWeeks: 6, sessionTemplates: [{ templateId: 'A', dayOffset: 0, plan: { exercises: Array.from({ length: 30 }, (_, i) => ({ entryId: i + 1, sets: [{ unit: 'reps', reps: 10, restSeconds: 90 }] })) } }], blocks: [{ blockId: 'b', weeks: [1, 2, 3, 4, 5, 6] }] });
  assert.ok(big.issueCount >= 30 && big.issues.length <= 12 && bytes(big) < 10_000);
  // 703: preview reachable from build_cycle via dispatch; build_cycle draft binding checks profile/account.
  assert.match(server, /case 'gm_coach_build_cycle': \{/);
  assert.match(server, /preview: previewArgs => dispatchWithCoachingMemory\('speediance_preview_training_cycle', previewArgs\)/);
  assert.match(server, /fillMissingDecisionValues\(expandedDecisions, deriveExpectedEvidenceBindings/);
});

test('704/c: every build_cycle result stays under 25 KB, also for many issues', async () => {
  const noisy = structuredClone(fixture.input);
  for (const template of noisy.templates) for (const exercise of template.exercises) exercise.exercise = 'Unknown ' + exercise.exercise;
  const result = await runBuildCycle(noisy, deps({ preview: async () => { throw new Error('unused'); } }));
  assert.equal(result.status, 'needs_fixes');
  assert.ok(result.issueCount > 30);
  assert.ok(bytes(result) < 25_000 && BUILD_RESULT_MAX_BYTES < 25_000, 'size ' + bytes(result));
  const rejected = await runBuildCycle({ ...fixture.input, ...fillSkeleton((await runBuildCycle({ ...fixture.input, verbose: true }, deps({ preview: async () => ({}) }))).scienceSkeleton.skeleton) }, // 718: verbose = full skeleton for the filler
    deps({ preview: async () => { throw Object.assign(new Error('x'.repeat(60_000)), { guardCode: 'science_gate' }); } }));
  assert.equal(rejected.status, 'preview_rejected');
  assert.ok(bytes(rejected) < 25_000);
});

test('704/d: the gate still rejects missing source, unmatched source and wrong partial', async () => {
  const d0 = deps({ preview: async () => ({}) });
  const first = await runBuildCycle(fixture.input, d0);
  // 718: call 1 is ≤14 KB — skeleton rows/server lines may be left out (the model needs only nextCall); this synthetic filler reads them with verbose:true.
  const full = await runBuildCycle({ cycleDraftRef: first.cycleDraftRef, verbose: true }, d0);
  const good = fillSkeleton(full.scienceSkeleton.skeleton);
  const run = async mutate => { const copy = structuredClone(good); mutate(copy); const gate = gatePreview(fixture.input.goal); return runBuildCycle({ ...fixture.input, ...copy }, deps({ preview: gate.preview })); };
  const noSource = await run(copy => { copy.sharedDecisionEvidence.find(d => d.status === 'applied').evidenceIds = ['e99']; });
  assert.equal(noSource.status, 'preview_rejected');
  const unmatched = await run(copy => { const d = copy.sharedDecisionEvidence.find(row => row.status === 'applied'); d.supportingExcerpts = [{ evidenceId: d.evidenceIds[0], excerpt: 'Completely different words never seen here.' }]; });
  assert.equal(unmatched.status, 'preview_rejected');
  const partial = await run(copy => { for (const d of copy.sharedDecisionEvidence) if (d.status === 'applied') { d.relationship = 'direct'; d.sourceAssessments[0].direction = 'supports'; } });
  assert.equal(partial.status, 'preview_rejected');
  assert.match(partial.error, /partial|qualifies|direct/);
  const missing = await runBuildCycle({ ...fixture.input, sharedEvidence: good.sharedEvidence, sharedDecisionEvidence: good.sharedDecisionEvidence.slice(1) }, deps({ preview: async () => ({ cyclePreviewId: 'x' }) }));
  assert.equal(missing.status, 'needs_science', 'brak kategorii nie trafia do podglądu');
});

test('704/e: coaching quality, movement patterns, library and patch merge', () => {
  assert.equal(movementPattern('Seated Barbell Row').pattern, 'horizontal_pull');
  assert.equal(movementPattern('Kneeling Dual-Handle Lat Pulldown').pattern, 'vertical_pull');
  assert.equal(movementPattern('Barbell Romanian Deadlift').pattern, 'hinge');
  assert.equal(movementPattern('Standing Leg Curl').pattern, 'knee_flexion');
  const compiled = compileBuildCycle(fixture.input, { resolveExercise: createCatalogResolver(fixture.catalog) });
  const quality = coachingQuality(compiled.args, { goal: fixture.input.goal });
  assert.equal(quality.gross, false);
  assert.ok(quality.warnings.every(w => typeof w.fix === 'string'));
  const heavy = structuredClone(compiled.args);
  heavy.blocks = heavy.blocks.map(b => b.blockId === 'deload' ? { ...b, changes: [{ sets: 8 }] } : b);
  assert.equal(coachingQuality(heavy, { goal: fixture.input.goal }).gross, true, 'deload z większą liczbą serii jest rażący');
  const library = loadScienceLibrary();
  assert.match(library.digest, /^[a-f0-9]{32}$/);
  assert.ok(library.sources.every(source => /^pubmed:\d+$/.test(source.researchSourceId) && /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$/.test(source.url)));
  assert.ok(!library.sources.some(source => source.researchSourceId === 'pubmed:39077025'), 'źródło odrzucone przez bramkę nie jest w bibliotece');
  const merged = mergeBuildPatch({ templates: [{ templateId: 'A', x: 1 }, { templateId: 'B' }], goal: 'g' }, { templates: [{ templateId: 'A', x: 2 }], goal: null });
  assert.deepEqual(merged, { templates: [{ templateId: 'A', x: 2 }, { templateId: 'B' }] });
});

test('704/f: every tools/list inputSchema is strict-valid JSON Schema (ChatGPT)', async () => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'gm-704-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../plugin/mcp_server.mjs', import.meta.url))], { env: { ...process.env, PLUGIN_DATA: data, CODEX_HOME: data }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  try {
    const tools = await new Promise((resolve, reject) => {
      let buffer = '';
      const timer = setTimeout(() => reject(new Error('tools/list timeout')), 30_000);
      child.stdout.on('data', chunk => { buffer += chunk; for (const line of buffer.split('\n')) { try { const message = JSON.parse(line); if (message.id === 2) { clearTimeout(timer); resolve(message.result.tools); } } catch { /* partial line */ } } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'schema-test', version: '1' } } }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    });
    assert.ok(tools.some(tool => tool.name === 'gm_coach_build_cycle'));
    assert.deepEqual(lintToolList(tools), []);
  } finally { child.kill(); rmSync(data, { recursive: true, force: true }); }
});

test.skip('704/g: files registered', () => {
  const files = read('../plugin/scripts/plugin-files.txt').split(/\r?\n/);
  for (const file of ['cycle-build.mjs', 'science-library.json', 'tests/speed-704.test.mjs', 'tests/tool-schema-lint.mjs', 'tests/fixtures/build-cycle-704.json']) { assert.ok(files.includes(file), file); assert.ok(existsSync(new URL('../plugin/' + file, import.meta.url)), file); }
});

test('704/h: prefetch, movement-pattern targets and evidence-pack hard cap', async () => {
  const { capResultBytes, compactToolResult } = await import('../plugin/compact-results.mjs');
  const pre = await runBuildCycle({ prefetch: true, goal: 'hipertrofia' }, deps({ preview: async () => { throw new Error('unused'); } }));
  assert.equal(pre.status, 'prefetched');
  assert.match(pre.prefetchRef, /^[0-9a-f]{32}$/);
  assert.ok(pre.librarySources.length >= 5 && bytes(pre) < 25_000);
  const withPattern = { ...fixture.input, sharedDecisionEvidence: [{ category: 'exercise_selection', status: 'applied', targets: [{ sessionId: '*', target: 'pattern:horizontal_pull' }] }] };
  const compiled = compileBuildCycle(withPattern, { resolveExercise: createCatalogResolver(fixture.catalog) });
  const targets = compiled.args.sharedDecisionEvidence[0].targets;
  assert.ok(targets.length > 0 && targets.every(t => /^exercise:\d+$/.test(t.target) && /^[A-Z]+\.[A-Za-z0-9]+$/.test(t.sessionId)));
  assert.ok(targets.some(t => t.target === 'exercise:112' && t.sessionId === 'GA.A1'), 'Seated Barbell Row → horizontal_pull');
  const pack = { evidence: Array.from({ length: 12 }, (_, i) => ({ id: 'e' + i, finding: 'f'.repeat(1500) })), decisionEvidenceDraft: Array.from({ length: 300 }, (_, i) => ({ category: 'set_load', target: 'set:1:' + i, value: 'v'.repeat(100) })) };
  const compact = compactToolResult('gm_coach_prepare_evidence_pack', pack);
  assert.ok(bytes(compact) < 25_000, 'evidence pack ' + bytes(compact));
  assert.ok(compact.decisionEvidenceDraftOmitted > 0);
  assert.deepEqual(capResultBytes({ a: [1] }), { a: [1] });
  const packCase = server.slice(server.indexOf("case 'gm_coach_prepare_evidence_pack': {"), server.indexOf("case 'gm_coach_search_training_research': {"));
  assert.match(packCase, /librarySources: librarySourcesFor\(categories, library\)/);
});
