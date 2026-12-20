import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { addMonthKey, monthKeysBetween } from '../plugin/calendar-dates.mjs';

const readerUrl = pathToFileURL(fileURLToPath(new URL('../plugin/native-workout-reader.mjs', import.meta.url))).href;

test('month keys do not skip a month from day 31 and cross years', () => {
  assert.deepEqual(monthKeysBetween('2026-01', '2026-03'), ['2026-01', '2026-02', '2026-03']);
  assert.equal(addMonthKey('2026-12', 1), '2027-01');
  assert.equal(addMonthKey('2026-03', -2), '2026-01');
});

for (const zone of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
  for (const [label, now, days, months] of [
    ['month end 23:30', 'new Date(2026, 2, 31, 23, 30)', 62, ['2026-01', '2026-02', '2026-03']],
    ['31 January evening', 'new Date(2026, 0, 31, 22, 0)', 31, ['2026-01']],
    ['1 March after midnight', 'new Date(2026, 2, 1, 0, 30)', 40, ['2026-01', '2026-02', '2026-03']]
  ]) {
    test('history window months are consistent in ' + zone + ' (' + label + ')', () => {
      const script = "import { createNativeWorkoutReader } from '" + readerUrl + "';" +
        "const paths=[];const reader=createNativeWorkoutReader({now:()=>" + now + ",deviceType:2,apiRead:async p=>{paths.push(p);return {code:0,data:[]};}});" +
        "const report=await reader.workoutsReport(" + days + ");" +
        "console.log(JSON.stringify({months:report.calendarCompletedHistoryCoverage.requestedMonths,range:report.requestedRange,calendar:paths.filter(p=>p.includes('monthNew'))}));";
      const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: zone }, encoding: 'utf8' }));
      assert.deepEqual(out.months.slice(-months.length), months);
      assert.equal(new Set(out.months).size, out.months.length);
      assert.ok(out.calendar.length > 0 && out.calendar.every(p => p.endsWith('selectedDeviceType=2')));
      const last = out.range.endDateExclusive;
      assert.ok(out.months.at(-1) === addMonthKey(last.slice(0, 7), last.endsWith('-01') ? -1 : 0));
    });
  }
}
