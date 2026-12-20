import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { COACH_INITIALIZE_INSTRUCTIONS as init } from '../plugin/initialize-instructions.mjs';

// Instruction contract only: wording does not prove model compliance in a fresh chat.
const read = file => readFile(new URL(file, import.meta.url), 'utf8');
const RULES = ['Nie czytaj plików pluginu', 'zmieniaj tylko wskazane pola', 'poprawkę częściową', 'Procent 1RM bierz tylko z poziomów zwracanych przez narzędzia', 'percentReason', 'rest-pause i klaster to wyłącznie przybliżenie z wierszy serii', 'gm_coach_suggest_load liczy jedno ćwiczenie', 'Subagentowi'];

test('startup instructions carry the 701 speed rules and keep the 699/700 fast path', () => {
  for (const fragment of RULES) assert.ok(init.includes(fragment), fragment);
  for (const fragment of ['Szybka ścieżka', 'WSZYSTKIE zgłoszone błędy w jednej poprawce', 'niezależne wywołania wysyłaj razem']) assert.ok(init.includes(fragment), fragment);
  assert.ok(init.length < 20000, `initialize instructions too long: ${init.length}`);
});

test('both SKILL.md copies and tools-reference carry the 701 rules', async () => {
  for (const file of ['../plugin/SKILL.md', '../plugin/skills/speediance-coach/SKILL.md']) {
    const text = await read(file);
    for (const fragment of ['Nie czytaj plików pluginu', 'tylko wskazane pola', '%1RM tylko z poziomów presetu', 'rest-pause i klaster wyłącznie jako przybliżenie', 'suggest_load liczy jedno ćwiczenie', 'delegować budowę planu do subagenta', '## Szybka ścieżka planu (mniej rund)', 'Prowadzenie za rękę']) assert.ok(text.includes(fragment), `${file}: ${fragment}`);
  }
  const ref = await read('../plugin/skills/speediance-coach/references/tools-reference.md');
  assert.match(ref, /Szybka ścieżka: tej dokumentacji nie czytaj z dysku/);
  assert.match(ref, /tylko jego sekcję \(nie cały plik\)/);
});

test('701 rules do not contradict existing technique and percent rules', async () => {
  const cycle = await read('../plugin/skills/speediance-coach/instructions-cycle.md');
  assert.match(cycle, /rest-pause\/klaster = krótkie przerwy/);
  assert.match(init, /przybliżenie z wierszy serii/);
  assert.match(await read('../plugin/skills/speediance-coach/instructions-write.md'), /percentReason/);
});

test('701 test is listed and files are UTF-8 LF without mojibake', async () => {
  const files = (await read('../plugin/scripts/plugin-files.txt')).split('\n').map(line => line.trim());
  assert.ok(files.includes('tests/speed-instructions-701.test.mjs'));
  for (const file of ['../plugin/initialize-instructions.mjs', '../plugin/SKILL.md', '../plugin/skills/speediance-coach/SKILL.md', '../plugin/skills/speediance-coach/references/tools-reference.md']) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(new URL(file, import.meta.url)));
    assert.ok(!text.includes('\r'), file);
    assert.doesNotMatch(text, /Ä|Ĺ|â€/, file);
  }
});