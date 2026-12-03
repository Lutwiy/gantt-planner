'use strict';

const DEFAULTS = { taskType: 'Task' };

function required(value, what) {
  const v = String(value == null ? '' : value).trim();
  if (!v) throw new Error(`Set the Jira ${what} (Jira Settings, or --link/--base/--project/--board in the CLI)`);
  return v;
}
const baseOf = url => required(url, 'URL').replace(/\/+$/, '');

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Product GO keeps dates as YYYY-MM-DD: goals in fields.startDate/endDate, epics and tasks in the
// smbPlan issue property. Unlike goalId and the ranks (stored as { value }), smbPlan is the plain
// object { startDate, endDate }, with empty strings when not planned.
const day = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
const smbPlan = p => {
  const v = p && typeof p === 'object' ? p : {};
  return { start: day(v.startDate), end: day(v.endDate) };
};

async function fetchProductGo({ baseUrl, projectKey, token, fetchImpl = fetch, onProgress = () => {} }) {
  if (!token) throw Object.assign(new Error('No Jira token'), { auth: true });
  const base = baseOf(baseUrl);
  const key = required(projectKey, 'project key');
  const get = async path => {
    const r = await fetchImpl(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`Jira rejected the token (HTTP ${r.status})`), { auth: true });
    if (!r.ok) throw Object.assign(new Error(`Jira ${path.split('?')[0]} returned HTTP ${r.status}`), { status: r.status });
    return r.json();
  };
  const optional = async path => {
    try { return await get(path); } catch (e) { if (e.auth) throw e; return null; }
  };

  onProgress('Loading project');
  const project = await get(`/rest/api/2/project/${encodeURIComponent(key)}`);

  onProgress('Loading Product GO goals');
  const rawGoals = await get(`/plugins/servlet/smb/goal?projectId=${encodeURIComponent(project.id)}`);
  const categories = {};
  for (const id of new Set(rawGoals.map(g => g.statusId))) {
    const s = await optional(`/rest/api/2/status/${encodeURIComponent(id)}`);
    categories[id] = s && s.statusCategory ? s.statusCategory.key : 'new';
  }
  const goals = rawGoals.map(g => ({
    id: String(g.id),
    title: String((g.fields && g.fields.summary) || `Goal ${g.id}`).trim(),
    color: (g.fields && g.fields.color) || '',
    rank: g.rank || '',
    category: categories[g.statusId] || 'new',
    start: day(g.fields && g.fields.startDate),
    end: day(g.fields && g.fields.endDate),
  }));

  onProgress('Loading epics');
  const search = async (jql, fields) => {
    const out = [];
    for (let startAt = 0; ;) {
      const page = await get(`/rest/api/2/search?jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=100&startAt=${startAt}`);
      out.push(...page.issues);
      startAt += page.issues.length;
      if (!page.issues.length || startAt >= page.total) break;
    }
    return out;
  };
  const category = i => (i.fields.status && i.fields.status.statusCategory && i.fields.status.statusCategory.key) || 'new';
  const props = async (issueKey, names) => {
    const r = await optional(`/rest/api/2/issue/${encodeURIComponent(issueKey)}?fields=status&properties=${names.join(',')}`);
    return (r && r.properties) || {};
  };
  const value = p => (p && p.value != null ? String(p.value) : '');

  const issues = await search(`project = "${key}" AND issuetype = Epic AND statusCategory != Done ORDER BY Rank`, 'summary,status');
  let done = 0;
  const epics = await mapLimit(issues, 8, async i => {
    const p = await props(i.key, ['goalId', 'rank', 'smbPlan']);
    onProgress(`Loading epics ${++done}/${issues.length}`);
    const goalId = value(p.goalId);
    return {
      key: i.key,
      title: String(i.fields.summary || i.key).trim(),
      category: category(i),
      goalId: goalId && goalId !== '-1' ? goalId : null,
      rank: value(p.rank),
      ...smbPlan(p.smbPlan),
      url: `${base}/browse/${i.key}`,
      tasks: [],
    };
  });

  onProgress('Loading tasks');
  const fields = await optional('/rest/api/2/field');
  const epicLinkField = ((fields || []).find(x => x.name === 'Epic Link') || {}).id || 'customfield_10006';
  const byKey = new Map(epics.map(e => [e.key, e]));
  const children = [];
  for (let i = 0; i < epics.length; i += 50) {
    const keys = epics.slice(i, i + 50).map(e => e.key);
    if (keys.length) children.push(...await search(`"Epic Link" in (${keys.join(',')}) ORDER BY Rank`, `summary,status,assignee,${epicLinkField}`));
  }
  done = 0;
  await mapLimit(children, 8, async i => {
    const p = await props(i.key, ['ds-smb-no-story-rank', 'rank', 'smbPlan']);
    onProgress(`Loading tasks ${++done}/${children.length}`);
    const epic = byKey.get(i.fields[epicLinkField]);
    if (!epic) return;
    epic.tasks.push({
      key: i.key,
      title: String(i.fields.summary || i.key).trim(),
      category: category(i),
      assignee: (i.fields.assignee && (i.fields.assignee.displayName || i.fields.assignee.name)) || '',
      rank: value(p['ds-smb-no-story-rank']) || value(p.rank),
      ...smbPlan(p.smbPlan),
      url: `${base}/browse/${i.key}`,
    });
  });
  const order = new Map(children.map((c, n) => [c.key, n]));
  for (const e of epics) e.tasks.sort((x, y) => order.get(x.key) - order.get(y.key));

  return { baseUrl: base, projectKey: key, goals, epics };
}

