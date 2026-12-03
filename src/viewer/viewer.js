(function () {
  'use strict';
  const M = window.GanttModel;
  const V = window.GanttView;
  const h = V.h;
  const STATUS_LABEL = { planned: 'Planned', 'in-progress': 'In progress', done: 'Done', 'at-risk': 'At risk', todo: 'To do' };
  const TASK_ICON = { done: '✓', 'in-progress': '◐', todo: '○' };

  const plan = M.normalize(JSON.parse(document.getElementById('gantt-plan').textContent));
  const tl = M.timeline(plan);
  const S = { expanded: new Set(), collapsed: new Set(), selectedId: null, fit: true, px: 40 };

  const app = document.getElementById('app');
  const ganttEl = h('div', { class: 'r-gantt' });
  const panel = h('aside', { class: 'r-panel' });
  const levelBtns = V.levelButtons(level => { V.setLevel(plan, S, level); render(); });
  const tool = (label, title, fn) => h('button', { class: 'btn', title, onclick: fn }, label);
  const main = h('main', { class: 'r-main' }, ganttEl, panel);
  const panelCtl = V.panelToggle(main, 'gantt-report-panel');
  const fontCtl = V.fontControl(ganttEl, 'gantt-font-scale', () => renderGantt());
  const fitBtn = tool('Fit', 'Stretch the sprint grid to the window width', () => { S.fit = true; renderGantt(); });
  app.append(
    h('header', { class: 'r-head' },
      h('div', { class: 'r-titles' },
        h('h1', { text: plan.title }),
        plan.description && h('p', { class: 'r-desc' }, linkify(plan.description)),
        h('p', { class: 'r-meta', text: [
          `${tl.sprints[0].name} – ${tl.sprints[tl.count - 1].name}`,
          `${plan.sprint.lengthWeeks}-week sprints`,
          `${M.longDate(tl.start)} – ${M.longDate(tl.end - 1)}`,
          plan.updated && `updated ${String(plan.updated).slice(0, 10)}`,
        ].filter(Boolean).join(' · ') })),
      h('div', { class: 'r-tools' },
        ...levelBtns,
        tool('−', 'Zoom out', () => zoom(-1)),
        tool('+', 'Zoom in', () => zoom(1)),
        fitBtn,
        ...fontCtl.buttons,
        panelCtl.btn)),
    main);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') select(null);
    else if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); panelCtl.toggle(); }
  });

  function zoom(d) {
    S.px = V.stepZoom(S.px, d);
    S.fit = false;
    renderGantt();
  }

  function select(id) {
    const f = id && M.findItem(plan, id);
    if (f && f.kind === 'goal') {
      if (S.selectedId === id && S.expanded.has(id)) S.expanded.delete(id); else S.expanded.add(id);
    }
    if (f && f.kind === 'epic' && S.selectedId === id) {
      if (S.collapsed.has(id)) S.collapsed.delete(id); else S.collapsed.add(id);
    }
    if (f && f.kind !== 'goal') S.expanded.add(f.goal.id);
    if (f && f.kind === 'task') S.collapsed.delete(f.epic.id);
    S.selectedId = f ? (f.kind === 'task' ? f.epic.id : id) : null;
    try { history.replaceState(null, '', S.selectedId ? `#${encodeURIComponent(S.selectedId)}` : location.pathname + location.search); } catch (_) { /* file URLs in some browsers */ }
    render();
  }

  function toggle(id) {
    const f = M.findItem(plan, id);
    const set = f && f.kind === 'epic' ? S.collapsed : S.expanded;
    if (set.has(id)) set.delete(id); else set.add(id);
    renderGantt();
  }

  function render() { renderGantt(); renderPanel(); }

  function renderGantt() {
    fitBtn.classList.toggle('on', S.fit);
    V.markLevel(levelBtns, V.levelOf(plan, S));
    S.px = V.render(ganttEl, plan, { fit: S.fit, pxPerWeek: S.px, expanded: S.expanded, collapsed: S.collapsed, selectedId: S.selectedId, onSelect: select, onToggle: toggle });
  }

  function renderPanel() {
    const f = S.selectedId && M.findItem(plan, S.selectedId);
    const content = !f ? overview() : f.kind === 'goal' ? goalView(f.item) : epicView(f.item, f.goal);
    panel.replaceChildren(...content.flat(Infinity).filter(Boolean));
    panel.scrollTop = 0;
  }

  function linkify(text) {
    return String(text).split(/(https?:\/\/[^\s<>"')]+)/g).map((part, i) => (i % 2
      ? h('a', { href: part, target: '_blank', rel: 'noopener noreferrer', text: part })
      : part));
  }

  const badge = status => h('span', { class: `badge st-${status}`, text: STATUS_LABEL[status] });
  const dates = item => { const s = M.span(item); return `${M.shortDate(s.start)} – ${M.longDate(s.end - 1)}`; };
  function progressRow(item, color) {
    const p = M.progress(item);
    return h('div', { class: 'prow', vars: { '--c': color } },
      h('div', { class: 'progress' }, h('i', { style: { width: `${Math.round(p.ratio * 100)}%` } })),
      h('span', { text: p.total ? `${p.done}/${p.total} tasks · ${Math.round(p.ratio * 100)}%` : `${Math.round(p.ratio * 100)}%` }));
  }
  function jiraLink(item) {
    const j = item.jira;
    return j && j.url && /^https?:\/\//i.test(j.url) ? h('a', { href: j.url, target: '_blank', rel: 'noopener noreferrer', text: `${j.key} ↗` }) : null;
  }
  function metaLine(item) {
    return h('div', { class: 'r-metaline' }, badge(item.status), h('span', { text: M.spanLabel(tl, item) }), h('span', { text: dates(item) }),
      item.owner && h('span', { text: `Owner: ${item.owner}` }), jiraLink(item));
  }
  function nav(label, target) {
    return h('div', { class: 'r-nav' },
      h('button', { class: 'link', onclick: () => select(target) }, `← ${label}`),
      h('button', { class: 'btn small icon', title: 'Close (Esc)', onclick: () => select(null) }, '✕'));
  }
  function taskList(tasks) {
    if (!tasks.length) return h('p', { class: 'muted r-small', text: 'No tasks.' });
    return h('ul', { class: 'r-tasks' }, tasks.map(t => h('li', { class: `st-${t.status}${t.status === 'done' ? ' done' : ''}` },
      h('span', { class: 'r-ti', title: STATUS_LABEL[t.status], text: TASK_ICON[t.status] }),
      h('div', { class: 'grow' },
        h('span', { class: 'r-tt', text: t.title }),
        h('span', { class: 'r-tm', text: [M.isScheduled(t) ? M.spanLabel(tl, t) : 'not scheduled', t.assignee, t.estimate].filter(Boolean).join(' · ') }),
        jiraLink(t),
        t.notes && h('div', { class: 'r-tn' }, linkify(t.notes))))));
  }

  function overview() {
    const tasks = plan.goals.flatMap(g => g.epics.flatMap(e => e.tasks));
    const epics = plan.goals.reduce((n, g) => n + g.epics.length, 0);
    return [
      h('h2', { text: 'Overview' }),
      h('div', { class: 'r-stats' },
        h('div', { class: 'r-stat' }, h('b', { text: String(plan.goals.length) }), h('span', { text: 'goals' })),
        h('div', { class: 'r-stat' }, h('b', { text: String(epics) }), h('span', { text: 'epics' })),
        h('div', { class: 'r-stat' }, h('b', { text: `${tasks.filter(t => t.status === 'done').length}/${tasks.length}` }), h('span', { text: 'tasks done' }))),
      h('p', { class: 'muted r-small', text: 'Click a goal on the chart or below to see its epics and tasks.' }),
      plan.goals.map(g => h('button', { class: 'r-card', vars: { '--c': g.color }, onclick: () => select(g.id) },
        h('div', { class: 'r-card-top' }, h('span', { class: 'g-dot', vars: { '--c': g.color } }), h('b', { text: g.title }), badge(g.status)),
        h('div', { class: 'muted r-small', text: `${M.spanLabel(tl, g)} · ${dates(g)} · ${g.epics.length} epic(s)` }),
        progressRow(g, g.color))),
    ];
  }

  function goalView(g) {
    return [
      nav('Overview', null),
      h('h2', {}, h('span', { class: 'g-dot', vars: { '--c': g.color } }), g.title),
      metaLine(g),
      progressRow(g, g.color),
      g.description && h('p', { class: 'r-text' }, linkify(g.description)),
      h('h3', { text: `Epics (${g.epics.length})` }),
      g.epics.length ? g.epics.map(e => h('div', { class: 'r-epic' },
        h('div', { class: 'r-epic-head', onclick: () => select(e.id), title: 'Open epic' }, h('b', { text: e.title }), badge(e.status)),
        h('div', { class: 'muted r-small' }, `${M.spanLabel(tl, e)} · ${dates(e)}${e.owner ? ` · ${e.owner}` : ''} `, jiraLink(e)),
        progressRow(e, g.color),
        taskList(e.tasks))) : h('p', { class: 'muted', text: 'No epics.' }),
    ];
  }

  function epicView(e, g) {
    return [
      nav(g.title, g.id),
      h('div', { class: 'e-kind-r', text: 'Epic' }),
      h('h2', { text: e.title }),
      metaLine(e),
      progressRow(e, g.color),
      e.description && h('p', { class: 'r-text' }, linkify(e.description)),
      h('h3', { text: `Tasks (${e.tasks.filter(t => t.status === 'done').length}/${e.tasks.length})` }),
      taskList(e.tasks),
    ];
  }

  V.watchResize(ganttEl, () => { if (S.fit) renderGantt(); });
  V.wheelZoom(ganttEl, factor => { S.px = V.clampZoom(S.px * factor); S.fit = false; renderGantt(); });

  const initial = decodeURIComponent(location.hash.slice(1));
  if (initial && M.findItem(plan, initial)) select(initial); else render();
})();
