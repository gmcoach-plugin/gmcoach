// 744: the real MCP server in a temporary copy, a temporary data directory and a synthetic, stateful Speediance API (state.json).
// No account, no network. Every exercise, plan and person here is invented.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CURATED_SOURCES } from '../../plugin/science-curated.mjs';

const ROOT = fileURLToPath(new URL('../../plugin/', import.meta.url));
export const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const exercise = (n, title, muscle, accessories = '101', height = 5) => ({ id: 900 + n, title, deviceTypes: '1', isLeftRight: 0, isBarbell: /Barbell/.test(title) ? 1 : 0, countType: 2, accessories, trainingPartId: 1, mainMuscleGroupName: muscle, isUseDevice: 1, outPositionShow: height, actionLibraryList: [{ id: 1900 + n, name: title }] });
export const LIBRARY = [
  exercise(1, 'Barbell Bench Press', 'Pecs', '101,109', 1), exercise(2, 'Dual-Handle Bench Press', 'Pecs', '102,109', 1), exercise(3, 'Barbell Floor Press', 'Pecs', '101', 1),
  exercise(4, 'Seated Cable Row', 'Lats'), exercise(5, 'Bent-over Barbell Row', 'Lats'), exercise(6, 'Dual-Handle Seated Row', 'Lats', '102'), exercise(7, 'Barbell Shoulder Press', 'Front Delts')
];
export const action = (n, extra = {}) => ({ id: n, sort: n, groupId: 900 + n, actionLibraryId: 1900 + n, title: LIBRARY[n - 1].title, templatePresetId: 1, setsAndReps: '10,10,10', sportMode: '1,1,1', completionMethod: '1,1,1', countType: 2, weights: '50,50,50', counterweight2: '12,12,12', percent1rmStr: '70,70,70', breakTime: '90,90,90', breakTime2: '90,90,90', level: '0,0,0', leftRight: '0,0,0', selectCompletionMethod: '1,1,1', capacity: 1500, ...extra });
export const template = (id, name, actions) => ({ id, code: 'plan-' + id, name, deviceType: 1, totalCapacity: 1500 * actions.length, bgColor: 0, actionLibraryList: actions });

