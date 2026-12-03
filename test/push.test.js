'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');
const { pushProductGo } = require('../src/core/jira');

const board = goals => M.normalize({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 6 }, goals });
// Snapshot items default to the dates a new roadmap item gets (the first sprint; tasks unscheduled).
const S1 = { start: '2027-01-04', end: '2027-01-17' };
const snapGoal = (id, rank, category = 'new', dates = S1) => Object.assign({ id, title: `Goal ${id}`, rank, category }, dates);
const snapEpic = (key, goalId, rank, tasks = [], dates = S1) => Object.assign({ key, title: key, goalId, rank, tasks }, dates);
const snapTask = (key, rank, dates = { start: '', end: '' }) => Object.assign({ key, title: key, rank }, dates);
const jg = (id, goalId, epics = []) => ({ id, title: id, jira: { goalId }, epics });
const je = (id, key, tasks = []) => ({ id, title: id, jira: { key, url: `https://jira/browse/${key}` }, tasks });
const jt = (id, key) => ({ id, title: id, jira: { key, url: `https://jira/browse/${key}` } });
const types = ops => ops.map(o => o.type);

test('lexoBetween returns a rank strictly between its neighbours', () => {
  const cases = [['0|i00000:', '0|i00002:'], ['0|i00000:', '0|i00001:'], ['0|hzzzzz:', '0|i00000:'], ['0|i00000:i', '0|i00000:j'], [null, '0|i00000:'], ['0|i00000:', null], [null, null]];
  for (const [a, b] of cases) {
    const r = M.lexoBetween(a, b);
    assert.match(r, /^0\|[0-9a-z]{6}:[0-9a-z]*$/);
    assert.doesNotMatch(r, /0$/);
    if (a) assert.ok(r > a, `${r} > ${a}`);
    if (b) assert.ok(r < b, `${r} < ${b}`);
  }
});

test('lexoBetween finishes for any pair, including a midpoint that ends in zero', () => {
  const digits = '0123456789abcdefghijklmnopqrstuvwxyz';
  let seed = 7;
  const rnd = n => Array.from({ length: n }, () => digits[(seed = (seed * 48271) % 2147483647) % 36]).join('');
  const pairs = [['0|2f90oa:u', '0|7q6uil:6']];
  for (let i = 0; i < 2000; i++) pairs.push([`0|${rnd(6)}:${rnd(i % 3)}`.replace(/0+$/, ''), `0|${rnd(6)}:${rnd((i + 1) % 3)}`.replace(/0+$/, '')]);
  for (const [a, b] of pairs) {
    if (a === b) continue;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const r = M.lexoBetween(lo, hi);
    assert.ok(r > lo && r < hi, `${lo} < ${r} < ${hi}`);
  }
});

test('reordered goals swap the ranks they already have; goals missing from the roadmap are left alone', () => {
  const p = board([jg('b', '2'), jg('a', '1')]);
  const { ops } = M.planPush(p, { goals: [snapGoal('1', '0|a:'), snapGoal('9', '0|b:'), snapGoal('2', '0|c:')], epics: [] });
  assert.deepEqual(ops.map(o => [o.type, o.goalId, o.rank]), [['goalRank', '2', '0|a:'], ['goalRank', '1', '0|c:']]);
});

test('nothing changes when the roadmap already matches Product GO', () => {
  const p = board([jg('a', '1', [je('e1', 'PROJ-1', [jt('t1', 'PROJ-10')])])]);
  const snap = { goals: [snapGoal('1', '0|a:')], epics: [snapEpic('PROJ-1', '1', '0|a:', [snapTask('PROJ-10', '0|a:')])] };
  assert.deepEqual(M.planPush(p, snap).ops, []);
});

test('an epic moved to another goal and a task moved to another epic are pushed with their new ranks', () => {
  const p = board([
    jg('a', '1', [je('e2', 'PROJ-2', [jt('t1', 'PROJ-10')])]),
    jg('b', '2', [je('e1', 'PROJ-1')]),
  ]);
  const snap = {
    goals: [snapGoal('1', '0|a:'), snapGoal('2', '0|b:')],
    epics: [snapEpic('PROJ-1', '1', '0|a:', [snapTask('PROJ-10', '0|a:')]), snapEpic('PROJ-2', '2', '0|b:')],
  };
  const { ops } = M.planPush(p, snap);
  assert.deepEqual(ops, [
    { type: 'epicGoal', key: 'PROJ-2', title: 'e2', from: '2', goal: { id: '1' } },
    { type: 'epicGoal', key: 'PROJ-1', title: 'e1', from: '1', goal: { id: '2' } },
    { type: 'taskEpic', key: 'PROJ-10', title: 't1', from: 'PROJ-1', epic: { key: 'PROJ-2' } },
  ]);
});

