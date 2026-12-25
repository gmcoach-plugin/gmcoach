// 742 (user's decision, default for everyone): new exercises stay in Smart RM with the %1RM of the plan; when the account 1RM is
// unknown or far too low the user is always told how to set the first load: in the plan preview, in the result of the save and
// whenever a day with such an exercise is shown. Notes: [{ actionLibraryId, exercise, x, y }], x = kg the machine will propose
// (null = not known), y = cautious estimate (null = nothing comparable). Stored per template code in the profile folder.
import { randomBytes } from 'node:crypto';
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
const TEXT = {
  pl: { both: (e, x, y) => `${e}: maszyna zaproponuje ok. ${x} kg, ustaw na start ok. ${y} kg (szacunek).`, only: (e, y) => `${e}: maszyna może zaproponować za mało, ustaw na start ok. ${y} kg (szacunek).`, known: (e, x) => `${e}: maszyna zaproponuje ok. ${x} kg; sprawdź po pierwszej serii.`, light: (e, x, extension) => `${e}: ${x > 0 ? `maszyna zaproponuje ok. ${x} kg, ale to może nie być Twój wynik; ` : 'maszyna może zaproponować za dużo; '}zacznij wyraźnie lżej${extension ? ', lżej niż przy zginaniu nadgarstków,' : ''} i dołóż po pierwszej serii.`, none: e => `${e}: konto nie zna Twojego wyniku, zacznij lekko i dołóż po pierwszej serii.`, rule: 'Po serii ma zostać tyle powtórzeń zapasu, ile w planie; więcej → dołóż, mniej → odejmij.' },
  en: { both: (e, x, y) => `${e}: the machine will propose about ${x} kg, start with about ${y} kg (estimate).`, only: (e, y) => `${e}: the machine may propose too little, start with about ${y} kg (estimate).`, known: (e, x) => `${e}: the machine will propose about ${x} kg; check it after the first set.`, light: (e, x, extension) => `${e}: ${x > 0 ? `the machine will propose about ${x} kg, which may not come from your own result; ` : 'the machine may propose too much; '}start clearly lighter${extension ? ', lighter than for wrist flexion,' : ''} and add weight after the first set.`, none: e => `${e}: your account has no result for this exercise yet, start light and add weight after the first set.`, rule: 'After the set you should have as many reps in reserve as the plan says; more → add weight, fewer → take some off.' }
};
/** Short list for the user; the rule about reserve reps is said once at the end. */
export function loadNoteLines(notes, language = 'pl') {
  const text = TEXT[language] ?? TEXT.pl, all = Array.isArray(notes) ? notes : [], lines = [];
  // 745: wrist work: small muscles, and the first proposal of the account may be far too heavy; no estimate from other exercises
  for (const note of all) if (note?.light) lines.push(text.light(note.exercise, note.x, note.light === 'extension'));
  const list = all.filter(note => !note?.light);
  for (const note of list) if (note?.y > 0) lines.push(note.x > 0 ? text.both(note.exercise, note.x, note.y) : text.only(note.exercise, note.y)); else if (note?.x > 0) lines.push(text.known(note.exercise, note.x)); // 744: never "no result" next to real kg
  const none = [...new Set(list.filter(note => !(note?.y > 0) && !(note?.x > 0)).map(note => note.exercise))];
  if (none.length) lines.push(text.none(none.join(', ')));
  const unique = [...new Set(lines)];
  return unique.length ? [...unique, text.rule] : [];
}
const file = dir => dir + '/load-adjustment-notes.json';
export async function readLoadNotes(dir) {
  try { const stat = await lstat(file(dir)); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1_000_000) return {}; const value = JSON.parse(await readFile(file(dir), 'utf8')); return value?.version === 1 && value.programs && typeof value.programs === 'object' ? value.programs : {}; } catch { return {}; }
}
export async function saveLoadNotes(dir, programs, language = 'pl') {
  const all = { ...await readLoadNotes(dir) }, now = new Date().toISOString();
  for (const [code, notes] of Object.entries(programs)) { if (notes?.length) all[code] = { notes, language, savedAt: now }; else delete all[code]; }
  const kept = Object.fromEntries(Object.entries(all).sort((a, b) => String(b[1].savedAt).localeCompare(String(a[1].savedAt))).slice(0, 200));
  const temp = `${file(dir)}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify({ version: 1, programs: kept }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try { await rename(temp, file(dir)); } finally { try { await unlink(temp); } catch { /* renamed */ } }
}
/**
 * 744: one source for the notes after a save and for gm_coach_check_saved_loads: the kg of the saved templates and the same
 * comparison (findLowSavedLoads → low). programs: read templates; planned: code → notes of the preview. → code → notes
 */
export function savedLoadNotes(programs, low, planned = {}) {
  return Object.fromEntries(programs.map(program => {
    const found = low.filter(row => row.code === program.code), ids = new Set(found.map(row => row.actionLibraryId));
    return [program.code, [...found.map(row => ({ actionLibraryId: row.actionLibraryId, exercise: row.exercise, x: row.savedKg, y: row.suggestedKg })), ...settleLoadNotes((planned[program.code] ?? []).filter(note => !ids.has(note.actionLibraryId)), program.exercises ?? [])]];
  }));
}
/** kg of the saved template replace the guess of x; a note whose kg are already close to the estimate is not needed. */
export function settleLoadNotes(notes, exercises) {
  return notes.flatMap(note => {
    const label = String((exercises.find(row => row.actionLibraryId === note.actionLibraryId && /% 1RM/.test(String((row.sets?.[0] ?? row.firstSet)?.displayLoad ?? '')))?.sets?.[0] ?? exercises.find(row => row.actionLibraryId === note.actionLibraryId)?.firstSet)?.displayLoad ?? '');
    const x = Number(/([\d.]+) kg/.exec(label)?.[1]);
    if (!(x > 0)) return [note];
    return note.y > 0 && x >= note.y * 0.9 ? [] : [{ ...note, x }];
  });
}
