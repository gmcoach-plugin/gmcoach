// 745: a plan over maxSessionMinutes is made to fit, it is not refused. The minutes stay honest (both sides of one-sided work count).
// Steps, one change at a time and only as many as needed: an equally good two-sided exercise → supersets without a change of the setup →
// shorter rests of isolation (never under 60 s) → fewer isolation sets → isolation of a muscle that already works in the week, also as a helper
// (biceps in pulls, triceps and front delts in presses); in a strength plan before anything is taken from a main lift, else before a main lift
// goes under 3 sets → an isolation the user asked for → main lifts under 3 sets, a second lift for the same muscle. Every muscle keeps some work
// in the week, at least as a helper. The draft keeps what the user gave; this runs in every build.
// The limits below are COACHING DECISIONS, not study results.
import { exerciseTraits, sameBlockSetup } from './exercise-rotation.mjs';
import { isReadGatedRow } from './read-gated-accessories.mjs';
import { catalogUnit } from './catalog-units.mjs';
import { stationFacts, sharesMuscle } from './circuit-training.mjs';
import { supersetsForbidden } from './superset-pairing.mjs';
import { exerciseIsUnilateral } from './cycle-session-templates.mjs';
import { rowOf } from './pain-plan.mjs';

export const FIT_RULES = Object.freeze({ isolationRest: 60, isolationSets: 2, mainRest: 90, strengthRest: 120, mainKeep: 3, mainSets: 2, largeWeeklySets: 6, tries: 60 });
/** Which muscles a movement trains besides its main one. weak = some work, enough only when nothing else is left to shorten. */
const PRESS = ['pecs', 'triceps', 'front delts'], PULL = ['lats', 'biceps', 'rear delts', 'forearms'], LEGS = ['quads', 'glutes'], HIPS = ['glutes', 'hamstrings', 'forearms'];
const HELPERS = { chest_press: PRESS, push_up: PRESS, narrow_press: PRESS, triceps_dip: PRESS, shoulder_press: ['front delts', 'side delts', 'triceps'], upright_row: ['side delts', 'traps'], chest_fly: ['front delts'], vertical_pull: PULL, horizontal_pull: [...PULL, 'traps'], high_row: [...PULL, 'traps'], rear_row: [...PULL, 'traps'], face_pull: ['rear delts', 'side delts'], straight_arm_pull: ['lats'], squat: LEGS, squat_special: LEGS, lunge: LEGS, deadlift: [...HIPS, 'quads', 'traps'], hinge: HIPS, pull_through: ['glutes', 'hamstrings'], hip_thrust: ['glutes', 'hamstrings'] };
const WEAK = { squat: ['calves', 'abs', 'hamstrings', 'adductors'], squat_special: ['calves', 'abs', 'adductors'], lunge: ['calves', 'abs', 'hamstrings', 'adductors'], deadlift: ['abs'], hinge: ['abs'], shoulder_press: ['abs', 'traps'], horizontal_pull: ['abs'], push_up: ['abs'] };
const MUSCLE_PL = { pecs: 'klatka', lats: 'plecy', 'front delts': 'przód barku', 'side delts': 'bok barku', 'rear delts': 'tył barku', quads: 'przód uda', glutes: 'pośladki', hamstrings: 'tył uda', calves: 'łydki', biceps: 'biceps', triceps: 'triceps', forearms: 'przedramiona', abs: 'brzuch', traps: 'kaptury', adductors: 'przywodziciele' };
const LARGE = new Set(['pecs', 'lats', 'quads', 'glutes', 'hamstrings']);
const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isMain = raw => isObj(raw) && (raw.section ?? 'main') === 'main';
const titleOf = row => row?.groupTitle ?? row?.title ?? '';
const key = value => String(value).toLowerCase();
const hasKg = raw => [raw, ...(Array.isArray(raw.rows) ? raw.rows : [])].some(row => Number.isFinite(row?.weight));
const hasDrop = raw => (raw.technique === 'dropSet') || (Array.isArray(raw.rows) && raw.rows.some(row => row?.technique === 'dropSet' || row?.dropSet === true));