test('new goals, epics and tasks are created in their roadmap position with title and description', () => {
  const p = board([
    jg('a', '1'),
    { id: 'g-new', title: 'New goal', description: 'Why', color: '#123456', epics: [
      { id: 'e-new', title: 'New epic', description: 'What', tasks: [{ id: 't-new', title: 'New task', notes: 'How' }] },
    ] },
    jg('c', '3'),
  ]);
  const snap = { goals: [snapGoal('1', '0|i00000:'), snapGoal('3', '0|i00001:')], epics: [] };
  const { ops } = M.planPush(p, snap);
  assert.deepEqual(types(ops), ['createGoal', 'createEpic', 'createTask']);
  const [g, e, t] = ops;
  assert.deepEqual([g.ref, g.title, g.description, g.color, g.start, g.end], ['g-new', 'New goal', 'Why', '#123456', '2027-01-04', '2027-01-17']);
  assert.ok(g.rank > '0|i00000:' && g.rank < '0|i00001:');
  assert.deepEqual([e.ref, e.title, e.description, e.goal], ['e-new', 'New epic', 'What', { ref: 'g-new' }]);
  assert.deepEqual([t.ref, t.title, t.description, t.epic, t.start], ['t-new', 'New task', 'How', { ref: 'e-new' }, undefined], 'an unscheduled task is created without dates');
  assert.deepEqual([e.start, e.end], ['2027-01-04', '2027-01-17']);
  assert.ok(e.rank && t.rank);
});

test('roadmap periods that differ from Product GO are pushed; equal ones are not', () => {
  const p = board([
    jg('a', '1', [
      Object.assign(je('e1', 'PROJ-1', [
        Object.assign(jt('t1', 'PROJ-10'), { start: '2027-01-20', end: '2027-01-22' }),
        jt('t2', 'PROJ-11'),
        Object.assign(jt('t3', 'PROJ-12'), { start: '2027-01-18', end: '2027-01-19' }),
      ]), { start: '2027-01-18', end: '2027-01-31' }),
    ]),
    jg('b', '2'),
  ]);
  const snap = {
    goals: [snapGoal('1', '0|a:'), snapGoal('2', '0|b:', 'new', { start: '', end: '' })],
    epics: [snapEpic('PROJ-1', '1', '0|a:', [
      snapTask('PROJ-10', '0|a:'),
      snapTask('PROJ-11', '0|b:', { start: '2027-01-05', end: '2027-01-06' }),
      snapTask('PROJ-12', '0|c:', { start: '2027-01-18', end: '2027-01-19' }),
    ])],
  };
  const { ops } = M.planPush(p, snap);
  assert.deepEqual(ops.map(o => [o.type, o.goalId || o.key, o.start, o.end, o.from]), [
    ['goalDates', '1', '2027-01-18', '2027-01-31', { start: '2027-01-04', end: '2027-01-17' }],
    ['goalDates', '2', '2027-01-04', '2027-01-17', { start: '', end: '' }],
    ['epicDates', 'PROJ-1', '2027-01-18', '2027-01-31', { start: '2027-01-04', end: '2027-01-17' }],
    ['taskDates', 'PROJ-10', '2027-01-20', '2027-01-22', { start: '', end: '' }],
    ['taskDates', 'PROJ-11', '', '', { start: '2027-01-05', end: '2027-01-06' }],
  ]);
  assert.equal(M.pushLabel(ops[3], p), 'Set dates of task PROJ-10 “t1”: 2027-01-20 – 2027-01-22 (was no dates)');
  assert.equal(M.pushLabel(ops[0], p), 'Set dates of goal “a”: 2027-01-18 – 2027-01-31 (was 2027-01-04 – 2027-01-17)');
});

test('linked items that Jira no longer has open are skipped, together with what is under them', () => {
  const p = board([jg('gone', '7', [je('e1', 'PROJ-1')]), jg('a', '1', [je('e9', 'PROJ-9', [jt('t1', 'PROJ-10')])])]);
  const snap = { goals: [snapGoal('1', '0|a:'), snapGoal('7', '0|b:', 'done')], epics: [snapEpic('PROJ-1', '7', '0|a:')] };
  const { ops, skipped } = M.planPush(p, snap);
  assert.deepEqual(ops, []);
  assert.deepEqual(skipped.map(s => s.title), ['gone', 'e1', 'e9', 't1']);
});

