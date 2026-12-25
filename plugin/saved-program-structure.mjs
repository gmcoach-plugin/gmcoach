// 698 (błąd 3 z 1.0.697): jawna struktura zapisanego planu/cyklu z odczytu szablonów, aby kontynuacja
// nie musiała odtwarzać bloków, deloadu, progresji i technik. Czysta funkcja tylko do odczytu: nie jest
// oceną naukową, nie autoryzuje zapisu i nie zgaduje wartości, których Speediance nie przechowuje (np. RIR).
import { savedCircuits } from './circuit-training.mjs';
const DELOAD_RE = /\b(?:deload|odci[aą][zż]\w*|regeneracj\w*|recovery)\b/iu;
const WEEK_RE = /(?:^|[\s_-])(?:W|WK|Week|Tydz(?:ie[nń])?\.?|T)\s*0?(\d{1,2})(?=$|[\s_-])/iu;
const BLOCK_RE = /(?:^|[\s_-])(?:B|Blok|Block)\s*0?(\d{1,2})(?=$|[\s_-])/iu;
const SHORT_REST = 15;

export function parseSavedProgramName(name) {
  const text = String(name ?? '').trim();
  const week = WEEK_RE.exec(text);
  const block = BLOCK_RE.exec(text);
  const deload = DELOAD_RE.test(text);
  let label = text;
  if (week) label = label.replace(week[0], ' ');
  if (block) label = label.replace(block[0], ' ');
  label = label.replace(DELOAD_RE, ' ').replace(/\s+/gu, ' ').trim();
  const prefix = week ? text.slice(0, week.index).trim() : null;
  const session = week ? text.slice(week.index + week[0].length).replace(DELOAD_RE, ' ').replace(BLOCK_RE, ' ').replace(/\s+/gu, ' ').trim() : label;
  return { name: text, week: week ? Number(week[1]) : null, block: block ? Number(block[1]) : null, deload, planPrefix: prefix, sessionLabel: session || label || text };
}

const num = value => { const n = Number(String(value ?? '').replace(',', '.').match(/-?\d+(?:\.\d+)?/u)?.[0]); return Number.isFinite(n) ? n : null; };
const setDose = set => ({ unit: set.unit ?? 'unknown', work: set.rawWorkValue ?? set.displayDose ?? null, load: set.displayLoad ?? null, loadUnit: set.loadUnit ?? null,
  restSeconds: Number.isFinite(set.restSeconds) ? set.restSeconds : null, side: set.sideLabel ?? set.side ?? null, mode: set.resistanceModeName ?? (set.sportModeCode ?? null), loadType: set.loadType ?? null });

function exerciseTechniques(exercise, next) {
  const sets = exercise.sets ?? [];
  const out = [];
  const sides = new Set(sets.map(s => s.sideLabel ?? s.side).filter(v => v !== undefined && v !== null && v !== '' && v !== 0 && v !== '0'));
  if (sides.size) out.push({ technique: 'unilateral', evidence: 'saved side codes: ' + [...sides].join(', ') });
  const modes = new Set(sets.map(s => s.resistanceModeName).filter(Boolean));
  const nonStandard = [...modes].filter(m => !/^(standard|standardowy|normal|constant|stały)$/iu.test(String(m)));
  if (nonStandard.length) out.push({ technique: 'resistance_mode', modes: [...modes], evidence: 'saved resistance mode per set' });
  for (let i = 1; i < sets.length; i += 1) {
    const prevLoad = num(sets[i - 1].displayLoad), load = num(sets[i].displayLoad);
    if (prevLoad !== null && load !== null && load < prevLoad && Number.isFinite(sets[i - 1].restSeconds) && sets[i - 1].restSeconds <= SHORT_REST) {
      out.push({ technique: 'drop_set', inferred: true, fromSet: i, evidence: `load ${sets[i - 1].displayLoad} -> ${sets[i].displayLoad} after ${sets[i - 1].restSeconds}s rest` });
      break;
    }
  }
  const last = sets.at(-1);
  if (next && Number.isFinite(last?.restSeconds) && last.restSeconds <= SHORT_REST) {
    out.push({ technique: 'superset', inferred: true, with: next.name ?? next.exerciseName ?? null, evidence: `rest ${last.restSeconds}s before next exercise` });
  }
  return out;
}

