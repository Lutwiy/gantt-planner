'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');

const plan = goals => ({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 6 }, goals });
const range = x => [x.start, x.end];

test('tasks may have dates; tasks without dates stay unscheduled', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', sprints: '1-3', tasks: [
    { title: 'a', sprints: 2 }, { title: 'b', start: '2027-02-01', end: '2027-02-14' }, 'c',
  ] }] }]));
  const [a, b, c] = p.goals[0].epics[0].tasks;
  assert.deepEqual(range(a), ['2027-01-18', '2027-01-31']);
  assert.deepEqual(range(b), ['2027-02-01', '2027-02-14']);
  assert.ok(!('start' in c) && !('end' in c));
});

test('an epic with dated tasks spans them, and the goal spans its epics', () => {
  const p = M.normalize(plan([{ title: 'G', sprints: '1-6', epics: [
    { title: 'E', sprints: '1-6', tasks: [{ title: 'a', sprints: 3 }, { title: 'b', sprints: 4 }, 'undated'] },
    { title: 'F', sprints: 5, tasks: ['undated only'] },
  ] }]));
  const [e, f] = p.goals[0].epics;
  assert.deepEqual(range(e), ['2027-02-01', '2027-02-28']);
  assert.deepEqual(range(f), ['2027-03-01', '2027-03-14']);
  assert.deepEqual(range(p.goals[0]), ['2027-02-01', '2027-03-14']);
});

test('fitPlan refits epics to tasks and goals to epics after an edit', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [{ title: 'a', sprints: 1 }] }] }]));
  p.goals[0].epics[0].tasks[0].end = '2027-02-14';
  M.fitPlan(p);
  assert.deepEqual(range(p.goals[0].epics[0]), ['2027-01-04', '2027-02-14']);
  assert.deepEqual(range(p.goals[0]), ['2027-01-04', '2027-02-14']);
});

test('shrinking a goal trims epics and then their tasks', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [{ title: 'a', sprints: '1-2' }, { title: 'b', sprints: '3-4' }] }] }]));
  const tl = M.timeline(p);
  const g = p.goals[0];
  Object.assign(g, { start: '2027-01-04', end: '2027-01-31' });
  M.clipEpicsToGoal(tl, g);
  M.fitPlan(p);
  assert.deepEqual(g.epics[0].tasks.map(range), [['2027-01-04', '2027-01-31'], ['2027-01-04', '2027-01-31']]);
  assert.deepEqual(range(g), ['2027-01-04', '2027-01-31']);
});

test('shrinking an epic trims its dated tasks only', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [{ title: 'a', sprints: '1-3' }, 'undated'] }] }]));
  const tl = M.timeline(p);
  const e = p.goals[0].epics[0];
  Object.assign(e, { start: '2027-01-18', end: '2027-02-14' });
  assert.equal(M.clipTasksToEpic(tl, e), 1);
  assert.deepEqual(range(e.tasks[0]), ['2027-01-18', '2027-02-14']);
  assert.ok(!e.tasks[1].start);
});

test('a task can be one day long and is never flagged as shorter than a sprint', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [
    { title: 'one day', start: '2027-01-20', end: '2027-01-20' }, { title: 'start only', start: '2027-02-03' },
  ] }] }]));
  const [a, b] = p.goals[0].epics[0].tasks;
  assert.deepEqual(range(a), ['2027-01-20', '2027-01-20']);
  assert.deepEqual(range(b), ['2027-02-03', '2027-02-03']);
  assert.ok(!M.validate(p).some(i => /Task/.test(i.message)));
});

test('an epic covers the whole sprints its tasks touch', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [
    { title: 'a', start: '2027-01-20', end: '2027-01-22' }, { title: 'b', start: '2027-02-02', end: '2027-02-02' },
  ] }] }]));
  assert.deepEqual(range(p.goals[0].epics[0]), ['2027-01-18', '2027-02-14']);
  assert.deepEqual(range(p.goals[0]), ['2027-01-18', '2027-02-14']);
});

test('a task left fully outside a shrunk epic moves to its edge and keeps its length', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [
    { title: 'early', start: '2027-01-05', end: '2027-01-07' }, { title: 'late', start: '2027-02-08', end: '2027-02-12' },
  ] }] }]));
  const tl = M.timeline(p);
  const e = p.goals[0].epics[0];
  Object.assign(e, { start: '2027-01-18', end: '2027-01-31' });
  M.clipTasksToEpic(tl, e);
  assert.deepEqual(e.tasks.map(range), [['2027-01-18', '2027-01-20'], ['2027-01-27', '2027-01-31']]);
});