// synthetic PubMed: every PMID of the server's own list with an invented abstract that contains its fragments
const ABSTRACTS = {}; for (const row of Object.values(CURATED_SOURCES)) ABSTRACTS[row.pmid] = (ABSTRACTS[row.pmid] ?? 'Trained adults took part in this synthetic study.') + ' ' + row.excerpt + '.';
const PRELOAD = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const A = ${JSON.stringify(ABSTRACTS)}, OWN = ${JSON.stringify(LIBRARY)}, file = process.env.F744_STATE;
const load = () => JSON.parse(readFileSync(file, 'utf8')), save = state => writeFileSync(file, JSON.stringify(state));
const reply = value => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input?.url ?? input)), route = url.pathname.replace(/^\\/api/, ''), method = (options.method ?? 'GET').toUpperCase(), state = load(), L = state.library ?? OWN;
  let body = null; try { body = options.body ? JSON.parse(String(options.body)) : null; } catch { /* a form */ }
  appendFileSync(process.env.F744_LOG, method + ' ' + route + url.search + (body ? ' ' + JSON.stringify(body) : '') + '\\n');
  if (/ncbi/i.test(url.hostname) && state.pubmedStatus) return new Response('synthetic outage', { status: state.pubmedStatus });
  if (/ncbi/i.test(url.hostname) && state.science) {
    const ids = (url.searchParams.get('id') ?? new URLSearchParams(String(options.body ?? '')).get('id') ?? '').split(',').filter(id => A[id]);
    if (/efetch/.test(url.pathname)) return new Response('<PubmedArticleSet>' + ids.map(id => '<PubmedArticle><MedlineCitation><PMID>' + id + '</PMID><Article><Journal><Title>Synthetic Journal</Title><JournalIssue><PubDate><Year>2022</Year></PubDate></JournalIssue></Journal><ArticleTitle>Synthetic resistance training study ' + id + '</ArticleTitle><Abstract><AbstractText>' + A[id].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</AbstractText></Abstract><PublicationTypeList><PublicationType>Journal Article</PublicationType></PublicationTypeList></Article></MedlineCitation></PubmedArticle>').join('') + '</PubmedArticleSet>', { status: 200, headers: { 'content-type': 'text/xml' } });
    return reply({ esearchresult: { count: '0', retmax: '0', retstart: '0', idlist: [] } });
  }
  if (!/speediance/i.test(url.hostname)) throw new Error('no network');
  if (state.fail?.some(part => (method + ' ' + route).includes(part))) return reply({ code: 500, message: 'synthetic failure' });
  if (route === '/app/actionLibraryTab/list') return reply({ code: 0, data: state.tabs ?? [{ id: 1, name: 'Training' }] });
  if (route === '/app/actionLibraryGroup/trainingPartGroup') return reply({ code: 0, data: [{ id: 1, name: 'All', actionLibraryGroupList: state.tabs ? L.filter(row => row.tab === Number(url.searchParams.get('tabId'))) : L }] });
  if (route === '/app/actionLibraryGroup/list') return reply({ code: 0, data: L.filter(row => url.searchParams.getAll('ids').join(',').split(',').includes(String(row.id))) });
  const one = /^\\/app\\/actionLibraryGroup\\/(\\d+)$/.exec(route); if (one) return reply({ code: 0, data: L.find(row => row.id === Number(one[1])) ?? null });
  if (route === '/app/accessories/list') return reply({ code: 0, data: state.accessories ?? [{ id: 101, name: 'Barbell' }, { id: 102, name: 'Handles' }, { id: 109, name: 'Bench' }] });
  if (route === '/app/userinfo/info') return reply({ code: 0, data: { unit: 0 } });
  if (route === '/app/v4/customTrainingTemplate/appPage') return reply({ code: 0, data: { list: state.templates.map(({ actionLibraryList, ...row }) => state.gated?.includes(row.code) ? row : { ...row, actionLibraryList }), total: state.templates.length, hasNext: false } });
  if (route === '/app/v3/customTrainingTemplate/detailByCode') { const code = url.searchParams.get('code'); if (state.gated?.includes(code)) return reply({ code: 98, message: 'Please upgrade the APP version in System Setting' }); const hit = state.templates.find(row => row.code === code); return reply(hit ? { code: 0, data: hit } : { code: 100041, message: 'Template has been deleted' }); }
  if (route === '/app/v5/trainingCalendar/monthNew') {
    const month = url.searchParams.get('date'), [y, m] = month.split('-').map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return reply({ code: 0, data: Array.from({ length: days }, (_, i) => { const date = month + '-' + String(i + 1).padStart(2, '0'); return { date, trainingPlanList: state.calendar.filter(row => row.date === date).map(({ date: _d, ...row }) => row) }; }) });
  }
  if (method === 'DELETE' && route === '/app/customTrainingTemplate') { const id = Number(url.searchParams.get('ids')), hit = state.templates.find(row => row.id === id); state.templates = state.templates.filter(row => row.id !== id); state.calendar = state.calendar.filter(row => row.isFinish === 1 || row.code !== hit?.code); save(state); return reply({ code: 0, message: 'OK' }); }
  if (method === 'POST' && route === '/app/templateReservation') { const date = body.thatDay, code = body.templateCode, add = body.status === 1; if (add) state.calendar.push({ date, type: 3, isFinish: 0, code, title: state.templates.find(row => row.code === code)?.name }); else state.calendar = state.calendar.filter(row => !(row.date === date && row.code === code && row.isFinish === 0)); save(state); return reply({ code: 0, message: 'OK' }); }
  if (method === 'POST' && route === '/app/v2/customTrainingTemplate') {
    const old = body.id ? state.templates.find(row => row.id === body.id) : null, id = old?.id ?? 7000 + state.templates.length, code = old?.code ?? 'new-' + id;
    const saved = { ...(old ?? {}), ...body, id, code, actionLibraryList: body.actionLibraryList.map((row, index) => ({ ...row, id: index + 1, sort: index, title: L.find(item => item.id === row.groupId)?.title })) };
    if (state.staticLb) for (const row of saved.actionLibraryList) if (row.templatePresetId === -1) row.weights = String(row.weights).split(',').map(value => Math.round(Number(value) / 2.2 * 10) / 10).join(','); // the write takes lb, the read shows kg
    if (state.returnCodes) for (const row of saved.actionLibraryList) { const code = state.returnCodes[row.groupId]; if (code !== undefined && String(row.completionMethod).split(',').every(cell => cell === '2')) { row.completionMethod = String(row.setsAndReps).split(',').map(() => code).join(','); row.countType = state.returnCount ?? 2; } }
    state.templates = old ? state.templates.map(row => row.id === id ? saved : row) : [...state.templates, saved]; save(state); return reply({ code: 0, message: 'OK', data: { id, code } });
  }
  if (route === '/mobile/v2/report/userTrainingDataRecord') return reply({ code: 0, data: state.calendar.filter(row => row.isFinish === 1 && row.trainingId && row.date >= url.searchParams.get('startDate') && row.date <= url.searchParams.get('endDate')).map(row => ({ trainingId: row.trainingId, type: 5, title: row.title, startTimestamp: new Date(row.date + 'T12:00:00').getTime() })) });
  const detail = /^\\/app\\/trainingInfo\\/(cttTrainingInfoDetail|cttTrainingInfo)\\/(\\d+)$/.exec(route);
  if (detail) return reply({ code: 0, data: detail[1] === 'cttTrainingInfo' ? { id: Number(detail[2]), unit: 0 } : state.sessions?.[detail[2]] ?? [] });
  return reply({ code: 404, message: 'not in fixture ' + route, data: null });
};`;

export async function withServer(initial, run, { accounts = ['athlete'], replyMs = 60_000, preload = '' } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gm-744-')), app = path.join(dir, 'app'), state = path.join(dir, 'state.json'), log = path.join(dir, 'requests.log');
  const accountDir = name => path.join(dir, 'data', 'accounts', name);
  let child;
  try {
    const keyring = path.join(app, 'node_modules', '@napi-rs', 'keyring');
    await mkdir(keyring, { recursive: true });
    for (const entry of await readdir(ROOT, { withFileTypes: true })) if (entry.isFile() && /\.(?:mjs|json|md)$/.test(entry.name)) await copyFile(path.join(ROOT, entry.name), path.join(app, entry.name));
    await writeFile(path.join(keyring, 'package.json'), JSON.stringify({ name: '@napi-rs/keyring', type: 'module', exports: './index.js' }));
    await writeFile(path.join(keyring, 'index.js'), `import{readFileSync as r,writeFileSync as w}from'node:fs';const f=process.env.F744_STATE+'.keys';let v={};try{v=JSON.parse(r(f,'utf8'))}catch{}const s=()=>w(f,JSON.stringify(v));export class AsyncEntry{constructor(_s,a){this.a=a}async getPassword(){return v[this.a]??null}async setPassword(x){v[this.a]=x;s()}async deletePassword(){delete v[this.a];s();return true}}`);
    for (const name of accounts) { await mkdir(accountDir(name), { recursive: true }); await writeFile(path.join(accountDir(name), 'speediance-config.json'), JSON.stringify({ email: name + '@example.test', region: 'EU', deviceType: 1, password: 'fixture-password' })); await writeFile(path.join(accountDir(name), 'token.json'), JSON.stringify({ token: 'fixture-token', user_id: 'fixture-user' })); }
    await writeFile(path.join(dir, 'preload.mjs'), PRELOAD + preload); await writeFile(log, ''); await writeFile(state, JSON.stringify({ templates: [], calendar: [], ...initial }));
    let stderr = '', id = 0; const waiting = new Map(), stop = error => { for (const { reject } of waiting.values()) reject(error); waiting.clear(); };
    const start = async () => {
    child = spawn(process.execPath, [path.join(app, 'mcp_server.mjs')], { cwd: app, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PLUGIN_DATA: path.join(dir, 'data'), F744_LOG: log, F744_STATE: state, NODE_OPTIONS: '--import=' + pathToFileURL(path.join(dir, 'preload.mjs')).href } });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
    // replies are matched by id: calls may run at the same time (a batch), and a stopped or silent server fails the call instead of hanging it
    createInterface({ input: child.stdout }).on('line', line => { const message = JSON.parse(line); waiting.get(message.id)?.resolve(message); waiting.delete(message.id); });
    child.once('close', () => stop(new Error('server stopped: ' + stderr)));
    };
    const rpc = async (method, params) => { const mine = ++id; let timer; try { return await new Promise((resolve, reject) => { waiting.set(mine, { resolve, reject }); timer = setTimeout(() => reject(new Error('no reply to ' + (params?.name ?? method))), replyMs); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: mine, method, params }) + '\n'); }); } finally { clearTimeout(timer); waiting.delete(mine); } };
    const hello = () => rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'f744', version: '1' } });
    await start(); await hello();
    /** The process is killed, as when the host closes; the files stay. */
    const restart = async () => { const closed = new Promise(resolve => child.once('close', resolve)); child.kill('SIGKILL'); await closed; await start(); await hello(); };
    const call = async (name, args) => { const message = await rpc('tools/call', { name, arguments: { profile: accounts[0], ...args } }); const text = message.result?.content?.[0]?.text ?? JSON.stringify(message.error); let value; try { value = JSON.parse(text); } catch { value = text; } return { failed: Boolean(message.error || message.result?.isError), text, value }; };
    // the server may be writing the file at this moment: a half of it is read again
    const readState = async () => { for (let attempt = 0; ; attempt++) try { return JSON.parse(await readFile(state, 'utf8')); } catch (error) { if (attempt >= 50) throw error; await new Promise(resolve => setTimeout(resolve, 10)); } }, edit = async change => { const now = await readState(); change(now); await writeFile(state, JSON.stringify(now)); };
    await run({ restart, call, rpc, accountDir, readState, edit, requests: () => readFile(log, 'utf8') });
  } finally {
    if (child && child.exitCode === null) { const closed = new Promise(resolve => child.once('close', resolve)); child.kill(); await closed; }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** A complete invented interview, saved through the normal tool. */
export const saveInterview = (call, extra = {}) => call('gm_coach_save_training_profile', { consent_confirmed: true, profile_data: {
  ageYears: 40, sexOrRelevantContext: 'osoba fikcyjna', primaryGoal: 'Budowa masy mięśniowej', priorityAreasStatus: 'none', experienceLevel: 'intermediate', trainingHistorySummary: 'Trening od roku.', sessionsPerWeek: 3, sessionMinutes: 60, preferredWeekdaysStatus: 'flexible',
  machineModel: 'Gym Monster', equipmentConfirmation: 'Sztanga, uchwyty i ławka', equipmentOwnershipStatus: 'complete', ownedEquipmentNames: ['Barbell', 'Handles', 'Bench'], injuryLimitations: 'Brak urazów ani ograniczeń', trainingStyleStatus: 'coach-choice', trainingStyleRationale: 'Dobór do celu.', exercisePreferences: 'Brak szczególnych', exerciseRestrictions: 'Brak',
  bodyweightPreference: 'ask', absPreference: 'no', obliquesPreference: 'no', warmupPreference: 'no', stretchingPreference: 'no', preferredBlockWeeks: 6, blockLengthPreference: 'recommend', averageCaloriesKcal: 2400, energyBalance: 'maintenance', weightTrend: 'Stabilna', sleepHoursAverage: 7, ...extra } });
