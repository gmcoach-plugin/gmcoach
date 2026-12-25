// 745: notices a change of the Speediance API before a plan is written. Every rule looks at an answer the server has read anyway
// (no request of its own). Changes that a write depends on (a missing list, a broken identity, an unknown weight unit or preset)
// stop the FIRST write of an operation; a new unknown field only leaves its name in the local diagnostics.
// Nothing of the user is kept: only the kind of the answer, field names and the type or the number code that was not expected.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inspectAccountWeightUnit } from './workout-data.mjs';
import { REFERENCE_CLIENT_RM_PRESETS } from './preset-mapping.mjs';

export const API_CHANGED = 'account_api_changed';
/** A reading older than this no longer decides about a write (the server keeps the weight unit for 6 h). */
const ttlOf = kind => kind === 'account' ? 6 * 60 * 60_000 : 30 * 60_000, MAX_FIELDS = 200, MAX_TRACES = 60, MAX_PATHS = 200;
const PRESETS = new Set([-1, 0, ...REFERENCE_CLIENT_RM_PRESETS.map(row => row.id)]);
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const typeOf = value => value === undefined ? 'brak' : value === null ? 'null' : Array.isArray(value) ? 'lista' : isRecord(value) ? 'obiekt' : typeof value;
const isId = value => (typeof value === 'number' || (typeof value === 'string' && /^\d{1,16}$/.test(value))) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
const isCsv = value => typeof value === 'number' || typeof value === 'string';
/** Only a short number may be shown: any other unexpected value could be personal. */
const safeCode = value => /^-?\d{1,4}$/.test(String(value)) ? String(value) : typeOf(value);
const names = value => Object.keys(value ?? {}).filter(key => /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(key)).slice(0, 120);

const KINDS = [
  ['account', /^\/app\/userinfo\/info(?:\?|$)/, 'dane konta (jednostka ciężaru)'],
  ['template', /^\/app\/v3\/customTrainingTemplate\/detailByCode\?/, 'zapisany plan'],
  ['templates', /^\/app\/v4\/customTrainingTemplate\/appPage/, 'lista planów'],
  ['calendar', /^\/app\/v5\/trainingCalendar\/monthNew/, 'kalendarz'],
  ['catalog', /^\/app\/actionLibraryGroup\/trainingPartGroup/, 'katalog ćwiczeń'],
  ['accessories', /^\/app\/accessories\/list/, 'lista akcesoriów']
];
export const kindOf = apiPath => KINDS.find(([, test]) => test.test(String(apiPath)))?.[0] ?? null;
const labelOf = kind => KINDS.find(([name]) => name === kind)?.[2] ?? kind;
const WRITES = /^\/app\/(?:v2\/customTrainingTemplate|customTrainingTemplate|templateReservation)(?:\?|$)/;

/** Every list inside the answer: a page object may also carry other lists (sorting, tabs), so the one with plan codes counts. */
function listsIn(data, depth = 0) {
  if (Array.isArray(data)) return [data];
  return isRecord(data) && depth <= 3 ? Object.values(data).flatMap(value => listsIn(value, depth + 1)) : [];
}
const hasCode = row => isRecord(row) && ['string', 'number'].includes(typeof (row.code ?? row.templateCode));
function templateIn(data, depth = 0) {
  if (!isRecord(data) || depth > 3) return null;
  if (Object.hasOwn(data, 'actionLibraryList')) return data;
  for (const key of ['data', 'detail', 'template', 'trainingTemplate', 'result']) { const hit = templateIn(data[key], depth + 1); if (hit) return hit; }
  return null;
}
function templateIssues(row, issue) {
  if (!Array.isArray(row.actionLibraryList)) return issue('actionLibraryList', 'lista', typeOf(row.actionLibraryList));
  if (typeof row.name !== 'string') issue('name', 'tekst', typeOf(row.name), row.name !== null); // an empty name concerns a write to this plan only
  // wide: the field is wrong in every exercise, so the format changed; one odd exercise concerns only its own plan
  const actions = row.actionLibraryList.slice(0, 200), check = (field, bad, expected, show) => { const hits = actions.filter(action => bad(action?.[field])); if (hits.length) issue('actionLibraryList[].' + field, expected, show(hits[0]?.[field]), hits.length === actions.length); };
  for (const field of ['groupId', 'actionLibraryId']) check(field, value => !isId(value), 'numer', typeOf);
  check('setsAndReps', value => !isCsv(value), 'tekst', typeOf);
  for (const field of ['breakTime2', 'sportMode', 'weights', 'counterweight2']) check(field, value => value !== undefined && value !== null && !isCsv(value), 'tekst', typeOf);
  check('templatePresetId', value => value !== undefined && value !== null && !PRESETS.has(Number(value)), 'znany preset (' + [...PRESETS].join(', ') + ')', safeCode);
}

