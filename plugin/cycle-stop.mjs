// 745: the user withdraws a running, paused or interrupted write of a cycle. The word "stop" is a file next to the write journal, so it
// also reaches another program that writes with the same data directory. It holds no plan and no answers, only names of local files and
// dates. A withdrawn consent never comes back: finishing the plan later needs a new preview and a new consent (the journal is adopted).
import { lstat, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { CONSENT_TTL_MS, removeConsent } from './cycle-consent-store.mjs';
import { readCycleContinuationJournal } from './training-cycle-executor.mjs';

const ID = /^[a-f0-9]{48}$/, JOURNAL = /^cycle-[a-f0-9]{64}\.json$/, SWAP = /^reservation-swap-[a-f0-9]{64}\.json$/;
const STOP_TTL_MS = 48 * 60 * 60_000, ALL = '0'.repeat(48), ALL_TTL_MS = 10 * 60_000, ANSWERS_TTL_MS = 24 * 60 * 60_000, ANSWERS = 'continuation-answers.json';
const json = async file => { try { const stat = await lstat(file); return stat.isFile() && !stat.isSymbolicLink() ? JSON.parse(await readFile(file, 'utf8')) : null; } catch { return null; } };
const idOf = args => { const id = args?.cyclePreviewId ?? args?.draftId; return ID.test(id ?? '') ? id : null; };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code !== 'ESRCH'; } };

/** dirOf(profile) → directory of the profile. */
export function createCycleStops({ dirOf, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const memory = new Map(), fileOf = (profile, id) => path.join(dirOf(profile), 'cycle-stop-' + id + '.json');
  const runOf = (profile, id) => path.join(dirOf(profile), 'cycle-run-' + id + '.json'), datesOf = rows => Object.fromEntries((rows ?? []).filter(row => typeof row?.occurrenceId === 'string' && typeof row.date === 'string').map(row => [row.occurrenceId, row.date]));
  const put = async (file, value) => { const temp = file + '.' + randomBytes(4).toString('hex') + '.tmp'; try { await writeFile(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600, flag: 'wx' }); await rename(temp, file); return true; } catch { try { await unlink(temp); } catch { /* gone */ } return false; } };
  /** Which journal a write uses, for a plan without a kept consent (a draft of a big cycle). done = the write is finished. */
  async function note(args, profile, { journal, swapFile = null, occurrences = [], done = false }) { const id = idOf(args); if (!id) return; if (done) { try { await unlink(runOf(profile, id)); } catch { /* there was none */ } return; } await put(runOf(profile, id), { version: 1, id, journal, swapFile, dates: datesOf(occurrences) }); }
  /** Everything of this profile stops, in every process on the same data; the account is being removed. It holds for minutes only, so it never blocks a later write for good. */
  async function stopAll(profile) { const value = { version: 1, id: ALL, at: now(), journal: null, all: true }; memory.set(profile + '|' + ALL, value); await put(fileOf(profile, ALL), value); }
  async function releaseAll(profile, { forget = false } = {}) { for (const key of [...memory.keys()]) if (key === profile + '|' + ALL || (forget && key.startsWith(profile + '|'))) memory.delete(key); try { await unlink(fileOf(profile, ALL)); } catch { /* deleted with the profile */ } }
  async function allStopped(profile) { const value = await json(fileOf(profile, ALL)) ?? memory.get(profile + '|' + ALL); return value && now() - value.at >= 0 && now() - value.at < ALL_TTL_MS ? value : null; }
  /** The journal somebody writes now: { journal, own }. */
  async function writer(profile, journal = null) {
    for (const name of await readdir(dirOf(profile)).catch(() => [])) {
      if (!/^cycle-[a-f0-9]{64}\.json\.lock$/.test(name) || (journal && name !== journal + '.lock')) continue;
      const owner = await json(path.join(dirOf(profile), name)); if (Number.isSafeInteger(owner?.pid) && owner.pid > 0 && alive(owner.pid)) return { journal: name.slice(0, -5), own: owner.pid === process.pid };
    }
    return null;
  }
  async function withdrawn(args, profile) { const id = idOf(args); if (!id) return null; return await json(fileOf(profile, id)) ?? memory.get(profile + '|' + id) ?? null; }
  /** known: this program has a write of this plan (running, paused or just interrupted). null = no trace of a write here. */
  async function withdraw(args, profile, { known = false } = {}) {
    const id = idOf(args); if (!id) return null;
    const run = await json(runOf(profile, id));
    const old = await withdrawn(args, profile); if (old) { await removeConsent(dirOf(profile), id); return old; }
    const consent = (await json(path.join(dirOf(profile), 'cycle-consent-' + id + '.json')))?.body ?? null, draft = args.cyclePreviewId === undefined; if (!consent && !run && !known && !draft) return null;
    const journal = [consent?.journal, run?.journal].find(name => JOURNAL.test(name ?? '')) ?? (draft ? (await writer(profile))?.journal ?? null : null);
    const info = { version: 1, id, at: now(), journal, swapFile: [consent?.swapFile, run?.swapFile].find(name => SWAP.test(name ?? '')) ?? null, dates: { ...run?.dates, ...datesOf(consent?.input?.occurrences) } };
    memory.set(profile + '|' + id, info); // this process stops even when the disk refuses the file
    if (!await put(fileOf(profile, id), info)) info.onlyHere = true;
    await removeConsent(dirOf(profile), id); return info;
  }
  /** Waits until nobody writes this journal any more; false = the last request is still on its way. */
  async function settled(info, profile, ms) { for (const until = Date.now() + ms; ;) { if (!info?.journal || !await writer(profile, info.journal)) return true; if (Date.now() >= until) return false; await wait(200); } }
  /** What is really saved, from the journal; old dates of a replaced plan from its own record. */
  async function written(info, profile) {
    const dir = dirOf(profile); let record = null; if (info?.journal) try { record = await readCycleContinuationJournal(path.join(dir, info.journal)); } catch { record = null; }
    const sessions = Object.entries(record?.sessions ?? {}), occurrences = Object.entries(record?.occurrences ?? {}), saved = occurrences.filter(([, row]) => row.state === 'verified').map(([id]) => info.dates?.[id] ?? id), covered = new Set(saved);
    const swap = info?.swapFile ? (await json(path.join(dir, info.swapFile)))?.reservations : null, old = state => (Array.isArray(swap) ? swap : []).filter(row => state.includes(row.state)).map(({ date, code, name }) => ({ date, code, name }));
    return { journal: record ? info.journal : null, templates: { saved: sessions.filter(([, row]) => row.templateCode ?? row.returnedCode).length, total: sessions.length, codes: [...new Set(sessions.map(([, row]) => row.templateCode ?? row.returnedCode).filter(Boolean))] }, reservations: { saved: saved.length, total: occurrences.length, dates: saved.sort() },
      unconfirmed: { templates: sessions.filter(([, row]) => row.state === 'pending' && !row.returnedCode).map(([id]) => id), dates: occurrences.filter(([, row]) => row.state === 'pending').map(([id]) => info.dates?.[id] ?? id) },
      ...(swap ? { oldDates: { released: old(['released']), withoutTraining: old(['released']).filter(row => !covered.has(row.date)), uncertain: old(['removing']), stillBooked: old(['booked', 'approved']) } } : {}) };
  }
  return Object.freeze({ note, stopAll, releaseAll, allStopped, withdraw, withdrawn, settled, written, writer });
}

