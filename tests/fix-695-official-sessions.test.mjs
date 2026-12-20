import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNativeWorkoutReader } from '../plugin/native-workout-reader.mjs';
import { readCompletedSessionBatch } from '../plugin/completed-session-batch.mjs';

// GM2 account (deviceType 2) whose calendar holds an official program session (type 2) and a strength test (unknown type 8).
const days = Array.from({ length: 31 }, (_, i) => ({ date: '2026-03-' + String(i + 1).padStart(2, '0'), trainingPlanList: [] }));
days[9].trainingPlanList.push({ trainingId: 777, type: 2, isFinish: 1, deviceType: 2, title: '4 weeks to a stronger you' });
days[11].trainingPlanList.push({ trainingId: 888, type: 8, isFinish: 1, deviceType: 2, title: 'Strength test' });
const rejected = { code: 5003, message: 'training type mismatch' };

function api(handlers) {
  const paths = [];
  return { paths, apiRead: async path => {
    paths.push(path);
    if (path.includes('monthNew')) { assert.ok(path.endsWith('selectedDeviceType=2')); return { code: 0, data: days }; }
    if (path.includes('userTrainingDataRecord')) return { code: 0, data: [] };
    for (const [needle, reply] of handlers) if (path.includes(needle)) return reply;
    return { code: 1, message: 'unknown' };
  } };
}
const reader = apiRead => createNativeWorkoutReader({ apiRead, deviceType: 2, now: () => new Date(2026, 2, 20, 12) });

test('official program detail rejection falls back to the sibling endpoint and then the summary', async () => {
  const { apiRead, paths } = api([['/courseTrainingInfoDetail/', rejected], ['/aiCourseTrainingInfoDetail/', rejected], ['/courseTrainingInfo/', { code: 0, data: { title: '4 weeks to a stronger you' } }]]);
  const result = await reader(apiRead).calendarSession('777', 'course', '2026-03-10');
  assert.equal(result.detailStatus, 'detail-rejected-summary-only');
  assert.deepEqual(result.detail, []);
  assert.equal(result.info.title, '4 weeks to a stronger you');
  assert.deepEqual(result.detailAttempts.map(a => [a.kind, a.apiCode]), [['course', 5003], ['ai', 5003]]);
  assert.ok(paths.filter(p => !p.includes('monthNew')).every(p => p.startsWith('/app/trainingInfo/')), 'read-only endpoints');
});

test('official program detail is read from the sibling namespace when the primary one rejects', async () => {
  const { apiRead } = api([['/courseTrainingInfoDetail/', rejected], ['/aiCourseTrainingInfoDetail/', { code: 0, data: [{ actionLibraryId: 5 }] }]]);
  const result = await reader(apiRead).calendarSession('777', 'course', '2026-03-10');
  assert.deepEqual(result.detail, [{ actionLibraryId: 5 }]);
  assert.equal(result.detailFallback.to, 'ai');
});

test('when every known endpoint rejects the error keeps all codes', async () => {
  const { apiRead } = api([]);
  const error = await reader(apiRead).calendarSession('777', 'course', '2026-03-10').catch(e => e);
  assert.equal(error.apiCode, 1);
  assert.equal(error.detailAttempts.length, 3);
});

test('strength test entry is summary-only: listed as unsupported and never read for detail', async () => {
  const { apiRead, paths } = api([]);
  const report = await reader(apiRead).workoutsReport(20);
  assert.deepEqual(report.unsupportedCalendarSessions.map(s => [s.training_id, s.kind, s.detailStatus]), [['888', 'unsupported', 'calendar-namespace-unsupported']]);
  assert.deepEqual(report.calendarCompletedSessions.map(s => s.training_id), ['777']);
  assert.ok(!paths.some(p => p.includes('888')));
});

test('completed session batch reports API code and endpoint for rejected detail', async () => {
  const error = Object.assign(new Error('API Speediance odrzuciło żądanie (kod 5003).'), { code: 'SPEEDIANCE_API_5003', apiCode: 5003, apiMessage: 'training type mismatch', apiEndpoint: '/app/trainingInfo/courseTrainingInfoDetail/:id' });
  const out = await readCompletedSessionBatch({ consent_to_read_history: true, sessions: [{ training_id: '777', type: 'course', date: '2026-03-10' }] }, {
    resolveProfile: async () => 'p', readProfileConfig: async () => ({ config: {} }), accountFingerprint: () => 'f', readDetail: async () => { throw error; } });
  assert.equal(out.results[0].apiCode, 5003);
  assert.equal(out.results[0].apiEndpoint, '/app/trainingInfo/courseTrainingInfoDetail/:id');
  assert.ok(readFileSync(new URL('../plugin/mcp_server.mjs', import.meta.url), 'utf8').includes("probeSessionNamespaces(id, { skip: [sessionType] })"));
});
