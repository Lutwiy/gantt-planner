'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');
const { fetchProductGo } = require('../src/core/jira');

const base = () => M.normalize({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 6 }, goals: [] });
const epic = (key, goalId, rank, extra) => Object.assign({ key, title: key, category: 'new', goalId, rank, start: '', end: '', url: `https://jira/browse/${key}` }, extra);
const data = (goals, epics) => ({ baseUrl: 'https://jira', projectKey: 'PROJ', goals, epics });

test('goals and epics follow the Product GO rank and closed goals are left out', () => {
  const d = data(
    [{ id: '2', title: 'Second', rank: '0|b', category: 'new' }, { id: '1', title: 'First', rank: '0|a', category: 'new' }, { id: '3', title: 'Closed', rank: '0|0', category: 'done' }],
    [epic('PROJ-2', '1', '0|y'), epic('PROJ-1', '1', '0|x'), epic('PROJ-3', '2', '0|a')]);
  const { plan, stats } = M.mergeJira(base(), d);
  assert.deepEqual(plan.goals.map(g => g.title), ['First', 'Second']);
  assert.deepEqual(plan.goals[0].epics.map(e => e.id), ['PROJ-1', 'PROJ-2']);
  assert.deepEqual(plan.goals[0].jira, { goalId: '1' });
  assert.equal(plan.goals[0].epics[0].jira.url, 'https://jira/browse/PROJ-1');
  assert.deepEqual(stats, { goals: 2, epics: 3, tasks: 0, added: 5, removed: 0 });
});

test('epics without an open goal go to a separate goal at the end', () => {
  const d = data([{ id: '1', title: 'G', rank: '0|a', category: 'new' }, { id: '9', title: 'Closed', rank: '0|b', category: 'done' }],
    [epic('PROJ-1', null, '0|a'), epic('PROJ-2', '9', '0|b'), epic('PROJ-3', '1', '0|c')]);
  const { plan } = M.mergeJira(base(), d);
  assert.equal(plan.goals.length, 2);
  assert.equal(plan.goals[1].title, 'Epics without a goal in Product GO');
  assert.deepEqual(plan.goals[1].epics.map(e => e.id), ['PROJ-1', 'PROJ-2']);
});

test('new epics start in the first sprint with the mapped Jira status', () => {
  const d = data([{ id: '1', title: 'G', rank: '0|a', category: 'new' }],
    [epic('PROJ-1', '1', '0|a', { category: 'indeterminate' })]);
  const e = M.mergeJira(base(), d).plan.goals[0].epics[0];
  assert.deepEqual([e.start, e.end, e.status], ['2027-01-04', '2027-01-17', 'in-progress']);
});

test('a second sync keeps edited periods (even with Product GO dates), tasks and local items, and drops closed Jira items', () => {
  const first = M.mergeJira(base(), data(
    [{ id: '1', title: 'G', rank: '0|a', category: 'new' }],
    [epic('PROJ-1', '1', '0|a'), epic('PROJ-2', '1', '0|b')])).plan;
  const g = first.goals[0];
  Object.assign(g, { start: '2027-02-01', end: '2027-03-14', status: 'at-risk', description: 'mine' });
  Object.assign(g.epics[0], { start: '2027-02-15', end: '2027-02-28' });
  g.epics[0].tasks.push({ id: 't-1', title: 'local task', status: 'todo' });
  g.epics.push({ id: 'e-local', title: 'Local epic', status: 'planned', start: g.start, end: g.end, description: '', tasks: [] });
  first.goals.push({ id: 'g-local', title: 'Local goal', status: 'planned', start: '2027-01-04', end: '2027-01-17', color: '#000000', description: '', epics: [] });

  const { plan, stats } = M.mergeJira(M.normalize(first), data(
    [{ id: '1', title: 'G renamed', rank: '0|a', category: 'new' }],
    [epic('PROJ-1', '1', '0|a', { title: 'Renamed epic', start: '2027-03-01', end: '2027-03-14' })]));
  const goal = plan.goals[0];
  assert.deepEqual([goal.title, goal.start, goal.end, goal.status, goal.description], ['G renamed', '2027-02-01', '2027-03-14', 'at-risk', 'mine']);
  assert.deepEqual(goal.epics.map(e => e.title), ['Renamed epic', 'Local epic']);
  assert.deepEqual([goal.epics[0].start, goal.epics[0].end], ['2027-02-15', '2027-02-28'], 'an existing epic keeps its period');
  assert.equal(goal.epics[0].tasks[0].title, 'local task');
  assert.equal(plan.goals[1].title, 'Local goal');
  assert.equal(stats.removed, 1);
  assert.equal(plan.jira.projectKey, 'PROJ');
});

function fakeJira(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    const path = url.replace('https://jira', '');
    const hit = Object.keys(routes).find(p => path.startsWith(p));
    const body = hit ? routes[hit] : undefined;
    if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (typeof body === 'number') return { ok: false, status: body, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => (typeof body === 'function' ? body(path) : body) };
  };
  return { fetchImpl, calls };
}

