'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/model');
const { readBacklog, applyRankMoves } = require('../src/core/jira');

const board = goals => M.normalize({ title: 'T', sprint: { start: '2027-01-04', lengthWeeks: 2, count: 8 }, goals });
const epic = (key, sprints, tasks = []) => ({ id: key, title: key, sprints, jira: { key }, tasks });
const task = (key, start, end) => Object.assign({ id: key, title: key, jira: { key } }, start ? { start, end } : {});

test('backlogOrder sorts linked epics and tasks by start, end, then roadmap order, undated last', () => {
  const p = board([
    { title: 'G1', epics: [
      epic('PROJ-2', '3-4', [task('PROJ-21', '2027-02-10', '2027-02-12'), task('PROJ-22'), task('PROJ-23', '2027-02-01', '2027-02-03')]),
      { id: 'local', title: 'Not in Jira', sprints: 1, tasks: [{ id: 'x', title: 'local task', start: '2027-01-04', end: '2027-01-05' }] },
    ] },
    { title: 'G2', epics: [epic('PROJ-1', '1-2', [task('PROJ-11', '2027-01-04', '2027-01-20'), task('PROJ-12', '2027-01-04', '2027-01-06')])] },
  ]);
  assert.deepEqual(M.backlogOrder(p), {
    epics: ['PROJ-1', 'PROJ-2'],
    tasks: ['PROJ-12', 'PROJ-11', 'PROJ-23', 'PROJ-21', 'PROJ-22'],
  });
});

test('rankMoves keeps the longest run already in order and moves the rest after their new neighbour', () => {
  assert.deepEqual(M.rankMoves(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']), []);
  assert.deepEqual(M.rankMoves(['a', 'b', 'c', 'd'], ['a', 'c', 'b', 'd']), [{ issues: ['c'], after: 'a' }]);
  assert.deepEqual(M.rankMoves(['b', 'c', 'd', 'a'], ['a', 'b', 'c', 'd']), [{ issues: ['a'], before: 'b' }]);
  assert.deepEqual(M.rankMoves(['d', 'c', 'b', 'a'], ['a', 'b', 'c', 'd']), [{ issues: ['a', 'b', 'c'], before: 'd' }]);
});

test('rankMoves only orders the keys both lists share and sends at most 50 issues per move', () => {
  assert.deepEqual(M.rankMoves(['x', 'b', 'a'], ['a', 'b', 'gone']), [{ issues: ['a'], before: 'b' }]);
  const keys = Array.from({ length: 120 }, (_, i) => `K${i}`);
  const moves = M.rankMoves(['Z', ...keys], [...keys, 'Z']);
  assert.deepEqual(moves, [{ issues: ['Z'], after: 'K119' }]);
  const reversed = M.rankMoves([...keys].reverse().concat('Y'), ['Y', ...keys]);
  assert.ok(reversed.every(m => m.issues.length <= 50));
  const simulate = (order, list) => {
    let cur = order.slice();
    for (const m of list) {
      cur = cur.filter(k => !m.issues.includes(k));
      const at = m.after ? cur.indexOf(m.after) + 1 : cur.indexOf(m.before);
      cur.splice(at, 0, ...m.issues);
    }
    return cur;
  };
  assert.deepEqual(simulate([...keys].reverse().concat('Y'), reversed), ['Y', ...keys]);
});

function fakeJira(pages) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace('https://jira', '');
    calls.push({ method: init.method || 'GET', path, body: init.body ? JSON.parse(init.body) : undefined });
    const json = (data, status = 200) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
    if (path.startsWith('/rest/agile/1.0/board/1234/backlog')) {
      const start = Number(/startAt=(\d+)/.exec(path)[1]);
      return json({ startAt: start, total: pages.flat().length, issues: (pages[start / 2] || []).map(key => ({ key })) });
    }
    if (path.startsWith('/rest/api/2/search')) return json({ total: 2, issues: [{ key: 'PROJ-2' }, { key: 'PROJ-1' }] });
    if (path === '/rest/agile/1.0/issue/rank') {
      const body = JSON.parse(init.body);
      if (body.issues.includes('BAD')) return json({ entries: [{ issueKey: 'BAD', status: 400, errors: ['Cannot rank'] }] }, 207);
      return json(null, 204);
    }
    return json({}, 404);
  };
  return { calls, fetchImpl };
}

test('readBacklog pages through the board backlog and reads epics in rank order', async () => {
  const { calls, fetchImpl } = fakeJira([['PROJ-10', 'PROJ-11'], ['PROJ-12']]);
  const r = await readBacklog({ baseUrl: 'https://jira', boardId: 1234, token: 't', epicKeys: ['PROJ-1', 'PROJ-2'], fetchImpl });
  assert.deepEqual(r, { tasks: ['PROJ-10', 'PROJ-11', 'PROJ-12'], epics: ['PROJ-2', 'PROJ-1'] });
  assert.ok(calls.some(c => /key%20in%20\(PROJ-1%2CPROJ-2\)/.test(c.path) && /ORDER%20BY%20Rank/.test(c.path)));
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('applyRankMoves sends each move to the agile rank API and reports issues Jira refused', async () => {
  const { calls, fetchImpl } = fakeJira([]);
  const moves = [{ issues: ['PROJ-1'], after: 'PROJ-2' }, { issues: ['BAD'], before: 'PROJ-3' }];
  const r = await applyRankMoves({ baseUrl: 'https://jira', token: 't', moves, fetchImpl });
  assert.deepEqual(calls.map(c => [c.method, c.path, c.body]), [
    ['PUT', '/rest/agile/1.0/issue/rank', { issues: ['PROJ-1'], rankAfterIssue: 'PROJ-2', rankCustomFieldId: 10004 }],
    ['PUT', '/rest/agile/1.0/issue/rank', { issues: ['BAD'], rankBeforeIssue: 'PROJ-3', rankCustomFieldId: 10004 }],
  ]);
  assert.equal(r.done, 1);
  assert.deepEqual(r.errors.map(e => [e.move.issues[0], e.message]), [['BAD', 'BAD: Cannot rank']]);
});
