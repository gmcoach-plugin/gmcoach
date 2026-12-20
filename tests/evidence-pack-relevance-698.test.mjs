import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareEvidencePack, sourceCategoryRelevance, alternativeResearchContext } from '../plugin/evidence-pack.mjs';
import { validateEvidenceExcerptAnchors } from '../plugin/training-evidence.mjs';

// 698 (błąd 5 z 1.0.697): paczka dowodów nie może automatycznie wiązać źródeł, które nie dotyczą kategorii
// (dzieci/młodzież, suplementacja konopi, zginacze łokcia dla rozciągania). Lepsze źródło z jednego
// ograniczonego dodatkowego wyszukiwania jest wybierane; brak trafienia zostaje jawnie nierozstrzygnięty.
const GENERIC = 'Twenty four trained young adults completed eight weeks of supervised resistance training with progressive overload. Higher weekly training volume produced greater muscle hypertrophy than lower volume protocols in these participants. Training frequency of two sessions per week per muscle group was sufficient for strength gains. Loads between sixty and eighty five percent of one repetition maximum increased maximal strength similarly. Longer rest intervals between sets preserved repetition performance and total volume across sessions. Exercise order with multi joint movements first improved performance of the subsequent single joint exercises. Repetitions in reserve ratings provided a practical estimate of proximity to muscular failure during sets. Planned deload weeks and periodized progression reduced fatigue while maintaining strength adaptations over time. Eccentric and concentric resistance modes produced comparable hypertrophy when total work was equated between groups.';
const RECORDS = {
  'pubmed:1': { title: 'Resistance training variables in trained adults.', abstract: GENERIC },
  'pubmed:2': { title: 'Canadian Society for Exercise Physiology position paper: resistance training in children and adolescents.', abstract: 'Programs appropriate for children and adolescents involve a proper warm-up, cool-down, and qualified supervision during every session.' },
  'pubmed:3': { title: 'Comparison between concentric-only, eccentric-only, and concentric-eccentric resistance training of the elbow flexors.', abstract: 'The training group participants performed dominant arm elbow flexor resistance training twice weekly for five weeks.' },
  'pubmed:4': { title: 'Effects of hemp supplementation during resistance training in trained young adults.', abstract: 'Our purpose was to investigate the effects of hemp supplementation on recovery and fatigue during resistance training.' },
  'pubmed:5': { title: 'The effectiveness of post-exercise stretching in recovery of strength and range of motion.', abstract: 'Post-exercise static stretching did not impair strength recovery and maintained range of motion in healthy adults after training.' }
};
const exercise = {
  id: 42, title: 'Wyciskanie na klatkę', loadType: 'profile-auto',
  strengthAnchor: { oneRepMax: 100, unit: 'kg', source: 'saved-profile' },
  sets: [{ unit: 'reps', reps: 8, rirTarget: 2, calculatedLoad: 80, loadUnit: 'kg', loadEstimate: { prescribedReps: 8, targetPercent1RM: 0.8, method: 'reference-client-speediance-vbt-anchor-interpolation' }, mode: 1, rest: 75 }]
};
const warmup = { status: 'omitted_user_preference', omissionReason: 'Użytkownik poprosił o pominięcie rozgrzewki.', items: [] };
const postWorkoutStretching = { status: 'included', items: [{ target: 'klatka', method: 'static', dosage: '30 s', instructions: 'Spokojnie' }] };
const CONTEXT = 'hypertrophy trained adults';
const followUps = searches => searches.filter(s => !s.queries.every(q => q.query === CONTEXT));
const STRETCH = new Set(['stretching_mobility', 'post_workout_stretching', 'post_workout_stretching_item']);

function fakeResearch({ secondRoundHasStretching = true } = {}) {
  const searches = [];
  const search = async (input) => {
    searches.push(input);
    const round = input.queries.every(q => q.query === CONTEXT) ? 1 : 2;
    const queries = input.queries.map(q => {
      let ids;
      if (round === 1) ids = STRETCH.has(q.category) ? ['pubmed:2', 'pubmed:3'] : q.category === 'recovery_context' ? ['pubmed:4'] : ['pubmed:1'];
      else ids = STRETCH.has(q.category) && secondRoundHasStretching ? ['pubmed:5', 'pubmed:2'] : ['pubmed:4'];
      return { category: q.category, query: q.query, sourceIds: ids };
    });
    const used = [...new Set(queries.flatMap(q => q.sourceIds))];
    return { batchId: 'batch-' + searches.length, queries, sources: used.map(id => ({ id, ...RECORDS[id], year: 2022, url: 'https://pubmed.ncbi.nlm.nih.gov/' + id.slice(7) + '/' })) };
  };
  return { trainingResearch: { search }, searches };
}

