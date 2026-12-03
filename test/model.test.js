'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');
const { buildReport } = require('../src/core/report');

const plan = (goals, sprint) => ({ title: 'T', sprint: Object.assign({ start: '2027-01-04', lengthWeeks: 2, count: 6 }, sprint), goals });

test('sprint references resolve to whole sprints with inclusive end dates', () => {
  const p = M.normalize(plan([{ title: 'G', sprints: '2-3', epics: [{ title: 'E', sprints: 2 }, { title: 'F', startSprint: 3, endSprint: 3 }] }]));
  const g = p.goals[0];
  assert.deepEqual([g.start, g.end], ['2027-01-18', '2027-02-14']);
  assert.deepEqual([g.epics[0].start, g.epics[0].end], ['2027-01-18', '2027-01-31']);
  assert.deepEqual([g.epics[1].start, g.epics[1].end], ['2027-02-01', '2027-02-14']);
});

test('sprint references use the displayed sprint numbers', () => {
  const p = M.normalize(plan([{ title: 'G', sprints: [42, 43] }], { firstNumber: 41 }));
  assert.deepEqual([p.goals[0].start, p.goals[0].end], ['2027-01-18', '2027-02-14']);
});

test('a goal without dates spans its epics and an epic without dates takes the goal range', () => {
  const p = M.normalize(plan([
    { title: 'A', epics: [{ title: 'x', sprints: 2 }, { title: 'y', sprints: 4 }] },
    { title: 'B', sprints: '1-2', epics: ['plain epic'] },
  ]));
  assert.deepEqual([p.goals[0].start, p.goals[0].end], ['2027-01-18', '2027-02-28']);
  assert.deepEqual([p.goals[1].epics[0].start, p.goals[1].epics[0].end], ['2027-01-04', '2027-01-31']);
});

test('string tasks and done flags become task objects', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: ['one', { title: 'two', done: true, assignee: 'Ann' }] }] }]));
  const [a, b] = p.goals[0].epics[0].tasks;
  assert.equal(a.title, 'one');
  assert.equal(a.status, 'todo');
  assert.equal(b.status, 'done');
  assert.equal(b.assignee, 'Ann');
  assert.match(a.id, /^t-/);
});

test('duplicate ids are replaced and existing unique ids are kept', () => {
  const p = M.normalize(plan([{ id: 'same', title: 'A' }, { id: 'same', title: 'B' }]));
  assert.equal(p.goals[0].id, 'same');
  assert.notEqual(p.goals[1].id, 'same');
});

test('bad input reports the path of the problem', () => {
  assert.throws(() => M.normalize(plan([{ title: 'G', epics: [{ title: 'E', sprints: 'soon' }] }])), /goals\[0\]\.epics\[0\]\.sprints/);
  assert.throws(() => M.normalize(plan([{ title: 'G', start: '2027-13-01' }])), /goals\[0\]\.start/);
  assert.throws(() => M.normalize(plan([], { lengthWeeks: 0 })), /sprint\.lengthWeeks/);
});

test('changing the sprint length keeps item dates and reports items shorter than a sprint', () => {
  const p = M.normalize(plan([{ title: 'G', sprints: 1 }]));
  p.sprint.lengthWeeks = 3;
  const again = M.normalize(p);
  assert.deepEqual([again.goals[0].start, again.goals[0].end], ['2027-01-04', '2027-01-17']);
  const issues = M.validate(again);
  assert.ok(issues.some(i => i.level === 'warning' && /shorter than one sprint/.test(i.message)));
});

test('aligning snaps to sprint boundaries and enforces at least one sprint', () => {
  const p = M.normalize(plan([{ title: 'G', start: '2027-01-06', end: '2027-01-12' }]));
  const tl = M.timeline(p);
  assert.deepEqual(M.aligned(tl, p.goals[0]), { start: '2027-01-04', end: '2027-01-17' });
});

test('shrinking a goal trims epics at its edges and leaves inner epics alone', () => {
  const p = M.normalize(plan([{ title: 'G', sprints: '1-6', epics: [
    { title: 'left', sprints: '1-3' }, { title: 'inner', sprints: '3-4' }, { title: 'right', sprints: '4-6' },
  ] }]));
  const tl = M.timeline(p);
  const g = p.goals[0];
  Object.assign(g, { start: '2027-01-18', end: '2027-03-14' });
  assert.equal(M.clipEpicsToGoal(tl, g), 2);
  assert.deepEqual(g.epics.map(e => [e.start, e.end]), [
    ['2027-01-18', '2027-02-14'],
    ['2027-02-01', '2027-02-28'],
    ['2027-02-15', '2027-03-14'],
  ]);
});

test('an epic left fully outside the goal moves to the nearest edge and stays one sprint long', () => {
  const p = M.normalize(plan([{ title: 'G', sprints: '1-6', epics: [{ title: 'early', sprints: 1 }, { title: 'late', sprints: '5-6' }] }]));
  const tl = M.timeline(p);
  const g = p.goals[0];
  Object.assign(g, { start: '2027-01-18', end: '2027-02-28' });
  M.clipEpicsToGoal(tl, g);
  assert.deepEqual(g.epics.map(e => [e.start, e.end]), [
    ['2027-01-18', '2027-01-31'],
    ['2027-02-15', '2027-02-28'],
  ]);
});

test('a goal with epics always spans from its earliest to its latest epic', () => {
  const p = M.normalize(plan([
    { title: 'Wider', sprints: '1-6', epics: [{ title: 'a', sprints: 2 }, { title: 'b', sprints: '3-4' }] },
    { title: 'Narrower', sprints: 1, epics: [{ title: 'c', sprints: '1-2' }, { title: 'd', sprints: 5 }] },
    { title: 'Empty', sprints: '2-3' },
  ]));
  assert.deepEqual(p.goals.map(g => [g.start, g.end]), [
    ['2027-01-18', '2027-02-28'],
    ['2027-01-04', '2027-03-14'],
    ['2027-01-18', '2027-02-14'],
  ]);
  assert.ok(!M.validate(p).some(i => /outside its goal/.test(i.message)));
});

test('fitGoalToEpics reports whether the goal changed', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'a', sprints: '1-2' }] }]));
  const g = p.goals[0];
  assert.equal(M.fitGoalToEpics(g), false);
  g.epics[0].end = '2027-02-14';
  assert.equal(M.fitGoalToEpics(g), true);
  assert.equal(g.end, '2027-02-14');
  assert.equal(M.fitGoalToEpics({ start: '2027-01-04', end: '2027-01-17', epics: [] }), false);
});

test('progress counts tasks across epics', () => {
  const p = M.normalize(plan([{ title: 'G', epics: [{ title: 'E', tasks: [{ title: 'a', status: 'done' }, 'b'] }, { title: 'F', tasks: [{ title: 'c', done: true }] }] }]));
  assert.deepEqual(M.progress(p.goals[0]), { done: 2, total: 3, ratio: 2 / 3 });
});

test('the HTML report round-trips the plan and keeps markup in text safe', () => {
  const p = M.normalize(plan([{ title: '</script><b>boom</b> <!-- x', sprints: 1, epics: [{ title: 'E', tasks: ['t'] }] }]));
  const html = buildReport(p);
  assert.deepEqual(M.extractPlan(html), p);
  assert.equal(html.split('</script>').length - 1, 2);
  assert.ok(!html.includes('<!-- x'));
});

test('extractPlan rejects HTML that is not a report', () => {
  assert.throws(() => M.extractPlan('<html><body>hi</body></html>'), /gantt-plan/);
});
