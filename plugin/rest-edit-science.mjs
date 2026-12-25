// 745/10 (live: a change of one rest was refused with science_gate because "PubMed returned HTTP 500"): the edit itself never asks
// PubMed; the science before it does, and without a batch the gate refuses. For an edit whose allowed_changes is exactly ["rest"]
// (the wire comparison refuses any other change) the server drafts the science itself and, when PubMed is down, uses
//   1. records it still holds from earlier, unexpired PubMed answers, then
//   2. the built-in list: verbatim fragments read earlier in PubMed, with the title and year recorded then.
// Such an offline batch is refused by the gate everywhere else (doses, new plans), so nothing is weakened for them.
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { CURATED_SOURCES } from './science-curated.mjs';
import { autoDraftScience, curatedForGoal } from './science-autodraft.mjs';
import { assembleDecisions, categoryStatus } from './exercise-swap.mjs';
import { DEFAULT_RECOVERY_CONTEXT_DECLARATION } from './recovery-context.mjs';

// Shortest rest between strength sets that still counts as "only the rest": a COACHING DECISION. Under it a shorter rest makes the set itself
// harder, so it goes through the ordinary gate. Drop sets, supersets and circuits have their own short rests.
export const MIN_STRENGTH_REST_SEC = 45;
const scope = new AsyncLocalStorage();
/** Mark of an inner call for a saved plan whose loads stay as they are (a symbol, so no outside call can set it). */
export const KEEPS_LOADS = Symbol('745-keeps-loads');
export const isRestOnlyEdit = changes => Array.isArray(changes) && changes.length === 1 && changes[0] === 'rest';
export const inRestOnlyEdit = () => scope.getStore()?.allowed === true;
/** The scope ends when the edit turns out to change the dose; the refusal then also says why. */
export const runRestOnlyEdit = action => {
  const state = { allowed: true, reasons: [] }, explain = error => { if (state.reasons.length && error instanceof Error) error.message += ' [GM Coach] To nie jest sama zmiana przerwy: ' + state.reasons.join('; ') + '. Zostaw zapisaną dawkę albo przejdź zwykłą ocenę naukową tej zmiany.'; throw error; };
  let out; try { out = scope.run(state, action); } catch (error) { explain(error); }
  return typeof out?.then === 'function' ? out.then(value => value, explain) : out;
};
export const endRestOnlyEdit = reasons => { const state = scope.getStore(); if (state) { state.allowed = false; state.reasons = reasons; } };

const numbers = text => String(text ?? '').split(',').filter(Boolean).map(Number);
/** nth row of an exercise in a list, by variant id */
const matcher = (rows, idOf) => { const used = new Map(); return id => { const at = used.get(id) ?? 0, found = rows.filter(row => Number(idOf(row)) === Number(id)); used.set(id, at + 1); return found[at] ?? null; }; };
/**
 * What a "rest only" edit really changes, before any science is drafted. exercises/supersetBlocks: the edit; saved: the account template;
 * reviewed: the plan GM Coach keeps locally for it (the only place with RIR), or null.
 * → {changes: [text], unknownRir: [actionLibraryId]}
 */
