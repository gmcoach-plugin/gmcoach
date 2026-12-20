import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WARMUP_KINDS } from '../plugin/plan-input-issues.mjs';
import { COACH_INITIALIZE_INSTRUCTIONS as init } from '../plugin/initialize-instructions.mjs';

// Instruction contract only: wording does not prove model compliance in a fresh chat.
const read = file => readFile(new URL(file, import.meta.url), 'utf8');

test('startup instructions carry the plan/cycle contract cheat sheet', () => {
  for (const kind of WARMUP_KINDS) assert.ok(init.includes(kind), kind);
  for (const fragment of ['Ściągawka kontraktu planu i cyklu', 'bez czytania tools-reference.md', 'startWeek', 'endWeek', 'nie weeks ani goal', 'intakeAnswers', 'rirTarget 0–5', 'paired-symmetric', 'explicit-sides', 'side=1 (lewa)', 'side=2 (prawa)', 'sideTransitionSeconds', 'loadMode tylko smart-rm', 'bodyweight, other albo none', 'progressionLevers', 'exerciseRotation', 'sectionRotation', 'unchangedDoseReason']) assert.ok(init.includes(fragment), fragment);
  assert.ok(init.length < 20000, `initialize instructions too long: ${init.length}`);
});

test('startup instructions define the fast path without inventing tool parameters', () => {
  for (const fragment of ['Szybka ścieżka', 'od razu buduj pełny cykl z blokami', 'tryb zbiorczy', 'WSZYSTKIE zgłoszone błędy w jednej poprawce', 'nie powtarzaj odczytów', 'nie czytaj pełnej dokumentacji bez potrzeby', 'kategoriami', 'bez zbędnych rund oczekiwania', 'sekwencyjnie']) assert.ok(init.includes(fragment), fragment);
});

test('both SKILL.md copies and tools-reference carry the fast path and keep 699 trainer rules', async () => {
  for (const file of ['../plugin/SKILL.md', '../plugin/skills/speediance-coach/SKILL.md']) {
    const text = await read(file);
    for (const fragment of ['## Szybka ścieżka planu (mniej rund)', 'jednym zbiorczym podglądem', 'w jednej poprawce', 'kategoriami', 'bez zbędnych rund oczekiwania', 'Cykl bloków domyślnie', 'Długość kontynuacji', 'Badania bez osobnej zgody', 'Język użytkownika', 'Prowadzenie za rękę']) assert.ok(text.includes(fragment), `${file}: ${fragment}`);
  }
  assert.match(await read('../plugin/skills/speediance-coach/references/tools-reference.md'), /tylko jego sekcję \(nie cały plik\)/);
  const coach = await read('../plugin/skills/coach/SKILL.md');
  for (const fragment of ['**Cykl bloków to domyślny format**', '## Opis bloków', '## Kontynuacja planu', '## Język']) assert.ok(coach.includes(fragment), fragment);
});

test('fast path is not worse than 1.0.699: every 699 startup sentence is retained', async () => {
  const old = path.join(os.homedir(), '.codex/plugins/cache/personal/gm-coach/1.0.699+codex.20261205/initialize-instructions.mjs');
  if (!existsSync(old)) return;
  const { COACH_INITIALIZE_INSTRUCTIONS: previous } = await import(pathToFileURL(old).href);
  for (const sentence of previous.split(/(?<=\.) /)) assert.ok(init.includes(sentence), sentence.slice(0, 80));
});

test('new files are listed and UTF-8 LF without mojibake', async () => {
  const files = (await read('../plugin/scripts/plugin-files.txt')).split('\n').map(line => line.trim());
  assert.ok(files.includes('tests/speed-instructions-700.test.mjs'));
  for (const file of ['../plugin/initialize-instructions.mjs', '../plugin/SKILL.md', '../plugin/skills/speediance-coach/SKILL.md', '../plugin/skills/speediance-coach/references/tools-reference.md']) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(new URL(file, import.meta.url)));
    assert.ok(!text.includes('\r'), file);
    assert.doesNotMatch(text, /Ä|Ĺ|Ă„|â€/, file);
  }
});