test('epics in the "without a goal" group are detached from their goal', () => {
  const p = board([{ id: 'goal-none', title: 'Epics without a goal in Product GO', jira: { goalId: 'none' }, epics: [je('e1', 'PROJ-1'), je('e2', 'PROJ-2')] }]);
  const snap = { goals: [snapGoal('1', '0|a:'), snapGoal('7', '0|b:', 'done')], epics: [snapEpic('PROJ-1', '1', '0|a:'), snapEpic('PROJ-2', '7', '0|b:')] };
  const { ops } = M.planPush(p, snap);
  assert.deepEqual(ops.map(o => [o.type, o.key, o.goal]), [['epicGoal', 'PROJ-1', { id: '-1' }]]);
});

function fakeJira() {
  const calls = [];
  let next = 100;
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace('https://jira', '');
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    const json = data => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
    if (path === '/rest/api/2/project/PROJ') return json({ id: '25428', key: 'PROJ' });
    if (path === '/rest/api/2/field') return json([{ id: 'customfield_10008', name: 'Epic Name' }]);
    if (method === 'GET' && path === '/plugins/servlet/smb/goal/2') return json({ id: 2, projectId: 25428, rank: '0|b:', fields: { summary: 'Keep', color: '#000000', labels: ['x'] }, relatedMemberIds: ['u1'], personas: [{ id: 5, name: 'P' }], statusId: 1 });
    if (method === 'POST' && path === '/plugins/servlet/smb/goal') return json({ id: 555 });
    if (method === 'POST' && path === '/rest/api/2/issue') { next++; return json({ id: String(next), key: `PROJ-${next}` }); }
    return { ok: true, status: 204, json: async () => ({}), text: async () => '' };
  };
  return { calls, fetchImpl };
}

