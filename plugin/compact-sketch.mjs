import {calculateSketchTime, sketchTimeInputSchema} from './sketch-time.mjs';

const range = sketchTimeInputSchema.properties.additionalSetupRange;
const side = {type:'string',enum:['left','right','bilateral','not-applicable']};
const work = sketchTimeInputSchema.properties.rows.items.properties.work;
const zero = Object.freeze({minSeconds:0,maxSeconds:0});

export const compactSketchInputSchema = {
  type:'object',required:['blocks','additionalSetupRange'],additionalProperties:false,
  description:'Aliasy przyjmowane jednoznacznie: section stretch/stretching/cool-down→cooldown, warm-up→warmup; sets→setCount; side (tekst)→sides; work.seconds/duration→durationSeconds (unit dopisywany z pola); unit sec/s→seconds, rep/repetitions→reps; liczba N zamiast zakresu → {minSeconds:N,maxSeconds:N}; min/max→minSeconds/maxSeconds; brak secondsPerRepRange → null (tempo nieznane, coverage partial). Wszystkie błędy wracają naraz z dokładną ścieżką.',
  properties:{
    blocks:{type:'array',minItems:1,maxItems:32,items:{type:'object',
      required:['id','section','setCount','sides','loadMode','restWithinSetRange','restBetweenSetsRange','restAfterBlockRange','transitionAfterBlockRange'],
      additionalProperties:false,allOf:[{oneOf:[{required:['work'],not:{required:['workBySet']}},{required:['workBySet'],not:{required:['work']}}]},{if:{properties:{loadMode:{const:'smart-rm'}}},then:{required:['smartRmPreset']},else:{not:{required:['smartRmPreset']}}}],properties:{
        id:{type:'string',pattern:'^[A-Za-z0-9_-]{1,40}$'},
        section:{type:'string',enum:['warmup','main','cooldown']},
        setCount:{type:'integer',minimum:1,maximum:32},
        sides:{type:'array',minItems:1,maxItems:2,items:side},
        work,
        workBySet:{type:'array',minItems:1,maxItems:32,items:work,description:'Jedna dawka na serię, dokładnie setCount elementów; użyj zamiast work, gdy powtórzenia lub czas serii się różnią.'},
        loadMode:{type:'string',enum:['smart-rm','bodyweight','other','none']},
        smartRmPreset:{type:'string',enum:['Gain Muscle','Strength','Stamina'],description:'Wymagane dla smart-rm: Gain Muscle 8–12, Strength 2–8, Stamina 13–20 powtórzeń; kalkulator odrzuca inną liczbę.'},
        restWithinSetRange:range,
        restBetweenSetsRange:range,
        restAfterBlockRange:range,
        transitionAfterBlockRange:range
      }}},
    additionalSetupRange:range,
    sessionLimitMinutes:{type:'number',exclusiveMinimum:0,maximum:1440}
  }
};

const BLOCK_KEYS=['id','section','setCount','sides','work','workBySet','loadMode','smartRmPreset','restWithinSetRange','restBetweenSetsRange','restAfterBlockRange','transitionAfterBlockRange'];
const RANGE_KEYS=['restWithinSetRange','restBetweenSetsRange','restAfterBlockRange','transitionAfterBlockRange'];
const SECTION_ALIASES={warmup:'warmup','warm-up':'warmup',warm_up:'warmup',main:'main',cooldown:'cooldown','cool-down':'cooldown',cool_down:'cooldown',stretch:'cooldown',stretching:'cooldown'};
const LOAD_ALIASES={'smart-rm':'smart-rm',smartrm:'smart-rm',smart_rm:'smart-rm','smart rm':'smart-rm',bodyweight:'bodyweight','body-weight':'bodyweight',bw:'bodyweight',other:'other',none:'none'};
const UNIT_ALIASES={reps:'reps',rep:'reps',repetitions:'reps',seconds:'seconds',second:'seconds',sec:'seconds',secs:'seconds',s:'seconds'};
const SIDES=['left','right','bilateral','not-applicable'];
const PRESET_BOUNDS={'Gain Muscle':[8,12],Strength:[2,8],Stamina:[13,20]};
export const COMPACT_SKETCH_EXAMPLE=Object.freeze({blocks:[
  {id:'warm',section:'warmup',setCount:1,sides:['bilateral'],work:{unit:'seconds',durationSeconds:300},loadMode:'none',restWithinSetRange:{minSeconds:0,maxSeconds:0},restBetweenSetsRange:{minSeconds:0,maxSeconds:0},restAfterBlockRange:{minSeconds:0,maxSeconds:0},transitionAfterBlockRange:{minSeconds:30,maxSeconds:60}},
  {id:'press',section:'main',setCount:3,sides:['bilateral'],work:{unit:'reps',reps:10,secondsPerRepRange:{minSeconds:3,maxSeconds:4}},loadMode:'smart-rm',smartRmPreset:'Gain Muscle',restWithinSetRange:{minSeconds:0,maxSeconds:0},restBetweenSetsRange:{minSeconds:90,maxSeconds:90},restAfterBlockRange:{minSeconds:0,maxSeconds:0},transitionAfterBlockRange:{minSeconds:0,maxSeconds:0}}
],additionalSetupRange:{minSeconds:60,maxSeconds:120}});