async function pushProductGo({ baseUrl, projectKey, token, ops, taskType, fetchImpl = fetch, onProgress = () => {} }) {
  if (!token) throw Object.assign(new Error('No Jira token'), { auth: true });
  const base = baseOf(baseUrl);
  const key = required(projectKey, 'project key');
  const call = async (method, path, body) => {
    const init = { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    const r = await fetchImpl(base + path, init);
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`Jira rejected the token (HTTP ${r.status})`), { auth: true });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`${method} ${path.split('?')[0]} returned HTTP ${r.status}${text ? `: ${text.slice(0, 300)}` : ''}`);
    }
    return r.status === 204 ? null : r.json().catch(() => null);
  };
  const prop = (issue, name, value) => call('PUT', `/rest/api/2/issue/${encodeURIComponent(issue)}/properties/${name}`, { value });
  const setPlan = (issue, op) => call('PUT', `/rest/api/2/issue/${encodeURIComponent(issue)}/properties/smbPlan`, { startDate: op.start || '', endDate: op.end || '' });
  const moveToEpic = (epicKey, issue) => call('POST', `/rest/agile/1.0/epic/${encodeURIComponent(epicKey)}/issue`, { issues: [issue] });
  const browse = k => `${base}/browse/${k}`;

  const project = await call('GET', `/rest/api/2/project/${encodeURIComponent(key)}`);
  // Jira matches the issue type by name: check it up front (clearer than Jira's 400) and use the project's spelling.
  const wanted = String(taskType || DEFAULTS.taskType).trim();
  const typeNames = Array.isArray(project && project.issueTypes) ? project.issueTypes.filter(t => !t.subtask).map(t => t.name) : null;
  const match = typeNames && typeNames.find(n => n.toLowerCase() === wanted.toLowerCase());
  const taskTypeName = match || wanted;
  const taskTypeError = typeNames && !match
    ? `Project ${key} has no issue type "${wanted}". Pick one of: ${typeNames.join(', ')} (Jira Settings, Task type).`
    : null;
  let epicNameField = null;
  if (ops.some(o => o.type === 'createEpic')) {
    const fields = await call('GET', '/rest/api/2/field');
    epicNameField = ((fields || []).find(x => x.name === 'Epic Name') || {}).id || 'customfield_10008';
  }

  const created = {};
  const errors = [];
  let done = 0;
  const goalOf = g => (g.ref ? created[g.ref] && created[g.ref].goalId : g.id);
  const epicOf = e => (e.ref ? created[e.ref] && created[e.ref].key : e.key);
  const need = (value, what) => { if (!value) throw new Error(`${what} was not created`); return value; };
  const issueFields = (type, op) => ({ project: { key }, issuetype: { name: type }, summary: op.title, description: op.description || '' });

  // The goal servlet replaces the whole goal, so read it and send it back with the change.
  const putGoal = async (goalId, change) => {
    const g = await call('GET', `/plugins/servlet/smb/goal/${encodeURIComponent(goalId)}`);
    await call('PUT', '/plugins/servlet/smb/goal', {
      id: g.id, projectId: g.projectId, rank: change.rank || g.rank, issueId: g.issueId || null,
      fields: Object.assign({}, g.fields, { labels: (g.fields && g.fields.labels) || [], relatedMembers: (g.relatedMemberIds || []).map(accountId => ({ accountId })) }, change.fields),
      personas: (g.personas || []).map(p => ({ id: p.id })),
    });
  };

  const run = {
    async createGoal(op) {
      const g = await call('POST', '/plugins/servlet/smb/goal', {
        fields: { summary: op.title, description: op.description || '', color: op.color, labels: [], relatedMembers: [], startDate: op.start || '', endDate: op.end || '' },
        projectId: String(project.id), rank: op.rank, issueId: null, personas: [],
      });
      created[op.ref] = { goalId: String(g.id) };
    },
    async goalRank(op) { await putGoal(op.goalId, { rank: op.rank }); },
    async goalDates(op) { await putGoal(op.goalId, { fields: { startDate: op.start || '', endDate: op.end || '' } }); },
    async createEpic(op) {
      const goalId = need(goalOf(op.goal), 'Its goal');
      const issue = await call('POST', '/rest/api/2/issue', { fields: Object.assign(issueFields('Epic', op), { [epicNameField]: op.title }) });
      created[op.ref] = { key: issue.key, url: browse(issue.key) };
      await prop(issue.key, 'rank', op.rank);
      if (goalId !== '-1') await prop(issue.key, 'goalId', goalId);
      if (op.start) await setPlan(issue.key, op);
    },
    async epicGoal(op) { await prop(op.key, 'goalId', need(goalOf(op.goal), 'Its goal')); },
    async epicRank(op) { await prop(op.key, 'rank', op.rank); },
    async epicDates(op) { await setPlan(op.key, op); },
    async createTask(op) {
      const epicKey = need(epicOf(op.epic), 'Its epic');
      if (taskTypeError) throw new Error(taskTypeError);
      const issue = await call('POST', '/rest/api/2/issue', { fields: issueFields(taskTypeName, op) });
      created[op.ref] = { key: issue.key, url: browse(issue.key) };
      await moveToEpic(epicKey, issue.key);
      for (const name of ['rank', 'ds-smb-no-story-rank', 'ds-smb-sprint-story-rank']) await prop(issue.key, name, op.rank);
      if (op.start) await setPlan(issue.key, op);
    },
    async taskEpic(op) { await moveToEpic(need(epicOf(op.epic), 'Its epic'), op.key); },
    async taskRank(op) { await prop(op.key, 'ds-smb-no-story-rank', op.rank); },
    async taskDates(op) { await setPlan(op.key, op); },
  };

  for (const op of ops) {
    onProgress(`Updating Jira ${done + errors.length + 1}/${ops.length}`);
    try {
      await run[op.type](op);
      done++;
    } catch (e) {
      if (e.auth) throw e;
      errors.push({ op, message: e.message });
    }
  }
  return { done, errors, created };
}