/** Every template entry gets its number, as the compiler would give it, so a removed exercise does not renumber the others. */
export const withEntryIds = input => ({ ...input, templates: input.templates.map((t, ti) => isObj(t) && Array.isArray(t.exercises) ? { ...t, exercises: t.exercises.map((e, i) => isObj(e) && !Number.isSafeInteger(e.entryId) ? { ...e, entryId: (ti + 1) * 100 + i + 1 } : e) } : t) });
const mapTemplate = (input, id, fn) => ({ ...input, templates: input.templates.map(t => t?.templateId === id ? fn(t) : t) });
const mapEntry = (input, id, entryId, fn) => mapTemplate(input, id, t => ({ ...t, exercises: t.exercises.map(e => e?.entryId === entryId ? fn(e) : e) }));
/** The block changes that name this entry (by number or name). */
const mapChanges = (input, id, names, fn) => Array.isArray(input.blocks) ? { ...input, blocks: input.blocks.map(block => !isObj(block) || !Array.isArray(block.changes) ? block : { ...block, changes: block.changes.flatMap(change => isObj(change) && change.exercise !== undefined && (change.templateId === undefined || change.templateId === id) && names.has(key(change.exercise)) ? fn(change) : [change]) }) } : input;

const restTo = seconds => row => ({ ...row, restSec: seconds });
function shorterRest(input, id, item, seconds) {
  const next = mapEntry(input, id, item.entryId, raw => Array.isArray(raw.rows) ? { ...raw, ...(raw.restSec > seconds ? { restSec: seconds } : {}), rows: raw.rows.map((row, i) => isObj(row) && !(raw.rows[i + 1]?.technique === 'dropSet') && !(row.restSec <= seconds) ? restTo(seconds)(row) : row) } : restTo(seconds)(raw));
  return mapChanges(next, id, item.names, change => [change.restSec > seconds ? { ...change, restSec: seconds } : change]);
}
function fewerSets(input, id, item) {
  const next = mapEntry(input, id, item.entryId, raw => {
    if (!Array.isArray(raw.rows)) return { ...raw, sets: item.sets - 1 };
    const rows = [...raw.rows], many = rows.findLastIndex(row => row?.sets > 1); if (many >= 0) { rows[many] = { ...rows[many], sets: rows[many].sets - 1 }; return { ...raw, rows }; }
    const at = rows.findLastIndex((row, i) => row?.technique !== 'dropSet' && rows[i + 1]?.technique !== 'dropSet'); rows.splice(Math.max(0, at), 1); return { ...raw, rows };
  });
  return mapChanges(next, id, item.names, change => [Number.isSafeInteger(change.sets) && change.sets > 1 ? { ...change, sets: change.sets - 1 } : change]);
}
function without(input, id, item) {
  const next = mapTemplate(input, id, t => {
    const gone = t.exercises.filter(e => e?.entryId !== item.entryId && !(e?.section === 'warmup' && item.names.has(key(e.exercise)))), group = item.raw.superset?.group;
    const left = group ? gone.filter(e => e?.superset?.group === group).length : 0;
    return { ...t, exercises: left === 1 ? gone.map(e => { if (e?.superset?.group !== group) return e; const { superset: _s, ...own } = e; return own; }) : gone };
  });
  const out = mapChanges(next, id, new Set([key(item.entryId), ...item.names]), change => change.templateId === undefined && next.templates.some(t => t?.templateId !== id && (t?.exercises ?? []).some(e => item.names.has(key(e?.exercise)))) ? [change] : []);
  return Array.isArray(out.acceptSuggestions) ? { ...out, acceptSuggestions: out.acceptSuggestions.filter(s => !new RegExp(`^(?:add_set|superset|hold:isolation):${id}:(?:.*\\D)?${item.entryId}(?!\\d)`).test(s)) } : out;
}
function pairUp(input, id, first, second) {
  return mapTemplate(input, id, t => {
    const superset = { group: 'T' + first.entryId, setupKey: `gm-${first.entryId}-${second.entryId}` }, at = t.exercises.findIndex(e => e?.entryId === first.entryId || e?.entryId === second.entryId), pair = [first, second].map(item => ({ ...t.exercises.find(e => e?.entryId === item.entryId), superset }));
    const rest = t.exercises.filter(e => e?.entryId !== first.entryId && e?.entryId !== second.entryId); rest.splice(at, 0, ...pair); return { ...t, exercises: rest };
  });
}