/** → { issues:[{field, expected, found}], fields:{scope:[names]}, template:{id, code}|null }. Never throws. */
export function inspectShape(kind, data) {
  // no data = an empty answer: every reader has its own path for it (a question, an empty list or a refusal), so the format has not changed
  if (data === null && ['account', 'calendar', 'accessories'].includes(kind)) return { issues: [], fields: {}, template: null };
  const issues = [], fields = {}, issue = (field, expected, found, wide = true) => { if (!issues.some(row => row.field === field)) issues.push({ field, expected, found, ...(wide ? {} : { onePlan: true }) }); };
  let template = null;
  const sample = (scope, rows) => { fields[scope] = [...new Set(rows.filter(isRecord).slice(0, 40).flatMap(names))]; };
  if (kind === 'account') {
    if (!isRecord(data)) issue('data', 'obiekt', typeOf(data));
    else {
      sample('account', [data]);
      const unit = inspectAccountWeightUnit(data);
      // a missing unit has its own path (the user confirms it); a unit with a code nobody knows would be read as kg or lb by chance
      if (unit.status === 'not-reported' && data.unit !== undefined && data.unit !== null && data.unit !== '') issue('unit', 'kod jednostki 0 (kg) albo 1 (lb)', safeCode(data.unit));
    }
  } else if (kind === 'template') {
    if (data === null || data === undefined) return { issues, fields, template };
    const row = templateIn(data);
    if (!row) { if (isRecord(data) && Object.keys(data).length) issue('actionLibraryList', 'lista', 'brak'); else if (!isRecord(data)) issue('data', 'obiekt', typeOf(data)); }
    else { template = { id: row.id ?? null, code: row.code ?? row.templateCode ?? null }; sample('template', [row]); if (Array.isArray(row.actionLibraryList)) sample('template.exercise', row.actionLibraryList); templateIssues(row, issue); }
  } else if (kind === 'templates') {
    const lists = listsIn(data), rows = lists.find(list => list.some(hasCode)) ?? lists.find(list => list.length) ?? lists[0];
    if (!rows) { if (data !== null && data !== undefined) issue('list', 'lista', typeOf(isRecord(data) ? data.list : data)); }
    else { sample('templates', rows); if (rows.length && !rows.some(hasCode) && !lists.some(list => !list.length)) issue('list[].code', 'tekst', 'brak albo inny typ'); }
  } else if (kind === 'calendar') {
    if (!Array.isArray(data)) issue('data', 'lista dni', typeOf(data));
    else {
      sample('calendar.day', data); sample('calendar.entry', data.flatMap(day => Array.isArray(day?.trainingPlanList) ? day.trainingPlanList : []));
      for (const day of data) { if (typeof day?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) issue('[].date', 'data RRRR-MM-DD', typeOf(day?.date)); if (day?.trainingPlanList !== undefined && day?.trainingPlanList !== null && !Array.isArray(day.trainingPlanList)) issue('[].trainingPlanList', 'lista', typeOf(day.trainingPlanList)); }
      // days without any list are empty days; the plans under another name are a change
      if (data.length && data.every(day => day?.trainingPlanList === undefined) && data.some(day => isRecord(day) && Object.values(day).some(Array.isArray))) issue('[].trainingPlanList', 'lista', 'brak');
    }
  } else if (kind === 'catalog') {
    if (!Array.isArray(data)) issue('data', 'lista', typeOf(data));
    else {
      const groups = data.flatMap(part => Array.isArray(part?.actionLibraryGroupList) ? part.actionLibraryGroupList : []);
      sample('catalog.exercise', groups);
      if (data.length && data.every(part => !Array.isArray(part?.actionLibraryGroupList))) issue('[].actionLibraryGroupList', 'lista', typeOf(data[0]?.actionLibraryGroupList));
      // single broken rows are known; a field that no exercise has any more is a change
      else if (groups.length) for (const [field, ok] of [['id', isId], ['title', value => typeof value === 'string']]) if (!groups.some(row => ok(row?.[field]))) issue('actionLibraryGroupList[].' + field, field === 'id' ? 'numer' : 'tekst', typeOf(groups[0]?.[field]));
    }
  } else if (kind === 'accessories') {
    if (!Array.isArray(data)) issue('data', 'lista', typeOf(data)); else { sample('accessories', data); if (data.length && !data.some(row => isId(row?.id) && (typeof row?.name === 'string' || row?.name === null))) issue('[].id / [].name', 'numer i tekst', 'brak'); }
  }
  return { issues, fields, template };
}
export const describeIssue = row => labelOf(row.kind) + ': pole „' + row.field + '” – oczekiwano: ' + row.expected + ', jest: ' + row.found;

/**
 * file: local diagnostics (field names only). operation(): the object of the running tool call, the same for all its requests, or null.
 * guardBlock(code, message, details): throws, or returns false when the user has overridden exactly this check.
 */
