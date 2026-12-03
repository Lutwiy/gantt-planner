'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');
const { buildReport } = require('../src/core/report');

const plan = markers => ({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 6 }, markers, goals: [] });

test('markers are lines or periods with a color and a visibility flag', () => {
  const p = M.normalize(plan([
    { title: 'Release', start: '2027-02-01', color: '#16A34A' },
    { title: 'Holidays', start: '2027-01-10', end: '2027-01-04', visible: false },
  ]));
  const [line, period] = p.markers;
  assert.deepEqual([line.title, line.start, line.end, line.color, line.visible], ['Release', '2027-02-01', undefined, '#16a34a', true]);
  assert.deepEqual([period.start, period.end, period.visible], ['2027-01-04', '2027-01-10', false]);
  assert.match(period.color, /^#[0-9a-f]{6}$/);
  assert.ok(line.id && period.id && line.id !== period.id);
});

test('a plan without markers gets an empty list, and bad marker dates are reported with their path', () => {
  assert.deepEqual(M.normalize(plan(undefined)).markers, []);
  assert.throws(() => M.normalize(plan([{ title: 'x', start: 'soon' }])), /markers\[0\]\.start/);
});

test('markers survive the HTML report round trip and show in the summary', () => {
  const p = M.normalize(plan([{ title: 'Code freeze', start: '2027-02-10', end: '2027-02-14' }]));
  assert.deepEqual(M.extractPlan(buildReport(p)).markers, p.markers);
  assert.match(M.summary(p), /Code freeze 2027-02-10 \.\. 2027-02-14/);
});
