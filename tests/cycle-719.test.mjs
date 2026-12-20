import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coachDisagreementFor, goalClass, goalSuggestionFor, planTypeSummary, sectionOptOut, warmupDecision, addMissingSections, compileBuildCycle, createCatalogResolver, runBuildCycle, buildCycleInputSchema, GOAL_PRESETS } from '../plugin/cycle-build.mjs';

// 719: plan type summary, goal suggestion from the coach's initiative, default warm-up/stretching (synthetic data only).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/build-cycle-704.json', import.meta.url), 'utf8'));
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const memoryStore = () => { const store = new Map(); let n = 0; return { save: async value => { const ref = String(++n).padStart(32, '0'); store.set(ref, structuredClone(value)); return { cycleDraftRef: ref, expiresAt: 'x' }; }, peek: async ref => store.get(ref) ?? null, get: async ref => store.get(ref) ?? null, alias: async () => {} }; };
const deps = profile => ({ resolveExercise: createCatalogResolver(fixture.catalog), draftStore: memoryStore(), overrideAuthorizes: code => code === 'science_gate', preview: async () => ({ cyclePreviewId: 'p'.repeat(32), expiresAt: 'x' }), profileData: async () => profile });
const set = (reps, percent1RM, rirTarget) => ({ unit: 'reps', reps, percent1RM, rirTarget, restSeconds: 120 });
const plan = sets => ({ totalWeeks: 6, blocks: [{}, {}, {}], deload: { week: 6 }, sessionTemplates: [{ templateId: 'A', plan: { exercises: [{ section: 'main', title: 'Squat', sets }] } }] });

test('719/1: goalClass reads Polish and English goals; presets map back to their class', () => {
  assert.equal(goalClass('Hipertrofia i budowa masy mięśniowej'), 'hypertrophy');
  assert.equal(goalClass('Siła maksymalna'), 'strength');
  assert.equal(goalClass('Wytrzymałość siłowa'), 'endurance');
  assert.equal(goalClass('Siła i hipertrofia'), 'mixed');
  assert.equal(goalClass(''), null);
  for (const [key, label] of Object.entries(GOAL_PRESETS)) assert.equal(goalClass(label), key);
});

test('719/2: planTypeSummary is derived from the doses (type, how) and the given context (why), mismatch named', () => {
  const strength = planTypeSummary(plan([set(4, 85, 2), set(4, 85, 2), set(5, 82, 2)]), { goal: 'Siła maksymalna' });
  assert.equal(strength.type, 'siłowy');
  assert.match(strength.how, /powt\. 4–5/); assert.match(strength.how, /%1RM 82–85/); assert.match(strength.how, /RIR 2/); assert.match(strength.how, /deload tydz\. 6/);
  assert.equal(strength.mismatch, undefined);
  const hyper = planTypeSummary(plan([set(10, 70, 2), set(12, 66, 1)]), { goal: 'Siła maksymalna', previousPlans: [{ name: 'Plan A' }], maxSessionMinutes: 60 });
  assert.equal(hyper.type, 'hipertroficzny');
  assert.match(hyper.mismatch, /hipertroficzny.*siłowy/);
  assert.match(hyper.why, /kontynuacja poprzedniego planu \(Plan A\)/); assert.match(hyper.why, /limit 60 min/);
  assert.equal(planTypeSummary(plan([set(5, 85, 2), set(12, 66, 2)]), {}).type, 'mieszany');
  assert.equal(planTypeSummary({ sessionTemplates: [{ templateId: 'A', plan: { exercises: [{ section: 'main', title: 'Plank', sets: [{ unit: 'sec', durationSeconds: 40 }] }] } }] }, {}).type, 'wytrzymałościowy');
  assert.match(planTypeSummary(plan([set(8, 75, 2)]), {}).why, /brak celu/);
});

test('719/3: goalSuggestionFor proposes from data only, once, never for the current goal or after a goal key was accepted', () => {
  assert.equal(goalSuggestionFor({ goal: 'Hipertrofia', profileGoal: 'Siła' }).id, 'goal:strength');
  assert.equal(goalSuggestionFor({ goal: 'Hipertrofia', profileGoal: 'Hipertrofia' }), null);
  assert.equal(goalSuggestionFor({ goal: 'Hipertrofia', progressionHeld: 4, mainExercises: 8 }).id, 'goal:strength');
  assert.equal(goalSuggestionFor({ goal: 'Hipertrofia', progressionHeld: 2, mainExercises: 8 }), null);
  assert.equal(goalSuggestionFor({ goal: 'Siła', maxSessionMinutes: 35 }).id, 'goal:mixed');
  assert.equal(goalSuggestionFor({ goal: 'Hipertrofia', profileGoal: 'Siła', accepted: ['goal:hypertrophy'] }), null);
  assert.ok(new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern).test('goal:mixed'));
  assert.ok(!new RegExp(buildCycleInputSchema.properties.acceptSuggestions.items.pattern).test('goal:anything'));
});

test('719/4: build_cycle preview ≤12 KB carries planTypeSummary; goalSuggestion offered, not applied; accepted key recomputes the goal', async () => {
  const d = deps({ primaryGoal: 'Siła maksymalna' });
  const r = await runBuildCycle(structuredClone(fixture.input), d);
  assert.equal(r.status, 'preview');
  assert.ok(bytes(r) <= 12_000, 'preview ' + bytes(r));
  assert.equal(r.planTypeSummary.type, 'hipertroficzny');
  assert.match(r.planTypeSummary.why, /w profilu: siłowy/);
  assert.equal(typeof r.planTypeSummary.warmup, 'string');
  assert.match(r.nextAction, /planTypeSummary/);
  assert.equal(r.needsAttention.goalSuggestion.id, 'goal:strength');
  assert.match(r.needsAttention.goalSuggestion.instruction, /Nigdy automatycznie/);
  const again = await runBuildCycle({ cycleDraftRef: r.cycleDraftRef, acceptSuggestions: ['goal:strength'] }, d);
  assert.ok(JSON.stringify(again).includes('"suggestion":"goal:strength"'), JSON.stringify(again.autoFixesNew ?? again.autoFixes));
  assert.equal(again.needsAttention?.goalSuggestion, undefined);
  assert.match(again.planTypeSummary.why, /cel: Siła/);
});