const isPlain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const show=value=>{try{const text=JSON.stringify(value);return text===undefined?String(value):text.length>80?text.slice(0,77)+'...':text;}catch{return String(value);}};
const okSeconds=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=86400;

function normalizeRange(value,path,errors,notes){
  if(value===null)return null;
  if(typeof value==='number'){
    if(!okSeconds(value)){errors.push(`${path}: ${show(value)} — expected seconds 0–86400 or {minSeconds,maxSeconds}.`);return value;}
    notes.push(`${path}: number ${value} → {minSeconds:${value},maxSeconds:${value}}`);return {minSeconds:value,maxSeconds:value};
  }
  if(!isPlain(value)){errors.push(`${path}: ${show(value)} — expected {minSeconds:number,maxSeconds:number|null}, a number of seconds, or null (unknown).`);return value;}
  const out={},unknownKeys=[];
  for(const [key,child] of Object.entries(value)){
    const canonical=key==='min'||key==='minSeconds'?'minSeconds':key==='max'||key==='maxSeconds'?'maxSeconds':null;
    if(!canonical){unknownKeys.push(key);continue;}
    if(Object.hasOwn(out,canonical)){errors.push(`${path}: conflicting fields for ${canonical} (canonical name plus alias ${key}) — keep only ${canonical}.`);continue;}
    if(key!==canonical)notes.push(`${path}.${key} → ${canonical}`);
    out[canonical]=child;
  }
  if(unknownKeys.length)errors.push(`${path}: unknown field(s) ${unknownKeys.join(', ')} — allowed: minSeconds, maxSeconds.`);
  if(!Object.hasOwn(out,'minSeconds')||!okSeconds(out.minSeconds))errors.push(`${path}.minSeconds: ${show(out.minSeconds)} — expected a number 0–86400.`);
  if(!Object.hasOwn(out,'maxSeconds'))errors.push(`${path}.maxSeconds: missing — expected a number ≥ minSeconds, or null when the upper bound is unknown.`);
  else if(out.maxSeconds!==null&&(!okSeconds(out.maxSeconds)||okSeconds(out.minSeconds)&&out.maxSeconds<out.minSeconds))errors.push(`${path}.maxSeconds: ${show(out.maxSeconds)} — expected a number 0–86400 not below minSeconds (${show(out.minSeconds)}), or null.`);
  return out;
}