test('698: relevance rejects other populations, supplements and off-topic records', () => {
  assert.equal(sourceCategoryRelevance(RECORDS['pubmed:2'], 'post_workout_stretching', 'hypertrophy trained adults').reason, 'population_mismatch');
  assert.equal(sourceCategoryRelevance(RECORDS['pubmed:4'], 'recovery_context', 'hypertrophy trained adults').reason, 'intervention_mismatch');
  assert.equal(sourceCategoryRelevance(RECORDS['pubmed:3'], 'stretching_mobility', 'hypertrophy trained adults').reason, 'category_terms_absent');
  assert.equal(sourceCategoryRelevance(RECORDS['pubmed:5'], 'post_workout_stretching', 'hypertrophy trained adults').ok, true);
  assert.equal(sourceCategoryRelevance(RECORDS['pubmed:2'], 'post_workout_stretching', 'children and adolescents training').ok, true, 'explicit youth context keeps youth sources');
  assert.equal(alternativeResearchContext('recovery_deload', 'hypertrophy'), 'deload');
  assert.equal(alternativeResearchContext('recovery_deload', 'deload'), 'adults');
});

test('698: poorly matching sources are never bound; one bounded re-search finds a better source', async () => {
  const { trainingResearch, searches } = fakeResearch();
  const pack = await prepareEvidencePack({ exercises: [exercise], warmup, postWorkoutStretching, recoveryContext: { status: 'declined', contextDigest: 'abc123' }, context: 'hypertrophy trained adults' }, { trainingResearch });
  assert.equal(followUps(searches).length, 1, 'exactly one automatic follow-up search');
  assert.ok(followUps(searches)[0].queries.length <= 16);
  assert.deepEqual(followUps(searches)[0].queries.find(q => q.category === 'post_workout_stretching'), { category: 'post_workout_stretching', query: 'stretching' });
  const used = new Set(pack.evidence.map(e => e.researchSourceId));
  for (const bad of ['pubmed:2', 'pubmed:3', 'pubmed:4']) assert.ok(!used.has(bad), bad + ' must not be bound');
  const stretch = pack.decisionEvidenceDraft.find(d => d.category === 'post_workout_stretching');
  assert.equal(pack.evidence.find(e => e.id === stretch.evidenceIds[0]).researchSourceId, 'pubmed:5');
  assert.equal(pack.autoFollowUpSearch.performed, true);
  assert.ok(pack.autoFollowUpSearch.resolvedCategories.includes('post_workout_stretching'));
  // recovery_context had only a supplementation study: explicitly unresolved with a ready next action.
  const unresolved = pack.unresolvedCategories.find(u => u.category === 'recovery_context');
  assert.equal(unresolved.reasonCode, 'no_relevant_source');
  assert.equal(unresolved.nextAction.tool, 'gm_coach_search_training_research');
  assert.equal(unresolved.nextAction.query.category, 'recovery_context');
  assert.notEqual(unresolved.nextAction.query.query, 'recovery', 'next suggestion differs from the already tried context');
  const draft = pack.decisionEvidenceDraft.find(d => d.category === 'recovery_context');
  assert.deepEqual(draft.evidenceIds, []);
  assert.equal(draft.needsModelAttention, true);
  assert.ok(pack.rejectedSources.some(r => r.sourceId === 'pubmed:4' && r.reason === 'intervention_mismatch'));
  assert.equal(pack.scientificApproval, false);
  const withAbstracts = pack.evidence.map(e => ({ id: e.id, pubmed: { abstract: pack.sourceHints.find(h => h.evidenceId === e.id).abstract } }));
  assert.doesNotThrow(() => validateEvidenceExcerptAnchors(pack.decisionEvidenceDraft.filter(d => d.status === 'applied' && d.evidenceIds.length), withAbstracts));
});

test('698: without a relevant source after the bounded re-search the category stays unresolved (no fallback binding)', async () => {
  const { trainingResearch, searches } = fakeResearch({ secondRoundHasStretching: false });
  const pack = await prepareEvidencePack({ exercises: [exercise], warmup, postWorkoutStretching, recoveryContext: { status: 'declined', contextDigest: 'abc123' }, context: 'hypertrophy trained adults' }, { trainingResearch });
  assert.equal(followUps(searches).length, 1);
  for (const category of STRETCH) {
    const d = pack.decisionEvidenceDraft.find(x => x.category === category);
    if (!d || d.status !== 'applied') continue;
    assert.deepEqual(d.evidenceIds, [], category);
    assert.ok(pack.unresolvedCategories.some(u => u.category === category && u.reasonCode === 'no_relevant_source'), category);
  }
  assert.ok(pack.followUpSearch.queries.every(q => q.query !== 'stretching' || !STRETCH.has(q.category)), 'follow-up suggests a different context');
});

test('698: autoFollowUpSearch=false keeps a single search round', async () => {
  const { trainingResearch, searches } = fakeResearch();
  const pack = await prepareEvidencePack({ exercises: [exercise], warmup, postWorkoutStretching, recoveryContext: { status: 'declined', contextDigest: 'abc123' }, context: 'hypertrophy trained adults', autoFollowUpSearch: false }, { trainingResearch });
  assert.equal(followUps(searches).length, 0);
  assert.equal(pack.autoFollowUpSearch, undefined);
  assert.ok(pack.unresolvedCategories.length > 0);
});
