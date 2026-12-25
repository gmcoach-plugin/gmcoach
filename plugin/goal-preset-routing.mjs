const SUPPORTED_PRESETS = new Set(['Gain Muscle', 'Strength', 'Stamina']);
function matchingTargets(text) {
  const goal = text.replace(/(wytrzymałoś\p{L}*)\s+siłow\p{L}*|siłow\p{L}*\s+(wytrzymałoś\p{L}*)|strength\s+(endurance)/gu, '$1$2$3'); // 745: one adaptation, not two
  return [
    { name: 'Strength', matches: /(?:^|[^\p{L}])sił|strength|powerlift/u.test(goal) },
    { name: 'Stamina', matches: /wytrzyma|endurance|stamina|kondycj|cardio|wydolnoś/.test(goal) },
    { name: 'Gain Muscle', matches: /(?:masa|masy)\s+mięśn|budow\p{L}{0,16}\s+(?:mas\p{L}{0,12}\s+)?mięśn|hipertrof|hypertroph|gain\s+muscle|muscle\s+(?:gain|growth|building)|build\w*\s+muscle|^muscle$/u.test(goal) }
  ].filter(({ matches }) => matches);
}

// 745: a reduction or recomposition goal gets a normal plan. Fat loss comes from the energy balance; the training keeps muscle
// and strength, so the preset is the moderate hypertrophy one. A stated adaptation (e.g. "redukcja z utrzymaniem siły") still wins.
const BODY_COMPOSITION = /(?:^|[^\p{L}])(?:redukcj\p{L}*(?!\p{L})(?!\s+(?:ból|bol|stres|napię|ryzyk|objaw|obciąż|czas))|rekompozycj\p{L}*|(?:body\s+)?recomp\p{L}*|(?:weight|fat)\s+loss|los(?:e|ing)\s+(?:body\s+)?(?:weight|fat)|fat\s+reduction|cutting|schud\p{L}*|chudn\p{L}*|odchudz\p{L}*|(?:spal|utrat|spad|zrzuc|zgubi|zbi|strac)\p{L}*\s+(?:\p{L}+\s+)?(?:tłuszcz|wag|kilogram|kg)\p{L}*)/u;
const KEEP_CAPACITY = /(?:^|\s)(?:bez\s+(?:utrat\p{L}*|strat\p{L}*|spadk\p{L}*)|nie\s+trac\p{L}*|without\s+losing|without\s+(?:any\s+)?loss\s+of)\s+(?:(?:mas\p{L}*\s+)?mięśn\p{L}*|sił\p{L}*|muscle(?:\s+mass)?|strength)(?:\s+(?:i|oraz|and|or|ani)\s+(?:(?:mas\p{L}*\s+)?mięśn\p{L}*|sił\p{L}*|muscle(?:\s+mass)?|strength))?/gu;
/** Reduction or recomposition stated affirmatively. */
export function isBodyCompositionGoal(primaryGoal) {
  const goal = typeof primaryGoal === 'string' ? primaryGoal.trim().toLocaleLowerCase('pl-PL') : '';
  return goal.split(/[,;.]|(?:^|\s)(?:ale|but)(?=\s)/u).some(clause => {
    const match = BODY_COMPOSITION.exec(clause);
    return match !== null && !/(?:^|\s)(?:nie|not|bez|without|no|never|żadn\p{L}*)\s*(?:\s\p{L}+){0,2}\s*$/u.test(clause.slice(0, match.index + 1).trimEnd());
  });
}
/** One sentence for the user; null for other goals. */
export function goalInterpretation(primaryGoal) {
  if (!isBodyCompositionGoal(primaryGoal)) return null;
  const preset = inferSmartRmPresetName(primaryGoal);
  return preset === 'Gain Muscle' ? 'Tkankę tłuszczową zmniejsza bilans kalorii, a trening ma utrzymać siłę i mięśnie, dlatego plan ma umiarkowaną dawkę hipertroficzną bez dokładania serii.' : preset ? 'Tkankę tłuszczową zmniejsza bilans kalorii, a trening ma utrzymać formę, dlatego dawki wynikają z podanego priorytetu.' : null;
}

