import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, lstat, mkdir, mkdtemp, unlink, rm } from 'node:fs/promises';
import { getVerifiedSavedCustomTemplates } from '../plugin/saved-template-list.mjs';
import { userOverrideContext, overrideAuthorizes, recordOverride, parseUserOverride, USER_OVERRIDE_TOOLS } from '../plugin/user-override.mjs';

const source = await readFile(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
const helperStart = source.indexOf('async function pendingProgramWriteFiles(');
const helperEnd = source.indexOf('\nasync function optionalLstat(', helperStart);
const caseStart = source.indexOf("    case 'gm_coach_reconcile_pending_program_write': {");
const caseEnd = source.indexOf("    case 'speediance_schedule_saved_program': {", caseStart);
const cycleStart = source.indexOf('          const pendingSingleWrites = await pendingProgramWriteFiles(paths);');
const cycleEnd = source.indexOf('          const dossierDigest = cycleHash(', cycleStart);
assert.ok(helperStart > 0 && helperEnd > helperStart && caseStart > 0 && caseEnd > caseStart && cycleStart > 0 && cycleEnd > cycleStart);
const helperSource = source.slice(helperStart, helperEnd);
const caseSource = source.slice(caseStart, caseEnd);
const cycleSource = source.slice(cycleStart, cycleEnd);

const PROFILE = 'synthetic';
const ACCOUNT = 'f'.repeat(64);
const TAG = ` [GM-${'b'.repeat(24)}]`;
const NAME = `Push A${TAG}`;
const scoped = (dir, name) => path.join(dir, `pending-program-write-${createHash('sha256').update(name).digest('hex')}.json`);
const row = (code, name) => ({ code, name });

async function setup(markers) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gm-pw-'));
  for (const marker of markers) await writeFile(scoped(dir, marker.programName), JSON.stringify({ pendingOwner: '1'.repeat(32), profile: PROFILE, accountFingerprint: ACCOUNT, scheduleDate: '2026-12-24', startedAt: '2026-11-08T17:06:26.995Z', digest: 'c'.repeat(64), ...marker }));
  return dir;
}

function context(dir, { listApi, byCode = {} }) {
  const paths = { dir, pendingWrite: path.join(dir, 'pending-program-write.json') };
  const calls = [];
  const ctx = {
    path, readFile, writeFile, readdir, mkdir, unlink, JSON, Date, String, Number, Boolean, Object,
    optionalLstat: file => lstat(file).catch(() => null), profilePaths: () => paths, assertSafeProfileStorage: async () => {},
    scopedProgramPendingPath: (p, name) => scoped(p.dir, name), savedIdentityAccountFingerprint: () => ACCOUNT,
    resolveProfile: async () => PROFILE, withProfileMutationLock: async (_profile, fn) => fn(),
    readProfileConfig: async () => ({ config: { deviceType: 1 } }),
    speedianceApiRequest: async (profile, url, options) => { calls.push({ url, method: options?.method ?? 'GET' }); assert.notEqual(options?.method, 'POST', 'brak zapisu na koncie'); return listApi(url); },
    getVerifiedSavedCustomTemplates, getTemplateCode: template => template.code ?? template.templateCode,
    getSavedTemplateByCode: async (_p, _d, code, options) => { calls.push({ url: 'byCode:' + code, method: 'GET' }); assert.equal(options.exactCodeLookup, true); if (!byCode[code]) throw new Error('404 brak szablonu'); return byCode[code]; },
    overrideAuthorizes, recordOverride, userOverrideContext, ACCOUNTS_DIR: path.dirname(dir)
  };
  vm.createContext(ctx);
  vm.runInContext(helperSource, ctx);
  const run = vm.runInContext(`(async function(args){switch('gm_coach_reconcile_pending_program_write'){${caseSource}}})`, ctx);
  return { ctx, run, calls };
}

function withOverride(words, fn) {
  const override = parseUserOverride({ authorized: true, reason: words, codes: ['pending_write_unknown'], confirmPendingWriteDidNotHappen: words });
  const state = { override, overridden: [], tool: 'gm_coach_reconcile_pending_program_write' };
  return userOverrideContext.run(state, async () => ({ result: await fn(), overridden: state.overridden }));
}

