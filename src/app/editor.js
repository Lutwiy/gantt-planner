(function () {
  'use strict';
  const M = window.GanttModel;
  const V = window.GanttView;
  const h = V.h;
  const api = window.api || null;
  const STATUS_LABEL = { planned: 'Planned', 'in-progress': 'In progress', done: 'Done', 'at-risk': 'At risk', todo: 'To do' };
  const OPTIONAL = new Set(['owner', 'assignee', 'estimate', 'notes']);
  const S = { plan: null, path: null, dirty: false, selectedId: null, expanded: new Set(), collapsed: new Set(), fit: false, px: null, autosavedAt: null, undo: [], redo: [] };

  const app = document.getElementById('app');
  const toolbar = h('header', { class: 'e-toolbar' });
  const ganttEl = h('div', { class: 'e-gantt' });
  const panel = h('aside', { class: 'e-panel' });
  const statusBar = h('footer', { class: 'e-status' });
  const toastEl = h('div', { class: 'e-toast', role: 'status' });
  const main = h('main', { class: 'e-main' }, ganttEl, panel);
  app.append(toolbar, main, statusBar, toastEl);
  const panelCtl = V.panelToggle(main, 'gantt-editor-panel');
  const fontCtl = V.fontControl(ganttEl, 'gantt-font-scale', () => renderGantt());

  const tb = (label, title, name, cls) => h('button', { class: `btn${cls ? ` ${cls}` : ''}`, title, onclick: () => run(name) }, label);
  const sep = () => h('span', { class: 'sep' });
  const btnUndo = tb('↶ Undo', 'Undo (Ctrl+Z)', 'undo');
  const btnRedo = tb('↷ Redo', 'Redo (Ctrl+Y)', 'redo');
  const btnJira = tb('⟳ Sync with Jira', 'Pull open goals and epics from Product GO in their board order (Ctrl+J)', 'jira-sync');
  const btnBacklog = tb('⇅ Sync Order in Backlog', 'Order the Jira board backlog and epic list by roadmap dates (start, end, then roadmap order). Shows every move first.', 'order-backlog');
  const btnPush = tb('⇪ Sync in ProductGo', 'Write the roadmap order to Product GO and create items that are not in Jira yet. Shows every change first.', 'jira-push');
  const levelBtns = V.levelButtons(level => run(`level-${level}`));
  const btnFit = tb('Fit', 'Stretch the sprint grid to the window width (Ctrl+0)', 'fit');
  toolbar.append(
    tb('New', 'New plan (Ctrl+N)', 'new'),
    tb('Open…', 'Open a report (.html) or plan (.json) (Ctrl+O)', 'open'),
    tb('Save', 'Save as an interactive HTML report (Ctrl+S)', 'save', 'primary'),
    tb('Save as…', 'Save under a new name (Ctrl+Shift+S)', 'save-as'),
    sep(), btnUndo, btnRedo, sep(),
    tb('+ Goal', 'Add a goal (Ctrl+G)', 'add-goal'),
    tb('+ Epic', 'Add an epic to the selected goal (Ctrl+E)', 'add-epic'),
    sep(),
    tb('Sprint setup', 'Sprint settings: start, length, count', 'sprints'),
    tb('Special Dates', 'Releases, holidays, freezes: lines or periods drawn across the whole chart', 'special-dates'),
    tb('Order by dates', 'Reorder goals, epics and tasks by start date, then end date, then the current order', 'sort-by-dates'),
    tb('Move to the right', 'Shift the selected item and everything below it (Shift+drag a bar does the same)', 'push-below'),
    sep(),
    btnJira,
    btnPush,
    btnBacklog,
    sep(),
    tb('−', 'Zoom out (Ctrl+-)', 'zoom-out', 'icon'),
    tb('+', 'Zoom in (Ctrl+=)', 'zoom-in', 'icon'),
    btnFit,
    ...fontCtl.buttons,
    ...levelBtns,
    h('span', { class: 'grow' }),
    panelCtl.btn,
    tb('Open in browser', 'Save and open the report in your browser (Ctrl+B)', 'preview'));

  const commands = {
    new: () => newPlan(),
    open: () => doOpen(),
    save: () => doSave(false),
    'save-as': () => doSave(true),
    'save-and-close': async () => { if (await doSave(false)) api.closeWindow(); },
    preview: () => preview(),
    undo: () => (isTextField() ? document.execCommand('undo') : undo()),
    redo: () => (isTextField() ? document.execCommand('redo') : redo()),
    'add-goal': () => addGoal(),
    'add-epic': () => addEpic(),
    sprints: () => openSprintDialog(),
    'special-dates': () => openMarkersDialog(),
    align: () => alignAll(),
    'push-below': () => pushDialog(S.selectedId),
    'sort-by-dates': () => sortByDates(),
    'jira-sync': () => syncJira(false),
    'jira-push': () => pushJira(),
    'order-backlog': () => orderBacklog(),
    'jira-settings': () => syncJira(true),
    'zoom-in': () => zoom(1),
    'zoom-out': () => zoom(-1),
    'add-line': () => addMarker(false),
    'add-period': () => addMarker(true),
    fit: () => { S.fit = true; renderGantt(); },
    'level-goals': () => showLevel('goals'),
    'level-epics': () => showLevel('epics'),
    'level-tasks': () => showLevel('tasks'),
    'toggle-panel': () => panelCtl.toggle(),
    'font-larger': () => fontCtl.step(1),
    'font-smaller': () => fontCtl.step(-1),
  };
  function run(name) { if (commands[name]) commands[name](); }

  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && e.shiftKey && key === 'z') { e.preventDefault(); run('redo'); return; }
    if (mod && e.altKey && !api && (key === '=' || key === '-')) { e.preventDefault(); run(key === '=' ? 'font-larger' : 'font-smaller'); return; }
    if (mod && !api) {
      const map = { s: e.shiftKey ? 'save-as' : 'save', o: 'open', n: 'new', z: 'undo', y: 'redo', g: 'add-goal', e: 'add-epic', b: 'preview', j: 'jira-sync', '=': 'zoom-in', '-': 'zoom-out', 0: 'fit', '\\': 'toggle-panel' };
      if (map[key]) { e.preventDefault(); run(map[key]); return; }
    }
    if (isTextField() || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') pick(null);
    else if (e.key === 'Delete' && S.selectedId) { e.preventDefault(); deleteItem(S.selectedId); }
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveSelected(e.key === 'ArrowUp' ? -1 : 1); }
  });

  function isTextField() {
    const a = document.activeElement;
    if (!a) return false;
    if (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable) return true;
    return a.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'color', 'submit'].includes(a.type);
  }

  let toastTimer = null;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 2400);
  }
  function hideToast() { clearTimeout(toastTimer); toastEl.classList.remove('show'); }

  function ask(title, body, read, okLabel = 'OK') {
    return new Promise(resolve => {
      const dlg = h('dialog', { class: 'e-dialog' },
        h('form', { method: 'dialog' },
          h('h2', { text: title }),
          body,
          h('div', { class: 'e-dialog-actions' },
            h('button', { class: 'btn', type: 'button', onclick: () => dlg.close('cancel') }, 'Cancel'),
            h('button', { class: 'btn primary', value: 'ok' }, okLabel))));
      dlg.addEventListener('close', () => {
        const value = dlg.returnValue === 'ok' ? read() : null;
        dlg.remove();
        resolve(value);
      });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  function jiraSettingsDialog(cfg) {
    const baseUrl = h('input', { type: 'url', value: cfg.baseUrl || '', required: true, placeholder: 'https://jira.example.com/jira' });
    const projectKey = h('input', { value: cfg.projectKey || '', required: true, placeholder: 'PROJ' });
    const boardId = h('input', { type: 'number', min: '1', step: '1', value: cfg.boardId || '', placeholder: '1234' });
    const taskType = h('input', { value: cfg.taskType || 'Task', required: true, placeholder: 'Task' });
    const note = h('span', { class: 'f-hint', text: 'Paste a board or issue link from the browser to fill the fields below.' });
    const fill = text => {
      const c = M.parseJiraLink(text);
      if (!c) return false;
      baseUrl.value = c.baseUrl;
      if (c.projectKey) projectKey.value = c.projectKey;
      if (c.boardId) boardId.value = c.boardId;
      note.textContent = `Filled: ${[c.baseUrl, c.projectKey && `project ${c.projectKey}`, c.boardId && `board ${c.boardId}`].filter(Boolean).join(', ')}.`;
      return true;
    };
    const link = h('input', { type: 'url', placeholder: 'https://jira.example.com/jira/secure/RapidBoard.jspa?rapidView=1234&projectKey=PROJ', oninput: e => fill(e.target.value) });
    // A full link pasted into the URL field fills the other fields too.
    baseUrl.addEventListener('change', () => { const c = M.parseJiraLink(baseUrl.value); if (c && (c.projectKey || c.boardId)) fill(baseUrl.value); });
    setTimeout(() => link.focus(), 0);
    return ask('Jira project', [
      h('div', { class: 'f' }, h('span', { class: 'f-label', text: 'Jira link' }), link, note),
      field('Jira URL', baseUrl),
      field('Project key', projectKey, 'Open goals and epics come from this project’s Product GO (Story Mapping) board.'),
      field('Board id', boardId, 'The agile board whose backlog “Sync Order in Backlog” sorts (rapidView in the board URL).'),
      field('Task type', taskType, 'Jira issue type for new tasks that “Sync in ProductGo” creates, exactly as named in the project (for example Task or Story).'),
    ], () => Object.assign({ baseUrl: baseUrl.value.trim().replace(/\/+$/, ''), projectKey: projectKey.value.trim().toUpperCase(), taskType: taskType.value.trim() || 'Task' }, boardId.value ? { boardId: Number(boardId.value) } : {}));
  }

  function tokenDialog(error) {
    const token = h('input', { type: 'password', required: true, autocomplete: 'off' });
    const remember = h('input', { type: 'checkbox' });
    return ask('Jira personal access token', [
      h('p', { class: error ? 'e-warn' : 'e-p', text: error || 'The JIRA_PAT environment variable is not set. Enter a personal access token to connect.' }),
      field('Token', token),
      h('label', { class: 'e-check' }, remember, ' Remember on this computer (encrypted for your Windows account)'),
    ], () => ({ token: token.value.trim(), remember: remember.checked }));
  }

  let syncing = false;
  async function jiraConfig(settingsOnly) {
    const saved = S.plan.jira && S.plan.jira.baseUrl && S.plan.jira.projectKey ? { baseUrl: S.plan.jira.baseUrl, projectKey: S.plan.jira.projectKey } : null;
    if (saved && S.plan.jira.boardId) saved.boardId = S.plan.jira.boardId;
    if (saved && S.plan.jira.taskType) saved.taskType = S.plan.jira.taskType;
    if (saved && !settingsOnly) return saved;
    return jiraSettingsDialog(saved || await api.jiraDefaults());
  }
  async function callJira(fn, args, auth, failure) {
    for (;;) {
      const r = await fn(Object.assign({}, args, auth));
      if (r.needToken) {
        hideToast();
        const t = await tokenDialog(r.error);
        if (!t) return null;
        Object.assign(auth, t);
        continue;
      }
      if (r.error) { hideToast(); window.alert(`${failure}: ${r.error}`); return null; }
      return r;
    }
  }
  function busy(on) {
    syncing = on;
    btnJira.disabled = on;
    btnPush.disabled = on;
    btnBacklog.disabled = on;
  }

  async function syncJira(settingsOnly) {
    if (!api) { toast('Jira sync needs the desktop app'); return; }
    if (syncing) return;
    const cfg = await jiraConfig(settingsOnly);
    if (!cfg) return;
    if (settingsOnly) { commit(p => { p.jira = Object.assign({}, p.jira, cfg); }); return; }
    busy(true);
    try {
      {
        toast('Connecting to Jira…', 120000);
        const r = await callJira(api.jiraSync, cfg, { token: null, remember: false }, 'Jira sync failed');
        if (!r) return;
        let stats = null;
        commit(p => {
          const merged = M.mergeJira(p, r.data);
          stats = merged.stats;
          for (const k of Object.keys(p)) delete p[k];
          Object.assign(p, merged.plan);
          // Keep what the settings dialog asked for (board id, task type) on the first connect too.
          p.jira = Object.assign({}, cfg, p.jira);
        });
        S.expanded = new Set(S.plan.goals.map(g => g.id));
        renderGantt();
        toast(`Synced ${stats.goals} goals and ${stats.epics} epics from ${cfg.projectKey}: ${stats.added} new, ${stats.removed} removed. New items got their Product GO dates; existing periods are kept.`, 8000);
      }
    } finally {
      busy(false);
    }
  }

  async function pushJira() {
    if (!api) { toast('Jira push needs the desktop app'); return; }
    if (syncing) return;
    const cfg = await jiraConfig(false);
    if (!cfg) return;
    const auth = { token: null, remember: false };
    busy(true);
    try {
      toast('Reading Product GO…', 120000);
      const r = await callJira(api.jiraSync, cfg, auth, 'Reading Jira failed');
      if (!r) return;
      hideToast();
      const { ops, skipped } = M.planPush(S.plan, r.data);
      if (!ops.length) {
        window.alert(`Product GO already follows the roadmap. Nothing to push.${skipped.length ? `\n\n${skipped.length} item(s) are skipped because Jira does not have them open.` : ''}`);
        return;
      }
      if (!await pushPreview(cfg, ops, skipped)) return;
      toast('Updating Jira…', 600000);
      const w = await callJira(api.jiraPush, Object.assign({}, cfg, { ops }), auth, 'Jira push failed');
      if (!w) return;
      const { done, errors, created } = w.result;
      if (Object.keys(created).length) commit(p => { M.applyPushResult(p, created); });
      hideToast();
      if (errors.length) window.alert(`Pushed ${done} of ${ops.length} change(s). These failed:\n\n${errors.map(e => `• ${M.pushLabel(e.op, S.plan)}: ${e.message}`).join('\n')}`);
      else toast(`Pushed ${done} change(s) to ${cfg.projectKey}. Save to keep the new Jira links.`, 8000);
    } finally {
      busy(false);
    }
  }

  async function orderBacklog() {
    if (!api) { toast('Ordering the Jira backlog needs the desktop app'); return; }
    if (syncing) return;
    let cfg = await jiraConfig(false);
    if (!cfg) return;
    if (!cfg.boardId) {
      cfg = await jiraSettingsDialog(cfg);
      if (!cfg) return;
      const saved = cfg;
      commit(p => { p.jira = Object.assign({}, p.jira, saved); });
      if (!cfg.boardId) { toast('Set the Jira board id to order the backlog'); return; }
    }
    const boardId = cfg.boardId;
    const auth = { token: null, remember: false };
    busy(true);
    try {
      const order = M.backlogOrder(S.plan);
      toast('Reading the Jira backlog…', 120000);
      const r = await callJira(api.jiraBacklog, Object.assign({}, cfg, { boardId, epicKeys: order.epics }), auth, 'Reading the Jira backlog failed');
      if (!r) return;
      hideToast();
      const epicMoves = M.rankMoves(r.data.epics, order.epics);
      const taskMoves = M.rankMoves(r.data.tasks, order.tasks);
      if (!epicMoves.length && !taskMoves.length) { window.alert('The backlog and the epic list already follow the roadmap dates.'); return; }
      if (!await backlogPreview(cfg, boardId, epicMoves, taskMoves)) return;
      toast('Ordering the Jira backlog…', 600000);
      const moves = epicMoves.concat(taskMoves);
      const w = await callJira(api.jiraRank, Object.assign({}, cfg, { moves }), auth, 'Ordering the Jira backlog failed');
      if (!w) return;
      hideToast();
      const { done, errors } = w.result;
      if (errors.length) window.alert(`Done ${done} of ${moves.length} move(s). These failed:\n\n${errors.map(e => `• ${e.move.issues.join(', ')}: ${e.message}`).join('\n')}`);
      else toast(`Ordered the backlog of board ${boardId}: ${moves.length} move(s).`, 8000);
    } finally {
      busy(false);
    }
  }

  function backlogPreview(cfg, boardId, epicMoves, taskMoves) {
    const titles = new Map();
    for (const g of S.plan.goals) for (const e of g.epics) {
      if (e.jira && e.jira.key) titles.set(e.jira.key, e.title);
      for (const t of e.tasks) if (t.jira && t.jira.key) titles.set(t.jira.key, t.title);
    }
    const name = k => (titles.has(k) ? `${k} “${titles.get(k)}”` : k);
    const line = m => `Put ${m.issues.map(name).join(', ')} ${m.after ? 'after' : 'before'} ${name(m.after || m.before)}`;
    const moved = list => list.reduce((n, m) => n + m.issues.length, 0);
    return ask(`Order the ${cfg.projectKey} backlog (board ${boardId})`, [
      h('p', { class: 'e-p', text: `${moved(epicMoves)} epic(s) and ${moved(taskMoves)} task(s) change place, ordered by roadmap start date, then end date, then roadmap order. Issues in open or future sprints, closed issues and issues that are not on the roadmap are not moved; items already in order stay where they are. Only the Jira rank changes.` }),
      epicMoves.length ? h('h3', { text: 'Epics' }) : null,
      epicMoves.length ? h('ul', { class: 'e-push-list' }, epicMoves.map(m => h('li', { text: line(m) }))) : null,
      taskMoves.length ? h('h3', { text: 'Backlog' }) : null,
      taskMoves.length ? h('ul', { class: 'e-push-list' }, taskMoves.map(m => h('li', { text: line(m) }))) : null,
    ], () => true, `Apply ${epicMoves.length + taskMoves.length} move(s)`);
  }

  function pushPreview(cfg, ops, skipped) {
    const count = type => ops.filter(o => o.type === type).length;
    const parts = [
      [count('createGoal') + count('createEpic') + count('createTask'), 'to create'],
      [count('goalRank') + count('epicRank') + count('taskRank'), 'to reorder'],
      [count('epicGoal') + count('taskEpic'), 'to move to another goal or epic'],
      [count('goalDates') + count('epicDates') + count('taskDates'), 'to get the roadmap dates'],
    ].filter(([n]) => n).map(([n, what]) => `${n} ${what}`);
    return ask(`Push the roadmap to ${cfg.projectKey}`, [
      h('p', { class: 'e-p', text: `${parts.join(', ')}. Order, goal and epic links and start and end dates change. Titles and descriptions of existing items stay as they are; Jira items that are not on this roadmap are not touched.` }),
      h('ul', { class: 'e-push-list' }, ops.map(o => h('li', { class: `op-${o.type}`, text: M.pushLabel(o, S.plan) }))),
      skipped.length ? h('details', { class: 'e-push-skipped' },
        h('summary', { text: `${skipped.length} roadmap item(s) are skipped because Jira does not have them open` }),
        h('ul', {}, skipped.map(s => h('li', { text: `${s.kind} “${s.title}” ${s.reason}` })))) : null,
    ], () => true, `Push ${ops.length} change(s)`);
  }

  function jiraLink(item) {
    const j = item.jira;
    if (!j || !j.url || !/^https?:\/\//i.test(j.url)) return null;
    return h('a', { class: 'e-jira', href: j.url, target: '_blank', rel: 'noopener noreferrer' }, `${j.key} in Jira ↗`);
  }
  function jiraNote(item) {
    if (!item.jira) return null;
    const text = item.epics || item.tasks
      ? 'Title and status come from Jira and update on the next sync. Description is yours; the period syncs with Product GO both ways.'
      : 'Title, status and assignee come from Jira and update on the next sync. Estimate and notes are yours; the period syncs with Product GO both ways.';
    return h('p', { class: 'f-hint', text });
  }

  function scheduleUnscheduled(epicIds) {
    let n = 0;
    commit(p => { n = M.scheduleTasks(p, epicIds); });
    toast(n ? `Scheduled ${n} task(s) over their epics’ periods. Ctrl+Z to undo` : 'Every task already has dates');
  }

  function sortByDates() {
    let changed = false;
    commit(p => { changed = M.sortByDates(p); });
    toast(changed ? 'Priorities follow the dates now. Ctrl+Z to undo' : 'Priorities already follow the dates');
  }

  async function pushDialog(id) {
    const f = id && M.findItem(S.plan, id);
    if (!f) { toast('Select a goal, epic or task first'); return; }
    const byDays = f.kind === 'task';
    const amount = h('input', { type: 'number', value: '1', step: '1', required: true });
    const n = await ask(`Push “${f.item.title}” and everything below`, [
      field(byDays ? 'Days' : 'Sprints', amount, 'A negative number moves left.'),
      h('p', { class: 'f-hint', text: byDays
        ? 'This task and every task below it on the chart move by this many days. Epics below that have no scheduled tasks move by whole sprints.'
        : `This ${f.kind} and everything below it on the chart move by the same number of sprints.` }),
    ], () => Number(amount.value));
    if (!n || !Number.isInteger(n)) return;
    pushFrom(id, byDays ? n : n * M.timeline(S.plan).sprintDays);
  }

  function pushFrom(id, delta) {
    S.selectedId = id;
    let n = 0;
    commit(p => { n = M.shiftFrom(p, id, delta); });
    const amount = M.findItem(S.plan, id).kind === 'task' ? V.days(Math.abs(delta)) : M.durationLabel(Math.abs(delta));
    toast(n ? `Moved ${n} item(s) ${delta > 0 ? 'right' : 'left'} by ${amount}. Ctrl+Z to undo` : 'Nothing to move');
  }

  function markerById(plan, id) { return (plan.markers || []).find(m => m.id === id) || null; }

  function markerDates(m) {
    const s = M.parseDate(m.start);
    return m.end ? `${M.shortDate(s)} – ${M.shortDate(M.parseDate(m.end))}` : M.shortDate(s);
  }

  function addMarker(period) {
    const tl = M.timeline(S.plan);
    const now = M.today();
    const start = now >= tl.start && now < tl.end ? now : tl.start;
    let id;
    do id = `m-${Math.random().toString(36).slice(2, 8)}`; while (markerById(S.plan, id) || M.findItem(S.plan, id));
    S.selectedId = id;
    commit(p => {
      const m = { id, title: period ? 'New period' : 'New date', color: M.MARKER_COLORS[p.markers.length % M.MARKER_COLORS.length], start: M.formatDate(start), visible: true };
      if (period) m.end = M.formatDate(start + 6);
      p.markers.push(m);
    });
    focusTitle();
  }

  function setMarker(id, patch, opts) {
    commit(p => {
      const m = markerById(p, id);
      Object.assign(m, patch);
      if (!m.end) delete m.end;
      if (m.end && m.end < m.start) [m.start, m.end] = [m.end, m.start];
    }, opts);
  }

  function markerPanel(m) {
    const start = h('input', { type: 'date', value: m.start, required: true });
    const end = h('input', { type: 'date', value: m.end || '' });
    const length = m.end ? M.parseDate(m.end) - M.parseDate(m.start) : 0;
    start.addEventListener('change', () => {
      if (!M.isDate(start.value)) return;
      const patch = { start: start.value };
      if (m.end && start.value > m.end) patch.end = M.addDays(start.value, length);
      setMarker(m.id, patch);
    });
    end.addEventListener('change', () => {
      if (end.value && !M.isDate(end.value)) return;
      setMarker(m.id, end.value && end.value < m.start ? { end: end.value, start: end.value } : { end: end.value });
    });
    const visible = h('input', { type: 'checkbox', checked: m.visible });
    visible.addEventListener('change', () => setMarker(m.id, { visible: visible.checked }));
    return [
      h('div', { class: 'e-panel-head' },
        h('span', { class: 'e-kind', text: m.end ? 'Special period' : 'Special date' }),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn small danger', title: 'Delete (Del)', onclick: () => deleteItem(m.id) }, 'Delete'),
        h('button', { class: 'btn small icon', title: 'Close (Esc)', onclick: () => pick(null) }, '✕')),
      field('Title', input(m.title, v => setMarker(m.id, { title: v || 'Untitled' }, { panel: false }), { class: 'e-title-input' })),
      h('div', { class: 'f-row' }, field('Start', start), field('End', end, 'Leave empty for a single line')),
      field('Color', h('div', { class: 'swatches' },
        M.MARKER_COLORS.concat(M.PALETTE).filter((c, i, a) => a.indexOf(c) === i).map(c => h('button', {
          class: `swatch${c === m.color ? ' on' : ''}`, title: c, style: { background: c },
          onclick: ev => { ev.preventDefault(); setMarker(m.id, { color: c }); },
        })),
        h('input', { type: 'color', value: m.color, title: 'Custom color', onchange: ev => setMarker(m.id, { color: ev.target.value }) }))),
      h('label', { class: 'e-check' }, visible, ' Show on the chart'),
      h('p', { class: 'f-hint', text: 'Shown across the whole chart, behind the bars. Click its flag in the chart header to open it again.' }),
    ];
  }

  function taskDatesBlock(t, tl) {
    const start = h('input', { type: 'date', value: t.start || '' });
    const end = h('input', { type: 'date', value: t.end || '' });
    const apply = which => {
      let s = start.value;
      let e = end.value;
      if (which === 'start' && M.isDate(s) && (!M.isDate(e) || e < s)) e = s;
      if (which === 'end' && M.isDate(e) && (!M.isDate(s) || s > e)) s = e;
      if (!M.isDate(s) || !M.isDate(e)) return;
      commit(p => Object.assign(M.findItem(p, t.id).item, { start: s, end: e }));
    };
    start.addEventListener('change', () => apply('start'));
    end.addEventListener('change', () => apply('end'));
    const n = M.isScheduled(t) ? M.parseDate(t.end) - M.parseDate(t.start) + 1 : 0;
    return [
      h('div', { class: 'f-row' }, field('Start', start), field('End', end)),
      h('div', { class: 'f-hint', text: n ? `${V.days(n)} · ${M.spanLabel(tl, t)}` : 'Not scheduled. Pick a date here, or click the task’s row on the chart.' }),
    ];
  }

  function taskPanel(t, e, g) {
    const tl = M.timeline(S.plan);
    return [
      h('button', { class: 'e-crumb', onclick: () => pick(e.id) }, h('span', { class: 'g-dot', vars: { '--c': g.color } }), `← ${e.title}`),
      panelHead('Task', t),
      jiraLink(t),
      jiraNote(t),
      field('Title', input(t.title, v => setField(t.id, 'title', v || 'Untitled', { panel: false }), { class: 'e-title-input' })),
      field('Status', statusSelect(t, M.TASK_STATUSES)),
      ...taskDatesBlock(t, tl),
      M.isScheduled(t) && h('div', { class: 'e-p' }, h('button', {
        class: 'btn small', title: 'Remove the period from this task',
        onclick: () => commit(p => { const x = M.findItem(p, t.id).item; delete x.start; delete x.end; }),
      }, 'Clear dates')),
      h('div', { class: 'f-row' },
        field('Assignee', input(t.assignee, v => setField(t.id, 'assignee', v.trim(), { panel: false }))),
        field('Estimate', input(t.estimate, v => setField(t.id, 'estimate', v.trim(), { panel: false })))),
      field('Notes', textarea(t.notes, v => setField(t.id, 'notes', v.trim(), { panel: false }), { rows: 4 })),
    ];
  }

  function basename(p) { return String(p).split(/[\\/]/).pop(); }

  function blankPlan() { return M.normalize({ title: 'New plan', sprint: {} }); }

  function load(plan, path) {
    S.plan = M.normalize(plan);
    S.path = path || null;
    S.undo = [];
    S.redo = [];
    S.selectedId = null;
    S.expanded = new Set(S.plan.goals.map(g => g.id));
    S.fit = false;
    S.px = null;
    S.autosavedAt = null;
    ganttEl.replaceChildren();
    setDirty(false);
    renderAll();
  }

  function setDirty(value) {
    S.dirty = value;
    if (api) api.setDirty(value);
  }

  function commit(fn, opts) {
    const before = JSON.stringify(S.plan);
    const draft = JSON.parse(before);
    fn(draft);
    M.fitPlan(draft);
    if (JSON.stringify(draft) === before) return false;
    S.plan = draft;
    S.undo.push(before);
    if (S.undo.length > 200) S.undo.shift();
    S.redo = [];
    setDirty(true);
    if (opts && opts.panel === false) { renderGantt(); renderChrome(); } else renderAll();
    return true;
  }

  function undo() {
    if (!S.undo.length) return;
    S.redo.push(JSON.stringify(S.plan));
    S.plan = JSON.parse(S.undo.pop());
    setDirty(true);
    renderAll();
  }

  function redo() {
    if (!S.redo.length) return;
    S.undo.push(JSON.stringify(S.plan));
    S.plan = JSON.parse(S.redo.pop());
    setDirty(true);
    renderAll();
  }

  function confirmDiscard() { return !S.dirty || window.confirm('Discard unsaved changes?'); }

  function newPlan() { if (confirmDiscard()) load(blankPlan(), null); }

  async function doOpen() {
    if (!api) { toast('Opening files needs the desktop app'); return; }
    if (!confirmDiscard()) return;
    const r = await api.openFile();
    if (!r) return;
    if (r.error) { window.alert(r.error); return; }
    load(r.plan, r.path);
    toast(`Opened ${basename(r.path)}`);
  }

  async function doSave(as, quiet) {
    if (!api) { toast('Saving needs the desktop app'); return false; }
    S.plan.updated = new Date().toISOString();
    const r = await api.saveFile({ plan: S.plan, path: as ? null : S.path });
    if (!r) return false;
    if (r.error) { window.alert(`Save failed: ${r.error}`); return false; }
    S.path = r.path;
    S.autosavedAt = quiet ? new Date() : null;
    setDirty(false);
    renderChrome();
    if (!quiet) toast(`Saved ${basename(r.path)}`);
    return true;
  }

  setInterval(() => {
    if (!api || !S.dirty || !S.path || !/\.html?$/i.test(S.path) || syncing || document.querySelector('dialog[open]')) return;
    doSave(false, true);
  }, 60000);

  async function preview() {
    if (!api) { toast('Preview needs the desktop app'); return; }
    if ((S.dirty || !S.path || !/\.html?$/i.test(S.path)) && !(await doSave(false))) return;
    api.openExternal(S.path);
  }

  function renderAll() { renderGantt(); renderPanel(); renderChrome(); }

  function renderGantt() {
    if (S.px == null) {
      const labelW = V.labelWidth(ganttEl);
      S.px = V.clampZoom(Math.max(200, ganttEl.clientWidth - labelW) / 6);
    }
    btnFit.classList.toggle('on', S.fit);
    V.markLevel(levelBtns, V.levelOf(S.plan, S));
    S.px = V.render(ganttEl, S.plan, {
      editable: true,
      fit: S.fit,
      pxPerWeek: S.px,
      expanded: S.expanded,
      collapsed: S.collapsed,
      selectedId: S.selectedId,
      onSelect: id => pick(id),
      onRename: (id, title) => setField(id, 'title', title),
      onRenamePlan: title => setField(null, 'title', title || 'Untitled plan'),
      onPush: (id, delta) => pushFrom(id, delta),
      onSprintNote: (number, value) => setTimeout(() => setSprintNote(number, value)),
      onToggle: id => toggle(id),
      onMove,
      onPlace: (id, day) => placeTask(id, day),
      onReorder: (src, target, pos) => commit(p => reorder(p, src, target, pos)),
    });
  }

  function renderChrome() {
    btnUndo.disabled = !S.undo.length;
    btnRedo.disabled = !S.redo.length;
    document.title = `${S.dirty ? '● ' : ''}${S.path ? basename(S.path) : 'Untitled'} — Gantt Planner`;
    const p = S.plan;
    const epics = p.goals.reduce((n, g) => n + g.epics.length, 0);
    const tasks = p.goals.flatMap(g => g.epics.flatMap(e => e.tasks));
    const issues = M.validate(p);
    const warnings = issues.filter(i => i.level !== 'info').length;
    statusBar.replaceChildren(
      h('span', { text: S.path ? `${S.path}${S.autosavedAt ? ` · autosaved ${S.autosavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}` : 'Not saved yet · autosave starts after the first save' }),
      h('span', { class: 'grow' }),
      h('span', { text: `${p.goals.length} goals · ${epics} epics · ${tasks.filter(t => t.status === 'done').length}/${tasks.length} tasks done` }),
      issues.length
        ? h('button', { class: `link${warnings ? ' lvl-warning' : ''}`, onclick: () => pick(null), text: warnings ? `⚠ ${warnings} warning(s)` : `${issues.length} note(s)` })
        : h('span', { text: '✓ No issues' }));
  }

  function renderPanel() {
    const f = S.selectedId ? M.findItem(S.plan, S.selectedId) : null;
    const marker = !f && S.selectedId ? markerById(S.plan, S.selectedId) : null;
    if (!f && !marker) S.selectedId = null;
    const key = S.selectedId || '';
    const top = panel.dataset.key === key ? panel.scrollTop : 0;
    const content = marker ? markerPanel(marker) : !f ? overviewPanel() : f.kind === 'goal' ? goalPanel(f.item) : f.kind === 'epic' ? epicPanel(f.item, f.goal) : taskPanel(f.item, f.epic, f.goal);
    panel.replaceChildren(...content.flat(Infinity).filter(Boolean));
    panel.dataset.key = key;
    panel.scrollTop = top;
  }

  function pick(id) {
    const f = id && M.findItem(S.plan, id);
    S.selectedId = id || null;
    if (f && f.kind !== 'goal') S.expanded.add(f.goal.id);
    if (f && f.kind === 'task') S.collapsed.delete(f.epic.id);
    renderGantt();
    renderPanel();
  }

  function toggle(id) {
    const f = M.findItem(S.plan, id);
    const set = f && f.kind === 'epic' ? S.collapsed : S.expanded;
    if (set.has(id)) set.delete(id); else set.add(id);
    renderGantt();
  }

  function setSprintNote(number, value) {
    const a = document.activeElement;
    const refocus = a && a.classList && a.classList.contains('g-note-input') ? a.dataset.sprint : null;
    commit(p => {
      p.sprintNotes = Object.assign({}, p.sprintNotes);
      if (value) p.sprintNotes[number] = value; else delete p.sprintNotes[number];
    }, { panel: false });
    const next = refocus && [...ganttEl.querySelectorAll('.g-note-input')].find(n => n.dataset.sprint === refocus);
    if (next) next.focus();
  }

  function showLevel(level) {
    V.setLevel(S.plan, S, level);
    renderGantt();
  }

  function zoom(d) {
    S.px = V.stepZoom(S.px, d);
    S.fit = false;
    renderGantt();
  }

  function onMove(id, start, end, o) {
    S.selectedId = id;
    commit(p => {
      const tl = M.timeline(p);
      const f = M.findItem(p, id);
      const delta = M.parseDate(start) - M.parseDate(f.item.start);
      f.item.start = start;
      f.item.end = end;
      const shift = x => { if (M.isScheduled(x)) { x.start = M.addDays(x.start, delta); x.end = M.addDays(x.end, delta); } };
      if (o.shiftChildren && delta) {
        if (f.kind === 'goal') for (const e of f.item.epics) { shift(e); e.tasks.forEach(shift); }
        if (f.kind === 'epic') f.item.tasks.forEach(shift);
      }
      if (o.resized && f.kind === 'goal') trimmed = M.clipEpicsToGoal(tl, f.item);
      if (o.resized && f.kind === 'epic') trimmed = M.clipTasksToEpic(tl, f.item);
    });
    reportTrimmed();
  }

  function placeTask(id, day) {
    S.selectedId = id;
    commit(p => {
      const tl = M.timeline(p);
      const d = M.formatDate(Math.min(Math.max(day, tl.start), tl.end - 1));
      Object.assign(M.findItem(p, id).item, { start: d, end: d });
    });
  }

  let trimmed = 0;
  function reportTrimmed() {
    if (trimmed) toast(`Trimmed ${trimmed} item(s) to fit. Ctrl+Z to undo`);
    trimmed = 0;
  }

  function reorder(p, src, target, pos) {
    if (src.kind === 'task') {
      const s = M.findItem(p, src.id);
      const [task] = s.epic.tasks.splice(s.index, 1);
      if (target.kind === 'epic') {
        M.findItem(p, target.id).item.tasks.push(task);
        S.collapsed.delete(target.id);
      } else {
        const t = M.findItem(p, target.id);
        t.epic.tasks.splice(t.index + (pos === 'after' ? 1 : 0), 0, task);
      }
      return;
    }
    if (src.kind === 'goal') {
      const targetGoal = target.kind === 'goal' ? target.id : M.findItem(p, target.id).goal.id;
      if (targetGoal === src.id) return;
      const [g] = p.goals.splice(p.goals.findIndex(x => x.id === src.id), 1);
      const at = p.goals.findIndex(x => x.id === targetGoal) + (pos === 'after' ? 1 : 0);
      p.goals.splice(at, 0, g);
      return;
    }
    const s = M.findItem(p, src.id);
    const [epic] = s.goal.epics.splice(s.index, 1);
    if (target.kind === 'goal') {
      p.goals.find(g => g.id === target.id).epics.push(epic);
      S.expanded.add(target.id);
    } else {
      const t = M.findItem(p, target.id);
      t.goal.epics.splice(t.index + (pos === 'after' ? 1 : 0), 0, epic);
    }
  }

  function moveSelected(dir) {
    const f = S.selectedId && M.findItem(S.plan, S.selectedId);
    if (!f) return;
    const siblings = (plan, x) => (x.kind === 'goal' ? plan.goals : x.kind === 'epic' ? x.goal.epics : x.epic.tasks);
    const list = siblings(S.plan, f);
    const j = f.index + dir;
    if (j < 0 || j >= list.length) return;
    commit(p => {
      const x = M.findItem(p, S.selectedId);
      const a = siblings(p, x);
      [a[x.index], a[j]] = [a[j], a[x.index]];
    });
  }

  function addGoal() {
    const tl = M.timeline(S.plan);
    let i = M.sprintIndexOf(tl, M.today());
    if (i < 0 || i >= tl.count) i = 0;
    const sp = tl.sprints[i];
    const id = M.newId(S.plan, 'g');
    S.selectedId = id;
    S.expanded.add(id);
    commit(p => p.goals.push({
      id, title: 'New goal', status: 'planned', start: M.formatDate(sp.start), end: M.formatDate(sp.end - 1),
      color: M.PALETTE[p.goals.length % M.PALETTE.length], description: '', epics: [],
    }));
    focusTitle();
  }

  function addEpic(goalId) {
    const f = M.findItem(S.plan, goalId || S.selectedId || '');
    if (!f) { toast('Select a goal first'); return; }
    const goal = f.goal;
    const tl = M.timeline(S.plan);
    const id = M.newId(S.plan, 'e');
    const start = M.parseDate(goal.start);
    S.selectedId = id;
    S.expanded.add(goal.id);
    commit(p => p.goals.find(g => g.id === goal.id).epics.push({
      id, title: 'New epic', status: 'planned', start: goal.start, end: M.formatDate(start + tl.sprintDays - 1), description: '', tasks: [],
    }));
    focusTitle();
  }

  function focusTitle() {
    const input = panel.querySelector('.e-title-input');
    if (input) { input.focus(); input.select(); }
  }

  function deleteItem(id) {
    if (markerById(S.plan, id)) {
      S.selectedId = null;
      commit(p => { p.markers = p.markers.filter(m => m.id !== id); });
      toast('Deleted. Ctrl+Z to undo');
      return;
    }
    const f = M.findItem(S.plan, id);
    if (!f) return;
    if (f.kind === 'goal' && f.item.epics.length && !window.confirm(`Delete goal "${f.item.title}" and its ${f.item.epics.length} epic(s)?`)) return;
    if (f.kind === 'epic' && f.item.tasks.length && !window.confirm(`Delete epic "${f.item.title}" and its ${f.item.tasks.length} task(s)?`)) return;
    S.selectedId = f.kind === 'epic' ? f.goal.id : f.kind === 'task' ? f.epic.id : null;
    commit(p => {
      const x = M.findItem(p, id);
      if (x.kind === 'goal') p.goals.splice(x.index, 1);
      else if (x.kind === 'epic') x.goal.epics.splice(x.index, 1);
      else x.epic.tasks.splice(x.index, 1);
    });
    toast('Deleted. Ctrl+Z to undo');
  }

  function alignAll() {
    let n = 0;
    commit(p => {
      const tl = M.timeline(p);
      for (const g of p.goals) for (const item of [g, ...g.epics]) {
        if (M.isShort(tl, item) || !M.isAligned(tl, item)) { Object.assign(item, M.aligned(tl, item)); n++; }
      }
    });
    toast(n ? `Aligned ${n} item(s) to the sprint grid` : 'Everything is already aligned');
  }

  function setField(id, key, value, opts) {
    commit(p => {
      const f = id === null ? { item: p } : M.findItem(p, id);
      if (value === '' && OPTIONAL.has(key)) delete f.item[key]; else f.item[key] = value;
    }, opts);
  }

  function setSprint(id, which, i) {
    commit(p => {
      const tl = M.timeline(p);
      const f = M.findItem(p, id);
      const it = f.item;
      const sp = M.sprintAt(tl, i);
      let s = M.parseDate(it.start);
      let e = M.parseDate(it.end) + 1;
      if (!M.isScheduled(it)) { s = which === 'from' ? sp.start : sp.end - tl.sprintDays; e = s + tl.sprintDays; }
      else if (which === 'from') { s = sp.start; if (e - s < tl.sprintDays) e = s + tl.sprintDays; }
      else { e = sp.end; if (e - s < tl.sprintDays) s = e - tl.sprintDays; }
      it.start = M.formatDate(s);
      it.end = M.formatDate(e - 1);
      if (f.kind === 'goal') trimmed = M.clipEpicsToGoal(tl, it);
      if (f.kind === 'epic') trimmed = M.clipTasksToEpic(tl, it);
    });
    reportTrimmed();
  }

  function field(label, control, hint) {
    return h('div', { class: 'f' }, h('span', { class: 'f-label', text: label }), control, hint && h('span', { class: 'f-hint', text: hint }));
  }
  function input(value, onChange, attrs) {
    return h('input', Object.assign({ value: value || '', onchange: e => onChange(e.target.value) }, attrs));
  }
  function textarea(value, onChange, attrs) {
    const t = h('textarea', Object.assign({ rows: 5, onchange: e => onChange(e.target.value) }, attrs));
    t.value = value || '';
    return t;
  }
  function statusSelect(item, statuses) {
    return h('select', { onchange: e => setField(item.id, 'status', e.target.value) },
      statuses.map(s => h('option', { value: s, selected: s === item.status, text: STATUS_LABEL[s] })));
  }
  function sprintSelect(item, which, tl) {
    const scheduled = M.isScheduled(item);
    const s = scheduled ? M.span(item) : null;
    const cur = scheduled ? M.sprintIndexOf(tl, which === 'from' ? s.start : s.end - 1) : null;
    const first = scheduled ? M.sprintIndexOf(tl, s.start) : 0;
    const last = scheduled ? M.sprintIndexOf(tl, s.end - 1) : tl.count - 1;
    const bound = followsChildren(item);
    const lo = bound ? first : Math.min(0, first);
    const hi = bound ? last : Math.max(tl.count - 1, last);
    const options = [];
    for (let i = lo; i <= hi; i++) {
      const sp = M.sprintAt(tl, i);
      options.push(h('option', { value: String(i), selected: i === cur, text: `${sp.name} · ${M.shortDate(which === 'from' ? sp.start : sp.end - 1)}` }));
    }
    if (!scheduled) options.unshift(h('option', { value: '', selected: true, disabled: true, text: 'Not scheduled' }));
    return h('select', { onchange: e => { if (e.target.value !== '') setSprint(item.id, which, Number(e.target.value)); } }, options);
  }
  function followsChildren(item) {
    return (item.epics && item.epics.length > 0) || (item.tasks && item.tasks.some(M.isScheduled));
  }
  function progressRow(item, color) {
    const p = M.progress(item);
    return h('div', { class: 'prow', vars: { '--c': color } },
      h('div', { class: 'progress' }, h('i', { style: { width: `${Math.round(p.ratio * 100)}%` } })),
      h('span', { text: p.total ? `${p.done}/${p.total} tasks · ${Math.round(p.ratio * 100)}%` : `${Math.round(p.ratio * 100)}%` }));
  }
  function panelHead(kind, item) {
    return h('div', { class: 'e-panel-head' },
      h('span', { class: 'e-kind', text: kind }),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn small', title: 'Shift this and everything below it on the chart (or Shift+drag its bar)', onclick: () => pushDialog(item.id) }, 'Move to the right'),
      h('button', { class: 'btn small danger', title: 'Delete (Del)', onclick: () => deleteItem(item.id) }, 'Delete'),
      h('button', { class: 'btn small icon', title: 'Close (Esc)', onclick: () => pick(null) }, '✕'));
  }
  function datesBlock(item, tl) {
    const pickers = h('div', { class: 'f-row' }, field('From', sprintSelect(item, 'from', tl)), field('To', sprintSelect(item, 'to', tl)));
    if (!M.isScheduled(item)) return [pickers, h('div', { class: 'f-hint', text: 'Not scheduled. Pick a sprint here, or click the task’s row on the chart.' })];
    const s = M.span(item);
    const follows = !followsChildren(item) ? '' : item.epics ? ' · follows its epics; stretch an epic to extend it' : ' · follows its tasks; stretch a task to extend it';
    const out = [
      pickers,
      h('div', { class: 'f-hint', text: `${M.longDate(s.start)} – ${M.longDate(s.end - 1)} · ${M.durationLabel(s.end - s.start)}${follows}` }),
    ];
    const short = M.isShort(tl, item);
    if (short || !M.isAligned(tl, item)) {
      out.push(h('div', { class: 'e-warn' },
        h('span', { text: short ? `Shorter than one sprint (${M.durationLabel(tl.sprintDays)}).` : 'Not aligned to the sprint grid.' }),
        h('button', { class: 'btn small', onclick: () => commit(p => { const it = M.findItem(p, item.id).item; Object.assign(it, M.aligned(M.timeline(p), it)); }) }, 'Align')));
    }
    return out;
  }

  function overviewPanel() {
    const p = S.plan;
    const tl = M.timeline(p);
    const issues = M.validate(p);
    return [
      h('div', { class: 'e-panel-head' }, h('span', { class: 'e-kind', text: 'Plan' })),
      field('Description', textarea(p.description, v => setField(null, 'description', v, { panel: false }), { rows: 3 })),
      h('div', { class: 'e-section' },
        h('div', { class: 'e-section-head' }, h('h3', { text: 'Jira' }),
          h('div', { class: 'e-btns' },
            p.jira && h('button', { class: 'btn small', onclick: () => run('jira-settings') }, 'Settings…'),
            h('button', { class: 'btn small', onclick: () => run('jira-sync') }, 'Sync'))),
        p.jira
          ? h('p', { class: 'e-p', text: `Project ${p.jira.projectKey} at ${p.jira.baseUrl}${p.jira.syncedAt ? ` · synced ${new Date(p.jira.syncedAt).toLocaleString()}` : ''}` })
          : h('p', { class: 'e-p muted', text: 'Not connected. Sync pulls open Product GO goals and epics in board order.' })),
      h('div', { class: 'e-section' },
        h('div', { class: 'e-section-head' }, h('h3', { text: 'Special dates' }),
          h('div', { class: 'e-btns' },
            h('button', { class: 'btn small', title: 'A single date, drawn as a line', onclick: () => addMarker(false) }, '+ Line'),
            h('button', { class: 'btn small', title: 'A start and an end, drawn as two lines with a shaded area', onclick: () => addMarker(true) }, '+ Period'))),
        p.markers.length
          ? h('ul', { class: 'e-list' }, p.markers.map(m => h('li', { onclick: () => pick(m.id) },
            h('input', {
              type: 'checkbox', checked: m.visible, title: 'Show on the chart',
              onclick: ev => ev.stopPropagation(),
              onchange: ev => setMarker(m.id, { visible: ev.target.checked }),
            }),
            h('span', { class: 'g-dot', vars: { '--c': m.color } }),
            h('span', { class: 'grow', text: m.title }),
            h('span', { class: 'muted', text: markerDates(m) }))))
          : h('p', { class: 'e-p muted', text: 'Releases, holidays, freezes: lines or periods drawn across the whole chart.' })),
      h('div', { class: 'e-section' },
        h('div', { class: 'e-section-head' }, h('h3', { text: 'Sprints' }), h('button', { class: 'btn small', onclick: openSprintDialog }, 'Edit…')),
        h('p', { class: 'e-p', text: `${tl.count} × ${p.sprint.lengthWeeks}-week sprints: ${tl.sprints[0].name} … ${tl.sprints[tl.count - 1].name}` }),
        h('p', { class: 'e-p muted', text: `${M.longDate(tl.start)} – ${M.longDate(tl.end - 1)}` })),
      issues.length && h('div', { class: 'e-section' },
        h('div', { class: 'e-section-head' }, h('h3', { text: `Issues (${issues.length})` }), h('button', { class: 'btn small', onclick: () => run('align') }, 'Align all')),
        h('ul', { class: 'e-list e-issues' }, issues.map(i => h('li', { class: `lvl-${i.level}`, onclick: () => pick(i.id) },
          h('span', { text: i.level === 'info' ? 'ℹ' : '⚠' }), h('span', { class: 'grow' }, h('b', { text: i.title }), h('br'), h('span', { text: i.message })))))),
      h('div', { class: 'e-section' },
        h('div', { class: 'e-section-head' }, h('h3', { text: `Goals (${p.goals.length})` }), h('button', { class: 'btn small', onclick: () => addGoal() }, '+ Goal')),
        p.goals.length
          ? h('ul', { class: 'e-list' }, p.goals.map(g => h('li', { onclick: () => pick(g.id) },
            h('span', { class: 'g-dot', vars: { '--c': g.color } }), h('span', { class: 'grow', text: g.title }),
            h('span', { class: 'badge st-' + g.status, text: STATUS_LABEL[g.status] }), h('span', { class: 'muted', text: M.spanLabel(tl, g) }))))
          : h('p', { class: 'e-p muted', text: 'No goals yet.' })),
      h('div', { class: 'e-help' },
        h('h3', { text: 'How to' }),
        h('ul', {},
          h('li', { text: 'Drag a bar to move it, drag its edge to resize. Both snap to sprints, and nothing gets shorter than one sprint.' }),
          h('li', { text: 'A goal with epics spans from its earliest to its latest epic: stretch an epic to make the goal longer. Moving a goal moves its epics; shrinking it trims the epics that stick out.' }),
          h('li', { text: 'Drag a row (or a bar, vertically) up or down to change its priority. A blue line shows where it lands. Drop an epic on a goal, or a task on an epic, to move it to the end there. Esc cancels.' }),
          h('li', { text: 'Shift+drag a bar, or use “Move to the right”, to move it together with everything below it on the chart.' }),
          h('li', { text: 'Tasks show under their epic and move by days; a task can be one day long. A new task gets its epic’s period. An epic covers the sprints its scheduled tasks touch. Click an unscheduled task’s row to put it on that day.' }),
          h('li', { text: 'Zoom with the mouse wheel over the sprint header, or Ctrl + wheel anywhere. Fit goes back to the window width.' }),
          h('li', { text: 'A− / A+ (Ctrl+Alt+= / Ctrl+Alt+-) change the size of the text on the chart and in the row list on the left.' }),
          h('li', { text: 'Alt+↑/↓ moves the selected row, Del deletes it, Esc closes the panel, Ctrl+Z undoes.' }),
          h('li', { text: 'Save writes an interactive HTML report. Open it here again to keep editing.' }))),
    ];
  }

  function goalPanel(g) {
    const tl = M.timeline(S.plan);
    return [
      panelHead('Goal', g),
      jiraNote(g),
      field('Title', input(g.title, v => setField(g.id, 'title', v || 'Untitled', { panel: false }), { class: 'e-title-input' })),
      h('div', { class: 'f-row' },
        field('Status', statusSelect(g, M.ITEM_STATUSES)),
        field('Color', h('div', { class: 'swatches' },
          M.PALETTE.map(c => h('button', { class: `swatch${c === g.color ? ' on' : ''}`, title: c, style: { background: c }, onclick: e => { e.preventDefault(); setField(g.id, 'color', c); } })),
          h('input', { type: 'color', value: g.color, title: 'Custom color', onchange: e => setField(g.id, 'color', e.target.value) })))),
      ...datesBlock(g, tl),
      field('Owner', input(g.owner, v => setField(g.id, 'owner', v.trim(), { panel: false }), { placeholder: 'Optional' })),
      field('Description', textarea(g.description, v => setField(g.id, 'description', v, { panel: false }))),
      progressRow(g, g.color),
      h('div', { class: 'e-section' },
        h('div', { class: 'e-section-head' }, h('h3', { text: `Epics (${g.epics.length})` }), h('button', { class: 'btn small', onclick: () => addEpic(g.id) }, '+ Epic')),
        g.epics.length
          ? h('ul', { class: 'e-list' }, g.epics.map(e => h('li', { onclick: () => pick(e.id) },
            h('span', { class: 'badge st-' + e.status, text: STATUS_LABEL[e.status] }),
            h('span', { class: 'grow', text: e.title }),
            h('span', { class: 'muted', text: M.spanLabel(tl, e) }))))
          : h('p', { class: 'e-p muted', text: 'No epics yet.' })),
    ];
  }

  function epicPanel(e, g) {
    const tl = M.timeline(S.plan);
    return [
      h('button', { class: 'e-crumb', onclick: () => pick(g.id) }, h('span', { class: 'g-dot', vars: { '--c': g.color } }), `← ${g.title}`),
      panelHead('Epic', e),
      jiraLink(e),
      jiraNote(e),
      field('Title', input(e.title, v => setField(e.id, 'title', v || 'Untitled', { panel: false }), { class: 'e-title-input' })),
      field('Status', statusSelect(e, M.ITEM_STATUSES)),
      ...datesBlock(e, tl),
      field('Owner', input(e.owner, v => setField(e.id, 'owner', v.trim(), { panel: false }), { placeholder: 'Optional' })),
      field('Description', textarea(e.description, v => setField(e.id, 'description', v, { panel: false }))),
      progressRow(e, g.color),
      e.tasks.some(t => !M.isScheduled(t)) && h('div', { class: 'e-section e-actions' },
        h('button', { class: 'btn small', onclick: () => scheduleUnscheduled([e.id]) }, `Schedule ${e.tasks.filter(t => !M.isScheduled(t)).length} unscheduled task(s)`)),
      tasksSection(e),
    ];
  }

  let taskDrag = null;
  function tasksSection(e) {
    const add = h('input', { class: 'e-newtask', placeholder: '+ Add a task and press Enter' });
    add.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' || !add.value.trim()) return;
      const title = add.value.trim();
      commit(p => {
        const epic = M.findItem(p, e.id).item;
        const task = { id: M.newId(p, 't'), title, status: 'todo' };
        if (M.isScheduled(epic)) { task.start = epic.start; task.end = epic.end; }
        epic.tasks.push(task);
      });
      const next = panel.querySelector('.e-newtask');
      if (next) next.focus();
    });
    const done = e.tasks.filter(t => t.status === 'done').length;
    return h('div', { class: 'e-section' },
      h('div', { class: 'e-section-head' }, h('h3', { text: `Tasks (${done}/${e.tasks.length})` })),
      h('ul', { class: 'e-tasks' }, e.tasks.map(t => taskRow(t))),
      add);
  }

  function taskRow(t) {
    const next = { todo: 'in-progress', 'in-progress': 'done', done: 'todo' };
    const handle = h('span', { class: 'e-handle', draggable: 'true', title: 'Drag to reorder', text: '⋮⋮' });
    const li = h('li', { class: `e-task st-${t.status}` },
      handle,
      h('button', { class: `e-pill st-${t.status}`, title: 'Click to change status', onclick: () => setField(t.id, 'status', next[t.status]) }, STATUS_LABEL[t.status]),
      h('div', { class: 'e-task-main' },
        input(t.title, v => setField(t.id, 'title', v || 'Untitled', { panel: false }), { class: 'e-task-title' }),
        h('div', { class: 'e-task-meta' },
          h('button', { class: 'link e-when', title: 'Open the task', onclick: () => pick(t.id) }, M.isScheduled(t) ? (t.start === t.end ? M.shortDate(M.parseDate(t.start)) : `${M.shortDate(M.parseDate(t.start))} – ${M.shortDate(M.parseDate(t.end))}`) : 'Not scheduled'),
          input(t.assignee, v => setField(t.id, 'assignee', v.trim(), { panel: false }), { placeholder: 'Assignee' }),
          input(t.estimate, v => setField(t.id, 'estimate', v.trim(), { panel: false }), { placeholder: 'Estimate', class: 'est' }),
          input(t.notes, v => setField(t.id, 'notes', v.trim(), { panel: false }), { placeholder: 'Notes' }))),
      h('button', {
        class: 'btn small icon danger', title: 'Delete task',
        onclick: () => commit(p => { const f = M.findItem(p, t.id); f.epic.tasks.splice(f.index, 1); }),
      }, '✕'));
    handle.addEventListener('dragstart', ev => {
      taskDrag = t.id;
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', t.title);
      ev.dataTransfer.setDragImage(li, 12, 12);
    });
    handle.addEventListener('dragend', () => { taskDrag = null; });
    const where = ev => { const r = li.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2 ? 'before' : 'after'; };
    const clear = () => li.classList.remove('drop-before', 'drop-after');
    li.addEventListener('dragover', ev => {
      if (!taskDrag || taskDrag === t.id) return;
      ev.preventDefault();
      clear();
      li.classList.add(`drop-${where(ev)}`);
    });
    li.addEventListener('dragleave', clear);
    li.addEventListener('drop', ev => {
      if (!taskDrag || taskDrag === t.id) return;
      ev.preventDefault();
      const src = taskDrag;
      const pos = where(ev);
      taskDrag = null;
      clear();
      commit(p => {
        const a = M.findItem(p, src);
        const [moved] = a.epic.tasks.splice(a.index, 1);
        const b = M.findItem(p, t.id);
        b.epic.tasks.splice(b.index + (pos === 'after' ? 1 : 0), 0, moved);
      });
    });
    return li;
  }

  function openMarkersDialog() {
    const dlg = h('dialog', { class: 'e-dialog' });
    const showPanel = () => { if (main.classList.contains('no-panel')) panelCtl.toggle(); };
    const done = fn => () => { dlg.close(); showPanel(); fn(); };
    const fill = () => {
      const markers = S.plan.markers;
      dlg.replaceChildren(h('form', { method: 'dialog' },
        h('h2', { text: 'Special dates' }),
        markers.length
          ? h('ul', { class: 'e-list' }, markers.map(m => h('li', { title: 'Open in the side panel', onclick: done(() => pick(m.id)) },
            h('input', {
              type: 'checkbox', checked: m.visible, title: 'Show on the chart',
              onclick: ev => ev.stopPropagation(),
              onchange: ev => { setMarker(m.id, { visible: ev.target.checked }); fill(); },
            }),
            h('span', { class: 'g-dot', vars: { '--c': m.color } }),
            h('span', { class: 'grow', text: m.title }),
            h('span', { class: 'muted', text: markerDates(m) }))))
          : h('p', { class: 'e-p muted', text: 'No special dates yet. Releases, holidays, freezes: lines or periods drawn across the whole chart.' }),
        h('div', { class: 'e-dialog-actions' },
          h('button', { class: 'btn', type: 'button', title: 'A single date, drawn as a line', onclick: done(() => addMarker(false)) }, '+ Line'),
          h('button', { class: 'btn', type: 'button', title: 'A start and an end, drawn as two lines with a shaded area', onclick: done(() => addMarker(true)) }, '+ Period'),
          h('span', { class: 'grow' }),
          h('button', { class: 'btn primary', value: 'ok' }, 'Close'))));
    };
    dlg.addEventListener('close', () => dlg.remove());
    fill();
    document.body.append(dlg);
    dlg.showModal();
  }

  function openSprintDialog() {
    const sp = S.plan.sprint;
    const start = h('input', { type: 'date', value: sp.start, required: true });
    const len = h('input', { type: 'number', min: 1, max: 52, value: sp.lengthWeeks, required: true });
    const count = h('input', { type: 'number', min: 1, max: 520, value: sp.count, required: true });
    const first = h('input', { type: 'number', value: sp.firstNumber, required: true });
    const prefix = h('input', { value: sp.namePrefix });
    const info = h('p', { class: 'f-hint' });
    const read = () => ({ start: start.value, lengthWeeks: Number(len.value), count: Number(count.value), firstNumber: Number(first.value), namePrefix: prefix.value });
    const update = () => {
      try {
        const tl = M.timeline(M.normalize({ sprint: read() }));
        info.textContent = `${tl.sprints[0].name} … ${tl.sprints[tl.count - 1].name}: ${M.longDate(tl.start)} – ${M.longDate(tl.end - 1)}`;
      } catch (err) { info.textContent = err.message; }
    };
    const dlg = h('dialog', { class: 'e-dialog' },
      h('form', { method: 'dialog' },
        h('h2', { text: 'Sprint settings' }),
        field('Timeline start', start, 'The first day of the first sprint'),
        h('div', { class: 'f-row' }, field('Sprint length, weeks', len), field('Number of sprints', count)),
        h('div', { class: 'f-row' }, field('First sprint number', first), field('Name prefix', prefix)),
        info,
        h('p', { class: 'f-hint', text: 'Goals and epics keep their dates when the grid changes. Use Edit → Align Items to Sprints (or “Align all” in the side panel) to snap them to the new grid.' }),
        h('div', { class: 'e-dialog-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => dlg.close('cancel') }, 'Cancel'),
          h('button', { class: 'btn primary', value: 'ok' }, 'Apply'))));
    dlg.addEventListener('input', update);
    dlg.addEventListener('close', () => {
      if (dlg.returnValue === 'ok') {
        try {
          const next = M.normalize({ sprint: read() }).sprint;
          commit(p => { p.sprint = next; });
        } catch (err) { window.alert(err.message); }
      }
      dlg.remove();
    });
    update();
    document.body.append(dlg);
    dlg.showModal();
  }

  V.watchResize(ganttEl, () => { if (S.fit && S.plan) renderGantt(); });
  V.wheelZoom(ganttEl, factor => { S.px = V.clampZoom(S.px * factor); S.fit = false; renderGantt(); });

  window.ganttEditor = {
    load: (plan, path) => load(plan, path),
    getPlan: () => JSON.parse(JSON.stringify(S.plan)),
  };

  (async function start() {
    let r = api ? await api.initialFile() : null;
    if (r && r.error) { window.alert(r.error); r = null; }
    if (r) load(r.plan, r.path); else load(blankPlan(), null);
    if (api) {
      api.onJiraProgress(msg => { if (syncing) toast(`Jira: ${msg}…`, 120000); });
      api.onMenu(run);
      api.onOpenFile(res => {
        if (res.error) { window.alert(res.error); return; }
        if (confirmDiscard()) load(res.plan, res.path);
      });
    }
  })();
})();