/**
 * input = the build input before circuits; build(input) → { compiled, circuits }; secondsOf(args) → Map(templateId → longest session in seconds);
 * problemsOf(state) → number of plan errors other than time. limit in minutes.
 * → { input, state, notes:[text], perTemplate, twin(input) } twin = the same set changes for the plan the weekly sets are compared with.
 */
export function fitToTime({ input: given, state, build, secondsOf, problemsOf, limit, resolve, rows, exclusions = [], preference = '', goal = '', wanted = () => false }) {
  let input = withEntryIds(given), notes = [], twins = [], tries = 0; const max = limit * 60, strength = /sił|strength/i.test(goal) && !/hipertrof|hypertroph|wytrzym|redukc/i.test(goal), mainRest = strength ? FIT_RULES.strengthRest : FIT_RULES.mainRest, perTemplate = new Map();
  const forbidden = supersetsForbidden(preference), seconds = own => secondsOf(own.compiled.args), over = () => [...seconds(state)].filter(([, value]) => value > max).map(([id]) => id);
  /** The main exercises of a template as they are now, with what the catalog and the compiled plan say about them. */
  const itemsOf = id => {
    const t = input.templates.find(row => row?.templateId === id), plan = state.compiled.args.sessionTemplates.find(row => row.templateId === id)?.plan, ring = new Set((state.circuits?.applied ?? []).filter(row => row.templateId === id).flatMap(row => row.stations.map(station => station.entryId)));
    const items = (t?.exercises ?? []).filter(isMain).map(raw => { const row = rowOf(resolve, raw.exercise), own = plan?.exercises.find(e => e.entryId === raw.entryId), traits = row ? exerciseTraits(row, 'main') : null, facts = row ? stationFacts(row) : null, work = (own?.sets ?? []).filter(set => set.dropSet !== true);
      return !row || !own ? null : { raw, row, own, traits, facts, entryId: raw.entryId, title: titleOf(row), sets: work.length, rest: Math.max(0, ...work.slice(0, hasDrop(raw) ? -1 : undefined).map(set => set.restSeconds ?? 0)), ring: ring.has(raw.entryId), group: raw.superset?.group ?? null, side: facts.accessory || facts.mat, wrist: ['wrist_curl', 'wrist_extension'].includes(traits.family), wanted: raw.requested === true || wanted(titleOf(row)), names: new Set([raw.entryId, raw.ref, raw.exercise, row.actionLibraryId, row.title, row.groupTitle].filter(value => value !== undefined).map(key)) }; }).filter(Boolean);
    const lead = items.find(item => !item.side) ?? items[0]; if (lead) lead.lead = true;
    return items;
  };
  const weekly = () => { const out = new Map(); for (const t of state.compiled.args.sessionTemplates) for (const e of t.plan?.exercises ?? []) if ((e.section ?? 'main') === 'main') { const row = rowOf(resolve, e.actionLibraryId), muscle = row && exerciseTraits(row, 'main').muscle; if (muscle) out.set(muscle, (out.get(muscle) ?? 0) + e.sets.filter(set => set.dropSet !== true).length); } return out; };
  const floorKept = item => !LARGE.has(item.traits.muscle) || (weekly().get(item.traits.muscle) ?? 0) - 1 >= FIT_RULES.largeWeeklySets;
  /** The exercise of the week that also trains the muscle of this one: { title, weak }, or null. Direct work first, then helpers with 3+ sets. */
  const helperOf = (id, item) => {
    const found = [];
    for (const t of state.compiled.args.sessionTemplates) for (const e of t.plan?.exercises ?? []) {
      if ((e.section ?? 'main') !== 'main' || (t.templateId === id && e.entryId === item.entryId)) continue;
      const row = rowOf(resolve, e.actionLibraryId); if (!row) continue; const c = exerciseTraits(row, 'main'), sets = e.sets.filter(set => set.dropSet !== true).length, title = titleOf(row), here = t.templateId === id ? 0 : 1;
      if (c.muscle === item.traits.muscle && sets >= 2) found.push({ title, rank: here }); else if (HELPERS[c.family]?.includes(item.traits.muscle) && sets >= 2) found.push({ title, rank: 2 + here }); else if (WEAK[c.family]?.includes(item.traits.muscle)) found.push({ title, rank: 4 + here, weak: true });
    }
    return found.sort((a, b) => a.rank - b.rank)[0] ?? null;
  };
  const partOf = item => MUSCLE_PL[item.traits.muscle] ?? 'ta partia';
  /** Isolations that can go: default wrist work first, then what the main lifts of the same session train anyway. */
  const dropped = (id, { weak = false, asked = false } = {}) => itemsOf(id).length < 2 ? [] : itemsOf(id).map((item, index) => ({ item, index })).filter(({ item }) => item.side && !item.lead && Boolean(item.wanted) === asked).map(row => ({ ...row, helper: helperOf(id, row.item) })).filter(({ helper }) => helper && (weak || !helper.weak))
    .sort((a, b) => Boolean(b.item.wrist) - Boolean(a.item.wrist) || (a.helper.rank ?? 0) - (b.helper.rank ?? 0) || b.index - a.index).map(({ item, helper }) => ({ next: () => without(input, id, item), twin: own => without(own, id, item), note: `bez ${item.title}${asked ? ', choć to Twoje życzenie: w tym czasie się nie mieści' : ''} (${partOf(item)} ${helper.weak ? 'trochę ' : ''}pracuje w: ${helper.title})`, gone: item.title }));
  const covered = item => { const left = (weekly().get(item.traits.muscle) ?? 0) - item.sets; return left >= (LARGE.has(item.traits.muscle) ? FIT_RULES.largeWeeklySets : 2); };

  const usedIds = () => new Set(input.templates.flatMap(t => (t?.exercises ?? []).filter(isObj).map(e => rowOf(resolve, e.exercise)?.actionLibraryId)));
  function twoSided(item) {
    const o = item.traits, used = usedIds(), keys = new Set([...used].map(id => { const row = rowOf(resolve, id); return row && exerciseTraits(row, 'main').key; })), accessories = new Set([...used].flatMap(id => rowOf(resolve, id)?.requiredAccessoryIds ?? []));
    if (!o.muscle || !o.family) return null;
    return rows.filter(row => row.kind !== undefined && !isReadGatedRow(row) && row.unilateral === false && !used.has(row.actionLibraryId) && Array.isArray(row.requiredAccessoryIds) && row.requiredAccessoryIds.every(id => accessories.has(id))).map(row => ({ row, c: exerciseTraits(row, 'main') }))
      .filter(({ row, c }) => c.family === o.family && c.muscle === o.muscle && c.region === o.region && c.kind === o.kind && c.loaded === o.loaded && c.statType === o.statType && !c.oneSideName && !c.alternating && !c.plyo && !c.combo && !c.behindNeck && !c.awkward && !keys.has(c.key) && catalogUnit(row) === catalogUnit(item.row) && !exclusions.some(rule => rule.blocks(c, o)))
      .map(hit => ({ ...hit, score: (hit.c.height === o.height ? 8 : 0) + (hit.c.position === o.position ? 6 : 0) + (hit.c.implement === o.implement ? 4 : 0) + (hit.c.supported ? 2 : 0) })).sort((a, b) => b.score - a.score || a.row.id - b.row.id || a.row.actionLibraryId - b.row.actionLibraryId)[0]?.row ?? null;
  }
  const swap = (id, item, row) => { const change = own => { const next = mapEntry(own, id, item.entryId, ({ title: _t, activity: _a, target: _g, instructions: _i, ...raw }) => ({ ...raw, exercise: row.actionLibraryId })), renamed = mapChanges(next, id, item.names, change => [{ ...change, templateId: id, exercise: item.entryId }, ...(change.templateId === undefined && own.templates.some(t => t?.templateId !== id && (t?.exercises ?? []).some(e => item.names.has(key(e?.exercise)))) ? own.templates.filter(t => t?.templateId !== id && (t?.exercises ?? []).some(e => item.names.has(key(e?.exercise)))).map(t => ({ ...change, templateId: t.templateId })) : [])]);
    return mapTemplate(renamed, id, t => Array.isArray(t.circuit?.stations) ? { ...t, circuit: { ...t.circuit, stations: t.circuit.stations.map(s => isObj(s) ? (item.names.has(key(s.exercise)) ? { ...s, exercise: row.actionLibraryId } : s) : item.names.has(key(s)) ? row.actionLibraryId : s) } } : t); }; return change(input); };
  const spec = (id, field, value) => own => mapTemplate(own, id, t => ({ ...t, circuit: { ...t.circuit, [field]: value } }));
  const circuitOf = id => input.templates.find(t => t?.templateId === id)?.circuit;
  const last = list => [...list].reverse();

  /** Steps in order of preference; each gives candidates { next, note, twin? }. */
  const steps = [
    id => itemsOf(id).filter(item => !item.group && !item.ring && item.raw.unilateral === undefined && !hasKg(item.raw) && exerciseIsUnilateral(item.own)).map(item => { const row = twoSided(item); return row && { next: () => swap(id, item, row), note: `${item.title} → ${titleOf(row)} (obie strony naraz)`, swapped: [item.title, titleOf(row)] }; }),
    id => { if (forbidden || (state.circuits?.applied ?? []).some(row => row.templateId === id)) return []; // a circuit stays the only block of its session
      const items = itemsOf(id), free = items.filter(item => !item.group && !item.ring && !item.lead && !hasDrop(item.raw) && item.facts.setup && !exerciseIsUnilateral(item.own)), out = [];
      if (new Set(items.map(item => item.ring ? 'ring' : item.group).filter(Boolean)).size >= 3) return [];
      for (let i = 0; i < free.length; i += 1) for (let j = i + 1; j < free.length; j += 1) { const a = free[i], b = free[j];
        if (a.sets !== b.sets || (!a.side && !b.side) || sharesMuscle(a.facts, b.facts) || !(a.facts.mat || b.facts.mat ? !(a.facts.bench || b.facts.bench) : a.facts.setup === b.facts.setup && sameBlockSetup(a.traits, b.traits))) continue;
        const [first, second] = a.rest <= b.rest ? [a, b] : [b, a]; out.push({ rank: (a.side && b.side ? 0 : 1000) - first.rest * first.sets, next: () => pairUp(input, id, first, second), note: `superseria ${first.title} + ${second.title} (bez zmiany ustawienia)` }); }
      return out.sort((x, y) => x.rank - y.rank); },
    id => [...(circuitOf(id)?.restAfterRoundSec > 60 ? [{ next: () => spec(id, 'restAfterRoundSec', 60)(input), note: 'obwód: 60 s przerwy po rundzie' }] : []), ...last(itemsOf(id)).filter(item => item.side && !item.ring && item.rest > FIT_RULES.isolationRest).map(item => ({ next: () => shorterRest(input, id, item, FIT_RULES.isolationRest), group: 'przerwy w izolacjach 60 s' }))],
    id => [...(circuitOf(id)?.rounds > 2 ? [{ next: () => spec(id, 'rounds', circuitOf(id).rounds - 1)(input), group: 'mniej rund obwodu' }] : []), ...last(itemsOf(id)).filter(item => item.side && !item.ring && item.sets > FIT_RULES.isolationSets && floorKept(item)).sort((a, b) => b.sets - a.sets).map(item => setsStep(id, item))],
    id => last(itemsOf(id)).filter(item => item.side && !item.lead && !item.wanted && itemsOf(id).length > 2 && covered(item)).map(item => ({ next: () => without(input, id, item), twin: own => without(own, id, item), note: `bez ${item.title} (ta partia pracuje w innym ćwiczeniu tygodnia)`, gone: item.title })),
    id => strength ? dropped(id) : [],
    id => last(itemsOf(id)).filter(item => !item.side && !item.ring && item.rest > mainRest).sort((a, b) => Boolean(a.lead) - Boolean(b.lead)).map(item => ({ next: () => shorterRest(input, id, item, mainRest), group: `przerwy w głównych ćwiczeniach ${mainRest} s` })),
    id => strength ? dropped(id, { weak: true }) : [],
    id => mainSets(id, FIT_RULES.mainKeep),
    id => dropped(id),
    id => dropped(id, { weak: true }),
    id => dropped(id, { weak: true, asked: true }),
    id => mainSets(id, FIT_RULES.mainSets),
    id => last(itemsOf(id)).filter(item => !item.lead && itemsOf(id).length > (item.side ? 1 : 2) && helperOf(id, item)).map(item => ({ next: () => without(input, id, item), twin: own => without(own, id, item), note: `bez ${item.title} (${partOf(item)} pracuje w: ${helperOf(id, item).title})`, gone: item.title }))
  ];
  // the lift with most sets gives first, so no main lift is cut to the bone next to a full one; the first lift of the session last
  function mainSets(id, floor) { return last(itemsOf(id)).filter(item => !item.side && !item.ring && item.sets > floor).sort((a, b) => b.sets - a.sets || Boolean(a.lead) - Boolean(b.lead)).map(item => setsStep(id, item)); }
  function setsStep(id, item) {
    const members = item.group ? itemsOf(id).filter(other => other.group === item.group) : [item], change = own => members.reduce((acc, member) => fewerSets(acc, id, member), own);
    return { next: () => change(input), twin: change, sets: members };
  }
  const equalRounds = args => args.sessionTemplates.every(t => (t.plan?.supersetBlocks ?? []).every(block => new Set(block.members.map(member => t.plan.exercises.find(e => e.entryId === member.exerciseId)?.sets.length)).size === 1));
  const problems = problemsOf(state);
  for (const id of over()) {
    const log = { notes: [], groups: new Set(), sets: new Map(), swaps: new Map() }, fits = () => (seconds(state).get(id) ?? 0) <= max;
    for (const step of steps) {
      const failed = new Set();
      for (let moved = true; moved && !fits() && tries < FIT_RULES.tries * input.templates.length;) {
        moved = false;
        for (const option of step(id).filter(Boolean)) {
          const label = option.note ?? option.group ?? ''; if (option.note && failed.has(label)) continue;
          const next = option.next(), trial = build(next, [...twins, ...(option.twin ? [option.twin] : [])]); tries += 1;
          if (!trial.compiled.args || problemsOf(trial) > problems || !equalRounds(trial.compiled.args) || (seconds(trial).get(id) ?? Infinity) >= (seconds(state).get(id) ?? 0) || [...seconds(trial)].some(([other, value]) => other !== id && value > Math.max(max, seconds(state).get(other) ?? 0))) { failed.add(label); continue; }
          input = next; state = trial; if (option.twin) twins.push(option.twin); moved = true;
          // an exercise swapped first and left out later is named once, by the name the user knows
          if (option.swapped) log.swaps.set(option.swapped[1], option.swapped[0]);
          if (option.gone && log.swaps.has(option.gone)) { const old = log.swaps.get(option.gone); log.notes = log.notes.filter(note => !note.startsWith(old + ' → ')); log.sets.delete(option.gone); option.note = option.note.replace(option.gone, () => old); }
          else if (option.gone) log.sets.delete(option.gone);
          if (option.gone) log.notes = log.notes.filter(note => !(note.startsWith('superseria ') && note.includes(option.gone)));
          if (option.note) log.notes.push(option.note); if (option.group) log.groups.add(option.group);
          for (const member of option.sets ?? []) log.sets.set(member.title, [log.sets.get(member.title)?.[0] ?? member.sets, member.sets - 1]);
          break;
        }
      }
      if (fits()) break;
    }
    const lines = [...log.notes, ...log.groups, ...[...log.sets].filter(([title]) => !log.notes.some(note => note.startsWith('bez ' + title))).map(([title, [from, to]]) => `${title} ${from} → ${to} serie`)];
    if (lines.length) { perTemplate.set(id, lines); notes.push(`${id}: ${lines.join(', ')}`); }
  }
  // sessions where something was left out or a main lift lost sets get no default wrist work afterwards
  return { input, state, notes, perTemplate, twins, left: over(), closed: new Set([...perTemplate].filter(([, lines]) => lines.some(line => /^bez | → \d+ serie$/.test(line))).map(([id]) => id)) };
}