function normalizeWork(value,path,errors,notes){
  if(!isPlain(value)){errors.push(`${path}: ${show(value)} — expected {unit:'reps',reps,secondsPerRepRange} or {unit:'seconds',durationSeconds}.`);return value;}
  const out={},unknownKeys=[];
  for(const [key,child] of Object.entries(value)){
    const canonical={unit:'unit',reps:'reps',repetitions:'reps',secondsPerRepRange:'secondsPerRepRange',secondsPerRep:'secondsPerRepRange',tempo:'secondsPerRepRange',tempoSeconds:'secondsPerRepRange',durationSeconds:'durationSeconds',seconds:'durationSeconds',duration:'durationSeconds',durationSec:'durationSeconds'}[key];
    if(!canonical){unknownKeys.push(key);continue;}
    if(Object.hasOwn(out,canonical)){errors.push(`${path}: conflicting fields for ${canonical} (canonical name plus alias ${key}) — keep only ${canonical}.`);continue;}
    if(key!==canonical)notes.push(`${path}.${key} → ${canonical}`);
    out[canonical]=child;
  }
  if(unknownKeys.length)errors.push(`${path}: unknown field(s) ${unknownKeys.join(', ')} — allowed: unit, reps, secondsPerRepRange (reps) or unit, durationSeconds (seconds).`);
  const hasReps=Object.hasOwn(out,'reps'),hasSeconds=Object.hasOwn(out,'durationSeconds');
  if(out.unit===undefined){
    if(hasReps!==hasSeconds){out.unit=hasReps?'reps':'seconds';notes.push(`${path}.unit inferred as ${out.unit}`);}
    else {errors.push(`${path}.unit: missing — give unit 'reps' (with reps) or 'seconds' (with durationSeconds).`);return out;}
  }else if(typeof out.unit==='string'&&UNIT_ALIASES[out.unit.toLowerCase()]){
    const unit=UNIT_ALIASES[out.unit.toLowerCase()];if(unit!==out.unit)notes.push(`${path}.unit ${show(out.unit)} → ${unit}`);out.unit=unit;
  }else {errors.push(`${path}.unit: ${show(out.unit)} — allowed: reps, seconds.`);return out;}
  if(out.unit==='reps'){
    if(hasSeconds)errors.push(`${path}: durationSeconds is not allowed with unit 'reps' — remove it or use unit 'seconds'.`);
    if(!Number.isSafeInteger(out.reps)||out.reps<1||out.reps>1000)errors.push(`${path}.reps: ${show(out.reps)} — expected an integer 1–1000.`);
    if(!Object.hasOwn(out,'secondsPerRepRange')){out.secondsPerRepRange=null;notes.push(`${path}.secondsPerRepRange missing → null (tempo unknown, coverage partial)`);}
    else out.secondsPerRepRange=normalizeRange(out.secondsPerRepRange,`${path}.secondsPerRepRange`,errors,notes);
  }else{
    if(hasReps||Object.hasOwn(out,'secondsPerRepRange'))errors.push(`${path}: reps/secondsPerRepRange are not allowed with unit 'seconds' — remove them or use unit 'reps'.`);
    if(!okSeconds(out.durationSeconds)||out.durationSeconds===0)errors.push(`${path}.durationSeconds: ${show(out.durationSeconds)} — expected seconds > 0 and ≤ 86400.`);
  }
  return out;
}

