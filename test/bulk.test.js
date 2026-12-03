'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');

const plan = goals => M.normalize({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 8 }, goals });
const range = x => [x.start, x.end];

test('scheduleTasks gives every unscheduled task the period of its epic', () => {
  const p = plan([{ title: 'G', epics: [
    { id: 'a', title: 'A', sprints: '2-3', tasks: ['x', { title: 'dated', start: '2027-01-20', end: '2027-02-03' }] },
    { id: 'b', title: 'B', sprints: 4, tasks: ['y', 'z'] },
  ] }]);
  assert.equal(M.scheduleTasks(p), 3);
  const [a, b] = p.goals[0].epics;
  assert.deepEqual(range(a.tasks[0]), ['2027-01-18', '2027-02-14']);
  assert.deepEqual(range(a.tasks[1]), ['2027-01-20', '2027-02-03']);
  assert.deepEqual(b.tasks.map(range), [['2027-02-15', '2027-02-28'], ['2027-02-15', '2027-02-28']]);
  M.fitPlan(p);
  assert.deepEqual(range(a), ['2027-01-18', '2027-02-14']);
});

test('scheduleTasks can be limited to some epics', () => {
  const p = plan([{ title: 'G', epics: [{ id: 'a', title: 'A', tasks: ['x'] }, { id: 'b', title: 'B', tasks: ['y'] }] }]);
  assert.equal(M.scheduleTasks(p, ['b']), 1);
  assert.ok(!p.goals[0].epics[0].tasks[0].start);
  assert.ok(p.goals[0].epics[1].tasks[0].start);
});

test('shiftFrom an epic moves it and every epic, task and empty goal below it', () => {
  const p = plan([
    { id: 'g1', title: 'G1', epics: [
      { id: 'a', title: 'A', sprints: 1 },
      { id: 'b', title: 'B', sprints: 2, tasks: [{ id: 't', title: 't', start: '2027-01-20', end: '2027-01-22' }] },
      { id: 'c', title: 'C', sprints: 3 },
    ] },
    { id: 'g2', title: 'G2', epics: [{ id: 'd', title: 'D', sprints: 4 }] },
    { id: 'g3', title: 'G3', sprints: 5 },
  ]);
  M.shiftFrom(p, 'b', 14);
  M.fitPlan(p);
  const [g1, g2, g3] = p.goals;
  const [a, b, c] = g1.epics;
  assert.deepEqual(range(a), ['2027-01-04', '2027-01-17']);
  assert.deepEqual(range(b), ['2027-02-01', '2027-02-14']);
  assert.deepEqual(range(b.tasks[0]), ['2027-02-03', '2027-02-05']);
  assert.deepEqual(range(c), ['2027-02-15', '2027-02-28']);
  assert.deepEqual(range(g2.epics[0]), ['2027-03-01', '2027-03-14']);
  assert.deepEqual(range(g3), ['2027-03-15', '2027-03-28']);
  assert.deepEqual(range(g1), ['2027-01-04', '2027-02-28']);
});

test('shiftFrom a goal moves that goal and the goals below, and can move left', () => {
  const p = plan([
    { id: 'g1', title: 'G1', sprints: 1 },
    { id: 'g2', title: 'G2', epics: [{ id: 'd', title: 'D', sprints: 4 }] },
    { id: 'g3', title: 'G3', sprints: 5 },
  ]);
  M.shiftFrom(p, 'g2', -14);
  M.fitPlan(p);
  assert.deepEqual(p.goals.map(range), [['2027-01-04', '2027-01-17'], ['2027-02-01', '2027-02-14'], ['2027-02-15', '2027-02-28']]);
});

test('shiftFrom a task moves later tasks by days and task-less epics below by whole sprints', () => {
  const p = plan([
    { id: 'g1', title: 'G1', epics: [
      { id: 'a', title: 'A', tasks: [{ id: 'x', title: 'x', start: '2027-01-04', end: '2027-01-05' }, { id: 'y', title: 'y', start: '2027-01-06', end: '2027-01-07' }] },
      { id: 'b', title: 'B', sprints: 2 },
    ] },
    { id: 'g2', title: 'G2', epics: [{ id: 'd', title: 'D', tasks: [{ id: 'z', title: 'z', start: '2027-02-01', end: '2027-02-02' }, 'unscheduled'] }] },
  ]);
  assert.equal(M.shiftFrom(p, 'y', 3), 3);
  M.fitPlan(p);
  const [a, b] = p.goals[0].epics;
  const d = p.goals[1].epics[0];
  assert.deepEqual(a.tasks.map(range), [['2027-01-04', '2027-01-05'], ['2027-01-09', '2027-01-10']]);
  assert.deepEqual(range(a), ['2027-01-04', '2027-01-17']);
  assert.deepEqual(range(b), ['2027-02-01', '2027-02-14']);
  assert.deepEqual(range(d.tasks[0]), ['2027-02-04', '2027-02-05']);
  assert.ok(!d.tasks[1].start);
});
