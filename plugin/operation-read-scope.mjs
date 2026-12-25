// 745: one account read per operation. A cycle write read /app/userinfo/info (the weight unit) before every template and
// every date (519 of 667 requests); the progress report read every completed session once per exercise.
// Only reads named here are shared, only inside ONE tool call, only a successful answer, and never longer than maxAgeMs:
// a long write reads the unit again, a changed account has another key. Reads that check a write are never shared.
import { AsyncLocalStorage } from 'node:async_hooks';

export const OPERATION_READ_MAX_AGE_MS = 5 * 60_000;
const ACCOUNT = ['userinfo'];
const OPERATIONS = new Map([
  ['speediance_execute_training_cycle', ACCOUNT], ['speediance_execute_training_cycle_draft', ACCOUNT],
  ['speediance_preview_training_cycle', ACCOUNT], ['speediance_prepare_training_cycle_draft', ACCOUNT], ['gm_coach_build_cycle', ['userinfo', 'history']], // 745: a continuation reads each finished session once for all exercises
  ['gm_coach_review_training_cycle', ACCOUNT], ['gm_coach_review_training_cycle_draft', ACCOUNT],
  ['gm_coach_get_progress_report', ['userinfo', 'history']]
]);
const scopes = new AsyncLocalStorage();

/** Runs a tool call with shared reads when the tool is listed; a nested call uses the reads of the outer one. */
export function withOperationReads(tool, run, { now = Date.now, maxAgeMs = OPERATION_READ_MAX_AGE_MS } = {}) {
  const kinds = OPERATIONS.get(tool);
  if (!kinds || scopes.getStore()) return run();
  return scopes.run({ kinds: new Set(kinds), entries: new Map(), now, maxAgeMs }, run);
}

/** load() once per operation, kind and key; outside a scope (or for a kind the tool does not share) always load(). */
export async function readOncePerOperation(kind, key, load) {
  const scope = scopes.getStore();
  if (!scope?.kinds.has(kind)) return load();
  const id = kind + '|' + JSON.stringify(key);
  let entry = scope.entries.get(id);
  if (!entry || scope.now() - entry.at > scope.maxAgeMs) {
    entry = { at: scope.now(), value: Promise.resolve().then(load) };
    scope.entries.set(id, entry);
    const own = entry;
    own.value.then(value => { if (value === undefined || value === null) drop(); }, drop);
    function drop() { if (scope.entries.get(id) === own) scope.entries.delete(id); }
  }
  return structuredClone(await entry.value);
}