function normalizeBlock(raw,index,count,errors,notes,seen){
  const path=`blocks[${index}]`;
  if(!isPlain(raw)){errors.push(`${path}: ${show(raw)} — expected a block object.`);return null;}
  const block={},unknownKeys=[];
  for(const [key,child] of Object.entries(raw)){
    let canonical=BLOCK_KEYS.includes(key)?key:key==='sets'?'setCount':key==='side'?'sides':RANGE_KEYS.includes(key+'Range')?key+'Range':null;
    if(!canonical){unknownKeys.push(key);continue;}
    if(Object.hasOwn(block,canonical)){errors.push(`${path}: conflicting fields for ${canonical} (canonical name plus alias ${key}) — keep only ${canonical}.`);continue;}
    if(key!==canonical)notes.push(`${path}.${key} → ${canonical}`);
    block[canonical]=child;
  }
  if(unknownKeys.length)errors.push(`${path}: unknown field(s) ${unknownKeys.join(', ')} — allowed: ${BLOCK_KEYS.join(', ')}.`);
  if(typeof block.id!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(block.id))errors.push(`${path}.id: ${show(block.id)} — expected a unique local ASCII identifier [A-Za-z0-9_-]{1,40}, e.g. "press" (not an exercise title).`);
  else if(seen.has(block.id))errors.push(`${path}.id: ${show(block.id)} — block IDs must be unique.`);
  else seen.add(block.id);
  const section=typeof block.section==='string'?SECTION_ALIASES[block.section.toLowerCase()]:undefined;
  if(!section)errors.push(`${path}.section: ${show(block.section)} — allowed: warmup, main, cooldown (aliases: warm-up, stretch, stretching, cool-down).`);
  else {if(section!==block.section)notes.push(`${path}.section ${show(block.section)} → ${section}`);block.section=section;}
  if(!Number.isSafeInteger(block.setCount)||block.setCount<1||block.setCount>32)errors.push(`${path}.setCount: ${show(block.setCount)} — expected an integer 1–32.`);
  if(typeof block.sides==='string'){notes.push(`${path}.sides ${show(block.sides)} → [${show(block.sides)}]`);block.sides=[block.sides];}
  if(!Array.isArray(block.sides)||block.sides.length<1||block.sides.length>2||new Set(block.sides).size!==block.sides.length||block.sides.some(value=>!SIDES.includes(value))||block.sides.length===2&&!(block.sides.includes('left')&&block.sides.includes('right')))
    errors.push(`${path}.sides: ${show(block.sides)} — declare one side or both left and right: ["bilateral"], ["not-applicable"], ["left"], ["right"] or ["left","right"] ("both" is ambiguous).`);
  const variable=block.workBySet!==undefined;
  if(variable===(block.work!==undefined))errors.push(`${path}: declare one work dose (work) or exactly one dose per set (workBySet), not ${variable?'both':'neither'}.`);
  else if(variable){
    if(!Array.isArray(block.workBySet)||Number.isSafeInteger(block.setCount)&&block.workBySet.length!==block.setCount)errors.push(`${path}.workBySet: ${Array.isArray(block.workBySet)?`${block.workBySet.length} item(s)`:show(block.workBySet)} — expected exactly one dose per set (setCount=${show(block.setCount)}).`);
    if(Array.isArray(block.workBySet))block.workBySet=block.workBySet.map((item,i)=>normalizeWork(item,`${path}.workBySet[${i}]`,errors,notes));
  }else block.work=normalizeWork(block.work,`${path}.work`,errors,notes);
  const load=typeof block.loadMode==='string'?LOAD_ALIASES[block.loadMode.toLowerCase()]:undefined;
  if(!load)errors.push(`${path}.loadMode: ${show(block.loadMode)} — allowed: smart-rm, bodyweight, other, none.`);
  else {if(load!==block.loadMode)notes.push(`${path}.loadMode ${show(block.loadMode)} → ${load}`);block.loadMode=load;}
  if(block.loadMode==='smart-rm'){
    const bounds=PRESET_BOUNDS[block.smartRmPreset];
    if(!bounds)errors.push(`${path}.smartRmPreset: ${show(block.smartRmPreset)} — required for smart-rm; allowed: Gain Muscle (8–12 reps), Strength (2–8), Stamina (13–20).`);
    else (variable?Array.isArray(block.workBySet)?block.workBySet:[]:[block.work]).forEach((item,i)=>{
      if(isPlain(item)&&(item.unit!=='reps'||!Number.isSafeInteger(item.reps)||item.reps<bounds[0]||item.reps>bounds[1]))errors.push(`${path}.${variable?`workBySet[${i}]`:'work'}: Smart RM preset requires matching repetition range — ${block.smartRmPreset} needs unit 'reps' with ${bounds[0]}–${bounds[1]} reps (got ${show(item.unit==='reps'?item.reps:item.unit)}).`);
    });
  }else if(load&&block.smartRmPreset!==undefined)errors.push(`${path}.smartRmPreset: Smart RM preset belongs only to a smart-rm block — remove it or set loadMode "smart-rm".`);
  for(const key of RANGE_KEYS){
    if(!Object.hasOwn(block,key)){errors.push(`${path}.${key}: missing — give {minSeconds,maxSeconds}, a number of seconds, or null (unknown).`);continue;}
    block[key]=normalizeRange(block[key],`${path}.${key}`,errors,notes);
  }
  if(index===count-1)for(const key of ['restAfterBlockRange','transitionAfterBlockRange']){
    const value=block[key];
    if(!(isPlain(value)&&value.minSeconds===0&&value.maxSeconds===0))errors.push(`${path}.${key}: ${show(value)} — Final row has no after-gap: the last block must declare {minSeconds:0,maxSeconds:0}.`);
  }
  return block;
}

function fail(errors){
  const message=`Compact sketch input has ${errors.length} problem(s); fix all of them and call again:\n- ${errors.slice(0,40).join('\n- ')}${errors.length>40?`\n- ... and ${errors.length-40} more`:''}\nMinimal valid example: ${JSON.stringify(COMPACT_SKETCH_EXAMPLE)}`;
  throw Object.assign(new TypeError(message),{validationErrors:errors.slice()});
}