export function restEditDose({ exercises, supersetBlocks = [], saved, reviewed = null }) {
  const changes = [], unknownRir = [], grouped = new Set((supersetBlocks ?? []).flatMap(block => [...(block?.members ?? []), ...(block?.steps ?? [])].map(row => row?.exerciseId)));
  const savedOf = matcher(saved?.actionLibraryList ?? [], row => row.actionLibraryId), reviewedOf = matcher(reviewed?.exercises ?? [], row => row.actionLibraryId);
  for (const exercise of Array.isArray(exercises) ? exercises : []) {
    const wire = savedOf(exercise?.actionLibraryId), known = reviewedOf(exercise?.actionLibraryId), sets = exercise?.sets ?? [];
    if ((exercise?.section ?? 'main') !== 'main') continue;
    const before = (known?.sets ?? []).map(set => set.rirTarget), same = before.length === sets.length;
    const rir = new Set(), rest = new Set(), rests = numbers(wire?.breakTime2 || wire?.breakTime);
    sets.forEach((set, i) => {
      if (Number.isFinite(set?.rirTarget)) {
        const old = same ? before[i] : before.find(value => value === set.rirTarget) ?? before[0];
        if (!Number.isFinite(old)) { if (!unknownRir.includes(exercise.actionLibraryId)) unknownRir.push(exercise.actionLibraryId); } else if (old !== set.rirTarget) rir.add(`RIR ${old}→${set.rirTarget}`);
      }
      if (set?.unit !== 'reps' || !Number.isFinite(set.restSeconds) || set.restSeconds >= MIN_STRENGTH_REST_SEC || grouped.has(exercise.entryId) || sets[i + 1]?.dropSet === true || (set.side !== undefined && sets[i + 1]?.side !== undefined && set.side !== sets[i + 1].side)) return;
      const old = rests.length === sets.length ? rests[i] : rests.length ? Math.min(...rests) : Infinity;
      if (set.restSeconds < old) rest.add(`przerwa ${Number.isFinite(old) ? old + '→' : ''}${set.restSeconds} s (poniżej ${MIN_STRENGTH_REST_SEC} s)`);
    });
    if (rir.size || rest.size) changes.push(`${exercise.title ?? exercise.actionLibraryId} ${[...rir, ...rest].join(', ')}`);
  }
  return { changes, unknownRir };
}
export const UNKNOWN_RIR_NOTE = 'RIR tych serii nie jest zapisany w lokalnym planie GM Coach, więc nie został porównany ani zatwierdzony. Zapis zmienia tylko przerwy.';
/** The preview without a RIR nobody could compare: it is not shown as approved. */
export function hideUnknownRir(result, unknownRir) {
  if (!unknownRir?.length) return result;
  const ids = new Set(unknownRir), main = (result.sessionTable?.main ?? []).filter(row => row.sets?.includes('RIR ')), entries = new Set(main.filter(row => ids.has(row.actionLibraryId)).map(row => row.entryId));
  // rows of an exercise and decisions of its sets are told apart by their ids; texts of the whole plan only when no RIR is known
  const walk = (value, hidden) => {
    if (typeof value === 'string') return hidden ? value.replace(/RIR \d+/g, 'RIR nieznany').replace(/rirTarget=\d+/g, 'rirTarget=nieznany') : value;
    if (Array.isArray(value)) return value.map(item => walk(item, hidden));
    if (value === null || typeof value !== 'object') return value;
    const set = /^set:(\d+):/.exec(value.target ?? '')?.[1], own = value.actionLibraryId !== undefined ? ids.has(value.actionLibraryId) : set ? entries.has(Number(set)) : hidden;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, own && key === 'rirTarget' ? null : walk(item, own)]));
  };
  return { ...walk(result, main.every(row => ids.has(row.actionLibraryId))), rirNotCompared: { actionLibraryIds: [...ids], note: UNKNOWN_RIR_NOTE } };
}
export const isPubMedOutage = error => ['PUBMED_NETWORK_ERROR', 'PUBMED_TIMEOUT', 'PUBMED_EMPTY_RESPONSE'].includes(error?.code) || (error?.code === 'PUBMED_HTTP_ERROR' && /HTTP (?:5\d\d|429)\b/.test(String(error.message)));

