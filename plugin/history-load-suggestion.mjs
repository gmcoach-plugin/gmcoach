import { quantizeCustomizeLoad } from './customize-load-step.mjs';
/** Read-only suggestion from independently verified fixed execution settings and actual reps.
 * The Epley ratio is only a bounded planning heuristic, not a measured 1RM or
 * evidence that cable resistance physically equalled the displayed setting.
 * Individual repetition capacity varies materially: https://pubmed.ncbi.nlm.nih.gov/24465127/
 * RIR estimates are also imperfect: https://pubmed.ncbi.nlm.nih.gov/27787474/
 * Callers must independently verify the execution setting and actual reps;
 * completed-session cable peaks, ordered samples and summary weights do not qualify.
 */
export function suggestHistoryCustomizeLoad({ exerciseId, variantId, mode, side, setReps, unit, history } = {}) {
  const validId = x => Number.isSafeInteger(x) && x > 0;
  const validReps = x => Number.isSafeInteger(x) && x >= 1 && x <= 30;
  if (!validId(exerciseId) || !validId(variantId) || typeof mode !== 'string' || !mode ||
      !['bilateral', 'left', 'right'].includes(side) || !['kg', 'lb'].includes(unit) || !Array.isArray(setReps) ||
      setReps.length < 1 || setReps.length > 20 || !setReps.every(validReps) ||
      !Array.isArray(history) || history.length > 100) throw new TypeError('Invalid bounded request or history.');
  const result = { status: 'withheld', suggestedLoad: null, unit,
    method: 'latest matching verified fixed execution setting; exact achieved reps or bounded Epley ratio from known RIR/failure with downward 5% reserve',
    anchors: [], uncertainty: 'insufficient-independent-execution-evidence', physicalResistanceClaim: false, writesToSpeediance: false };
  const sessions = history.filter(h => h && h.exerciseId === exerciseId && h.variantId === variantId &&
    h.mode === mode && h.side === side && h.setCount === setReps.length &&
    typeof h.observedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(h.observedAt) &&
    Number.isFinite(Date.parse(h.observedAt)) && new Date(h.observedAt).toISOString().replace('.000Z', 'Z') === h.observedAt &&
    Array.isArray(h.sets) && h.sets.length === h.setCount && h.sets.every(s =>
      s?.executionLoadVerified === true && s?.actualRepsVerified === true && s.executionLoadSource === 'independent-execution-record' &&
      s.unit === unit && Number.isFinite(s.executionLoad) && s.executionLoad > 0 && s.executionLoad <= (unit === 'kg' ? 300 : 660) && validReps(s.actualReps)));
  sessions.sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  if (!sessions.length || (sessions[1] && sessions[0].observedAt === sessions[1].observedAt)) return result;
  const session = sessions[0];
  const suggestions = session.sets.map((s, i) => {
    const requested = setReps[i], delta = requested - s.actualReps;
    const knownRir = s.toFailure === true ? 0 : Number.isSafeInteger(s.rir) && s.rir >= 0 && s.rir <= 5 ? s.rir : null;
    const anchor = { sessionId: session.sessionId, observedAt: session.observedAt, set: i + 1,
      verifiedExecutionSetting: s.executionLoad, unit, actualReps: s.actualReps, requestedReps: requested,
      executionLoadSource: s.executionLoadSource, executionLoadVerified: true, actualRepsVerified: true,
      rir: knownRir, capacityBasis: s.toFailure === true ? 'to-failure' : knownRir === null ? 'unknown' : 'recorded-rir' };
    result.anchors.push(anchor);
    if (delta < 0 || delta > 4) return null;
    if (delta === 0) return s.executionLoad;
    if (knownRir === null || s.actualReps + knownRir > 30 || requested > s.actualReps + knownRir + 4) return null;
    const ratio = (1 + (s.actualReps + knownRir) / 30) / (1 + requested / 30);
    // Device Customize step for kg and lb (lb via kg step, 0.1 lb display); conservative floor.
    return quantizeCustomizeLoad(Math.min(s.executionLoad, s.executionLoad * ratio * 0.95), unit, 'floor');
  });
  if (suggestions.some(x => x === null || x <= 0)) {
    result.uncertainty = 'unsupported-repetition-conversion';
    return result;
  }
  result.status = 'suggested';
  result.suggestedLoad = Math.min(...suggestions);
  result.uncertainty = setReps.some((r, i) => r !== session.sets[i].actualReps) ? 'high-model-rir-and-fatigue-uncertainty' : 'historical-setting-not-future-capacity';
  return result;
}
