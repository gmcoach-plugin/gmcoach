// 739 (live: 4 wasted rounds — "rmLevel jest wewnętrznym adapterem", "nie kopiuj rest, resistanceMode ani setNumber"):
// a plan read back by get_saved_plan_baselines / historicalCoachReview.plan is accepted as preview input. Fields derived on
// read are dropped (rest → restSeconds and resistanceMode → mode only when the public field is absent). Nothing is
// authorized by this: fixedKgAuthorized and similar markers are removed, never trusted.
const SET_DERIVED = ['rmLevel', 'setNumber', 'set', 'percentResolved', 'unitResolution', 'rawWorkValue', 'displayDose', 'displayLoad', 'loadUnit', 'restStatus', 'sideLabel', 'sportModeCode'];
const EXERCISE_DERIVED = ['movementKind', 'fixedKgAuthorized', 'nameStatus', 'exerciseNameStatus'];
export function stripReadDerivedPlanFields(exercises) {
  if (!Array.isArray(exercises)) return { exercises, dropped: [] };
  const dropped = new Set();
  const out = exercises.map(exercise => {
    if (!exercise || typeof exercise !== 'object' || Array.isArray(exercise)) return exercise;
    const copy = { ...exercise };
    for (const key of EXERCISE_DERIVED) if (key in copy) { delete copy[key]; dropped.add(key); }
    if (Array.isArray(copy.sets)) copy.sets = copy.sets.map(set => {
      if (!set || typeof set !== 'object' || Array.isArray(set)) return set;
      const row = { ...set };
      if (row.rest !== undefined) { if (row.restSeconds === undefined && Number.isSafeInteger(row.rest)) row.restSeconds = row.rest; delete row.rest; dropped.add('rest'); }
      if (row.resistanceMode !== undefined) { if (row.mode === undefined && Number.isSafeInteger(row.resistanceMode)) row.mode = row.resistanceMode; delete row.resistanceMode; dropped.add('resistanceMode'); }
      for (const key of SET_DERIVED) if (key in row) { delete row[key]; dropped.add(key); }
      return row;
    });
    return copy;
  });
  return { exercises: out, dropped: [...dropped] };
}
