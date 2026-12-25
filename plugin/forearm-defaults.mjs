// 745/8: every multi-week plan for muscle or strength gets wrist flexion and extension by default, without a question. The
// decision is made again in every build from the same input (never stored in the draft), so the same draft gives the same plan.
// It never blocks a plan: when it does not fit, the plan only says why. Numbers are COACHING DECISIONS, not study results.
// The RIR is never under the lowest RIR of the main part. 3 + 3 sets only when no large muscle has fewer in the week; else 2 + 2, and one
// direction alone when 4 sets are more than the largest muscle gets. Beginners and 60+: 2 sets, never more later (dose-defaults.mjs).
import { splitMovementConfirmations } from './injury-safety.mjs';
import { exerciseTraits } from './exercise-rotation.mjs';
import { largeMuscleSets } from './dose-defaults.mjs';

export const FOREARM_RULES = Object.freeze({ sets: [3, 2], reps: 12, rir: 1, restSec: 60, minMinutes: 3, firstEntry: 71 });
export const FOREARM_TITLE = /\bwrist\b.*\bcurl|\bforearm\b.*\b(?:curl|extension)|\bwrist (?:flexion|extension)/i;
const NOT_WRIST_WORK = /with wrist rotation|stretch/i;
/** Only isolation of the wrist flexors or extensors; "Rope Curl (with wrist rotation)" is a biceps curl. */
export const isForearmTitle = title => FOREARM_TITLE.test(String(title ?? '')) && !NOT_WRIST_WORK.test(String(title ?? ''));
const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sectionOf = row => row?.section ?? 'main';

const REGION = /nadgarst|przedrami|łokci|łokie|lokci|lokie[cć]|\bwrists?\b|\belbows?\b|\bforearms?\b/i;
const NO_PROBLEM = /(?:\bbrak|\bbez|\bnie mam|\bno|\bwithout|\bnone)\s+(?:\S+\s+){0,2}?(?:b[óo]l|uraz|kontuzj|dolegliw|problem|ogranicze|pain|injur|issue|limitation)/i;
const PROBLEM = /b[óo]l|boli|uraz|kontuzj|dolegliw|problem|zapaleni|przeciąż|przeciaz|pain|hurt|injur|tendin|sore|łokieć tenisist/i;
const NEGATED = /(?:^|[^\p{L}])(?:bez|nie|unika\p{L}*|wyklucz\p{L}*|zakaz\p{L}*|no|not|never|without|avoid|skip)(?![\p{L}])/iu;
/** Reason from the user's own texts, else null. */
export function forearmBlockedByText(...sources) { return forearmBlock(sources).reason; }
/** pain = the reason is a sore wrist, elbow or forearm: it ends with "już nie boli" (healed), then the exercises come back lighter. */
function forearmBlock(sources, healed = false) {
  const lines = key => sources.filter(isObj).flatMap(source => [source[key]].flat()).filter(value => typeof value === 'string').flatMap(value => splitMovementConfirmations(value).text.split(/[.;\n]+/)).filter(line => REGION.test(line) && !NO_PROBLEM.test(line));
  const hurts = lines('injuryLimitations').length > 0; if ((hurts && !healed) || [...lines('exerciseRestrictions'), ...lines('exercisePreferences')].some(line => PROBLEM.test(line))) return { reason: 'zgłoszone ograniczenie nadgarstka, łokcia lub przedramienia', pain: hurts };
  if (lines('exerciseRestrictions').length || lines('exercisePreferences').some(line => NEGATED.test(line))) return { reason: 'rezygnacja zapisana w preferencjach' };
  return { reason: null, back: hurts && healed };
}

/** Catalog variants per direction, best first: equipment the plan already uses, both arms, then a stable order. */
export function forearmCandidates({ rows, usedAccessories, exclusions = [], preferredIds = null, variantDigit = null }) {
  const out = { flexion: [], extension: [] }; let known = false, excluded = false;
  for (const row of rows) {
    const title = row.groupTitle ?? row.title;
    if (!isForearmTitle(title) || String(row.kind ?? '').toLowerCase() !== 'strength' || row.dataStatType !== 1 || !Array.isArray(row.requiredAccessoryIds)) continue;
    known = true;
    const traits = exerciseTraits(row, 'main'); if (exclusions.some(rule => rule.blocks(traits, traits))) { excluded = true; continue; }
    if (!row.requiredAccessoryIds.length || !row.requiredAccessoryIds.every(id => usedAccessories.has(id))) continue;
    out[/reverse|extension/i.test(title) ? 'extension' : 'flexion'].push(row);
  }
  const score = row => (row.unilateral === true ? 0 : 100) + (/barbell/i.test(row.title) ? 10 : 0) + (preferredIds?.has?.(row.actionLibraryId) ? 5 : 0) + (variantDigit !== null && row.actionLibraryId % 10 === variantDigit ? 1 : 0);
  for (const list of Object.values(out)) list.sort((a, b) => score(b) - score(a) || a.actionLibraryId - b.actionLibraryId);
  return { ...out, known, excluded };
}