const fullList = rows => url => /pageSize=-1/.test(url) ? { code: 0, data: rows, total: rows.length } : { code: 0, data: [] };
const capped = (unbounded, pages) => url => {
  if (/pageSize=-1/.test(url)) return { code: 0, data: unbounded, total: 0 };
  const pageNo = Number(/pageNo=(\d+)/.exec(url)[1]);
  return { code: 0, data: pages[pageNo - 1] ?? [], total: 0 };
};
const many = (n, offset = 0) => Array.from({ length: n }, (_, i) => row(`T${i + offset}`, `Szablon ${i + offset}`));

test('diagnostyka i blokada ujawniają tożsamość znacznika bez odcisku konta', async () => {
  const dir = await setup([{ programName: NAME }]);
  try {
    const { ctx } = context(dir, { listApi: fullList([]) });
    const rows = await ctx.describePendingProgramWrites({ dir }, { email: 'x', region: 'eu' });
    assert.equal(rows.length, 1);
    const visible = ctx.publicPendingProgramWrite(rows[0]);
    assert.equal(visible.programName, NAME); assert.equal(visible.scheduleDate, '2026-12-24'); assert.equal(visible.markerId.length, 16);
    assert.equal(visible.accountMatches, true); assert.equal(visible.uniqueGmTag, true);
    assert.ok(!JSON.stringify(visible).includes(ACCOUNT), 'odcisk konta nie wycieka'); assert.equal(visible.file, undefined);
    assert.match(ctx.formatPendingProgramWrite(rows[0]), /„Push A \[GM-b+\]” \(markerId [a-f0-9]{16}, data treningu 2026-12-24, zapis rozpoczęty 2026-11-08 17:06 UTC\)/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('rozstrzygnięcie po nazwie z listy i dokładnym odczycie po kodzie (bez program_code od użytkownika)', async () => {
  const dir = await setup([{ programName: NAME }]);
  try {
    const { ctx, run, calls } = context(dir, { listApi: fullList([row('X1', 'Inny'), row('CODE1', NAME)]), byCode: { CODE1: row('CODE1', NAME) } });
    const markerId = (await ctx.describePendingProgramWrites({ dir }, null))[0].markerId;
    const result = await run({ confirm: true, marker_id: markerId });
    assert.equal(result.pendingWriteReconciled, true); assert.equal(result.templateExists, true); assert.equal(result.programCode, 'CODE1');
    assert.equal(result.accountWrites, 0); assert.equal(calls.filter(c => c.method !== 'GET').length, 0);
    assert.ok(!(await readdir(dir)).some(name => name.startsWith('pending-program-write-')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('paginacja >50: nazwa na drugiej stronie zostaje znaleziona; pełna lista bez nazwy = zapis się nie odbył', async () => {
  const first = many(50), second = many(10, 50);
  const dirFound = await setup([{ programName: NAME }]);
  const dirAbsent = await setup([{ programName: NAME }]);
  try {
    const found = context(dirFound, { listApi: capped(first, [first, [...second, row('CODE2', NAME)]]), byCode: { CODE2: row('CODE2', NAME) } });
    const r1 = await found.run({ confirm: true, program_name: NAME });
    assert.equal(r1.templateExists, true); assert.equal(r1.programCode, 'CODE2');
    assert.ok(found.calls.some(c => /pageNo=2&pageSize=50/.test(c.url)), 'czyta kolejne strony');
    const absent = context(dirAbsent, { listApi: capped(first, [first, second]) });
    const r2 = await absent.run({ confirm: true, program_name: NAME });
    assert.equal(r2.pendingWriteReconciled, true); assert.equal(r2.templateExists, false); assert.equal(r2.resolution, 'absent-on-complete-list');
    const resolvedDir = (await readdir(dirAbsent)).find(name => /^resolved-pending-writes-\d{8}$/.test(name));
    assert.ok(resolvedDir, 'znacznik przeniesiony, nie skasowany');
  } finally { await rm(dirFound, { recursive: true, force: true }); await rm(dirAbsent, { recursive: true, force: true }); }
});

test('niepewne (limit 50) → decyzja z opcjami, bez błędu i bez usuwania znacznika', async () => {
  const first = many(50);
  const dir = await setup([{ programName: NAME }]);
  try {
    const { run } = context(dir, { listApi: capped(first, [first, []]) });
    const result = await run({ confirm: true, program_name: NAME });
    assert.equal(result.decisionRequired, true); assert.equal(result.pendingWriteReconciled, false); assert.equal(result.templateExists, 'unknown');
    assert.equal(result.checked.listStatus, 'partial'); assert.equal(result.checked.visibleTemplates, 50);
    assert.equal(result.options.map(o => o.id).join(','), 'exists_in_app,not_in_app,keep_marker');
    assert.match(result.userMessage, /Push A/); assert.match(result.userMessage, /nie blokuje nowego cyklu/);
    assert.ok((await readdir(dir)).some(name => name.startsWith('pending-program-write-')), 'znacznik zostaje');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('jawne polecenie użytkownika (userOverride pending_write_unknown) porzuca tylko ten znacznik i zapisuje jego słowa', async () => {
  const OTHER = `Pull B [GM-${'d'.repeat(24)}]`;
  const first = many(50);
  const dir = await setup([{ programName: NAME }, { programName: OTHER }]);
  try {
    const { ctx, run } = context(dir, { listApi: capped(first, [first, []]) });
    assert.ok(USER_OVERRIDE_TOOLS.has('gm_coach_reconcile_pending_program_write'));
    const target = (await ctx.describePendingProgramWrites({ dir }, null)).find(r => r.programName === NAME);
    const words = 'Odblokuj, porzuć ten zapis Push A, nie ma go w aplikacji';
    await assert.rejects(run({ confirm: true, marker_id: 'abcdefabcdefabcd' }), /Brak lokalnego znacznika(?=.*Push A)(?=.*Pull B)/s);
    const { result, overridden } = await withOverride(words, () => run({ confirm: true, marker_id: target.markerId }));
    assert.equal(result.resolution, 'abandoned-by-user'); assert.equal(result.userConfirmation, words); assert.match(result.duplicateRisk, /duplikat/);
    assert.equal(overridden[0].code, 'pending_write_unknown');
    const left = await readdir(dir);
    assert.ok(left.includes(path.basename(scoped(dir, OTHER))), 'inny znacznik nietknięty');
    assert.ok(!left.includes(path.basename(scoped(dir, NAME))));
    const resolvedDir = left.find(name => /^resolved-pending-writes-\d{8}$/.test(name));
    const moved = JSON.parse(await readFile(path.join(dir, resolvedDir, (await readdir(path.join(dir, resolvedDir)))[0]), 'utf8'));
    assert.equal(moved.resolution, 'abandoned-by-user'); assert.equal(moved.userConfirmation, words);
    const noOverride = await run({ confirm: true, program_name: OTHER });
    assert.equal(noOverride.decisionRequired, true, 'bez polecenia nic nie jest porzucane domyślnie');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

async function cycleGate(dir, sessionNames) {
  const { ctx } = context(dir, { listApi: fullList([]) });
  ctx.config = { email: 'x', region: 'eu' };
  ctx.current = { sessions: sessionNames.map((name, i) => ({ sessionId: 's' + i, payload: { name } })) };
  ctx.paths = { dir };
  ctx.guardBlock = (code, message, details) => { throw Object.assign(new Error(message), { guardCode: code, guardDetails: details }); };
  return vm.runInContext(`(async () => {${cycleSource} return 'passed'; })()`, ctx);
}

test('cykl: niekolidujący znacznik nie blokuje; ta sama nazwa szablonu blokuje z tożsamością', async () => {
  const dir = await setup([{ programName: NAME }]);
  try {
    assert.equal(await cycleGate(dir, ['Cykl T1 Push', 'Cykl T1 Pull']), 'passed');
    await assert.rejects(cycleGate(dir, ['Cykl T1 Push', NAME]), error => error.guardCode === 'pending_write_unknown' && /Push A \[GM-b+\]/.test(error.message) && /marker_id/.test(error.message) && error.guardDetails.pendingProgramWrites.length === 1);
    await writeFile(path.join(dir, 'pending-program-write.json'), '{nieczytelny');
    await assert.rejects(cycleGate(dir, ['Cykl T1 Push']), /nieczytelny znacznik legacy/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
