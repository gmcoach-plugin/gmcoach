import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { classifyGuardError, describeGuard, NON_OVERRIDABLE_GUARDS } from '../plugin/user-override.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const source = await readFile(path.join(root, 'mcp_server.mjs'), 'utf8');

function extract(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const end = source.indexOf('\nfunction ', start + 10);
  return source.slice(start, end);
}

function organizationValidator() {
  const ctx = vm.createContext({});
  vm.runInContext(`${extract('cycleExactKeys')}\n${extract('validateCycleOrganization')}\nthis.f = validateCycleOrganization;`, ctx);
  return ctx.f;
}

const goodBlock = (id, startWeek, endWeek) => ({ id, startWeek, endWeek, progression: 'Więcej powtórzeń', rotation: 'Bez rotacji' });

test('cycle block problems are reported together with one plan_input_invalid code', () => {
  const validate = organizationValidator();
  const input = { totalWeeks: 4, organization: { blocks: [
    { id: 'b1', goal: 'hipertrofia', weeks: [1, 2], progression: 'x', rotation: 'y' },
    { id: 'b2', startWeek: 3, endWeek: 9, rotation: 'y' }
  ] } };
  assert.throws(() => validate(input, {}, null), error => {
    assert.equal(error.guardCode, 'plan_input_invalid');
    assert.match(error.message, /^Unexpected cycle block fields\. Unknown: goal, weeks\./);
    const issues = JSON.parse(JSON.stringify(error.guardDetails.inputIssues));
    assert.deepEqual(issues.map(issue => [issue.code, issue.blockIndex]), [['cycle_unknown_field', 0], ['cycle_block_invalid', 0], ['cycle_block_invalid', 1]]);
    assert.deepEqual(issues[1].fields, ['startWeek', 'endWeek']);
    assert.deepEqual(issues[2].fields, ['progression', 'endWeek']);
    assert.ok(issues[2].fixes.every(item => typeof item.fix === 'string' && item.fix.length));
    assert.equal(error.guardDetails.inputIssueCount, 3);
    return true;
  });
});

test('invalid block without unknown fields keeps the original message start and gets a code', () => {
  const validate = organizationValidator();
  assert.throws(() => validate({ totalWeeks: 2, organization: { blocks: [{ id: 'b1', startWeek: 1, endWeek: 2, progression: 'x' }] } }, {}, null), error =>
    error.guardCode === 'plan_input_invalid' && error.inputIssueCode === 'cycle_block_invalid'
    && /^Invalid cycle block or missing progression\/rotation criteria\./.test(error.message));
  assert.throws(() => validate({ totalWeeks: 4, organization: { blocks: [goodBlock('a', 1, 2), goodBlock('a', 3, 4)] } }, {}, null), error =>
    error.guardDetails.inputIssues.length === 1 && error.guardDetails.inputIssues[0].fields[0] === 'id');
  assert.throws(() => validate({ totalWeeks: 4, organization: { blocks: [goodBlock('a', 1, 2), goodBlock('b', 2, 4)] } }, {}, null), /Overlapping cycle blocks/);
});

test('former uncoded cycle organization errors now classify as non-overridable plan_input_invalid', () => {
  for (const message of ['Invalid cycle block or missing progression/rotation criteria.', 'Overlapping cycle blocks.', 'Cycle blocks must cover every actual week.',
    'Default cycle requires two-week blocks with an explicit final one-week residual when odd.', 'Invalid rest weeks.', 'Unexpected cycle block fields. Unknown: goal.']) {
    assert.equal(classifyGuardError(new Error(message)), 'plan_input_invalid', message);
    assert.doesNotMatch(describeGuard('plan_input_invalid'), /nie ma jeszcze kodu|Możesz to pominąć/);
  }
  assert.ok(Object.hasOwn(NON_OVERRIDABLE_GUARDS, 'plan_input_invalid'));
  assert.match(NON_OVERRIDABLE_GUARDS.plan_input_invalid, /cycle_block_invalid/);
  for (const code of ['cycle_progression_missing', 'science_gate', 'deload_policy']) assert.equal(classifyGuardError(Object.assign(new Error('x'), { guardCode: code })), code);
});

test('tools/list exposes read-only and destructive annotations only for audited tools', async () => {
  const pluginData = await mkdtemp(path.join(os.tmpdir(), 'gm-coach-speed700-'));
  const child = spawn(process.execPath, [path.join(root, 'mcp_server.mjs')], { env: { ...process.env, PLUGIN_DATA: pluginData }, stdio: ['pipe', 'pipe', 'pipe'] });
  child.on('error', () => {});
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })}\n`);
    await lines.next();
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
    const tools = JSON.parse((await lines.next()).value).result.tools;
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    for (const name of ['gm_coach_calculate_compact_sketch_time', 'gm_coach_derive_evidence_bindings', 'speediance_list_accounts']) assert.deepEqual(byName.get(name).annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, name);
    for (const name of ['speediance_get_saved_program', 'gm_coach_get_saved_plan_baselines']) assert.equal(byName.get(name).annotations.readOnlyHint, true, name);
    for (const name of ['speediance_delete_saved_program', 'speediance_remove_account']) assert.equal(byName.get(name).annotations.destructiveHint, true, name);
    for (const name of ['speediance_create_program', 'speediance_preview_program', 'speediance_preview_training_cycle', 'gm_coach_prepare_evidence_pack', 'speediance_execute_training_cycle', 'speediance_update_saved_program'])
      assert.equal(byName.get(name).annotations?.readOnlyHint, undefined, name);
    for (const name of source.match(/const TOOL_(?:READ_ONLY_LOCAL|READ_ONLY_REMOTE|DESTRUCTIVE) = new Set\((\[[^\]]*\])\)/g).flatMap(line => JSON.parse(line.slice(line.indexOf('['), line.lastIndexOf(']') + 1))))
      assert.ok(byName.has(name), `annotated tool exists: ${name}`);
  } finally {
    child.kill();
    await rm(pluginData, { recursive: true, force: true }).catch(() => {});
  }
});
