import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { autoRepairHint, emptySearchNextActions, REPAIR_HEADER } from '../plugin/auto-repair-hints.mjs';

test('science gate errors get an executable repair path that never waives sources', () => {
  const hint = autoRepairHint('speediance_preview_training_cycle', 'GM_COACH_SCIENCE_COVERAGE_INCOMPLETE: Brak oceny naukowej dla kategorii: post_workout_stretching');
  assert.ok(hint.startsWith(REPAIR_HEADER));
  for (const part of ['gm_coach_derive_evidence_bindings', 'gm_coach_prepare_evidence_pack', 'not_applicable', 'nie zatwierdzaj']) assert.ok(hint.includes(part), part);
  assert.equal(autoRepairHint('x', hint), '', 'hint is never appended twice');
});

test('date, calculator and catalog argument errors lead to automatic retry', () => {
  assert.match(autoRepairHint('speediance_preview_training_cycle', 'Cycle preview wymaga startDate.'), /speediance_get_training_calendar/);
  assert.match(autoRepairHint('gm_coach_calculate_compact_sketch_time', 'work.seconds must be a positive integer'), /kalkulator/);
  assert.match(autoRepairHint('gm_coach_find_exercise_candidates', 'requests musi zawierać section'), /requests/);
  assert.equal(autoRepairHint('speediance_list_accounts', 'Brak logowania.'), '');
});

test('empty research results name the next action per category', () => {
  assert.equal(emptySearchNextActions([{ category: 'weekly_volume', sourceIds: ['pmid:1'] }]), undefined);
  const actions = emptySearchNextActions([
    { category: 'post_workout_stretching', sourceIds: [] },
    { category: 'nutrition_context', sourceIds: [] }
  ]);
  assert.match(actions[0].nextAction, /stretching_mobility/);
  assert.match(actions[1].nextAction, /not_applicable/);
});

test('server appends repair hints to tool errors and search results', async () => {
  const server = await readFile(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
  assert.match(server, /autoRepairHint\(message\.params\?\.name, baseMessageText\)/);
  assert.match(server, /typeof autoRepairHint === 'function'/);
  assert.match(server, /nextActions: emptyNextActions/);
});
