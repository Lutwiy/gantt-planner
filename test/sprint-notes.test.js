'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');
const { buildReport } = require('../src/core/report');

const plan = (goals, sprintNotes) => M.normalize({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 4, firstNumber: 10 }, sprintNotes, goals });

test('an empty sprint note shows the epics that end in that sprint, in chart order', () => {
  const p = plan([
    { title: 'G1', epics: [{ title: 'Login', sprints: '10-11' }, { title: 'Roles', sprints: 11 }, { title: 'Audit', sprints: 10 }] },
    { title: 'G2', epics: [{ title: 'Search', sprints: '11-12' }] },
  ]);
  const tl = M.timeline(p);
  assert.deepEqual(M.sprintNote(p, tl.sprints[0]), { text: 'Audit', auto: true });
  assert.deepEqual(M.sprintNote(p, tl.sprints[1]), { text: 'Login, Roles', auto: true });
  assert.deepEqual(M.sprintNote(p, tl.sprints[2]), { text: 'Search', auto: true });
  assert.deepEqual(M.sprintNote(p, tl.sprints[3]), { text: '', auto: true });
});

test('a typed sprint note wins and stays when epics move', () => {
  const p = plan([{ title: 'G', epics: [{ title: 'Login', sprints: 10 }] }], { 10: 'Demo to the client' });
  const tl = M.timeline(p);
  assert.deepEqual(M.sprintNote(p, tl.sprints[0]), { text: 'Demo to the client', auto: false });
  p.goals[0].epics[0].end = '2027-01-31';
  assert.deepEqual(M.sprintNote(p, tl.sprints[0]), { text: 'Demo to the client', auto: false });
});

test('sprint notes are cleaned on load: empty values dropped, keys are sprint numbers', () => {
  const p = plan([], { 10: '  ', 11: 'Freeze', x: 'bad' });
  assert.deepEqual(p.sprintNotes, { 11: 'Freeze' });
  assert.deepEqual(plan([]).sprintNotes, {});
});

test('sprint notes survive the report and show in the summary', () => {
  const p = plan([{ title: 'G', epics: [{ title: 'Login', sprints: 10 }] }], { 11: 'Freeze' });
  assert.deepEqual(M.extractPlan(buildReport(p)).sprintNotes, p.sprintNotes);
  const s = M.summary(p);
  assert.match(s, /Sprint 10: Login \(auto\)/);
  assert.match(s, /Sprint 11: Freeze/);
});
