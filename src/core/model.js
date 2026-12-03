(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GanttModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY_MS = 86400000;
  const ITEM_STATUSES = ['planned', 'in-progress', 'done', 'at-risk'];
  const TASK_STATUSES = ['todo', 'in-progress', 'done'];
  const MARKER_COLORS = ['#ef4444', '#f59e0b', '#16a34a', '#0891b2', '#7c3aed', '#db2777'];
  const PALETTE = ['#4f7cff', '#16a34a', '#f59e0b', '#db2777', '#0891b2', '#7c3aed', '#ea580c', '#64748b'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const PLAN_BLOCK = /<script[^>]*\bid=["']gantt-plan["'][^>]*>([\s\S]*?)<\/script>/i;
  const LINE_SEPARATORS = new RegExp('[' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');

  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
    return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS) : NaN;
  }
  function formatDate(day) { return new Date(day * DAY_MS).toISOString().slice(0, 10); }
  function isDate(s) { const d = parseDate(s); return Number.isFinite(d) && formatDate(d) === s; }
  function addDays(s, n) { return formatDate(parseDate(s) + n); }
  function today() { const n = new Date(); return Math.round(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / DAY_MS); }
  function mondayOf(day) { return day - ((new Date(day * DAY_MS).getUTCDay() + 6) % 7); }
  function shortDate(day) { const d = new Date(day * DAY_MS); return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]}`; }
  function longDate(day) { return `${shortDate(day)} ${new Date(day * DAY_MS).getUTCFullYear()}`; }
  function durationLabel(days) { const w = days / 7; return `${Number.isInteger(w) ? w : w.toFixed(1)} wk`; }
  function mod(a, n) { return ((a % n) + n) % n; }

  function timeline(plan) {
    const sp = plan.sprint;
    const tl = { start: parseDate(sp.start), sprintDays: sp.lengthWeeks * 7, count: sp.count, firstNumber: sp.firstNumber, prefix: sp.namePrefix };
    tl.end = tl.start + tl.count * tl.sprintDays;
    tl.sprints = [];
    for (let i = 0; i < tl.count; i++) tl.sprints.push(sprintAt(tl, i));
    return tl;
  }
  function sprintAt(tl, i) {
    const start = tl.start + i * tl.sprintDays;
    const number = tl.firstNumber + i;
    return { index: i, number, name: `${tl.prefix} ${number}`.trim(), start, end: start + tl.sprintDays };
  }
  function sprintIndexOf(tl, day) { return Math.floor((day - tl.start) / tl.sprintDays); }
  function span(item) { return { start: parseDate(item.start), end: parseDate(item.end) + 1 }; }
  function spanLabel(tl, item) {
    const s = span(item);
    const a = sprintAt(tl, sprintIndexOf(tl, s.start)).number;
    const b = sprintAt(tl, sprintIndexOf(tl, s.end - 1)).number;
    return `${tl.prefix} ${a === b ? a : `${a}–${b}`}`.trim();
  }
  function isShort(tl, item) { const s = span(item); return s.end - s.start < tl.sprintDays; }
  function isAligned(tl, item) {
    const s = span(item);
    return mod(s.start - tl.start, tl.sprintDays) === 0 && mod(s.end - tl.start, tl.sprintDays) === 0;
  }
  function snap(tl, day) { return tl.start + Math.round((day - tl.start) / tl.sprintDays) * tl.sprintDays; }
  function aligned(tl, item) {
    const s = span(item);
    const start = snap(tl, s.start);
    let end = snap(tl, s.end);
    if (end - start < tl.sprintDays) end = start + tl.sprintDays;
    return { start: formatDate(start), end: formatDate(end - 1) };
  }

  function clipSpan(tl, goalStart, goalEnd, start, end) {
    const min = Math.min(tl.sprintDays, goalEnd - goalStart);
    let s = Math.max(start, goalStart);
    let e = Math.min(end, goalEnd);
    if (e - s < min) {
      if (start + end >= goalStart + goalEnd) { e = Math.min(Math.max(e, goalStart + min), goalEnd); s = e - min; }
      else { s = Math.max(Math.min(s, goalEnd - min), goalStart); e = s + min; }
    }
    return [s, e];
  }

  function isScheduled(item) { return !!(item.start && item.end); }

  function spanOf(children) {
    const kids = (children || []).filter(isScheduled);
    if (!kids.length) return null;
    return { start: Math.min(...kids.map(k => parseDate(k.start))), end: Math.max(...kids.map(k => parseDate(k.end) + 1)) };
  }

  function fitToChildren(parent, children) {
    const s = spanOf(children);
    if (!s) return false;
    const start = formatDate(s.start);
    const end = formatDate(s.end - 1);
    if (parent.start === start && parent.end === end) return false;
    parent.start = start;
    parent.end = end;
    return true;
  }

  function fitGoalToEpics(goal) { return fitToChildren(goal, goal.epics); }

  function coverSprints(tl, start, end) {
    return [tl.start + sprintIndexOf(tl, start) * tl.sprintDays, tl.start + (sprintIndexOf(tl, end - 1) + 1) * tl.sprintDays];
  }

  function fitEpicToTasks(tl, epic) {
    const s = spanOf(epic.tasks);
    if (!s) return false;
    const [a, b] = coverSprints(tl, s.start, s.end);
    const start = formatDate(a);
    const end = formatDate(b - 1);
    if (epic.start === start && epic.end === end) return false;
    epic.start = start;
    epic.end = end;
    return true;
  }

  function fitPlan(plan) {
    const tl = timeline(plan);
    let changed = 0;
    for (const g of plan.goals) {
      for (const e of g.epics) if (fitEpicToTasks(tl, e)) changed++;
      if (fitGoalToEpics(g)) changed++;
    }
    return changed;
  }

  function sortByDates(plan) {
    fitPlan(plan);
    let changed = false;
    const sort = list => {
      const sorted = list.map((item, i) => ({ item, i })).sort((x, y) => {
        const ax = isScheduled(x.item), ay = isScheduled(y.item);
        if (ax !== ay) return ax ? -1 : 1;
        if (ax && x.item.start !== y.item.start) return x.item.start < y.item.start ? -1 : 1;
        if (ax && x.item.end !== y.item.end) return x.item.end < y.item.end ? -1 : 1;
        return x.i - y.i;
      });
      if (sorted.some((x, i) => x.i !== i)) changed = true;
      return sorted.map(x => x.item);
    };
    plan.goals = sort(plan.goals);
    for (const g of plan.goals) {
      g.epics = sort(g.epics);
      for (const e of g.epics) e.tasks = sort(e.tasks);
    }
    return changed;
  }

  function scheduleTasks(plan, epicIds) {
    const only = epicIds ? new Set(epicIds) : null;
    let n = 0;
    for (const g of plan.goals) {
      for (const e of g.epics) {
        if (only && !only.has(e.id)) continue;
        for (const t of e.tasks) {
          if (isScheduled(t)) continue;
          t.start = e.start;
          t.end = e.end;
          n++;
        }
      }
    }
    return n;
  }

  function shiftFrom(plan, id, delta) {
    const found = findItem(plan, id);
    if (!found || !delta) return 0;
    const tl = timeline(plan);
    const whole = Math.sign(delta) * Math.ceil(Math.abs(delta) / tl.sprintDays) * tl.sprintDays;
    const days = found.kind === 'task' ? delta : whole;
    let on = false;
    let moved = 0;
    const move = (x, d) => {
      if (!isScheduled(x)) return;
      x.start = addDays(x.start, d);
      x.end = addDays(x.end, d);
      moved++;
    };
    for (const g of plan.goals) {
      if (g.id === id) on = true;
      if (on && !g.epics.length) move(g, whole);
      for (const e of g.epics) {
        if (e.id === id) on = true;
        if (on && !e.tasks.some(isScheduled)) move(e, whole);
        for (const t of e.tasks) {
          if (t.id === id) on = true;
          if (on) move(t, days);
        }
      }
    }
    return moved;
  }

  function clipTaskSpan(parentStart, parentEnd, start, end) {
    const len = Math.max(1, Math.min(end - start, parentEnd - parentStart));
    if (end <= parentStart) return [parentStart, parentStart + len];
    if (start >= parentEnd) return [parentEnd - len, parentEnd];
    return [Math.max(start, parentStart), Math.min(end, parentEnd)];
  }

  function clipChildren(tl, parent, children, clip) {
    const p = span(parent);
    let changed = 0;
    for (const child of children.filter(isScheduled)) {
      const o = span(child);
      const [s, e] = clip(p.start, p.end, o.start, o.end);
      if (s !== o.start || e !== o.end) {
        child.start = formatDate(s);
        child.end = formatDate(e - 1);
        changed++;
      }
    }
    return changed;
  }

  function clipTasksToEpic(tl, epic) { return clipChildren(tl, epic, epic.tasks, clipTaskSpan); }

  function clipEpicsToGoal(tl, goal) {
    let changed = clipChildren(tl, goal, goal.epics, (a, b, s, e) => clipSpan(tl, a, b, s, e));
    for (const e of goal.epics) changed += clipTasksToEpic(tl, e);
    return changed;
  }

  function statusOf(value, allowed, fallback) {
    const v = String(value == null ? '' : value).trim().toLowerCase().replace(/[\s_]+/g, '-');
    return allowed.includes(v) ? v : fallback;
  }

  function normalize(input) {
    const src = typeof input === 'string' ? JSON.parse(input) : input;
    if (!src || typeof src !== 'object' || Array.isArray(src)) throw new Error('Plan must be a JSON object');
    const { version, title, description, sprint, sprintNotes, markers, goals, ...extra } = JSON.parse(JSON.stringify(src));
    const s = Object.assign({}, sprint);
    const sp = {
      start: s.start == null || s.start === '' ? formatDate(mondayOf(today())) : s.start,
      lengthWeeks: int(s.lengthWeeks, 2, 1, 52, 'sprint.lengthWeeks'),
      count: int(s.count, 6, 1, 520, 'sprint.count'),
      firstNumber: int(s.firstNumber, 1, -1e6, 1e6, 'sprint.firstNumber'),
      namePrefix: typeof s.namePrefix === 'string' ? s.namePrefix : 'Sprint',
    };
    if (!isDate(sp.start)) throw new Error(`sprint.start must be a YYYY-MM-DD date, got ${JSON.stringify(sp.start)}`);
    const plan = { version: 1, title: text(title, 'Untitled plan'), description: text(description, ''), sprint: sp, sprintNotes: cleanNotes(sprintNotes), ...extra, markers: [], goals: [] };
    const tl = timeline(plan);
    const ids = new Set();
    plan.markers = list(markers, 'markers').map(normMarker);
    plan.goals = list(goals, 'goals').map(normGoal);
    return plan;

    function normMarker(raw, i) {
      const path = `markers[${i}]`;
      const { id, title, color, start, end, visible, ...rest } = asObj(raw, path);
      const s = checkedDate(start, `${path}.start`);
      const marker = {
        id: uid(id, 'm'), title: text(title, 'Special date'),
        color: /^#[0-9a-f]{6}$/i.test(color || '') ? color.toLowerCase() : MARKER_COLORS[i % MARKER_COLORS.length],
        start: formatDate(s),
      };
      if (end != null && end !== '') {
        const e = checkedDate(end, `${path}.end`);
        marker.start = formatDate(Math.min(s, e));
        marker.end = formatDate(Math.max(s, e));
      }
      marker.visible = visible !== false;
      return Object.assign(marker, rest);
    }

    function normGoal(raw, gi) {
      const path = `goals[${gi}]`;
      const { id, title, status, start, end, color, owner, description, epics, sprints, startSprint, endSprint, ...rest } = asObj(raw, path);
      const goal = {
        id: uid(id, 'g'), title: text(title, 'New goal'), status: statusOf(status, ITEM_STATUSES, 'planned'), start, end,
        color: /^#[0-9a-f]{6}$/i.test(color || '') ? color.toLowerCase() : PALETTE[gi % PALETTE.length],
      };
      if (owner) goal.owner = String(owner);
      goal.description = text(description, '');
      Object.assign(goal, rest);
      goal.epics = list(epics, `${path}.epics`).map((e, ei) => normEpic(e, `${path}.epics[${ei}]`));
      applyDates(goal, { sprints, startSprint, endSprint }, path, () => spanOf(goal.epics) || { start: tl.start, end: tl.start + tl.sprintDays });
      for (const e of goal.epics) if (!e.start) { e.start = goal.start; e.end = goal.end; }
      fitGoalToEpics(goal);
      return goal;
    }

    function normEpic(raw, path) {
      const { id, title, status, start, end, owner, description, tasks, sprints, startSprint, endSprint, ...rest } = asObj(raw, path);
      const epic = { id: uid(id, 'e'), title: text(title, 'New epic'), status: statusOf(status, ITEM_STATUSES, 'planned'), start, end };
      if (owner) epic.owner = String(owner);
      epic.description = text(description, '');
      Object.assign(epic, rest);
      epic.tasks = list(tasks, `${path}.tasks`).map((t, ti) => normTask(t, `${path}.tasks[${ti}]`));
      applyDates(epic, { sprints, startSprint, endSprint }, path, () => {
        const s = spanOf(epic.tasks);
        if (!s) return null;
        const [start, end] = coverSprints(tl, s.start, s.end);
        return { start, end };
      });
      fitEpicToTasks(tl, epic);
      return epic;
    }

    function normTask(raw, path) {
      const { id, title, status, done, start, end, sprints, startSprint, endSprint, assignee, estimate, notes, ...rest } = asObj(raw, path);
      const task = { id: uid(id, 't'), title: text(title, 'New task'), status: statusOf(status, TASK_STATUSES, done === true ? 'done' : 'todo'), start, end };
      applyDates(task, { sprints, startSprint, endSprint }, path, null, 1);
      if (!task.start) { delete task.start; delete task.end; }
      if (assignee) task.assignee = String(assignee);
      if (estimate != null && estimate !== '') task.estimate = String(estimate);
      if (notes) task.notes = String(notes);
      return Object.assign(task, rest);
    }

    function applyDates(item, ref, path, fallback, length = tl.sprintDays) {
      const r = sprintRef(ref, path);
      if (r) { item.start = formatDate(r.start); item.end = formatDate(r.end - 1); return; }
      let s = item.start == null || item.start === '' ? NaN : checkedDate(item.start, `${path}.start`);
      let e = item.end == null || item.end === '' ? NaN : checkedDate(item.end, `${path}.end`) + 1;
      if (Number.isNaN(s) && Number.isNaN(e)) {
        const f = fallback && fallback();
        if (!f) { item.start = undefined; item.end = undefined; return; }
        s = f.start; e = f.end;
      } else if (Number.isNaN(s)) s = e - length;
      else if (Number.isNaN(e)) e = s + length;
      if (e <= s) [s, e] = [e - 1, s + 1];
      item.start = formatDate(s);
      item.end = formatDate(e - 1);
    }

    function sprintRef(ref, path) {
      let a, b;
      if (ref.sprints != null) {
        const v = ref.sprints;
        if (typeof v === 'number') a = b = v;
        else if (Array.isArray(v) && v.length) { a = Number(v[0]); b = Number(v[v.length - 1]); }
        else {
          const m = /^\s*(\d+)\s*(?:(?:-|–|\.\.)\s*(\d+))?\s*$/.exec(String(v));
          if (m) { a = +m[1]; b = m[2] == null ? a : +m[2]; }
        }
        if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error(`${path}.sprints must look like 3, "3-5" or [3, 5]; got ${JSON.stringify(v)}`);
      } else if (ref.startSprint != null || ref.endSprint != null) {
        a = Number(ref.startSprint != null ? ref.startSprint : ref.endSprint);
        b = Number(ref.endSprint != null ? ref.endSprint : a);
        if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error(`${path}.startSprint/endSprint must be integers`);
      } else return null;
      if (b < a) [a, b] = [b, a];
      return { start: sprintAt(tl, a - tl.firstNumber).start, end: sprintAt(tl, b - tl.firstNumber).end };
    }

    function uid(id, prefix) {
      if ((typeof id === 'string' || typeof id === 'number') && String(id) !== '' && !ids.has(String(id))) {
        ids.add(String(id));
        return String(id);
      }
      let c;
      do c = `${prefix}-${Math.random().toString(36).slice(2, 8)}`; while (ids.has(c));
      ids.add(c);
      return c;
    }
  }

  function cleanNotes(notes) {
    const out = {};
    if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return out;
    for (const [k, v] of Object.entries(notes)) {
      if (/^-?\d+$/.test(k) && typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return out;
  }

  function epicsEndingIn(plan, sprint) {
    const titles = [];
    for (const g of plan.goals) {
      for (const e of g.epics) {
        const end = parseDate(e.end);
        if (end >= sprint.start && end < sprint.end) titles.push(e.title);
      }
    }
    return titles;
  }

  function sprintNote(plan, sprint) {
    const custom = plan.sprintNotes && plan.sprintNotes[sprint.number];
    return custom ? { text: custom, auto: false } : { text: epicsEndingIn(plan, sprint).join(', '), auto: true };
  }

  function asObj(raw, path) {
    if (typeof raw === 'string') return { title: raw };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${path} must be an object or a string`);
    return raw;
  }
  function list(v, path) {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new Error(`${path} must be an array`);
    return v;
  }
  function text(v, def) { return v == null ? def : String(v); }
  function int(v, def, min, max, path) {
    if (v == null || v === '') return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${path} must be an integer from ${min} to ${max}, got ${JSON.stringify(v)}`);
    return n;
  }
  function checkedDate(v, path) {
    if (!isDate(v)) throw new Error(`${path} must be a YYYY-MM-DD date, got ${JSON.stringify(v)}`);
    return parseDate(v);
  }

  function validate(plan) {
    const tl = timeline(plan);
    const out = [];
    const add = (level, item, message) => out.push({ level, id: item.id, title: item.title, message });
    const check = (item, kind) => {
      const s = span(item);
      if (s.end - s.start < tl.sprintDays) add('warning', item, `${kind} is shorter than one sprint (${durationLabel(s.end - s.start)} < ${durationLabel(tl.sprintDays)})`);
      else if (!isAligned(tl, item)) add('info', item, `${kind} is not aligned to sprint boundaries`);
      if (s.end <= tl.start || s.start >= tl.end) add('warning', item, `${kind} is outside the sprint timeline`);
      else if (s.start < tl.start || s.end > tl.end) add('info', item, `${kind} extends beyond the sprint timeline`);
    };
    for (const g of plan.goals) {
      check(g, 'Goal');
      for (const e of g.epics) {
        check(e, 'Epic');
        for (const t of e.tasks.filter(isScheduled)) {
          const s = span(t);
          if (s.end <= tl.start || s.start >= tl.end) add('warning', t, 'Task is outside the sprint timeline');
        }
      }
    }
    return out;
  }

  function progress(item) {
    const tasks = item.epics ? item.epics.flatMap(e => e.tasks) : item.tasks || [];
    if (tasks.length) {
      const done = tasks.filter(t => t.status === 'done').length;
      return { done, total: tasks.length, ratio: done / tasks.length };
    }
    if (item.epics && item.epics.length) {
      const done = item.epics.filter(e => e.status === 'done').length;
      return { done: 0, total: 0, ratio: done / item.epics.length };
    }
    return { done: 0, total: 0, ratio: item.status === 'done' ? 1 : 0 };
  }

  function findItem(plan, id) {
    for (let gi = 0; gi < plan.goals.length; gi++) {
      const g = plan.goals[gi];
      if (g.id === id) return { kind: 'goal', item: g, goal: g, index: gi };
      for (let ei = 0; ei < g.epics.length; ei++) {
        const e = g.epics[ei];
        if (e.id === id) return { kind: 'epic', item: e, goal: g, index: ei };
        for (let ti = 0; ti < e.tasks.length; ti++) if (e.tasks[ti].id === id) return { kind: 'task', item: e.tasks[ti], goal: g, epic: e, index: ti };
      }
    }
    return null;
  }

  function newId(plan, prefix) {
    let c;
    do c = `${prefix}-${Math.random().toString(36).slice(2, 8)}`; while (findItem(plan, c));
    return c;
  }

  function extractPlan(html) {
    const m = PLAN_BLOCK.exec(html);
    if (!m) throw new Error('No gantt-plan data block found. Is this a Gantt Planner report?');
    return JSON.parse(m[1]);
  }

  function toScriptJson(plan) {
    return JSON.stringify(plan, null, 2).replace(/<(?=[/!])/g, '\\u003c').replace(LINE_SEPARATORS, c => '\\u' + c.charCodeAt(0).toString(16));
  }

  function summary(plan) {
    const tl = timeline(plan);
    const range = item => `${spanLabel(tl, item)} (${item.start} .. ${item.end})`;
    const count = p => (p.total ? `, ${p.done}/${p.total} tasks done` : '');
    const mark = { done: 'x', 'in-progress': '~', todo: ' ' };
    const lines = [`# ${plan.title}`];
    if (plan.description) lines.push(plan.description);
    lines.push(`Sprints: ${tl.sprints[0].name} .. ${tl.sprints[tl.count - 1].name}, ${plan.sprint.lengthWeeks} week(s) each, ${formatDate(tl.start)} .. ${formatDate(tl.end - 1)}`);
    for (const s of tl.sprints) {
      const note = sprintNote(plan, s);
      if (note.text) lines.push(`${s.name}: ${note.text}${note.auto ? ' (auto)' : ''}`);
    }
    for (const m of plan.markers || []) lines.push(`Special date [${m.id}] ${m.title} ${m.start}${m.end ? ` .. ${m.end}` : ''}${m.visible ? '' : ' (hidden)'}`);
    for (const g of plan.goals) {
      lines.push('', `[${g.id}] GOAL ${g.title} - ${range(g)} - ${g.status}${count(progress(g))}`);
      for (const e of g.epics) {
        lines.push(`  [${e.id}] EPIC ${e.title} - ${range(e)} - ${e.status}${count(progress(e))}`);
        for (const t of e.tasks) lines.push(`    [${mark[t.status]}] [${t.id}] ${t.title}${t.assignee ? ` @${t.assignee}` : ''}${t.estimate ? ` (${t.estimate})` : ''}${isScheduled(t) ? ` - ${range(t)}` : ' - not scheduled'}`);
      }
    }
    const issues = validate(plan);
    if (issues.length) {
      lines.push('', 'Issues:');
      for (const i of issues) lines.push(`  ${i.level}: [${i.id}] ${i.title}: ${i.message}`);
    }
    return lines.join('\n');
  }

  const NO_GOAL = 'none';

  const LEXO_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
  const LEXO_WIDTH = 6;

  function lexoParse(rank) {
    const m = /^(\d)\|([0-9a-z]+):([0-9a-z]*)$/.exec(rank || '');
    return m ? { bucket: m[1], int: m[2], frac: m[3] } : null;
  }

  function lexoBetween(a, b) {
    const pa = lexoParse(a);
    const pb = lexoParse(b);
    const bucket = (pa || pb || { bucket: '0' }).bucket;
    const width = Math.max(LEXO_WIDTH, pa ? pa.int.length : 0, pb ? pb.int.length : 0);
    const toBig = str => [...str].reduce((n, ch) => n * 36n + BigInt(LEXO_DIGITS.indexOf(ch)), 0n);
    const toStr = (n, len) => {
      let out = '';
      for (let i = 0; i < len; i++) { out = LEXO_DIGITS[Number(n % 36n)] + out; n /= 36n; }
      return out;
    };
    const format = digits => `${bucket}|${digits.slice(0, width)}:${digits.slice(width).replace(/0+$/, '')}`;
    if (!pa && !pb) return format('i' + '0'.repeat(width - 1));
    let lo = pa ? pa.int.padStart(width, '0') + pa.frac : '0'.repeat(width);
    let hi = pb ? pb.int.padStart(width, '0') + pb.frac : 'z'.repeat(width + 1);
    const step = 8n;
    if (pa && !pb) {
      const next = toBig(pa.int.padStart(width, '0')) + step;
      if (next < 36n ** BigInt(width)) return format(toStr(next, width));
    }
    if (!pa && pb) {
      const prev = toBig(pb.int.padStart(width, '0')) - step;
      if (prev > 0n) return format(toStr(prev, width));
    }
    let len = Math.max(lo.length, hi.length);
    for (;;) {
      const x = toBig(lo.padEnd(len, '0'));
      const y = toBig(hi.padEnd(len, '0'));
      if (y - x >= 2n) return format(toStr((x + y) / 2n, len));
      len++;
    }
  }

  function assignRanks(current) {
    const valid = r => !!lexoParse(r);
    const slots = current.filter(valid).sort();
    let j = 0;
    const out = current.map(r => (valid(r) ? slots[j++] : null));
    let prev = null;
    for (let i = 0; i < out.length; i++) {
      if (out[i] && (prev === null || out[i] > prev)) { prev = out[i]; continue; }
      let next = null;
      for (let k = i + 1; k < out.length; k++) if (out[k] && (prev === null || out[k] > prev)) { next = out[k]; break; }
      out[i] = lexoBetween(prev, next);
      prev = out[i];
    }
    return out;
  }

  // Dates of a Product GO item ({ start, end } as YYYY-MM-DD), or null when it has no usable period.
  function jiraDates(x) {
    if (!x || !isDate(x.start) || !isDate(x.end) || x.start > x.end) return null;
    return { start: x.start, end: x.end };
  }

  function planPush(plan, snap) {
    const skipped = [];
    const openGoals = new Map(snap.goals.filter(g => g.category !== 'done').map(g => [String(g.id), g]));
    const snapEpics = new Map(snap.epics.map(e => [e.key, e]));
    const snapTasks = new Map();
    for (const e of snap.epics) for (const t of e.tasks || []) snapTasks.set(t.key, Object.assign({}, t, { epic: e.key }));
    const skip = (kind, item, reason) => skipped.push({ kind, id: item.id, title: item.title, reason });
    const ranked = (rows, groupOf, phase) => {
      const groups = new Map();
      for (const r of rows) {
        const k = groupOf(r);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
      const rankOf = new Map();
      for (const group of groups.values()) {
        const ranks = assignRanks(group.map(r => (r.snap ? r.snap.rank || null : null)));
        group.forEach((r, i) => rankOf.set(r, ranks[i]));
      }
      for (const r of rows) phase(r, rankOf.get(r));
    };
    // A date change when the roadmap period differs from Product GO; an unscheduled task clears it.
    const datesOp = (item, s) => {
      const want = isScheduled(item) ? { start: item.start, end: item.end } : { start: '', end: '' };
      const from = { start: s.start || '', end: s.end || '' };
      return want.start === from.start && want.end === from.end ? null : Object.assign({ from }, want);
    };
    const parentKey = t => (t.ref ? `ref:${t.ref}` : `jira:${t.id || t.key}`);

    const goalOps = [];
    const goalTarget = new Map();
    const goalRows = [];
    for (const g of plan.goals) {
      const gid = g.jira && g.jira.goalId != null ? String(g.jira.goalId) : null;
      if (gid === NO_GOAL) { goalTarget.set(g.id, { id: '-1' }); continue; }
      if (gid === null) { goalRows.push({ item: g, snap: null }); goalTarget.set(g.id, { ref: g.id }); continue; }
      const sg = openGoals.get(gid);
      if (!sg) { skip('goal', g, 'is not open in Product GO'); continue; }
      goalRows.push({ item: g, snap: sg });
      goalTarget.set(g.id, { id: String(sg.id) });
    }
    ranked(goalRows, () => '', ({ item, snap: sg }, rank) => {
      if (!sg) { goalOps.push({ type: 'createGoal', ref: item.id, title: item.title, description: item.description || '', color: item.color, rank, start: item.start, end: item.end }); return; }
      if (rank !== sg.rank) goalOps.push({ type: 'goalRank', goalId: String(sg.id), title: item.title, from: sg.rank || '', rank });
      const d = datesOp(item, sg);
      if (d) goalOps.push(Object.assign({ type: 'goalDates', goalId: String(sg.id), title: item.title }, d));
    });

    const epicOps = [];
    const epicTarget = new Map();
    const epicRows = [];
    for (const g of plan.goals) {
      for (const e of g.epics) {
        const goal = goalTarget.get(g.id);
        if (!goal) { skip('epic', e, 'is in a goal that is not open in Product GO'); continue; }
        const key = e.jira && e.jira.key;
        if (!key) { epicRows.push({ item: e, snap: null, goal }); epicTarget.set(e.id, { ref: e.id }); continue; }
        const se = snapEpics.get(key);
        if (!se) { skip('epic', e, 'is not open in Jira'); continue; }
        epicRows.push({ item: e, snap: se, goal });
        epicTarget.set(e.id, { key });
      }
    }
    ranked(epicRows, r => parentKey(r.goal), ({ item, snap: se, goal }, rank) => {
      if (!se) { epicOps.push({ type: 'createEpic', ref: item.id, title: item.title, description: item.description || '', goal, rank, start: item.start, end: item.end }); return; }
      const from = se.goalId && openGoals.has(String(se.goalId)) ? String(se.goalId) : '-1';
      if (goal.ref || goal.id !== from) epicOps.push({ type: 'epicGoal', key: se.key, title: item.title, from, goal });
      if (rank !== se.rank) epicOps.push({ type: 'epicRank', key: se.key, title: item.title, from: se.rank || '', rank });
      const d = datesOp(item, se);
      if (d) epicOps.push(Object.assign({ type: 'epicDates', key: se.key, title: item.title }, d));
    });

    const taskOps = [];
    const taskRows = [];
    for (const g of plan.goals) {
      for (const e of g.epics) {
        for (const t of e.tasks) {
          const epic = epicTarget.get(e.id);
          if (!epic) { skip('task', t, 'is in an epic that is not open in Jira'); continue; }
          const key = t.jira && t.jira.key;
          if (!key) { taskRows.push({ item: t, snap: null, epic }); continue; }
          const st = snapTasks.get(key);
          if (!st) { skip('task', t, 'is not under an open epic in Jira'); continue; }
          taskRows.push({ item: t, snap: st, epic });
        }
      }
    }
    ranked(taskRows, r => parentKey(r.epic), ({ item, snap: st, epic }, rank) => {
      if (!st) {
        const op = { type: 'createTask', ref: item.id, title: item.title, description: item.notes || '', epic, rank };
        if (isScheduled(item)) Object.assign(op, { start: item.start, end: item.end });
        taskOps.push(op);
        return;
      }
      if (epic.ref || epic.key !== st.epic) taskOps.push({ type: 'taskEpic', key: st.key, title: item.title, from: st.epic, epic });
      if (rank !== st.rank) taskOps.push({ type: 'taskRank', key: st.key, title: item.title, from: st.rank || '', rank });
      const d = datesOp(item, st);
      if (d) taskOps.push(Object.assign({ type: 'taskDates', key: st.key, title: item.title }, d));
    });

    return { ops: goalOps.concat(epicOps, taskOps), skipped };
  }

  function pushLabel(op, plan) {
    const items = plan.goals.flatMap(g => [g, ...g.epics]);
    const name = item => (item.jira && item.jira.key ? `${item.jira.key} “${item.title}”` : `“${item.title}”`);
    const goalName = t => {
      if (t.id === '-1') return null;
      const g = plan.goals.find(x => (t.ref ? x.id === t.ref : x.jira && String(x.jira.goalId) === t.id));
      return g ? `“${g.title}”` : `#${t.id}`;
    };
    const epicName = t => {
      const e = items.find(x => (t.ref ? x.id === t.ref : x.jira && x.jira.key === t.key));
      return e ? name(e) : t.key;
    };
    const period = (a, b) => (a ? `${a} – ${b}` : 'no dates');
    const dates = what => `Set dates of ${what} ${self}: ${period(op.start, op.end)} (was ${period(op.from.start, op.from.end)})`;
    const self = op.key ? `${op.key} “${op.title}”` : `“${op.title}”`;
    switch (op.type) {
      case 'createGoal': return `Create goal ${self}`;
      case 'goalRank': return `Reorder goal ${self}`;
      case 'createEpic': { const g = goalName(op.goal); return g ? `Create epic ${self} in goal ${g}` : `Create epic ${self} without a goal`; }
      case 'epicGoal': { const g = goalName(op.goal); return g ? `Move epic ${self} to goal ${g}` : `Move epic ${self} out of its goal`; }
      case 'epicRank': return `Reorder epic ${self}`;
      case 'goalDates': return dates('goal');
      case 'epicDates': return dates('epic');
      case 'taskDates': return dates('task');
      case 'createTask': return `Create task ${self} in epic ${epicName(op.epic)}`;
      case 'taskEpic': return `Move task ${self} to epic ${epicName(op.epic)}`;
      case 'taskRank': return `Reorder task ${self}`;
      default: return op.type;
    }
  }

  function backlogOrder(plan) {
    const byDates = list => list
      .map((item, i) => ({ item, i }))
      .sort((x, y) => {
        const ax = isScheduled(x.item), ay = isScheduled(y.item);
        if (ax !== ay) return ax ? -1 : 1;
        if (ax && x.item.start !== y.item.start) return x.item.start < y.item.start ? -1 : 1;
        if (ax && x.item.end !== y.item.end) return x.item.end < y.item.end ? -1 : 1;
        return x.i - y.i;
      })
      .map(x => x.item.jira.key);
    const linked = x => !!(x.jira && x.jira.key);
    const epics = plan.goals.flatMap(g => g.epics);
    return { epics: byDates(epics.filter(linked)), tasks: byDates(epics.flatMap(e => e.tasks).filter(linked)) };
  }

  function rankMoves(current, desired, limit = 50) {
    const pos = new Map(current.map((k, i) => [k, i]));
    const want = desired.filter(k => pos.has(k));
    const seq = want.map(k => pos.get(k));
    const tails = [];
    const prev = new Array(seq.length).fill(-1);
    for (let i = 0; i < seq.length; i++) {
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tails[mid]] < seq[i]) lo = mid + 1; else hi = mid; }
      if (lo > 0) prev[i] = tails[lo - 1];
      tails[lo] = i;
    }
    const keep = new Set();
    for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
    const moves = [];
    for (let i = 0; i < want.length;) {
      if (keep.has(i)) { i++; continue; }
      let j = i;
      while (j < want.length && !keep.has(j)) j++;
      const run = want.slice(i, j);
      const chunks = [];
      for (let k = 0; k < run.length; k += limit) chunks.push(run.slice(k, k + limit));
      if (i > 0) {
        let after = want[i - 1];
        for (const c of chunks) { moves.push({ issues: c, after }); after = c[c.length - 1]; }
      } else {
        let before = want[j];
        for (const c of chunks.reverse()) { moves.push({ issues: c, before }); before = c[0]; }
      }
      i = j;
    }
    return moves;
  }

  function applyPushResult(plan, created) {
    const visit = item => {
      const c = created[item.id];
      if (c) item.jira = Object.assign({}, item.jira, c);
    };
    for (const g of plan.goals) {
      visit(g);
      for (const e of g.epics) {
        visit(e);
        for (const t of e.tasks) visit(t);
      }
    }
    return plan;
  }

  function mergeJira(plan, data) {
    const byRank = (a, b) => {
      if (!a.rank !== !b.rank) return a.rank ? -1 : 1;
      return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
    };
    const status = (category, old) => {
      if (category === 'done') return 'done';
      if (old === 'at-risk') return old;
      return category === 'indeterminate' ? 'in-progress' : 'planned';
    };
    const taskStatus = category => (category === 'done' ? 'done' : category === 'indeterminate' ? 'in-progress' : 'todo');
    const openGoals = data.goals.filter(g => g.category !== 'done').sort(byRank);
    const open = new Set(openGoals.map(g => g.id));
    const epicsOf = new Map();
    for (const e of data.epics.slice().sort(byRank)) {
      const gid = e.goalId && open.has(e.goalId) ? e.goalId : NO_GOAL;
      if (!epicsOf.has(gid)) epicsOf.set(gid, []);
      epicsOf.get(gid).push(e);
    }
    const oldGoals = new Map();
    const oldEpics = new Map();
    const oldTasks = new Map();
    for (const g of plan.goals) {
      if (g.jira && g.jira.goalId != null) oldGoals.set(String(g.jira.goalId), g);
      for (const e of g.epics) {
        if (e.jira && e.jira.key) oldEpics.set(e.jira.key, e);
        for (const t of e.tasks) if (t.jira && t.jira.key) oldTasks.set(t.jira.key, t);
      }
    }
    const stats = { goals: 0, epics: 0, tasks: 0, added: 0, removed: 0 };
    // Items new to the roadmap take their Product GO dates; items already on it keep their period.
    const withDates = (item, x) => {
      const d = jiraDates(x);
      return d ? Object.assign(item, d) : item;
    };
    const isJira = x => !!(x.jira && x.jira.key);

    const taskFrom = t => {
      const old = oldTasks.get(t.key);
      oldTasks.delete(t.key);
      stats.tasks++;
      const jira = { key: t.key, url: t.url };
      if (old) {
        const next = Object.assign({}, old, { title: t.title, status: taskStatus(t.category), jira });
        if (t.assignee) next.assignee = t.assignee;
        return next;
      }
      stats.added++;
      const task = { id: t.key, title: t.title, status: taskStatus(t.category) };
      if (t.assignee) task.assignee = t.assignee;
      task.jira = jira;
      return withDates(task, t);
    };

    const tasksFor = (e, old) => {
      if (!e.tasks) {
        if (!old) return [];
        for (const t of old.tasks) if (isJira(t)) oldTasks.delete(t.jira.key);
        return old.tasks;
      }
      const local = old ? old.tasks.filter(t => !isJira(t)) : [];
      return e.tasks.slice().sort(byRank).map(taskFrom).concat(local);
    };

    const epicFrom = e => {
      const old = oldEpics.get(e.key);
      oldEpics.delete(e.key);
      stats.epics++;
      const jira = { key: e.key, url: e.url };
      const tasks = tasksFor(e, old);
      if (old) return Object.assign({}, old, { title: e.title, status: status(e.category, old.status), jira, tasks });
      stats.added++;
      return withDates({ id: e.key, title: e.title, status: status(e.category), description: '', jira, tasks }, e);
    };

    const defs = openGoals.map(g => ({ id: g.id, title: g.title, color: g.color, category: g.category, start: g.start, end: g.end }));
    if (epicsOf.has(NO_GOAL)) defs.push({ id: NO_GOAL, title: 'Epics without a goal in Product GO', color: '#64748b', category: 'new' });
    const synced = defs.map(d => {
      const old = oldGoals.get(d.id);
      oldGoals.delete(d.id);
      stats.goals++;
      const epics = (epicsOf.get(d.id) || []).map(epicFrom);
      if (old) {
        const local = old.epics.filter(e => !isJira(e));
        return Object.assign({}, old, { title: d.title, status: status(d.category, old.status), epics: epics.concat(local) });
      }
      stats.added++;
      const goal = { id: `goal-${d.id}`, title: d.title, status: status(d.category), description: '', jira: { goalId: d.id }, epics };
      if (/^#[0-9a-f]{6}$/i.test(d.color || '')) goal.color = d.color.toLowerCase();
      return withDates(goal, d);
    });

    stats.removed = oldGoals.size + oldEpics.size + oldTasks.size;
    const local = plan.goals
      .filter(g => !(g.jira && g.jira.goalId != null))
      .map(g => Object.assign({}, g, { epics: g.epics.filter(e => !isJira(e)) }));
    const next = normalize(Object.assign({}, plan, {
      jira: Object.assign({}, plan.jira, { baseUrl: data.baseUrl, projectKey: data.projectKey, syncedAt: new Date().toISOString() }),
      goals: synced.concat(local),
    }));
    scheduleTasks(next);
    return { plan: next, stats };
  }

  // Reads the Jira settings from a link pasted from the browser, for example
  // https://host/jira/secure/RapidBoard.jspa?rapidView=1234&projectKey=PROJ&selectedIssue=PROJ-633
  // Returns { baseUrl, projectKey?, boardId? } or null when the text is not a link.
  function parseJiraLink(text) {
    let u;
    try { u = new URL(String(text || '').trim()); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const path = u.pathname;
    const marks = ['/secure/', '/software/', '/projects/', '/browse/', '/issues/', '/plugins/', '/rest/', '/login.jsp', '/Dashboard.jspa'];
    const cut = marks.map(m => path.indexOf(m)).filter(i => i >= 0);
    const baseUrl = (u.origin + (cut.length ? path.slice(0, Math.min(...cut)) : path)).replace(/\/+$/, '');
    const q = u.searchParams;
    const keyRe = /^[A-Z][A-Z0-9_]+$/;
    const issueKey = s => { const m = /^([A-Za-z][A-Za-z0-9_]+)-\d+$/.exec(s || ''); return m ? m[1].toUpperCase() : null; };
    const fromPath = /\/projects\/([^/]+)/.exec(path) || /\/browse\/([^/?#]+)/.exec(path);
    const candidates = [
      q.get('projectKey'),
      fromPath && (issueKey(fromPath[1]) || fromPath[1]),
      issueKey(q.get('selectedIssue')),
      (/\bproject\s*=\s*"?([A-Za-z][A-Za-z0-9_]+)/i.exec(q.get('jql') || '') || [])[1],
    ];
    const projectKey = candidates.map(c => c && decodeURIComponent(c).toUpperCase()).find(c => c && keyRe.test(c));
    const board = q.get('rapidView') || (/\/boards\/(\d+)/.exec(path) || [])[1];
    const boardId = /^\d+$/.test(board || '') && Number(board) > 0 ? Number(board) : null;
    return Object.assign({ baseUrl }, projectKey ? { projectKey } : {}, boardId ? { boardId } : {});
  }

  return {
    parseJiraLink, jiraDates,
    ITEM_STATUSES, TASK_STATUSES, PALETTE, MARKER_COLORS, sprintNote, epicsEndingIn, mergeJira, clipSpan, clipEpicsToGoal, clipTasksToEpic, fitGoalToEpics, fitPlan, isScheduled, coverSprints, clipTaskSpan, scheduleTasks, sortByDates, shiftFrom, lexoBetween, planPush, pushLabel, applyPushResult, backlogOrder, rankMoves,
    parseDate, formatDate, isDate, addDays, today, mondayOf, shortDate, longDate, durationLabel,
    timeline, sprintAt, sprintIndexOf, span, spanLabel, isShort, isAligned, snap, aligned,
    normalize, validate, progress, findItem, newId, extractPlan, toScriptJson, summary,
  };
});