test('pushProductGo writes ranks, goals, epic links and creates new items with their parents', async () => {
  const { calls, fetchImpl } = fakeJira();
  const ops = [
    { type: 'createGoal', ref: 'g-new', title: 'New goal', description: 'Why', color: '#123456', rank: '0|a:', start: '2027-01-04', end: '2027-01-17' },
    { type: 'goalRank', goalId: '2', title: 'Keep', from: '0|b:', rank: '0|c:' },
    { type: 'goalDates', goalId: '2', title: 'Keep', from: { start: '', end: '' }, start: '2027-02-01', end: '2027-02-14' },
    { type: 'createEpic', ref: 'e-new', title: 'New epic', description: 'What', goal: { ref: 'g-new' }, rank: '0|a:', start: '2027-01-04', end: '2027-01-17' },
    { type: 'epicDates', key: 'PROJ-2', title: 'e2', from: { start: '', end: '' }, start: '2027-01-18', end: '2027-01-31' },
    { type: 'epicGoal', key: 'PROJ-2', title: 'e2', from: '2', goal: { id: '1' } },
    { type: 'epicRank', key: 'PROJ-2', title: 'e2', from: '0|b:', rank: '0|a:' },
    { type: 'createTask', ref: 't-new', title: 'New task', description: 'How', epic: { ref: 'e-new' }, rank: '0|a:' },
    { type: 'taskEpic', key: 'PROJ-10', title: 't1', from: 'PROJ-1', epic: { key: 'PROJ-2' } },
    { type: 'taskRank', key: 'PROJ-10', title: 't1', from: '0|a:', rank: '0|b:' },
    { type: 'taskDates', key: 'PROJ-10', title: 't1', from: { start: '2027-01-05', end: '2027-01-06' }, start: '', end: '' },
  ];
  const r = await pushProductGo({ baseUrl: 'https://jira', projectKey: 'PROJ', token: 'secret', ops, fetchImpl });
  assert.deepEqual(r.errors, []);
  assert.equal(r.done, ops.length);
  assert.deepEqual(r.created, {
    'g-new': { goalId: '555' },
    'e-new': { key: 'PROJ-101', url: 'https://jira/browse/PROJ-101' },
    't-new': { key: 'PROJ-102', url: 'https://jira/browse/PROJ-102' },
  });
  const writes = calls.filter(c => c.method !== 'GET').map(c => [c.method, c.path, c.body]);
  assert.deepEqual(writes, [
    ['POST', '/plugins/servlet/smb/goal', { fields: { summary: 'New goal', description: 'Why', color: '#123456', labels: [], relatedMembers: [], startDate: '2027-01-04', endDate: '2027-01-17' }, projectId: '25428', rank: '0|a:', issueId: null, personas: [] }],
    ['PUT', '/plugins/servlet/smb/goal', { id: 2, projectId: 25428, rank: '0|c:', issueId: null, fields: { summary: 'Keep', color: '#000000', labels: ['x'], relatedMembers: [{ accountId: 'u1' }] }, personas: [{ id: 5 }] }],
    ['PUT', '/plugins/servlet/smb/goal', { id: 2, projectId: 25428, rank: '0|b:', issueId: null, fields: { summary: 'Keep', color: '#000000', labels: ['x'], relatedMembers: [{ accountId: 'u1' }], startDate: '2027-02-01', endDate: '2027-02-14' }, personas: [{ id: 5 }] }],
    ['POST', '/rest/api/2/issue', { fields: { project: { key: 'PROJ' }, issuetype: { name: 'Epic' }, summary: 'New epic', description: 'What', customfield_10008: 'New epic' } }],
    ['PUT', '/rest/api/2/issue/PROJ-101/properties/rank', { value: '0|a:' }],
    ['PUT', '/rest/api/2/issue/PROJ-101/properties/goalId', { value: '555' }],
    ['PUT', '/rest/api/2/issue/PROJ-101/properties/smbPlan', { startDate: '2027-01-04', endDate: '2027-01-17' }],
    ['PUT', '/rest/api/2/issue/PROJ-2/properties/smbPlan', { startDate: '2027-01-18', endDate: '2027-01-31' }],
    ['PUT', '/rest/api/2/issue/PROJ-2/properties/goalId', { value: '1' }],
    ['PUT', '/rest/api/2/issue/PROJ-2/properties/rank', { value: '0|a:' }],
    ['POST', '/rest/api/2/issue', { fields: { project: { key: 'PROJ' }, issuetype: { name: 'Task' }, summary: 'New task', description: 'How' } }],
    ['POST', '/rest/agile/1.0/epic/PROJ-101/issue', { issues: ['PROJ-102'] }],
    ['PUT', '/rest/api/2/issue/PROJ-102/properties/rank', { value: '0|a:' }],
    ['PUT', '/rest/api/2/issue/PROJ-102/properties/ds-smb-no-story-rank', { value: '0|a:' }],
    ['PUT', '/rest/api/2/issue/PROJ-102/properties/ds-smb-sprint-story-rank', { value: '0|a:' }],
    ['POST', '/rest/agile/1.0/epic/PROJ-2/issue', { issues: ['PROJ-10'] }],
    ['PUT', '/rest/api/2/issue/PROJ-10/properties/ds-smb-no-story-rank', { value: '0|b:' }],
    ['PUT', '/rest/api/2/issue/PROJ-10/properties/smbPlan', { startDate: '', endDate: '' }],
  ]);
});

test('pushProductGo reports a failed create and skips what depends on it', async () => {
  const { fetchImpl } = fakeJira();
  const failing = async (url, init = {}) => (init.method === 'POST' && url.endsWith('/plugins/servlet/smb/goal')
    ? { ok: false, status: 400, json: async () => ({}), text: async () => 'no' }
    : fetchImpl(url, init));
  const ops = [
    { type: 'createGoal', ref: 'g-new', title: 'New goal', description: '', color: '#123456', rank: '0|a:' },
    { type: 'createEpic', ref: 'e-new', title: 'New epic', description: '', goal: { ref: 'g-new' }, rank: '0|a:' },
    { type: 'epicRank', key: 'PROJ-2', title: 'e2', from: '0|b:', rank: '0|a:' },
  ];
  const r = await pushProductGo({ baseUrl: 'https://jira', projectKey: 'PROJ', token: 'secret', ops, fetchImpl: failing });
  assert.equal(r.done, 1);
  assert.deepEqual(r.errors.map(e => e.op.ref || e.op.key), ['g-new', 'e-new']);
  assert.deepEqual(r.created, {});
});