/** The sentence for the user and, when even the shortest version is too long, the ways on. */
export function timeFitText({ notes, limit }) { return notes.length ? { changed: `Żeby zmieścić się w ${limit} min na sesję, skróciłem plan. ` + notes.join('; ') + '.', say: 'Powiedz to użytkownikowi jednym zdaniem obok planu. Dłuższa sesja przywraca pełną wersję: maxSessionMinutes.' } : null; }
export function timeQuestion({ minutes, limit, draftTemplates, blocks }) {
  const needed = Math.min(240, Math.ceil((minutes + 5) / 5) * 5) /* + room for the progress of later blocks */, call = args => ({ tool: 'gm_coach_build_cycle', arguments: args });
  const long = draftTemplates.filter(t => isObj(t) && Array.isArray(t.exercises)).sort((a, b) => b.exercises.filter(isMain).length - a.exercises.filter(isMain).length)[0], mains = (long?.exercises ?? []).filter(isMain), days = new Set(draftTemplates.map(t => t?.dayOffset)), free = [0, 1, 2, 3, 4, 5, 6].filter(day => !days.has(day)).sort((a, b) => gap(b, days) - gap(a, days))[0];
  const grouped = mains.some(e => e.superset || e.circuit), split = mains.length >= 2 && !grouped && free !== undefined && !(blocks ?? []).some(block => block?.templateIds?.length) ? mains.slice(Math.ceil(mains.length / 2)) : [];
  const newId = split.length ? [1, 2, 3, 4, 5].map(n => `${long.templateId}_${n + 1}`).find(id => !draftTemplates.some(t => t?.templateId === id)) : null;
  return { field: 'maxSessionMinutes', text: minutes > limit ? `Nawet najkrótsza sensowna wersja trwa ok. ${minutes} min, a limit to ${limit} min. Co wybierasz?` : `W ${limit} min mieści się tylko najkrótsza wersja, bez miejsca na progres w kolejnych blokach. Co wybierasz?`, options: [
    { value: 'longer', label: `Dłuższa sesja: do ${needed} min`, call: call({ maxSessionMinutes: needed }) },
    { value: 'extra_day', label: 'Dodatkowy dzień: podziel najdłuższą sesję na dwie', ...(newId ? { call: call({ templates: [{ templateId: long.templateId, exercises: split.map(e => ({ entryId: e.entryId, remove: true })) }, { templateId: newId, dayOffset: free, title: `${long.title ?? long.templateId} (część 2)`.slice(0, 80), exercises: split.map(({ entryId: _e, ...raw }) => raw), ...Object.fromEntries(['warmupOmittedReason', 'stretchingOmittedReason', 'rationale'].filter(name => long[name] !== undefined).map(name => [name, long[name]])) }] }) } : {}) }] };
}
const gap = (day, days) => Math.min(...[...days].filter(Number.isFinite).map(other => Math.min(Math.abs(day - other), 7 - Math.abs(day - other))), 9);
