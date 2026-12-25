// 742 (live 1.0.741): refreshing the SAME draft after the old templates were deleted gave another plan (ramp-ups, %1RM, kg,
// replacements), because the previous plan, the account 1RM and the variant memory were read again on every call. What a
// draft was built from is kept in the draft: it is read again only for another draft or on request (refreshSources:true).
// The stored profile is NOT frozen: a real change of the profile or account still changes the plan or invalidates the preview.
const clone = value => value === null || value === undefined ? null : JSON.parse(JSON.stringify(value));
const list = value => value instanceof Set ? [...value] : Array.isArray(value) ? value : null;

export function createBuildBasis({ stored = null, refresh = false } = {}) {
  const kept = !refresh && stored && typeof stored === 'object' ? stored : {};
  const frozen = kept.frozen === true;
  const now = { programs: kept.programs ?? null, variants: kept.variants ?? null, preferredIds: frozen ? kept.preferredIds ?? [] : null, observed: frozen ? kept.observed ?? [] : null, savedCycle: frozen ? kept.savedCycle ?? [] : null, pins: kept.pins ?? null };
  return {
    frozen, pins: now.pins,
    wrap(deps) {
      const out = { ...deps };
      if (typeof deps.loadPreviousPrograms === 'function') out.loadPreviousPrograms = async query => {
        if (now.programs) return clone(now.programs);
        const value = await deps.loadPreviousPrograms(query);
        now.programs = clone({ programs: value?.programs ?? [], codes: value?.codes ?? [], twins: value?.twins ?? [], ...(value?.source ? { source: value.source } : {}), ...(value?.history ? { history: value.history } : {}) });
        return value;
      };
      if (typeof deps.loadPreviousVariants === 'function') out.loadPreviousVariants = async query => {
        if (now.variants) return { ...clone(now.variants), ids: new Set(now.variants.ids) };
        const value = await deps.loadPreviousVariants(query);
        now.variants = { ids: list(value?.ids) ?? [], codes: value?.codes ?? [], ...(value?.status ? { status: value.status } : {}) };
        return value;
      };
      if (now.preferredIds) out.preferredActionIds = new Set(now.preferredIds); else now.preferredIds = list(deps.preferredActionIds) ?? [];
      if (typeof deps.observedOneRepMaxes === 'function') out.observedOneRepMaxes = async profile => {
        if (now.observed) return clone(now.observed);
        const value = await deps.observedOneRepMaxes(profile);
        now.observed = clone(value) ?? [];
        return value;
      };
      if (typeof deps.savedCycleOneRepMaxes === 'function') out.savedCycleOneRepMaxes = async profile => {
        if (now.savedCycle) return clone(now.savedCycle);
        const value = await deps.savedCycleOneRepMaxes(profile);
        now.savedCycle = clone(value) ?? [];
        return value;
      };
      return out;
    },
    /** Before the first preview only a complete, non-empty previous plan is kept; the preview freezes everything it used. */
    snapshot({ preview = false, pins = null } = {}) {
      if (preview || frozen) return { version: 1, frozen: true, programs: now.programs, variants: now.variants, preferredIds: now.preferredIds, observed: now.observed, savedCycle: now.savedCycle, pins: pins ?? now.pins };
      const complete = rows => rows && rows.programs?.length > 0 && rows.programs.length >= (rows.codes?.length ?? 0);
      return { version: 1, frozen: false, programs: complete(now.programs) ? now.programs : null, variants: now.variants?.ids?.length ? now.variants : null };
    }
  };
}
