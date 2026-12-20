import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { assertPlanInputIssues } from '../plugin/plan-input-issues.mjs';
import { classifyGuardError } from '../plugin/user-override.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const serverSource = await readFile(path.join(root, 'mcp_server.mjs'), 'utf8');
function extract(name) {
  const start = serverSource.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return serverSource.slice(start, serverSource.indexOf('\n}\n', start) + 2);
}

test('cycleExactKeys: nieznane pole bloku ma plan_input_invalid, kod problemu i miejsce pola', () => {
  const ctx = {};
  vm.runInNewContext(`${extract('cycleExactKeys')}\n${extract('cycleFieldPlacementHint')}\nthis.f = cycleExactKeys;`, ctx);
  const allowed = ['id', 'startWeek', 'endWeek', 'progression', 'rotation'];
  assert.throws(() => ctx.f({ id: 'b1', goal: 'hipertrofia', weeks: [1, 2] }, allowed, 'cycle block'), e =>
    e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'cycle_unknown_field'
    && /^Unexpected cycle block fields\. Unknown: goal, weeks\./.test(e.message)
    && /goal → cel treningowy należy do top-level intakeAnswers/.test(e.message)
    && /weeks → startWeek i endWeek/.test(e.message)
    && e.guardDetails.inputIssues[0].unknownFields.join() === 'goal,weeks' && e.guardDetails.inputIssues[0].placement.goal.includes('intakeAnswers'));
  // Nieznane pole bez znanego miejsca nadal dostaje kod, ale bez zgadywania lokalizacji.
  assert.throws(() => ctx.f({ id: 'b1', zzz: 1 }, allowed, 'cycle block'), e => e.guardCode === 'plan_input_invalid' && !/Where it belongs/.test(e.message));
  ctx.f({ id: 'b1', startWeek: 1 }, allowed, 'cycle block');
  assert.throws(() => ctx.f(null, allowed, 'cycle block'), /Expected an object/);
  assert.equal(classifyGuardError(Object.assign(new Error('x'), { guardCode: 'plan_input_invalid' })), 'plan_input_invalid');
});

test('narzędzia dowodowe odrzucają side 0 tak jak normalizacja planu (side tylko 1/2 przy explicit-sides)', () => {
  const sets = side => [{ unit: 'reps', reps: 8, rirTarget: 2, mode: 1, rest: 60, side }];
  for (const prescription of [undefined, 'paired-symmetric']) {
    assert.throws(() => assertPlanInputIssues({ exercises: [{ id: 1, unilateralPrescription: prescription, sets: sets(0) }] }),
      e => e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'unilateral_sides_incomplete' && e.guardDetails.inputIssues[0].path === 'exercises[0].sets');
  }
  assert.throws(() => assertPlanInputIssues({ exercises: [{ id: 1, unilateralPrescription: 'explicit-sides', sets: [...sets(0), ...sets(2)] }] }), e => e.inputIssueCode === 'unilateral_sides_incomplete');
  assertPlanInputIssues({ exercises: [{ id: 1, unilateralPrescription: 'explicit-sides', sets: [...sets(1), ...sets(2)] }] });
  // Kontrola siedzi na wspólnym wejściu preflightu używanym przez prepare_evidence_pack i derive_evidence_bindings.
  const body = extract('preflightEvidenceExercises');
  assert.match(body, /^function preflightEvidenceExercises\(args\) \{\n[^\n]*\n\s*if \(typeof assertPlanInputIssues === 'function'\) assertPlanInputIssues\(args\);/);
  // 703: the case strips previousProgramCodes/profile first; the pack still uses the same preflight on the same arguments.
  assert.match(serverSource, /case 'gm_coach_prepare_evidence_pack': \{\n[^\n]*\n\s*const pack = await prepareEvidencePack\(packArgs, \{ trainingResearch, exercises: preflightEvidenceExercises\(packArgs\) \}\);/);
  const ctx = { assertPlanInputIssues, calls: 0 };
  vm.runInNewContext(`${body}\nthis.f = preflightEvidenceExercises;`, ctx);
  assert.throws(() => ctx.f({ exercises: [{ id: 1, sets: sets(0) }] }), e => e.guardCode === 'plan_input_invalid' && e.inputIssueCode === 'unilateral_sides_incomplete');
});