test('fetchProductGo reads goals, epics, their tasks, Product GO ranks and dates', async () => {
  const issue = (key, summary, category, extra) => ({ key, fields: Object.assign({ summary, status: { statusCategory: { key: category } } }, extra) });
  const { fetchImpl, calls } = fakeJira({
    '/rest/api/2/project/PROJ': { id: '25428', key: 'PROJ' },
    '/rest/api/2/field': [{ id: 'customfield_10006', name: 'Epic Link' }],
    '/plugins/servlet/smb/goal?projectId=25428': [
      { id: '473', fields: { summary: 'GDPR ', color: '#0091EA', startDate: '2026-11-22', endDate: '2026-12-11' }, rank: '0|a', statusId: '1' },
      { id: '456', fields: { summary: 'SME' }, rank: '0|b', statusId: '6' },
    ],
    '/rest/api/2/status/1': { statusCategory: { key: 'new' } },
    '/rest/api/2/status/6': { statusCategory: { key: 'done' } },
    '/rest/api/2/search': path => {
      if (/Epic%20Link/.test(path)) {
        return { total: 2, issues: [
          issue('PROJ-900', 'Task A', 'done', { customfield_10006: 'PROJ-784', assignee: { displayName: 'Ann Lee' } }),
          issue('PROJ-901', 'Task B', 'new', { customfield_10006: 'PROJ-784', assignee: null }),
        ] };
      }
      return /startAt=0/.test(path)
        ? { total: 2, issues: [issue('PROJ-784', 'Erasure', 'new')] }
        : { total: 2, issues: [issue('PROJ-785', 'Certificates', 'indeterminate')] };
    },
    '/rest/api/2/issue/PROJ-784': { properties: { goalId: { value: '473' }, rank: { value: '0|x' }, smbPlan: { startDate: '2026-12-01', endDate: '2026-12-11' } } },
    '/rest/api/2/issue/PROJ-785': { properties: { goalId: { value: '-1' } } },
    '/rest/api/2/issue/PROJ-900': { properties: { 'ds-smb-no-story-rank': { value: '0|b' }, rank: { value: '0|z' }, smbPlan: { startDate: '2026-12-04', endDate: '' } } },
    '/rest/api/2/issue/PROJ-901': { properties: { rank: { value: '0|a' } } },
  });
  const r = await fetchProductGo({ baseUrl: 'https://jira/', projectKey: 'PROJ', token: 'secret', fetchImpl });
  assert.deepEqual(r.goals.map(g => [g.id, g.title, g.category]), [['473', 'GDPR', 'new'], ['456', 'SME', 'done']]);
  assert.deepEqual(r.epics.map(e => [e.key, e.goalId, e.rank, e.category]), [
    ['PROJ-784', '473', '0|x', 'new'],
    ['PROJ-785', null, '', 'indeterminate'],
  ]);
  assert.deepEqual(r.epics[0].tasks.map(t => [t.key, t.title, t.category, t.assignee, t.rank]), [
    ['PROJ-900', 'Task A', 'done', 'Ann Lee', '0|b'],
    ['PROJ-901', 'Task B', 'new', '', '0|a'],
  ]);
  assert.deepEqual(r.epics[1].tasks, []);
  assert.deepEqual(r.goals.map(g => [g.start, g.end]), [['2026-11-22', '2026-12-11'], ['', '']]);
  assert.deepEqual(r.epics.map(e => [e.start, e.end]), [['2026-12-01', '2026-12-11'], ['', '']]);
  assert.deepEqual(r.epics[0].tasks.map(t => [t.start, t.end]), [['2026-12-04', ''], ['', '']]);
  assert.ok(calls.every(c => c.auth === 'Bearer secret'));
  assert.ok(calls.some(c => /statusCategory%20!%3D%20Done/.test(c.url)));
  assert.ok(calls.some(c => /PROJ-784?.*properties=goalId,rank,smbPlan/.test(c.url)), 'epic dates come from the smbPlan property');
});

test('fetchProductGo marks a rejected token as an auth error', async () => {
  const { fetchImpl } = fakeJira({ '/rest/api/2/project/PROJ': 401 });
  await assert.rejects(fetchProductGo({ baseUrl: 'https://jira', projectKey: 'PROJ', token: 'bad', fetchImpl }), e => e.auth === true);
  await assert.rejects(fetchProductGo({ baseUrl: 'https://jira', projectKey: 'PROJ', token: '', fetchImpl }), e => e.auth === true);
});

test('a pasted Jira link gives the URL, project and board', () => {
  assert.deepEqual(M.parseJiraLink('https://jira.example.com/jira/secure/RapidBoard.jspa?rapidView=1234&projectKey=PROJ&view=detail&selectedIssue=PROJ-633#'),
    { baseUrl: 'https://jira.example.com/jira', projectKey: 'PROJ', boardId: 1234 });
  assert.deepEqual(M.parseJiraLink('https://jira.example.com/browse/ABC-12'), { baseUrl: 'https://jira.example.com', projectKey: 'ABC' });
  assert.deepEqual(M.parseJiraLink('https://jira.example.com/jira/software/projects/web/boards/42'), { baseUrl: 'https://jira.example.com/jira', projectKey: 'WEB', boardId: 42 });
  assert.deepEqual(M.parseJiraLink('https://h/jira/secure/RapidBoard.jspa?rapidView=7&selectedIssue=XY-3'), { baseUrl: 'https://h/jira', projectKey: 'XY', boardId: 7 });
  assert.deepEqual(M.parseJiraLink(' https://h/jira/ '), { baseUrl: 'https://h/jira' });
  assert.equal(M.parseJiraLink('PROJ'), null);
  assert.equal(M.parseJiraLink(''), null);
});
