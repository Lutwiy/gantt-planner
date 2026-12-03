'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');

const plan = goals => M.normalize({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 8 }, goals });
const ids = list => list.map(x => x.id);

test('sortByDates orders goals, epics and tasks by start, then end, then current order', () => {
  const p = plan([
    { id: 'late', title: 'Late', epics: [{ id: 'e5', title: 'E5', sprints: '5-6' }] },
    { id: 'early', title: 'Early', epics: [
      { id: 'long', title: 'Long', sprints: '1-3', tasks: [
        { id: 't2', title: 'T2', start: '2027-01-10', end: '2027-01-12' },
        { id: 'tu', title: 'Unscheduled' },
        { id: 't1', title: 'T1', start: '2027-01-05', end: '2027-01-20' },
        { id: 't0', title: 'T0', start: '2027-01-05', end: '2027-01-06' },
      ] },
      { id: 'short', title: 'Short', sprints: '1' },
      { id: 'same', title: 'Same', sprints: '1' },
    ] },
  ]);
  assert.equal(M.sortByDates(p), true);
  assert.deepEqual(ids(p.goals), ['early', 'late']);
  assert.deepEqual(ids(p.goals[0].epics), ['short', 'same', 'long']);
  assert.deepEqual(ids(p.goals[0].epics[2].tasks), ['t0', 't1', 't2', 'tu']);
});

test('sortByDates reports no change when the order already follows the dates', () => {
  const p = plan([{ id: 'a', title: 'A', sprints: 1 }, { id: 'b', title: 'B', sprints: 2 }]);
  assert.equal(M.sortByDates(p), false);
  assert.deepEqual(ids(p.goals), ['a', 'b']);
});