function jiraClient(baseUrl, token, fetchImpl) {
  if (!token) throw Object.assign(new Error('No Jira token'), { auth: true });
  const base = baseOf(baseUrl);
  return async (method, path, body) => {
    const init = { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    const r = await fetchImpl(base + path, init);
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`Jira rejected the token (HTTP ${r.status})`), { auth: true });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`${method} ${path.split('?')[0]} returned HTTP ${r.status}${text ? `: ${text.slice(0, 300)}` : ''}`);
    }
    return { status: r.status, data: r.status === 204 ? null : await r.json().catch(() => null) };
  };
}

async function readBacklog({ baseUrl, boardId, token, epicKeys, fetchImpl = fetch, onProgress = () => {} }) {
  const call = jiraClient(baseUrl, token, fetchImpl);
  required(boardId, 'board id');
  const page = async path => {
    const keys = [];
    for (let startAt = 0; ;) {
      const { data } = await call('GET', `${path}${path.includes('?') ? '&' : '?'}startAt=${startAt}&maxResults=100&fields=summary`);
      const issues = data.issues || [];
      keys.push(...issues.map(i => i.key));
      startAt += issues.length;
      if (!issues.length || startAt >= data.total) return keys;
    }
  };
  onProgress('Reading the board backlog');
  const tasks = await page(`/rest/agile/1.0/board/${encodeURIComponent(boardId)}/backlog`);
  onProgress('Reading the epic order');
  const epics = epicKeys.length
    ? await page(`/rest/api/2/search?validateQuery=warn&jql=${encodeURIComponent(`issuetype = Epic AND key in (${epicKeys.join(',')}) ORDER BY Rank`)}`)
    : [];
  return { tasks, epics };
}

async function applyRankMoves({ baseUrl, token, moves, rankFieldId = 10004, fetchImpl = fetch, onProgress = () => {} }) {
  const call = jiraClient(baseUrl, token, fetchImpl);
  let done = 0;
  const errors = [];
  for (const move of moves) {
    onProgress(`Ranking ${done + errors.length + 1}/${moves.length}`);
    const body = { issues: move.issues };
    if (move.after) body.rankAfterIssue = move.after; else body.rankBeforeIssue = move.before;
    body.rankCustomFieldId = rankFieldId;
    try {
      const { status, data } = await call('PUT', '/rest/agile/1.0/issue/rank', body);
      const failed = status === 207 ? ((data && data.entries) || []).filter(e => e.status >= 300) : [];
      if (failed.length) errors.push({ move, message: failed.map(e => `${e.issueKey}: ${(e.errors || []).join(', ')}`).join('; ') });
      else done++;
    } catch (e) {
      if (e.auth) throw e;
      errors.push({ move, message: e.message });
    }
  }
  return { done, errors };
}

module.exports = { DEFAULTS, fetchProductGo, pushProductGo, readBacklog, applyRankMoves };
