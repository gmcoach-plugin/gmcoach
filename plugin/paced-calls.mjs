// 745: a tool call ends before the host gives up (about 45 s). Reading tools wait only for a short pause of Speediance; a longer one
// gives a clean result with the time. The write of a cycle, once the user agreed to it, goes on in the background: the next call shows
// the progress, and after a pause it resumes by itself from its journal (same plan, same consent, no request sent twice).
import { createHash } from 'node:crypto';
import { withRateBudget } from './speediance-throttle.mjs';

const CYCLE = 'speediance_execute_training_cycle', LONG = new Set([CYCLE, CYCLE + '_draft']);
/** These may use answers kept on this computer while Speediance asks for a break; they write nothing. */
const LOCAL = new Set(['gm_coach_build_cycle', 'gm_coach_review_training_cycle', 'gm_coach_review_training_cycle_draft', 'gm_coach_find_exercise_candidates', 'gm_coach_suggest_load', 'speediance_preview_training_cycle', 'speediance_prepare_training_cycle_draft', 'speediance_preview_program', 'speediance_read_exercise_catalog', 'speediance_search_exercises']);
const READS = /^(?:gm_coach_(?:get|find|check|suggest|build|compare|missed|week|review|audit)|speediance_(?:get|list|browse|read|search|preview|prepare))/;
/** These would wait for the lock of a running write. */
const LOCKED = /^(?:gm_coach_(?:review_training_cycle|swap|lighter|calibration|save|delete)|speediance_(?:preview|prepare|create|update|delete|remove|schedule|execute))/;
const minutes = ms => { const value = Math.max(1, Math.ceil(ms / 60_000)); return value === 1 ? 'ok. minutę' : 'ok. ' + value + ' min'; };
const FILE_BUSY = 'GM_COACH_CYCLE_JOURNAL_BUSY';
const STOPPED = 'GM_COACH_CYCLE_STOPPED', NO_STOPS = { withdraw: async () => null, withdrawn: async () => null, settled: async () => true, written: async () => null, writer: async () => null, note: async () => {}, stopAll: async () => {}, releaseAll: async () => {}, allStopped: async () => null };
const plain = value => value && typeof value === 'object' && !Array.isArray(value);

