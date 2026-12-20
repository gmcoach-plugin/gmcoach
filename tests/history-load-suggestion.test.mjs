import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestHistoryCustomizeLoad } from '../plugin/history-load-suggestion.mjs';

const request = { exerciseId: 4, variantId: 9, mode: 'normal', side: 'left', setReps: [12, 12], unit: 'kg' };
const session = (overrides = {}) => ({ exerciseId: 4, variantId: 9, mode: 'normal', side: 'left', setCount: 2,
  sessionId: 's1', observedAt: '2026-10-30T12:00:00Z', sets: [0, 1].map(() => ({ executionLoadVerified: true,
    actualRepsVerified: true, executionLoadSource: 'independent-execution-record', unit: 'kg', executionLoad: 50, actualReps: 8, toFailure: true })), ...overrides });

test('bounded 8 to 12 conversion exposes anchors, method and uncertainty', () => {
  const r = suggestHistoryCustomizeLoad({ ...request, history: [session()] });
  assert.equal(r.status, 'suggested');
  assert.equal(r.suggestedLoad, 42); // device step >10 kg: whole kg
  assert.equal(r.anchors.length, 2);
  assert.match(r.uncertainty, /high/);
  assert.equal(r.physicalResistanceClaim, false);
  assert.equal(r.anchors[0].capacityBasis, 'to-failure');
});

test('uses latest matching variant, mode, side and set count', () => {
  const old = session({ observedAt: '2026-10-20T12:00:00Z', sets: session().sets.map(s => ({ ...s, executionLoad: 30 })) });
  const wrong = session({ variantId: 10, observedAt: '2026-11-01T12:00:00Z' });
  const r = suggestHistoryCustomizeLoad({ ...request, history: [old, wrong, session()] });
  assert.equal(r.suggestedLoad, 42); // device step >10 kg: whole kg
  assert.equal(r.anchors[0].observedAt, '2026-10-30T12:00:00Z');
});

test('withholds load for telemetry, template-only setting, unknown capacity, unverified reps and ambiguity', () => {
  const base = session();
  for (const history of [[], [session({ sets: base.sets.map(s => ({ ...s, executionLoadSource: 'cable-peak', reportedCablePeakLoad: 50 })) })],
    [session({ sets: base.sets.map(s => ({ ...s, executionLoadSource: 'fixed-customize-prescription' })) })],
    [session({ sets: base.sets.map(s => ({ ...s, executionLoadVerified: false })) })],
    [session({ sets: base.sets.map(s => ({ ...s, toFailure: false })) })],
    [session({ sets: base.sets.map(s => ({ ...s, actualRepsVerified: false })) })],
    [base, session({ sessionId: 's2' })]]) {
    const r = suggestHistoryCustomizeLoad({ ...request, history });
    assert.equal(r.status, 'withheld'); assert.equal(r.suggestedLoad, null);
  }
  assert.equal(suggestHistoryCustomizeLoad({ ...request, setReps: [15, 15], history: [base] }).status, 'withheld');
});

test('known RIR allows bounded extrapolation; exact achieved reps need no capacity estimate', () => {
  const sets = session().sets.map(s => ({ ...s, toFailure: false, rir: 2 }));
  const extrapolated = suggestHistoryCustomizeLoad({ ...request, history: [session({ sets })] });
  assert.equal(extrapolated.status, 'suggested');
  assert.equal(extrapolated.anchors[0].capacityBasis, 'recorded-rir');
  const exact = suggestHistoryCustomizeLoad({ ...request, setReps: [8, 8], history: [session({ sets: sets.map(s => ({ ...s, rir: undefined })) })] });
  assert.equal(exact.suggestedLoad, 50);
  assert.equal(exact.uncertainty, 'historical-setting-not-future-capacity');
});

test('preserves lb without pretending it is kg and rejects mixed units', () => {
  const lbSets = session().sets.map(s => ({ ...s, unit: 'lb', executionLoad: 100 }));
  const r = suggestHistoryCustomizeLoad({ ...request, unit: 'lb', history: [session({ sets: lbSets })] });
  assert.equal(r.unit, 'lb'); assert.equal(r.suggestedLoad, 86); // device kg step (39 kg) shown in lb
  assert.equal(suggestHistoryCustomizeLoad({ ...request, history: [session({ sets: lbSets })] }).status, 'withheld');
});