/** Deletes what no longer means anything; all = the profile is being deleted. */
export async function cleanCycleLeftovers(dir, { all = false, now = Date.now() } = {}) {
  const removed = [];
  for (const name of await readdir(dir).catch(() => [])) {
    const kind = /^cycle-(consent|stop|run)-[a-f0-9]{48}\.json(\.[a-f0-9]{8}\.tmp)?$/.exec(name); if (!kind && name !== ANSWERS) continue;
    const file = path.join(dir, name);
    try {
      const stat = await lstat(file); let old = all && !['stop', 'run'].includes(kind?.[1]);
      if (!old && stat.isFile()) {
        const age = now - stat.mtimeMs, value = ['stop', 'run'].includes(kind?.[1]) || kind?.[2] ? null : await json(file);
        old = kind?.[2] ? age > 60 * 60_000 : ['stop', 'run'].includes(kind?.[1]) ? age > STOP_TTL_MS : kind ? !(value?.body?.expiresAt > now) || age > CONSENT_TTL_MS + 60 * 60_000 : !Array.isArray(value) || !value.some(row => now - row?.at < ANSWERS_TTL_MS);
      }
      if (old) { await unlink(file); removed.push(name); }
    } catch { /* the next start tries again */ }
  }
  return removed;
}
/** At the start of the server: every profile of this computer. */
export async function cleanAllCycleLeftovers(accountsDir, options) { for (const row of await readdir(accountsDir, { withFileTypes: true }).catch(() => [])) if (row.isDirectory() && !row.isSymbolicLink()) await cleanCycleLeftovers(path.join(accountsDir, row.name), options); }