const d = (epicTasks, extra) => Object.assign({
  baseUrl: 'https://jira', projectKey: 'PROJ',
  goals: [{ id: '1', title: 'G', rank: '0|a', category: 'new' }],
  epics: [{ key: 'PROJ-1', title: 'E', category: 'new', goalId: '1', rank: '0|a', start: '', end: '', url: 'https://jira/browse/PROJ-1', tasks: epicTasks }],
}, extra);
const t = (key, rank, extra) => Object.assign({ key, title: key, category: 'new', assignee: '', rank, start: '', end: '', url: `https://jira/browse/${key}` }, extra);

test('Jira tasks come in board order with mapped status and assignee, and with their Product GO dates', () => {
  const { plan: p, stats } = M.mergeJira(M.normalize(plan([])), d([
    t('PROJ-3', '0|c', { category: 'done' }),
    t('PROJ-2', '0|b', { category: 'indeterminate', assignee: 'Ann', start: '2027-01-06', end: '2027-01-08' }),
    t('PROJ-4', '0|d'),
  ]));
  const tasks = p.goals[0].epics[0].tasks;
  assert.deepEqual(tasks.map(x => [x.id, x.status, x.assignee || '']), [['PROJ-2', 'in-progress', 'Ann'], ['PROJ-3', 'done', ''], ['PROJ-4', 'todo', '']]);
  const e = p.goals[0].epics[0];
  assert.deepEqual(range(tasks[0]), ['2027-01-06', '2027-01-08'], 'Product GO dates are taken');
  assert.ok(tasks.slice(1).every(x => x.start === e.start && x.end === e.end), 'tasks without dates get the epic period');
  assert.deepEqual(tasks[0].jira, { key: 'PROJ-2', url: 'https://jira/browse/PROJ-2' });
  assert.equal(stats.tasks, 3);
});

test('new epics and goals take their Product GO dates; existing ones keep their period', () => {
  const data = d([]);
  Object.assign(data.epics[0], { start: '2027-03-01', end: '2027-03-28' });
  const e = M.mergeJira(M.normalize(plan([])), data).plan.goals[0].epics[0];
  assert.deepEqual(range(e), ['2027-03-01', '2027-03-28']);

  const first = M.mergeJira(M.normalize(plan([])), d([])).plan;
  Object.assign(first.goals[0].epics[0], { start: '2027-02-01', end: '2027-02-14' });
  const again = M.mergeJira(M.normalize(first), Object.assign(d([]), { epics: [Object.assign(d([]).epics[0], { start: '2027-03-01', end: '2027-03-28' })] })).plan;
  assert.deepEqual(range(again.goals[0].epics[0]), ['2027-02-01', '2027-02-14'], 'an existing epic keeps its period');

  const half = Object.assign(d([]), { epics: [Object.assign(d([]).epics[0], { start: '2027-03-01', end: '' })] });
  assert.deepEqual(range(M.mergeJira(M.normalize(plan([])), half).plan.goals[0].epics[0]), ['2027-01-04', '2027-01-17'], 'a half-empty Product GO period is ignored');

  const solo = M.mergeJira(M.normalize(plan([])), Object.assign(d([]), { goals: [{ id: '1', title: 'G', rank: '0|a', category: 'new', start: '2027-01-18', end: '2027-02-14' }], epics: [] })).plan;
  assert.deepEqual(range(solo.goals[0]), ['2027-01-18', '2027-02-14']);
});

test('a second sync keeps task periods, notes and local tasks and drops tasks gone from Jira', () => {
  const first = M.mergeJira(M.normalize(plan([])), d([t('PROJ-2', '0|a'), t('PROJ-3', '0|b')])).plan;
  const e = first.goals[0].epics[0];
  Object.assign(e.tasks[0], { start: '2027-02-15', end: '2027-02-28', notes: 'mine', estimate: '3d' });
  e.tasks.push({ id: 't-local', title: 'local', status: 'todo' });
  const { plan: p, stats } = M.mergeJira(M.normalize(first), d([t('PROJ-2', '0|a', { title: 'Renamed', category: 'done', start: '2027-03-01', end: '2027-03-05' })]));
  const tasks = p.goals[0].epics[0].tasks;
  assert.deepEqual(tasks.map(x => x.title), ['Renamed', 'local']);
  assert.deepEqual([...range(tasks[0]), tasks[0].status, tasks[0].notes, tasks[0].estimate], ['2027-02-15', '2027-02-28', 'done', 'mine', '3d']);
  assert.equal(stats.removed, 1);
});