function changedFields(a, b) {
  if (!a || !b) return null;
  const fields = [];
  if (a.setCount !== b.setCount) fields.push('sets');
  for (const [field, pick] of [['reps_or_seconds', s => s.work + ':' + s.unit], ['load', s => s.load], ['rest', s => s.restSeconds], ['mode', s => s.mode], ['side', s => s.side]]) {
    const n = Math.min(a.sets.length, b.sets.length); // set-count change is reported once as "sets"
    if (JSON.stringify(a.sets.slice(0, n).map(pick)) !== JSON.stringify(b.sets.slice(0, n).map(pick))) fields.push(field);
  }
  return fields;
}

/** Structure of 1..n saved programs (usually one template per session-week). */
export function analyzeSavedProgramStructure(programs) {
  const rows = (Array.isArray(programs) ? programs : []).map(program => ({ program, parsed: parseSavedProgramName(program?.name) }));
  const weeks = [...new Set(rows.map(r => r.parsed.week).filter(w => w !== null))].sort((a, b) => a - b);
  const weekRows = weeks.map(week => {
    const inWeek = rows.filter(r => r.parsed.week === week);
    return { week, deload: inWeek.some(r => r.parsed.deload), block: inWeek.find(r => r.parsed.block !== null)?.parsed.block ?? null,
      sessions: inWeek.map(r => ({ code: r.program.code, name: r.program.name, sessionLabel: r.parsed.sessionLabel, deload: r.parsed.deload })) };
  });
  // Exercise signature per session label and week: blocks are runs of working weeks with the same exercise selection.
  const signature = week => JSON.stringify(rows.filter(r => r.parsed.week === week).map(r => [r.parsed.sessionLabel, (r.program.exercises ?? []).map(e => `${e.groupId}:${e.actionLibraryId}`)]).sort());
  const blocks = [];
  for (const w of weekRows) {
    if (w.deload) { blocks.push({ kind: 'deload', weeks: [w.week], source: 'name' }); continue; }
    const declared = w.block;
    const current = blocks.at(-1);
    const sameDeclared = declared !== null && current?.declaredBlock === declared;
    const sameSelection = declared === null && current?.kind === 'working' && current.declaredBlock === null && signature(current.weeks.at(-1)) === signature(w.week) && current.weeks.at(-1) === w.week - 1;
    if (current?.kind === 'working' && (sameDeclared || sameSelection)) current.weeks.push(w.week);
    else blocks.push({ kind: 'working', weeks: [w.week], declaredBlock: declared, source: declared !== null ? 'name' : 'inferred-exercise-selection' });
  }
  blocks.forEach((b, i) => { b.index = i + 1; });

  const progression = [];
  const labels = [...new Set(rows.map(r => r.parsed.sessionLabel))];
  for (const label of labels) {
    const byWeek = rows.filter(r => r.parsed.sessionLabel === label).sort((a, b) => (a.parsed.week ?? 0) - (b.parsed.week ?? 0));
    const keys = new Map();
    for (const r of byWeek) {
      const seen = new Map();
      (r.program.exercises ?? []).forEach((exercise, index, list) => {
        const id = `${exercise.groupId}:${exercise.actionLibraryId}`;
        const occurrence = (seen.get(id) ?? 0) + 1; seen.set(id, occurrence);
        const key = id + '#' + occurrence;
        if (!keys.has(key)) keys.set(key, { sessionLabel: label, groupId: exercise.groupId ?? null, actionLibraryId: exercise.actionLibraryId ?? null, occurrence, name: exercise.name ?? null, weeks: [], techniques: [] });
        const entry = keys.get(key);
        const sets = (exercise.sets ?? []).map(setDose);
        // 733: an earlier position of an exercise repeated later in the same template, lighter (or before Smart RM) = ramp-up sets.
        const later = list.slice(index + 1).find(other => other.actionLibraryId === exercise.actionLibraryId && other.groupId === exercise.groupId);
        const maxLoad = e => Math.max(...(e.sets ?? []).map(set => num(set.displayLoad)).filter(v => v !== null), -Infinity);
        if (later && maxLoad(exercise) > -Infinity && (maxLoad(exercise) < maxLoad(later) || maxLoad(later) === -Infinity || (later.sets ?? []).some(set => /smart/i.test(String(set.loadType ?? ''))))) { entry.role = 'ramp_up'; entry.label = 'Serie wstępne'; }
        entry.weeks.push({ week: r.parsed.week, deload: r.parsed.deload, code: r.program.code, order: index + 1, setCount: sets.length, sets, rirTarget: 'not_stored_in_speediance_template' });
        for (const t of exerciseTechniques(exercise, list[index + 1])) if (!entry.techniques.some(x => x.technique === t.technique)) entry.techniques.push({ ...t, week: r.parsed.week });
      });
    }
    for (const entry of keys.values()) {
      entry.weeks.forEach((w, i) => { if (i) w.changedFromPreviousWeek = changedFields(entry.weeks[i - 1], w); });
      progression.push(entry);
    }
  }
  const working = weekRows.filter(w => !w.deload);
  const lastWorking = working.at(-1) ?? null;
  const deloadWeeks = weekRows.filter(w => w.deload).map(w => w.week);
  // 745: 3-6 exercises, one set each, repeated in the same order = a circuit (a single round cannot be told from ordinary sets)
  const circuits = rows.flatMap(({ program, parsed }) => savedCircuits(program?.exercises).map(circuit => ({ code: program.code, name: program.name, week: parsed.week, ...circuit })));
  const techniquesUsed = [...new Set([...progression.flatMap(p => p.techniques.map(t => t.technique)), ...(circuits.length ? ['circuit'] : [])])];
  return {
    version: 1,
    programCount: rows.length,
    weeksObserved: weeks,
    unparsedPrograms: rows.filter(r => r.parsed.week === null).map(r => ({ code: r.program?.code ?? null, name: r.program?.name ?? null })),
    weeks: weekRows,
    blocks,
    ...(circuits.length ? { circuits } : {}),
    deload: { weeks: deloadWeeks, present: deloadWeeks.length > 0, afterLastWorkingWeek: lastWorking ? deloadWeeks.some(w => w > lastWorking.week) : null },
    progression,
    techniquesUsed,
    suggestedBaseline: lastWorking
      ? { week: lastWorking.week, programCodes: lastWorking.sessions.map(s => s.code), reason: 'Ostatni roboczy tydzień przed deloadem w odczytanych szablonach; potwierdź wykonanie z historii (gm_coach_get_completed_session_details) przed progresją.' }
      : null,
    coverage: weeks.length && rows.every(r => r.parsed.week !== null) ? 'requested-programs' : 'partial-names-unparsed',
    limitations: [
      'Struktura obejmuje tylko szablony podane w tym wywołaniu (najwyżej 4 kody); dla całego cyklu odczytaj pozostałe tygodnie kolejnymi wywołaniami.',
      'Tygodnie, bloki i deload wynikają z nazw szablonów lub z niezmienionego doboru ćwiczeń; to nie są metadane Speediance.',
      'RIR nie jest zapisywany w szablonie Speediance; superserie i dropsety oznaczone inferred=true wynikają z krótkich przerw i spadku obciążenia.'
    ],
    readOnly: true, scientificApproval: false, writeAuthorized: false
  };
}