/** Title and year as PubMed returned them for curated PMIDs in recorded answers of this project; a PMID without a recorded title is not used offline. */
const RECORDED = Object.freeze({
  19204579: ['American College of Sports Medicine position stand. Progression models in resistance training for healthy adults.', 2009],
  26605807: ['Longer Interset Rest Periods Enhance Muscle Strength and Hypertrophy in Resistance-Trained Men.', 2016],
  28486337: ['Hypertrophic Effects of Concentric vs. Eccentric Muscle Actions: A Systematic Review and Meta-analysis.', 2017],
  28698222: ['A systematic review, meta-analysis and meta-regression of the effect of protein supplementation on resistance training-induced gains in muscle mass and strength in healthy adults.', 2018],
  28834797: ['Strength and Hypertrophy Adaptations Between Low- vs. High-Load Resistance Training: A Systematic Review and Meta-analysis.', 2017],
  32811763: ['Effects of pre-sleep protein consumption on muscle-related outcomes - A systematic review.', 2021],
  34125411: ['No Time to Lift? Designing Time-Efficient Training Programs for Strength and Hypertrophy: A Narrative Review.', 2021],
  36334240: ['Influence of Resistance Training Proximity-to-Failure on Skeletal Muscle Hypertrophy: A Systematic Review with Meta-analysis.', 2023],
  38274324: ['Gaining more from doing less? The effects of a one-week deload period during supervised resistance training on muscular adaptations.', 2024]
});
let builtIn = null;
/** {entries: [{pmid, category, excerpt, …}], records: Map(pmid → PubMed-like record made only of the verified fragments)} */
export function offlineScienceList() {
  if (builtIn) return builtIn;
  const library = JSON.parse(readFileSync(new URL('./science-library.json', import.meta.url), 'utf8')).sources, meta = new Map(Object.entries(RECORDED));
  for (const row of library) { const pmid = /^pubmed:(\d+)$/.exec(row.researchSourceId)?.[1]; if (pmid && !meta.has(pmid)) meta.set(pmid, [row.title, Number(String(row.publicationDate).slice(0, 4))]); }
  const entries = [...CURATED_SOURCES], known = new Set(entries.filter(row => meta.has(row.pmid)).map(row => row.category));
  // the science library where the curated list has nothing usable offline, and for progression, where one source would otherwise pass its quotation limit
  known.delete('progression_rotation');
  for (const row of library) for (const [category, excerpt] of Object.entries(row.candidateExcerpts ?? {})) if (!known.has(category) && !entries.some(item => item.excerpt === excerpt)) entries.push({ pmid: row.researchSourceId.slice(7), category, excerpt, relationship: 'indirect', direction: 'supports' });
  const records = new Map();
  for (const [pmid, [title, year]] of meta) { const own = [...new Set(entries.filter(row => row.pmid === pmid).map(row => row.excerpt))]; if (own.length) records.set(pmid, { pmid, title, year, publicationDate: String(year), journal: null, publicationTypes: ['Journal Article'], abstract: own.map(text => text.replace(/[.]?$/, '.')).join(' '), url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` }); }
  return builtIn = { entries, records };
}

const WORDING = { value: 'Bez zmian względem zapisanego planu; zmieniono tylko przerwy.', unused: 'Ten plan tego nie używa albo zmiana przerwy tego nie dotyczy.' };
/**
 * Evidence and decisions for a rest-only edit. research: {search, fetchByIds, offlineBatch}; dispatch: ordinary read-only tool calls.
 * → {evidence, decisionEvidence, source: 'pubmed' | 'offline', missing, note}
 */
export async function draftRestEditScience({ args, dispatch, research, goal = '', nutritionKnown = false }) {
  const recovery = await dispatch('gm_coach_resolve_recovery_context', { profile: args.profile, recoveryContext: args.recoveryContext ?? structuredClone(DEFAULT_RECOVERY_CONTEXT_DECLARATION) });
  const bindings = await dispatch('gm_coach_derive_evidence_bindings', { profile: args.profile, [KEEPS_LOADS]: true, exercises: args.exercises, warmup: args.warmup, postWorkoutStretching: args.postWorkoutStretching, supersetBlocks: args.supersetBlocks ?? [], ...(recovery?.resolvedRecoveryContext ? { recoveryContext: recovery.resolvedRecoveryContext } : {}) });
  const categories = (bindings?.categories ?? []).map(row => row.category === 'recovery_context' ? { ...row, exampleValue: recovery?.recoveryDecisionBinding?.value ?? row.exampleValue } : row), facts = { nutritionKnown };
  const needed = categories.filter(row => categoryStatus(row, args, facts) === 'applied').map(row => row.category), goalKey = /strength|sił/i.test(String(goal)) ? 'strength' : 'hypertrophy';
  let outage = false; const watch = call => async query => { try { return await call(query); } catch (error) { if (isPubMedOutage(error)) outage = true; throw error; } };
  let draft = await autoDraftScience(needed, { search: watch(research.search), fetchByIds: watch(research.fetchByIds), goal: goalKey, timeoutMs: 20_000 }), source = 'pubmed';
  let out = assembleDecisions(categories, draft.sharedDecisionEvidence, args, facts, WORDING);
  if (out.missing.length && (outage || draft.partial === 'timeout' || draft.status === 'timeout')) {
    const list = offlineScienceList(), offline = await autoDraftScience(needed, { fetchByIds: async ({ entries }) => research.offlineBatch({ entries, builtIn: list.records }), curated: curatedForGoal(goalKey, list.entries), goal: goalKey });
    const next = assembleDecisions(categories, offline.sharedDecisionEvidence, args, facts, WORDING);
    if (next.missing.length < out.missing.length) { draft = offline; out = next; source = 'offline'; }
  }
  const used = new Set(out.decisions.flatMap(row => row.evidenceIds));
  return { evidence: (draft.sharedEvidence ?? []).filter(row => used.has(row.id)), decisionEvidence: out.decisions, source, missing: out.missing,
    note: (source === 'offline' ? 'PubMed był niedostępny: ocena zmiany przerwy opiera się na wcześniejszych, sprawdzonych badaniach zapisanych we wtyczce.' : 'Badania do zmiany przerwy dobrał serwer.') + ' To ostrożny projekt; dawki i ćwiczenia pozostają bez zmian.' };
}