export function calculateCompactSketch(input) {
  const errors=[],notes=[];
  if(!isPlain(input))fail([`$: ${show(input)} — expected an object with blocks and additionalSetupRange.`]);
  const unknownTop=Object.keys(input).filter(key=>!['blocks','additionalSetupRange','sessionLimitMinutes','userOverride'].includes(key));
  if(unknownTop.length)errors.push(`$: unknown compact sketch field(s) ${unknownTop.join(', ')} — allowed: blocks, additionalSetupRange, sessionLimitMinutes.`);
  if(!Array.isArray(input.blocks)||input.blocks.length<1||input.blocks.length>32)fail([...errors,`blocks: ${Array.isArray(input.blocks)?`${input.blocks.length} block(s)`:show(input.blocks)} — Compact sketch needs 1–32 blocks.`]);
  const seen=new Set();
  const blocks=input.blocks.map((block,index)=>normalizeBlock(block,index,input.blocks.length,errors,notes,seen));
  let setup=null;
  if(!Object.hasOwn(input,'additionalSetupRange'))errors.push('additionalSetupRange: missing — give {minSeconds,maxSeconds} (setup not already in transitions), a number, or null (unknown).');
  else setup=normalizeRange(input.additionalSetupRange,'additionalSetupRange',errors,notes);
  if(input.sessionLimitMinutes!==undefined&&(typeof input.sessionLimitMinutes!=='number'||!(input.sessionLimitMinutes>0)||input.sessionLimitMinutes>1440))errors.push(`sessionLimitMinutes: ${show(input.sessionLimitMinutes)} — expected minutes > 0 and ≤ 1440, or omit it.`);
  const expanded=blocks.reduce((n,block)=>n+(block&&Number.isSafeInteger(block.setCount)&&Array.isArray(block.sides)?block.setCount*block.sides.length:0),0);
  if(expanded>100)errors.push(`blocks: ${expanded} expanded rows — Compact sketch expands beyond 100 rows; reduce sets or sides.`);
  if(errors.length)fail(errors);
  const rows=[];
  for(const block of blocks){
    const variable=block.workBySet!==undefined;
    for(let set=1;set<=block.setCount;set++)for(let sideIndex=0;sideIndex<block.sides.length;sideIndex++){
      const lastSide=sideIndex===block.sides.length-1,lastSet=set===block.setCount;
      rows.push({label:`${block.id}.s${set}.${block.sides[sideIndex]}`,section:block.section,side:block.sides[sideIndex],work:variable?block.workBySet[set-1]:block.work,
        restAfterRange:!lastSide?block.restWithinSetRange:!lastSet?block.restBetweenSetsRange:block.restAfterBlockRange,
        transitionAfterRange:lastSide&&lastSet?block.transitionAfterBlockRange:zero,overlapAfterSeconds:0});
    }
  }
  // The final block must declare zero rest and transition (checked above with its path); the underlying
  // calculator still rejects accidental after-session gaps instead of dropping them.
  const timed=calculateSketchTime({rows,additionalSetupRange:setup,...(input.sessionLimitMinutes===undefined?{}:{sessionLimitMinutes:input.sessionLimitMinutes})});
  const scienceScopeHints={timedExercisePresent:blocks.some(block=>(block.workBySet??[block.work]).some(item=>item.unit==='seconds')),warmupPresent:blocks.some(block=>block.section==='warmup'),cooldownPresent:blocks.some(block=>block.section==='cooldown'),smartRmPresent:blocks.some(block=>block.loadMode==='smart-rm'),note:'Presence only; assess timed_exercise even for timed warmup/cooldown. If cooldown includes stretching, assess stretching_mobility and post_workout_stretching. Exact evidence bindings and fresh research remain required for a real plan.'};
  return {...timed,source:'caller-declared-compact-sketch',...(notes.length?{inputNormalizations:notes.slice(0,60)}:{}),expansion:{blockCount:blocks.length,rowCount:rows.length,variableSetBlocks:blocks.filter(block=>block.workBySet!==undefined).length,restBetweenSidesAndSetsDeclared:true,transitionAfterBlocksDeclared:true,overlapAssumedSeconds:0,smartRmPresetRangesChecked:blocks.filter(block=>block.loadMode==='smart-rm').length},scienceScopeHints,writeReady:false,scientificApproval:false};
}