/**
 * Map a clearly stated training adaptation goal to reference client's three
 * documented preset names. Reduction and recomposition use the moderate
 * hypertrophy preset (745); nonspecific weight gain and mixed goals stay
 * unresolved until the user states a training priority.
 */
export function inferSmartRmPresetName(primaryGoal) {
  const goal = typeof primaryGoal === 'string'
    ? primaryGoal.trim().toLocaleLowerCase('pl-PL').replace(KEEP_CAPACITY, ' ').trim()
    : '';
  if (!goal) return null;

  // Handle only clear, separated exclusions. Ambiguous negation scope requires
  // clarification; it must never turn a rejected goal into a machine preset.
  const selected = new Set();
  const excluded = new Set();
  for (const clause of goal.split(/[,;]|\bbut\b|\bale\b/u).map(value => value.trim()).filter(Boolean)) {
    const targets = matchingTargets(clause);
    const negation = /(?:^|\s)(?:nie|not|bez|without|no|never|żadnej|żadna|żadnego)\s+/u.exec(clause);
    if (negation && matchingTargets(clause.slice(negation.index + negation[0].length)).length) {
      const clearExclusion = /^(?:nie|not|bez|without)\s+(?:(?:chcę|chce|want)\s+)?(?:sił\p{L}*|strength|powerlifting|hipertrof\p{L}*|hypertroph\p{L}*|wytrzyma\p{L}*|endurance|stamina|cardio|kondycj\p{L}*|wydolnoś\p{L}*|muscle(?:\s+(?:gain|growth|building))?|gain\s+muscle|mas\p{L}*\s+mięśn\p{L}*)$/u.test(clause);
      if (!clearExclusion || targets.length !== 1) return null;
      excluded.add(targets[0].name);
      continue;
    }
    for (const target of targets) selected.add(target.name);
  }

  if (!selected.size && !excluded.has('Gain Muscle') && isBodyCompositionGoal(goal)) return 'Gain Muscle';
  // Preset selection depends on the primary training adaptation. Mixed goals
  // need an explicit priority instead of whichever regex happens to run first.
  if (selected.size !== 1 || [...selected].some(name => excluded.has(name))) return null;
  return [...selected][0];
}

export function resolveGoalBoundSmartRmPresetName(primaryGoal, requestedPresetName) {
  const hasGoal = typeof primaryGoal === 'string' && primaryGoal.trim().length > 0;
  const inferredPresetName = inferSmartRmPresetName(primaryGoal);

  if (hasGoal && !inferredPresetName) {
    throw new Error(`Cel „${primaryGoal.trim()}” nie wskazuje jednego głównego bodźca treningowego klienta referencyjnego albo łączy kilka celów. Dopytaj, który priorytet ma decydować o presecie: hipertrofia/budowa mięśni (Gain Muscle), siła (Strength) czy wytrzymałość (Stamina). Ogólne przytycie samo nie wybiera presetu. Nie zapisuj planu, dopóki użytkownik nie doprecyzuje priorytetu.`);
  }

  if (hasGoal && requestedPresetName !== undefined && requestedPresetName !== inferredPresetName) {
    // 745: the body-composition default is not a stated adaptation, so a preset chosen for the plan stands
    if (SUPPORTED_PRESETS.has(requestedPresetName) && isBodyCompositionGoal(primaryGoal) && !matchingTargets(primaryGoal.toLocaleLowerCase('pl-PL').replace(KEEP_CAPACITY, ' ')).length) return requestedPresetName;
    throw new Error(`Cel treningowy „${primaryGoal.trim()}” wskazuje preset ${inferredPresetName}; nie nadpisuj go presetem ${requestedPresetName}. Zaktualizuj cel dopiero po potwierdzeniu priorytetu przez użytkownika.`);
  }

  if (inferredPresetName) return inferredPresetName;
  if (SUPPORTED_PRESETS.has(requestedPresetName)) return requestedPresetName;
  return null;
}