export function createPacedCalls({ profileOf = async () => null, progress = async () => null, keepConsent = () => {}, stops = NO_STOPS, resumeHint = async () => null, log = () => {}, now = Date.now, inlineMs = 38_000, deadlineMs = 32_000, maxResumes = 60, timer = (run, ms) => { const id = setTimeout(run, ms); id.unref?.(); return () => clearTimeout(id); } } = {}) {
  const jobs = new Map();
  const within = (promise, ms) => { let id; return Promise.race([promise.then(() => true, () => true), new Promise(resolve => { id = setTimeout(() => resolve(false), ms); })]).finally(() => clearTimeout(id)); };
  const countText = row => row ? 'Zapisano ' + row.sessions.verified + ' z ' + row.sessions.total + ' szablonów i ' + row.reservations.verified + ' z ' + row.reservations.total + ' terminów' : 'Zapis planu trwa';
  async function state(job) {
    const row = await progress(job.name, job.args, job.profile).catch(() => null), paused = job.state === 'paused', wait = paused ? Date.parse(job.retryAt) - now() : 0;
    return { complete: false, executionStatus: paused ? 'paused' : 'in-progress', profile: job.profile, ...(paused ? { retryAt: job.retryAt, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) } : {}), progress: row,
      message: countText(row) + (paused ? (job.fileBusy ? '; plik postępu na tym komputerze jest chwilowo zajęty przez inny program, ciąg dalszy za ' : '; Speediance prosi o przerwę, ciąg dalszy za ') + minutes(wait) + '. Serwer wznowi zapis sam.' : '; reszta zapisuje się w tle.'),
      nextStep: 'Powiedz to jednym zdaniem i nie dopytuj. ' + (paused ? 'Po retryAt' : 'Za chwilę') + ' wywołaj to samo narzędzie z tymi samymi argumentami: pokaże postęp albo wynik. Zgoda na ten plan nadal obowiązuje, nic nie zapisze się dwa razy. Nie twórz niczego ręcznie; rezygnacja użytkownika: confirm=false.' };
  }
  function launch(job) {
    job.state = 'running'; job.cancel = null; const budget = { maxWaitMs: 20_000, deadline: null, noteRun: data => stops.note(job.args, job.profile, data), stopRequested: async () => job.stopped === true || Boolean(await stops.withdrawn(job.args, job.profile) ?? await stops.allStopped(job.profile)) };
    job.promise = withRateBudget(budget, async () => job.invoke()).then(value => { job.state = 'done'; job.value = value; }, error => {
      if (error?.code === STOPPED) job.stopped = true;
      const fileBusy = error?.code === FILE_BUSY; if ((!budget.limited && !fileBusy) || job.stopped || job.resumes >= maxResumes || (fileBusy && (job.busyRounds = (job.busyRounds ?? 0) + 1) > 10)) { job.state = 'failed'; job.error = error; return; }
      // whatever the interrupted step reported, the cause is the pause; the journal knows what is saved
      const until = fileBusy ? now() + 30_000 : Math.max(Date.parse(budget.limited.retryAt), now() + 1_000); job.fileBusy = fileBusy;
      Object.assign(job, { state: 'paused', retryAt: new Date(until).toISOString(), resumes: job.resumes + 1 }); keepConsent(job.args, until + 60 * 60_000);
      log('cycle-write-paused', { retryAt: job.retryAt, resumes: job.resumes });
      job.cancel = timer(() => { if (job.state === 'paused' && !job.stopped) launch(job); }, until - now() + 500);
    });
  }
  /** Never "stopped" while a request may still change the account; the numbers come from the journal, not from what was asked for. */
  async function stopReport(info, name, args, profile, { stopping = false, foreign = false, job = null } = {}) {
    const real = info ? await stops.written(info, profile).catch(() => null) : null, row = real?.journal ? null : job ? await progress(name, args, profile).catch(() => null) : null;
    const templates = real?.journal ? real.templates : { saved: row?.sessions.verified ?? 0, total: row?.sessions.total ?? 0 }, reservations = real?.journal ? real.reservations : { saved: row?.reservations.verified ?? 0, total: row?.reservations.total ?? 0 }, journal = real?.journal ?? row?.journal ?? null;
    const base = { complete: false, executionStatus: stopping ? 'stopping' : 'stopped', profile, saved: { templates, reservations }, ...(real?.oldDates ? { oldDates: real.oldDates } : {}) }, amount = 'Na koncie: ' + templates.saved + (templates.total ? ' z ' + templates.total : '') + ' szablonów i ' + reservations.saved + (reservations.total ? ' z ' + reservations.total : '') + ' terminów';
    if (stopping) return { ...base, message: 'Zatrzymuję zapis: ostatnie żądanie jeszcze trwa' + (foreign ? ', a zapis prowadzi inny program na tym komputerze; zatrzyma się przed następnym żądaniem' : '') + '. ' + amount + ' (stan jeszcze może się zmienić).', nextStep: 'Powiedz, że zapis się zatrzymuje, nie że już stoi. Za chwilę to samo wywołanie z confirm=false poda stan końcowy.' };
    const open = real ? [...real.unconfirmed.templates, ...real.unconfirmed.dates, ...(real.oldDates?.uncertain ?? []).map(item => 'stary termin ' + item.date)] : [], empty = real?.oldDates?.withoutTraining ?? [], released = real?.oldDates?.released ?? [], hint = journal ? await resumeHint(journal, profile).catch(() => null) : null, some = templates.saved > 0 || reservations.saved > 0 || open.length > 0;
    return { ...base, ...(open.length ? { unconfirmed: real.unconfirmed } : {}), message: 'Zapis zatrzymany na życzenie. ' + amount + '.' + (open.length ? ' Bez potwierdzenia: ' + open.join(', ') + '; sprawdź je w kalendarzu i na liście planów.' : '') + (released.length ? ' Zwolnione terminy starego planu: ' + released.map(item => item.date).join(', ') + '.' : '') + (empty.length ? ' Bez treningu zostały dni: ' + empty.map(item => item.date + (item.name ? ' (' + item.name + ')' : '')).join(', ') + '.' : ''),
      ...(some && journal ? { options: [
        { id: 'finish_later', label: 'Dokończ później', newConsentRequired: true, how: 'Ten sam plan od miejsca zatrzymania, bez duplikatów: nowy podgląd, ocena i nowa zgoda.', ...(hint?.cycleDraftRef ? { nextCall: { tool: 'speediance_preview_training_cycle', arguments: { profile, cycleDraftRef: hint.cycleDraftRef } } } : name === CYCLE ? {} : { nextTool: 'speediance_bind_training_cycle_continuation' }) },
        { id: 'delete_saved', label: 'Usuń to, co zapisano', separateConsentRequired: true, irreversible: true, how: 'Usuwa tylko szablony tego zapisu razem z ich terminami.' + (released.length ? ' Zwolnione terminy starego planu nie wrócą same; dodaj je przez speediance_schedule_saved_program.' : ''), nextCall: { tool: 'gm_coach_reconcile_pending_program_write', arguments: { profile, confirm: true, abandon_cycle_journal: journal, replace_journal_templates: true } } }] } : {}),
      nextStep: 'Zgoda na ten zapis jest odwołana. ' + (some ? 'Podaj liczby, dni bez treningu i zapytaj raz, co dalej (options). Usuwanie tylko po osobnej, wyraźnej zgodzie.' : 'Niczego nie zapisano. Do zapisu potrzebny nowy podgląd, ocena i zgoda.') };
  }
  async function stopWrite(name, args, profile, id) {
    const first = jobs.get(id); if (first) first.stopped = true; // before anything else: the next step of this write asks for it
    const info = await stops.withdraw(args, profile, { known: Boolean(first) }), job = jobs.get(id) ?? first;
    if (!job && !info) return { complete: false, executionStatus: 'not_running', profile, message: 'Ten program nie prowadzi zapisu tego planu i nic nie zatrzymano. Jeśli zapis zaczęto w innym programie (np. Claude albo Codex) z osobnymi danymi, zatrzymaj go tam.' };
    if (job) { job.stopped = true; job.cancel?.(); if (job.state === 'running') await within(job.promise, Math.min(inlineMs, 25_000)); }
    if (job?.state === 'done' && job.value?.complete === true) { jobs.delete(id); return { ...job.value, executionStatus: 'completed', message: 'Zapis skończył się, zanim dało się go zatrzymać: cały plan jest na koncie. Usunięcie wymaga osobnej zgody.' }; }
    if (job?.state === 'running') return stopReport(info, name, args, profile, { stopping: true, job });
    if (job) jobs.delete(id);
    if (!await stops.settled(info, profile, Math.min(inlineMs, 25_000))) return stopReport(info, name, args, profile, { stopping: true, foreign: (await stops.writer(profile, info.journal))?.own === false, job });
    log('cycle-write-stopped', { profile }); return stopReport(info, name, args, profile, { job });
  }
  async function long(name, args, invoke) {
    const profile = await profileOf(args), id = createHash('sha256').update(JSON.stringify([name, profile, args?.cyclePreviewId ?? args?.draftId ?? null])).digest('hex');
    let job = jobs.get(id);
    if (args?.confirm === false && profile) return stopWrite(name, args, profile, id);
    if (args?.confirm !== true || !profile) return withRateBudget({ deadline: now() + deadlineMs }, invoke);
    // a withdrawn consent does not come back with the next confirm=true
    const gone = await stops.withdrawn(args, profile);
    if (gone) { if (job?.state !== 'running') jobs.delete(id); const busy = job?.state === 'running' || !await stops.settled(gone, profile, 0); return stopReport(gone, name, args, profile, { stopping: busy, foreign: busy && job?.state !== 'running' && (await stops.writer(profile, gone.journal))?.own === false, job }); }
    // other answers of the user (deletions, dates to replace) are a new request; a finished one is shown once
    const answer = JSON.stringify(args); if (job && job.answer !== answer && job.state !== 'running') { job.cancel?.(); jobs.delete(id); job = null; }
    if (!job) { job = { name, args, answer, profile, invoke, resumes: 0 }; jobs.set(id, job); launch(job); }
    else if (job.state === 'paused' && Date.parse(job.retryAt) <= now()) { job.cancel?.(); launch(job); }
    if (job.state === 'running') await within(job.promise, inlineMs);
    if (job.closing) await job.closing; // the account is being removed: the numbers were read before its files went
    if (job.finalReport) return job.finalReport;
    if (job.stopped && job.state !== 'done') { const running = job.state === 'running'; if (!running) jobs.delete(id); return stopReport(await stops.withdrawn(args, profile), name, args, profile, { stopping: running, job }); }
    if (job.state === 'done') { jobs.delete(id); return job.value; }
    if (job.state === 'failed') { jobs.delete(id); throw job.error; }
    return state(job);
  }
  /** 745: removing an account does not wait for a whole plan: the write stops between two requests, then the files go. */
  async function removeAccount(args, profile, invoke) {
    const own = [...jobs].filter(([, job]) => job.profile === profile); let done; const closing = new Promise(resolve => { done = resolve; });
    for (const [, job] of own) { job.stopped = true; job.closing = closing; job.cancel?.(); }
    try {
      const other = await stops.writer(profile); await stops.stopAll(profile);
      for (const [, job] of own) job.info = await stops.withdraw(job.args, profile, { known: true });
      const until = now() + 25_000, left = () => Math.max(0, until - now()); let quiet = true; for (const [, job] of own) if (job.state === 'running') quiet = await within(job.promise, left()) && quiet;
      const last = await stops.writer(profile), writing = last ?? other; if (last) quiet = await stops.settled({ journal: last.journal }, profile, left()) && quiet;
      if (!quiet) return { profile, localDataDeleted: false, status: 'account_busy', message: 'Zatrzymuję zapis planu na tym koncie: ostatnie żądanie jeszcze trwa' + (last?.own === false ? ' w innym programie na tym komputerze' : '') + '. Konta jeszcze nie usunięto.', nextStep: 'Za chwilę wywołaj to samo narzędzie z tymi samymi argumentami.' };
      const reports = []; for (const [, job] of own) if (job.state !== 'done') { const { options: _o, nextStep: _n, ...report } = await stopReport(job.info, job.name, job.args, profile, { job }); job.finalReport = { ...report, message: report.message + ' Konto usunięto z tego komputera; zapisane plany zostają w Speediance.' }; reports.push(report); }
      if (!reports.length && writing) { const { options: _o, nextStep: _n, ...report } = await stopReport({ journal: writing.journal, dates: {} }, CYCLE + '_draft', args, profile); reports.push(report); }
      let value; try { value = await withRateBudget({ deadline: now() + deadlineMs }, invoke); } catch (error) { for (const [, job] of own) delete job.finalReport; throw error; }
      for (const [id] of own) jobs.delete(id); await stops.releaseAll(profile, { forget: true });
      return reports.length && plain(value) ? { ...value, interruptedWrite: reports.map(({ saved, oldDates, unconfirmed }) => ({ saved, ...(oldDates ? { oldDates } : {}), ...(unconfirmed ? { unconfirmed } : {}) })), interruptedWriteNote: 'Zapis planu przerwano między żądaniami. To, co już zapisano, zostaje na koncie Speediance.' } : value;
    } catch (error) { await stops.releaseAll(profile); throw error; } finally { done(); }
  }
  async function run(name, args, invoke) {
    if (LONG.has(name)) return long(name, args, invoke);
    if (name === 'speediance_remove_account' && args?.confirm === true) { const profile = await profileOf(args); if (profile) return removeAccount(args, profile, invoke); }
    if (LOCKED.test(name)) {
      const running = [...jobs.values()].filter(job => job.state === 'running'), profile = running.length ? await profileOf(args) : null, busy = running.find(job => !profile || job.profile === profile);
      if (busy && !await within(busy.promise, deadlineMs)) { const shown = await state(busy); return { status: 'account_busy', profile: busy.profile, progress: shown.progress, message: shown.message, nextStep: 'Trwa zapis tego planu; to narzędzie wywołaj po jego zakończeniu. Niczego nie zmieniono.' }; }
    }
    const reads = READS.test(name), budget = { deadline: now() + deadlineMs, maxWaitMs: deadlineMs, stale: LOCAL.has(name) };
    const pause = () => { const wait = Date.parse(budget.limited.retryAt) - now(); return { status: 'account_pause', retryAt: budget.limited.retryAt, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)), message: 'Speediance prosi o przerwę; reszta danych za ' + minutes(wait) + '. Niczego nie zmieniono, a to, co już odczytano, zostaje.', nextStep: 'Powiedz to jednym zdaniem. Po retryAt wywołaj to samo narzędzie z tymi samymi argumentami; wcześniej nie ponawiaj i nie dopytuj.' }; };
    let value;
    try { value = await withRateBudget(budget, async () => invoke()); }
    catch (error) {
      if (budget.limited && reads) return pause();
      if (budget.limited && error instanceof Error && !/retryAt: /.test(error.message)) error.message += ' Przyczyna: Speediance prosi o przerwę (retryAt: ' + budget.limited.retryAt + ').';
      throw error;
    }
    // a report made of half of the answers would look like a real one
    if (budget.limited && reads && !budget.stale) return pause();
    if ((budget.limited || budget.usedLocal) && plain(value)) return { ...value, speedianceBreak: { ...(budget.limited ? { retryAt: budget.limited.retryAt } : {}), note: 'Speediance prosi o przerwę, więc użyto świeżych danych zapisanych na tym komputerze. Przed zapisem serwer sprawdzi konto jeszcze raz.' } };
    return value;
  }
  /** The profile or the account was deleted: nothing of it goes on in the background. */
  const forget = profile => { for (const [id, job] of jobs) if (job.profile === profile) { job.stopped = true; job.cancel?.(); if (job.state !== 'running') jobs.delete(id); } };
  return Object.freeze({ run, forget });
}
