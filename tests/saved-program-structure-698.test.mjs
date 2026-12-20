import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeSavedProgramStructure, parseSavedProgramName } from '../plugin/saved-program-structure.mjs';

// 698 (błąd 3 z 1.0.697): odczyt zapisanego planu zwraca jawnie tygodnie/bloki, deload, progresję
// ćwiczeń między tygodniami, techniki i punkt startowy kontynuacji (ostatni tydzień roboczy przed deloadem).
const set = (reps, load, rest, extra = {}) => ({ set: 1, unit: 'reps', rawWorkValue: String(reps), displayDose: reps + ' powt.', displayLoad: load, loadUnit: 'kg', restSeconds: rest, side: 0, sideLabel: null, loadType: 'static', resistanceModeName: 'Standard', ...extra });
const bench = (reps, load, n = 3) => ({ groupId: 235, actionLibraryId: 424958774411265, name: 'Incline Barbell Bench Press', sets: Array.from({ length: n }, () => set(reps, load, 120)) });
const fly = { groupId: 465, actionLibraryId: 900, name: 'Cable Fly', sets: [set(12, '15 kg', 10)] };
const row = { groupId: 777, actionLibraryId: 901, name: 'Single Arm Row', sets: [set(10, '20 kg', 10, { side: 1, sideLabel: 'Lewa' }), set(10, '20 kg', 90, { side: 2, sideLabel: 'Prawa' })] };
const curl = { groupId: 888, actionLibraryId: 902, name: 'Curl', sets: [set(10, '20 kg', 10), set(8, '15 kg', 60, { resistanceModeName: 'Eccentric' })] };
const program = (code, name, exercises) => ({ code, name, exercises });
const programs = [
  program('c1', 'HYP GM1 W1 GA', [bench(8, '60 kg'), fly, row, curl]),
  program('c2', 'HYP GM1 W2 GA', [bench(9, '60 kg'), fly, row, curl]),
  program('c3', 'HYP GM1 W5 GA', [bench(10, '62.5 kg', 4), fly, row, curl]),
  program('c4', 'HYP GM1 W6 GA DELOAD', [bench(8, '50 kg', 2), fly, row, curl])
];

test('698: names parse into week, session label and deload', () => {
  assert.deepEqual(parseSavedProgramName('HYP GM1 W6 DB DELOAD'), { name: 'HYP GM1 W6 DB DELOAD', week: 6, block: null, deload: true, planPrefix: 'HYP GM1', sessionLabel: 'DB' });
  assert.equal(parseSavedProgramName('HYP GM1 W5 GA').sessionLabel, 'GA');
  assert.equal(parseSavedProgramName('Push B2 W3').block, 2);
});

test('698: structure exposes weeks, blocks, deload, progression, techniques and baseline', () => {
  const s = analyzeSavedProgramStructure(programs);
  assert.deepEqual(s.weeksObserved, [1, 2, 5, 6]);
  assert.deepEqual(s.deload, { weeks: [6], present: true, afterLastWorkingWeek: true });
  assert.deepEqual(s.blocks.map(b => [b.kind, b.weeks]), [['working', [1, 2]], ['working', [5]], ['deload', [6]]], 'non-consecutive weeks start a new block');
  assert.deepEqual(s.suggestedBaseline.week, 5);
  assert.deepEqual(s.suggestedBaseline.programCodes, ['c3']);
  const b = s.progression.find(p => p.groupId === 235);
  assert.deepEqual(b.weeks.map(w => [w.week, w.setCount, w.sets[0].work, w.sets[0].load, w.sets[0].restSeconds]), [[1, 3, '8', '60 kg', 120], [2, 3, '9', '60 kg', 120], [5, 4, '10', '62.5 kg', 120], [6, 2, '8', '50 kg', 120]]);
  assert.deepEqual(b.weeks[1].changedFromPreviousWeek, ['reps_or_seconds']);
  assert.deepEqual(b.weeks[2].changedFromPreviousWeek, ['sets', 'reps_or_seconds', 'load']);
  assert.equal(b.weeks[0].rirTarget, 'not_stored_in_speediance_template');
  for (const t of ['superset', 'unilateral', 'drop_set', 'resistance_mode']) assert.ok(s.techniquesUsed.includes(t), t);
  assert.equal(s.progression.find(p => p.groupId === 465).techniques.find(t => t.technique === 'superset').with, 'Single Arm Row');
  assert.ok(s.progression.find(p => p.groupId === 888).techniques.some(t => t.technique === 'drop_set' && t.inferred));
  assert.equal(s.readOnly, true); assert.equal(s.scientificApproval, false); assert.equal(s.writeAuthorized, false);
});

test('698: unparsed names are reported, not guessed', () => {
  const s = analyzeSavedProgramStructure([program('x', 'Moj trening', [bench(8, '60 kg')])]);
  assert.deepEqual(s.unparsedPrograms, [{ code: 'x', name: 'Moj trening' }]);
  assert.equal(s.suggestedBaseline, null);
  assert.equal(s.coverage, 'partial-names-unparsed');
});

test('698: gm_coach_get_saved_plan_baselines adds programStructure additively', async () => {
  const source = await readFile(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf("    case 'gm_coach_get_saved_plan_baselines':");
  const end = source.indexOf("    case 'gm_coach_prepare_plan_inputs':", start);
  const branch = source.slice(start, end);
  const byCode = Object.fromEntries(programs.map(p => [p.code, p]));
  const deps = {
    cycleExactKeys: () => {}, resolveProfile: async v => v, readProfileConfig: async () => ({ config: { deviceType: 1 } }),
    assertUnitMemoryAccountBinding: () => ({ id: 'stable' }), readSavedCustomTemplatesForRead: async () => ({ templates: [] }),
    speedianceApiRequest: () => { throw Error('unexpected transport'); },
    getSavedTemplateByCode: async (_p, _t, code) => ({ code, name: byCode[code].name }),
    assertUnitMemoryAccountCurrent: async () => {},
    buildReadableSavedTemplate: async template => ({ displayWeightUnit: 'kg', exerciseCatalogRead: { status: 'complete' },
      exercises: byCode[template.code].exercises.map(e => ({ exerciseId: e.groupId, actionLibraryId: e.actionLibraryId, exerciseName: e.name, exerciseNameStatus: 'confirmed-catalog', loadType: 'static', sets: e.sets })) }),
    savedTemplateDigest: () => 'a'.repeat(64), analyzeSavedProgramStructure
  };
  const dispatch = new Function(...Object.keys(deps), `return async (args)=>{switch('gm_coach_get_saved_plan_baselines'){${branch}}}`)(...Object.values(deps));
  const result = await dispatch({ profile: 'synthetic', program_codes: ['c1', 'c2', 'c3', 'c4'] });
  assert.equal(result.programs.length, 4, 'existing output kept');
  assert.equal(result.programStructure.suggestedBaseline.week, 5);
  assert.deepEqual(result.programStructure.deload.weeks, [6]);
  assert.match(result.note, /suggestedBaseline/);
  const identity = await dispatch({ profile: 'synthetic', program_codes: ['c1'], output_view: 'identity' });
  assert.equal(identity.programStructure, undefined, 'identity view unchanged');
});