test('719/5: sections are on by default (new plan, timed-only main) and off only by an explicit opt-out', async () => {
  const resolve = id => ({ 1: { status: 'resolved', actionLibraryId: 1, title: 'Bodyweight Plank' }, 2: { status: 'resolved', actionLibraryId: 2, title: 'Side Plank' } })[id] ?? { status: 'unknown' };
  resolve.recoveryRows = [{ actionLibraryId: 50, title: 'Dynamic Hip Mobility' }, { actionLibraryId: 60, title: 'Chest Stretch' }];
  const input = { templates: [{ templateId: 'A', exercises: [{ exercise: 1, durationSec: 40, sets: 3 }, { exercise: 2, durationSec: 30, sets: 2 }] }] };
  const on = await addMissingSections(structuredClone(input), { resolveExercise: resolve });
  assert.deepEqual(on.input.templates[0].exercises.filter(e => e.section).map(e => [e.section, e.exercise]), [['warmup', 50], ['stretching', 60]]);
  assert.match(warmupDecision(on.autoFixes), /dodane domyślnie w 1 sesjach \(catalog_default\)/);
  const declined = sectionOptOut(structuredClone(input), { warmupPreference: 'decline', stretchingPreference: 'yes' });
  assert.equal(declined.templates[0].warmupOmittedReason, 'profil: warmupPreference=decline');
  assert.equal(declined.templates[0].stretchingOmittedReason, undefined);
  const off = await addMissingSections(declined, { resolveExercise: resolve });
  assert.deepEqual(off.input.templates[0].exercises.filter(e => e.section).map(e => e.section), ['stretching']);
  assert.equal(sectionOptOut(structuredClone(input), { warmupPreference: 'ask' }).templates[0].warmupOmittedReason, undefined);
  assert.equal(sectionOptOut({ ...structuredClone(input), stretchingOmittedReason: 'nie chcę' }, null).templates[0].stretchingOmittedReason, 'nie chcę');
  assert.ok(buildCycleInputSchema.properties.warmupOmittedReason);
});

test('719/6: warm-up decision names graded ramp-up sets or why there are none', () => {
  assert.match(warmupDecision([{ code: 'warmup_ramp_graded', title: 'Belt Squat', to: '8/5/3 powt. × 24/36/48 kg' }]), /stopniowane: Belt Squat 8\/5\/3/);
  assert.match(warmupDecision([]), /Smart RM dobiera kg/);
  const compiled = compileBuildCycle(structuredClone(fixture.input), { resolveExercise: createCatalogResolver(fixture.catalog) });
  assert.equal(typeof warmupDecision(compiled.autoFixes, compiled.args), 'string');
});

test('719/7: tone rule (trainer, plain language, light humour, clickable next step) in all skill entrypoints; coach skill names 719 rules', () => {
  for (const file of ['../plugin/SKILL.md', '../plugin/skills/speediance-coach/SKILL.md', '../plugin/skills/training-science/SKILL.md', '../plugin/skills/coach/SKILL.md']) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const fragment of ['## Ton', 'doświadczony trener personalny', 'po ludzku', 'lekkim humorem i dystansem', 'bez infantylizmu', 'klikalnym następnym krokiem']) assert.ok(text.includes(fragment), file + ': ' + fragment);
    assert.ok(!text.includes('\r'), file);
  }
  const coach = readFileSync(new URL('../plugin/skills/coach/SKILL.md', import.meta.url), 'utf8');
  for (const fragment of ['`planTypeSummary`', '`needsAttention.goalSuggestion`', 'goal:<preset>', 'Nigdy automatycznie', 'Rozgrzewka i rozciąganie są domyślnie', '`planTypeSummary.warmup`']) assert.ok(coach.includes(fragment), fragment);
});
test('719/8: coachDisagreement names doses against the goal and a declined deload with a better option; the plan itself is untouched', () => {
  const args = plan([set(12, 66, 2), set(12, 66, 2)]);
  const before = JSON.stringify(args);
  const d = coachDisagreementFor(args, { goal: 'Siła maksymalna' });
  assert.match(d.items[0].issue, /hipertroficzny.*siłowy/);
  assert.deepEqual(d.options, ['zostań przy propozycji trenera', 'zrób po mojemu']);
  assert.equal(JSON.stringify(args), before);
  const noDeload = { ...plan([set(10, 70, 2)]), deload: undefined };
  assert.match(coachDisagreementFor(noDeload, { goal: 'Hipertrofia', deload: { strategy: 'user-declined' } }).items[0].issue, /bez deloadu/);
  assert.equal(coachDisagreementFor(plan([set(10, 70, 2)]), { goal: 'Hipertrofia' }), null);
  for (const file of ['../plugin/SKILL.md', '../plugin/skills/speediance-coach/SKILL.md', '../plugin/skills/training-science/SKILL.md', '../plugin/skills/coach/SKILL.md']) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const fragment of ['Nie przytakuj', 'lepszą alternatywą', '„zostań przy mojej propozycji”', '„zrób po mojemu”', 'Ostatnie słowo należy do użytkownika', 'nie odmawiaj', 'jawnie zapisz odstępstwo']) assert.ok(text.includes(fragment), file + ': ' + fragment);
  }
});