/** Entries put last in the main part, before core work, never inside a superset; every other entryId stays what it was. */
export function addForearmRows(input, rows, { rankOf }) {
  if (!rows?.length || !Array.isArray(input?.templates)) return input;
  const templates = input.templates.map((template, ti) => {
    const own = rows.filter(row => row.templateId === template?.templateId);
    if (!own.length) return template;
    const exercises = (template.exercises ?? []).map((row, i) => isObj(row) && !Number.isSafeInteger(row.entryId) ? { ...row, entryId: (ti + 1) * 100 + i + 1 } : row);
    for (const { templateId: _t, title: _n, ...entry } of own) {
      const main = exercises.map((row, i) => ({ row, i })).filter(({ row }) => isObj(row) && sectionOf(row) === 'main'), before = main.filter(({ row }) => rankOf(row) <= 2);
      let at = before.length ? before.at(-1).i + 1 : main.length ? main[0].i : exercises.length;
      const group = row => isObj(row?.superset) ? row.superset.group : row?.superset;
      while (at > 0 && at < exercises.length && group(exercises[at]) !== undefined && group(exercises[at]) === group(exercises[at - 1])) at++;
      exercises.splice(at, 0, entry);
    }
    return { ...template, exercises };
  });
  return { ...input, templates };
}

/** A patch that names a server-added entry (id, block change or suggestion) makes these entries part of the draft; removing them all = opt-out. */
export function materializeForearms(stored, patch, rows, helpers) {
  if (!rows?.length || !Array.isArray(stored?.templates)) return stored;
  const { templates, blocks, acceptSuggestions } = patch ?? {}, text = JSON.stringify([templates, blocks, acceptSuggestions]);
  const named = rows.filter(row => new RegExp(`(?<!\\d)${row.entryId}(?!\\d)`).test(text));
  if (!named.length || stored.templates.some(t => (t?.exercises ?? []).some(e => named.some(row => row.entryId === e?.entryId)))) return stored;
  const removed = new Set((Array.isArray(templates) ? templates : []).flatMap(t => (Array.isArray(t?.exercises) ? t.exercises : []).filter(e => e?.remove === true).map(e => e.entryId)));
  const out = addForearmRows(stored, rows, helpers);
  return rows.every(row => removed.has(row.entryId)) ? { ...out, acceptSuggestions: [...new Set([...(out.acceptSuggestions ?? []), 'hold:forearms'])] } : out;
}

/**
 * careful = beginner or 60+. helpers: muscleOf(title), compile(input) → compiled, minutesOf(args) → Map(templateId → longest session), overLimit(args) → Set(templateId), rankOf(row).
 * → { rows, fix, compiled? } ; rows empty = nothing added; fix = one autoFix row (or null when the rule does not apply to this plan).
 */