test('pushProductGo creates tasks with the configured issue type and checks it against the project', async () => {
  const withTypes = base => async (url, init = {}) => (url.endsWith('/rest/api/2/project/PROJ')
    ? { ok: true, status: 200, json: async () => ({ id: '25428', key: 'PROJ', issueTypes: [{ name: 'Epic' }, { name: 'Story' }, { name: 'Sub-task', subtask: true }] }), text: async () => '' }
    : base(url, init));
  const ops = [{ type: 'createTask', ref: 't-new', title: 'New task', description: '', epic: { key: 'PROJ-2' }, rank: '0|a:' }];

  const ok = fakeJira();
  const r = await pushProductGo({ baseUrl: 'https://jira', projectKey: 'PROJ', token: 'secret', ops, taskType: 'story', fetchImpl: withTypes(ok.fetchImpl) });
  assert.deepEqual(r.errors, []);
  assert.equal(ok.calls.find(c => c.method === 'POST' && c.path === '/rest/api/2/issue').body.fields.issuetype.name, 'Story');

  const bad = fakeJira();
  const r2 = await pushProductGo({ baseUrl: 'https://jira', projectKey: 'PROJ', token: 'secret', ops, fetchImpl: withTypes(bad.fetchImpl) });
  assert.equal(r2.done, 0);
  assert.match(r2.errors[0].message, /no issue type "Task".*Epic, Story\b/);
  assert.ok(!bad.calls.some(c => c.method === 'POST'));
});

test('pushLabel describes each change with the names from the roadmap', () => {
  const p = board([jg('Alpha', '1', [je('Login', 'PROJ-1', [jt('Form', 'PROJ-10')])]), { id: 'g-new', title: 'Beta', epics: [{ id: 'e-new', title: 'Search', tasks: [] }] }]);
  const label = op => M.pushLabel(op, p);
  assert.equal(label({ type: 'createGoal', ref: 'g-new', title: 'Beta' }), 'Create goal “Beta”');
  assert.equal(label({ type: 'goalRank', goalId: '1', title: 'Alpha' }), 'Reorder goal “Alpha”');
  assert.equal(label({ type: 'createEpic', ref: 'e-new', title: 'Search', goal: { ref: 'g-new' } }), 'Create epic “Search” in goal “Beta”');
  assert.equal(label({ type: 'epicGoal', key: 'PROJ-1', title: 'Login', goal: { id: '-1' } }), 'Move epic PROJ-1 “Login” out of its goal');
  assert.equal(label({ type: 'epicGoal', key: 'PROJ-1', title: 'Login', goal: { id: '1' } }), 'Move epic PROJ-1 “Login” to goal “Alpha”');
  assert.equal(label({ type: 'epicRank', key: 'PROJ-1', title: 'Login' }), 'Reorder epic PROJ-1 “Login”');
  assert.equal(label({ type: 'createTask', ref: 't', title: 'Box', epic: { ref: 'e-new' } }), 'Create task “Box” in epic “Search”');
  assert.equal(label({ type: 'taskEpic', key: 'PROJ-10', title: 'Form', epic: { key: 'PROJ-1' } }), 'Move task PROJ-10 “Form” to epic PROJ-1 “Login”');
  assert.equal(label({ type: 'taskRank', key: 'PROJ-10', title: 'Form' }), 'Reorder task PROJ-10 “Form”');
});

test('ranks are compared inside each goal and each epic, so untouched parents get no writes', () => {
  const p = board([
    jg('a', '1', [je('e1', 'PROJ-1', [jt('t2', 'PROJ-12'), jt('t1', 'PROJ-11')]), je('e2', 'PROJ-2', [jt('t3', 'PROJ-13')])]),
    jg('b', '2', [je('e3', 'PROJ-3', [jt('t4', 'PROJ-14')])]),
  ]);
  const snap = {
    goals: [snapGoal('1', '0|a:'), snapGoal('2', '0|b:')],
    epics: [
      snapEpic('PROJ-1', '1', '0|c:', [snapTask('PROJ-11', '0|a:'), snapTask('PROJ-12', '0|b:')]),
      snapEpic('PROJ-2', '1', '0|d:', [snapTask('PROJ-13', '0|0:')]),
      snapEpic('PROJ-3', '2', '0|a:', [snapTask('PROJ-14', '0|0:')]),
    ],
  };
  assert.deepEqual(M.planPush(p, snap).ops.map(o => [o.type, o.key, o.rank]), [['taskRank', 'PROJ-12', '0|a:'], ['taskRank', 'PROJ-11', '0|b:']]);
});