export function createApiShapeWatch({ file = null, operation = () => null, guardBlock, now = Date.now } = {}) {
  const seen = new Map(), lastTemplate = new Map(), calls = new WeakMap();
  let store = null;
  const empty = () => ({ version: 1, fields: {}, traces: [] });
  const load = () => {
    if (store) return store;
    store = empty();
    if (file) try { const value = JSON.parse(readFileSync(file, 'utf8')); if (value?.version === 1 && isRecord(value.fields) && Array.isArray(value.traces)) store = value; } catch { /* first run or a damaged file: learn again */ }
    return store;
  };
  const save = () => { if (file) try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 }); } catch { /* diagnostics never break a request */ } };
  const trace = row => { const old = store.traces.find(item => item.kind === row.kind && item.field === row.field && item.type === row.type && item.found === row.found); if (old) { old.count++; old.lastAt = row.at; return; } store.traces.push({ ...row, lastAt: row.at, count: 1 }); store.traces = store.traces.slice(-MAX_TRACES); };
  const callOf = () => { const key = operation(); if (!isRecord(key)) return null; if (!calls.has(key)) calls.set(key, { writes: 0, issues: [] }); return calls.get(key); };

  /** An accepted answer (code 0) of a read. cached: the same answer again; it is looked at only when this process has not seen it. */
  function observe(profile, apiPath, envelope, { cached = false } = {}) {
    try {
      const kind = kindOf(apiPath); if (!kind) return;
      const key = profile + '|' + apiPath, before = seen.get(key);
      const result = cached && before ? before : { ...inspectShape(kind, envelope?.data), kind, profile, at: now() };
      if (result !== before) {
        seen.delete(key); seen.set(key, { kind, profile, at: result.at, issues: result.issues, template: result.template });
        if (kind === 'template') lastTemplate.set(profile, key);
        while (seen.size > MAX_PATHS) seen.delete(seen.keys().next().value);
        load(); let changed = false; const at = new Date(now()).toISOString();
        for (const [scope, list] of Object.entries(result.fields)) {
          if (!list.length) continue;
          const known = store.fields[scope], fresh = known ? list.filter(name => !known.includes(name)) : list;
          if (!fresh.length) continue;
          changed = true;
          if (known) for (const name of fresh.slice(0, 10)) trace({ kind: scope, field: name, type: 'new-field', found: null, at });
          store.fields[scope] = [...(known ?? []), ...fresh].slice(-MAX_FIELDS);
        }
        for (const row of result.issues) { changed = true; trace({ kind, field: row.field, type: 'changed', found: row.found, at }); }
        if (changed) save();
      }
      if (result.issues.length) callOf()?.issues.push(...result.issues.map(row => ({ kind, ...row })));
    } catch { /* the check never breaks a read */ }
  }
  /** Changes that matter for this write. An unknown preset of one plan matters only for a write to that plan; a lost structure in the newest reading for all. */
  function problems(profile, apiPath, body) {
    const text = String(apiPath), target = value => value !== null && value !== undefined && (String(body?.id ?? '') === String(value) || String(body?.templateCode ?? '') === String(value) || new RegExp('[?&](?:ids|code)=' + String(value).replace(/[^A-Za-z0-9._-]/g, '') + '(?:&|$)').test(text));
    const out = [];
    for (const [key, row] of seen) {
      if (row.profile !== profile || !row.issues.length || now() - row.at > ttlOf(row.kind)) continue;
      const own = row.kind !== 'template' || target(row.template?.id) || target(row.template?.code), newest = lastTemplate.get(profile) === key;
      for (const item of row.issues) if ((own || (newest && !item.onePlan && !/templatePresetId$/.test(item.field))) && !out.some(old => old.kind === row.kind && old.field === item.field)) out.push({ kind: row.kind, ...item });
    }
    return out;
  }
  /** Before every write request; only the first one of an operation can be stopped, so nothing is ever left half done. */
  function beforeWrite(profile, apiPath, body) {
    if (!WRITES.test(String(apiPath))) return;
    const call = callOf();
    if (!call || call.writes === 0) {
      const found = problems(profile, apiPath, body);
      if (found.length) guardBlock(API_CHANGED, 'Speediance zmienił format danych, od których zależy ten zapis, więc zatrzymano go przed pierwszą zmianą. Nic nie zapisano na koncie. Co się zmieniło: ' + found.slice(0, 6).map(describeIssue).join('; ') + (found.length > 6 ? ' (i ' + (found.length - 6) + ' więcej)' : '') + '. Poczekaj na aktualizację GM Coach; plan zrób na razie w aplikacji Speediance.', { apiChanges: found.slice(0, 20) });
    }
    if (call) call.writes++;
  }
  /** A sentence for another error of the same tool call, when a changed answer was read in it. */
  function hint(code) {
    const call = callOf(); if (code === API_CHANGED || !call?.issues.length) return '';
    return '\n[GM Coach] Możliwa przyczyna: zmieniła się odpowiedź Speediance (' + [...new Set(call.issues.map(describeIssue))].slice(0, 3).join('; ') + ').';
  }
  function summary() {
    const { traces } = load();
    return { status: traces.some(row => row.type === 'changed') ? 'changes-seen' : traces.length ? 'new-fields-only' : 'no-changes-seen', traces: traces.slice(-20), note: 'Tylko nazwy pól i typy, bez danych użytkownika. new-field nie blokuje niczego; changed zatrzymuje zapis, który od tego zależy.' };
  }
  return { observe, problems, beforeWrite, hint, summary };
}