export function decideForearms({ input, compiled, goalFits, catalogRows, exclusions, profileTexts, limit, preferredIds, careful = false, healed = false, closed = new Set(), helpers }) {
  const none = (reason, more = {}) => ({ rows: [], fix: reason ? { code: 'forearms_not_added', reason } : null, ...more });
  if (!goalFits || !(input?.totalWeeks > 1) || !compiled?.args || !Array.isArray(input.templates)) return none(null);
  const plans = compiled.args.sessionTemplates ?? [], main = plans.flatMap(t => (t.plan?.exercises ?? []).filter(e => sectionOf(e) === 'main'));
  if (!catalogRows.length || main.some(e => isForearmTitle(e.title))) return none(null);
  const ids = new Map(catalogRows.map(row => [row.actionLibraryId, row]));
  const accessoriesOf = list => new Set(list.flatMap(e => ids.get(e.actionLibraryId)?.requiredAccessoryIds ?? []));
  const digits = main.map(e => e.actionLibraryId % 10), variantDigit = digits.length ? [...new Set(digits)].sort((a, b) => digits.filter(d => d === b).length - digits.filter(d => d === a).length || a - b)[0] : null;
  const found = forearmCandidates({ rows: catalogRows, usedAccessories: accessoriesOf(main), exclusions, preferredIds, variantDigit });
  if (!found.known) return none(null); // the catalog has no such exercise: nothing to decide
  if ((input.acceptSuggestions ?? []).includes('hold:forearms')) return none('rezygnacja użytkownika');
  const block = forearmBlock(profileTexts, healed); if (block.reason) return none(block.reason, { pain: block.pain === true });
  if (!found.flexion.length && !found.extension.length) return none(found.excluded ? 'wykluczone przez zapisane ograniczenie lub preferencję' : 'brak ćwiczenia nadgarstków na sprzęcie używanym w tym planie');
  const rows = [], problems = args => args.issues.length;
  const workSets = e => (e.sets ?? []).filter(set => set.dropSet !== true), weekly = {}; for (const e of main) { const muscle = helpers.muscleOf(e.title); weekly[muscle] = (weekly[muscle] ?? 0) + workSets(e).length; }
  const large = largeMuscleSets(weekly), rirs = main.flatMap(workSets).map(set => set.rirTarget).filter(Number.isSafeInteger), rir = Math.max(block.back ? 3 : FOREARM_RULES.rir, rirs.length ? Math.min(...rirs) : 0);
  const both = found.flexion.length && found.extension.length ? 2 : 1, setChoices = careful || block.back || FOREARM_RULES.sets[0] * both > large.least ? FOREARM_RULES.sets.slice(-1) : FOREARM_RULES.sets; let tooMuch = false;
  let best = compiled;
  for (const direction of ['flexion', 'extension']) {
    const list = found[direction]; if (!list.length) continue;
    if (rows.length && rows[0].sets + setChoices.at(-1) > large.most) { tooMuch = true; continue; }
    const minutes = helpers.minutesOf(best.args), taken = new Set(rows.map(row => row.templateId));
    // shortest sessions first, a day without the other direction before the same day
    const order = plans.map((t, index) => ({ id: t.templateId, index, minutes: minutes.get(t.templateId) ?? 0 })).sort((a, b) => taken.has(a.id) - taken.has(b.id) || a.minutes - b.minutes || a.index - b.index);
    place: for (const { id, index, minutes: now } of order) {
      if (closed.has(id) || (limit && now + FOREARM_RULES.minMinutes > limit)) continue; // closed: the session was already shortened to fit the time
      const here = accessoriesOf((plans[index].plan?.exercises ?? []).filter(e => sectionOf(e) === 'main')), row = list.find(item => item.requiredAccessoryIds.every(a => here.has(a))) ?? list[0];
      const used = new Set([...plans[index].plan.exercises.map(e => e.entryId), ...rows.filter(item => item.templateId === id).map(item => item.entryId)]);
      const at = input.templates.findIndex(t => t?.templateId === id); if (at < 0) continue;
      let entryId = (at + 1) * 100 + FOREARM_RULES.firstEntry; while (used.has(entryId)) entryId++;
      for (const sets of setChoices) {
        const next = { templateId: id, title: row.groupTitle ?? row.title, entryId, exercise: row.actionLibraryId, sets, reps: FOREARM_RULES.reps, rir, restSec: FOREARM_RULES.restSec, mode: 1 };
        const trial = helpers.compile(addForearmRows(input, [...rows, next], helpers));
        if (!trial.args || problems(trial) > problems(best) || (limit && helpers.overLimit(trial.args).has(id))) continue;
        rows.push(next); best = trial; break place;
      }
    }
  }
  if (!rows.length) return none(`brak czasu: żadna sesja nie ma miejsca na 2 serie w limicie ${limit} min`);
  return { rows, compiled: best, fix: { code: 'forearms_added', rows: rows.map(row => `${row.templateId}: ${row.title} ${row.sets}×${row.reps} RIR ${row.rir}`), note: 'Przedramiona domyślnie na końcu części głównej, z progresem jak inne izolacje' + (rows.length < 2 ? (tooMuch ? '; tylko jeden kierunek, bo nadgarstki nie mają mieć więcej serii w tygodniu niż duże partie' : '; drugi kierunek się nie zmieścił albo nie ma go na sprzęcie planu') : '') + '. Rezygnacja: acceptSuggestions ["hold:forearms"].' } };
}
