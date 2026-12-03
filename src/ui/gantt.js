(function (root, factory) {
  root.GanttView = factory(root.GanttModel);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M) {
  'use strict';

  function h(tag, props, ...kids) {
    const n = document.createElement(tag);
    if (props) for (const k of Object.keys(props)) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'style') Object.assign(n.style, v);
      else if (k === 'vars') for (const p of Object.keys(v)) n.style.setProperty(p, v[p]);
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false && c !== '') n.append(c instanceof Node ? c : String(c));
    return n;
  }

  const MIN_PX_PER_WEEK = 7;
  const MAX_PX_PER_WEEK = 420;
  function clampZoom(pxPerWeek) { return Math.min(MAX_PX_PER_WEEK, Math.max(MIN_PX_PER_WEEK, pxPerWeek)); }
  function stepZoom(pxPerWeek, dir) { return clampZoom(dir > 0 ? pxPerWeek * 1.4 : pxPerWeek / 1.4); }

  function wheelZoom(container, zoomBy) {
    container.addEventListener('wheel', ev => {
      const sc = container.querySelector(':scope > .g-scroll');
      if (!sc || !(ev.ctrlKey || (ev.target.closest && ev.target.closest('.g-head')))) return;
      ev.preventDefault();
      const labelW = labelWidth(container);
      const offset = Math.max(0, ev.clientX - sc.getBoundingClientRect().left - labelW);
      const day = (sc.scrollLeft + offset) / Number(sc.dataset.ppd);
      zoomBy(Math.pow(1.0018, -ev.deltaY * (ev.deltaMode === 1 ? 33 : 1)));
      const next = container.querySelector(':scope > .g-scroll');
      if (next) next.scrollLeft = day * Number(next.dataset.ppd) - offset;
    }, { passive: false });
  }

  // Width of the label column: --label-w scaled by the text size (--fs).
  function labelWidth(el) {
    const cs = getComputedStyle(el);
    return (parseFloat(cs.getPropertyValue('--label-w')) || 300) * (parseFloat(cs.getPropertyValue('--fs')) || 1);
  }

  function days(n) { return `${n} day${n === 1 ? '' : 's'}`; }
  function taskDates(s, e) { return e - s === 1 ? M.shortDate(s) : `${M.shortDate(s)} – ${M.shortDate(e - 1)}`; }

  function watchResize(el, fn) {
    let frame = 0;
    new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fn); }).observe(el);
  }

  const LEVELS = [
    ['goals', 'Only goals', 'Show goals only'],
    ['epics', 'Show epics', 'Show goals and epics, hide tasks'],
    ['tasks', 'Show tasks', 'Show everything'],
  ];

  function setLevel(plan, state, level) {
    state.expanded = new Set(level === 'goals' ? [] : plan.goals.map(g => g.id));
    state.collapsed = new Set(level === 'epics' ? plan.goals.flatMap(g => g.epics.map(e => e.id)) : []);
  }

  function levelOf(plan, state) {
    const goals = plan.goals.map(g => g.id);
    const epics = plan.goals.flatMap(g => g.epics.map(e => e.id));
    if (!goals.some(id => state.expanded.has(id))) return 'goals';
    if (!goals.every(id => state.expanded.has(id))) return null;
    if (!epics.some(id => state.collapsed.has(id))) return 'tasks';
    return epics.every(id => state.collapsed.has(id)) ? 'epics' : null;
  }

  function levelButtons(onPick) {
    return LEVELS.map(([level, label, title]) => {
      const b = h('button', { class: 'btn', title, onclick: () => onPick(level) }, label);
      b.dataset.level = level;
      return b;
    });
  }

  function markLevel(buttons, level) {
    for (const b of buttons) b.classList.toggle('on', b.dataset.level === level);
  }

  let suppressClick = false;

  function render(container, plan, opts) {
    const o = Object.assign({
      editable: false, pxPerWeek: 40, expanded: new Set(), selectedId: null,
      onSelect() {}, onRename() {}, onToggle() {}, onMove() {}, onReorder() {}, onPlace() {}, onPush() {}, onSprintNote() {},
    }, opts);
    const tl = M.timeline(plan);
    const weeks = (tl.end - tl.start) / 7;
    const labelW = labelWidth(container);
    const avail = o.fit ? (o.availWidth != null ? o.availWidth : container.clientWidth - labelW - 1) : 0;
    const pxPerWeek = o.fit ? Math.max(o.minPxPerWeek || 14, avail / weeks) : o.pxPerWeek;
    const ppd = pxPerWeek / 7;
    const W = Math.round((tl.end - tl.start) * ppd);
    const x = d => (d - tl.start) * ppd;
    const px = v => `${Math.round(v)}px`;
    const now = M.today();
    const isSel = id => id === o.selectedId;
    const markers = (plan.markers || []).filter(m => m.visible).map(m => {
      const s = M.parseDate(m.start);
      const e = m.end ? M.parseDate(m.end) + 1 : null;
      return { m, s, e, tip: `${m.title}: ${M.longDate(s)}${e ? ` – ${M.longDate(e - 1)}` : ''}` };
    });
    const hasToday = now >= tl.start && now < tl.end;

    const old = container.querySelector(':scope > .g-scroll');
    const keep = o.keepScroll !== undefined ? o.keepScroll : old && { left: old.scrollLeft, top: old.scrollTop, ppd: Number(old.dataset.ppd) || ppd };
    const scroller = h('div', { class: `g-scroll${o.editable ? ' g-editable' : ''}`, dataset: { ppd: String(ppd) } });
    const inner = h('div', { class: 'g-inner' });
    scroller.append(inner);

    const sprintRow = h('div', { class: 'g-sprint-row' }, tl.sprints.map(s => h('div', {
      class: 'g-sprint-cell',
      style: { left: px(x(s.start)), width: px(tl.sprintDays * ppd) },
      title: `${s.name}: ${M.longDate(s.start)} – ${M.longDate(s.end - 1)}`,
    }, h('b', { text: s.name }), h('span', { text: `${M.shortDate(s.start)} – ${M.shortDate(s.end - 1)}` }))));
    const noteRow = h('div', { class: 'g-note-row' }, tl.sprints.map(s => {
      const note = M.sprintNote(plan, s);
      const style = { left: px(x(s.start) + 2), width: px(Math.max(0, tl.sprintDays * ppd - 4)) };
      const cls = `g-note${note.auto ? ' auto' : ''}`;
      const about = note.auto ? (note.text ? `Epics that end in ${s.name}: ${note.text}` : `No epics end in ${s.name}`) : note.text;
      if (!o.editable) return h('div', { class: cls, style, title: about, text: note.text });
      const input = h('input', {
        class: `${cls} g-note-input`, style, value: note.text, placeholder: 'No epics end here', spellcheck: 'false',
        title: `${about}\n${note.auto ? 'Type to replace it. Clear the field to show the epics again.' : 'Clear the field to show the epics that end here.'}`,
        dataset: { sprint: String(s.number) },
      });
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') input.blur();
        if (ev.key === 'Escape') { input.value = note.text; input.blur(); }
      });
      input.addEventListener('change', () => {
        const value = input.value.trim();
        if (note.auto && value === note.text) return;
        o.onSprintNote(s.number, value);
      });
      return input;
    }));
    const weekRow = h('div', { class: 'g-week-row' });
    if (ppd >= 22) {
      for (let d = tl.start; d < tl.end; d++) {
        const date = new Date(d * 86400000);
        const dow = (date.getUTCDay() + 6) % 7;
        weekRow.append(h('div', {
          class: `g-week-cell g-day-cell${dow >= 5 ? ' g-weekend' : ''}`, style: { left: px(x(d)), width: px(ppd) },
          title: M.longDate(d), text: dow === 0 ? M.shortDate(d) : String(date.getUTCDate()),
        }));
      }
    } else {
      for (let d = tl.start; d < tl.end; d += 7) {
        weekRow.append(h('div', { class: 'g-week-cell', style: { left: px(x(d)), width: px(7 * ppd) }, text: pxPerWeek >= 40 ? M.shortDate(d) : '' }));
      }
    }
    inner.append(h('div', { class: 'g-head' },
      corner(),
      h('div', { class: 'g-head-track', style: { width: px(W) } }, sprintRow, noteRow, weekRow,
        markers.length > 0 && h('div', { class: 'g-marker-row' }, markers.map(({ m, s, tip }) => h('div', {
          class: `g-marker-flag${isSel(m.id) ? ' selected' : ''}`, vars: { '--mc': m.color }, style: { left: px(x(s)) }, title: tip,
          onclick: () => o.onSelect(m.id, 'marker'),
        }, m.title))))));

    const body = h('div', { class: 'g-body' });
    const gridStyle = { width: px(W), backgroundSize: `${pxPerWeek}px 100%` };
    if (ppd >= 8) {
      gridStyle.backgroundImage = 'linear-gradient(to right, var(--line-week) 1px, transparent 1px), linear-gradient(to right, var(--line-day) 1px, transparent 1px)';
      gridStyle.backgroundSize = `${pxPerWeek}px 100%, ${ppd}px 100%`;
    }
    const grid = h('div', { class: 'g-grid', style: gridStyle },
      tl.sprints.map((s, i) => h('div', { class: `g-grid-sprint${i % 2 ? ' alt' : ''}`, style: { left: px(x(s.start)), width: px(tl.sprintDays * ppd) } })));
    if (hasToday) grid.append(h('div', { class: 'g-today', title: `Today, ${M.longDate(now)}`, style: { left: px(x(now) + ppd / 2) } }));
    for (const { m, s, e, tip } of markers) {
      grid.append(h('div', {
        class: `g-marker ${e ? 'g-marker-period' : 'g-marker-line'}${isSel(m.id) ? ' selected' : ''}`, title: tip, vars: { '--mc': m.color },
        style: e ? { left: px(x(s)), width: px(Math.max(2, (e - s) * ppd)) } : { left: px(x(s)) },
      }));
    }
    body.append(grid);

    for (const g of plan.goals) {
      const open = o.expanded.has(g.id);
      body.append(row(g, 'goal', { goal: g }, open));
      if (!open) continue;
      for (const e of g.epics) {
        const epicOpen = !(o.collapsed && o.collapsed.has(e.id));
        body.append(row(e, 'epic', { goal: g }, epicOpen));
        if (epicOpen) for (const t of e.tasks) body.append(row(t, 'task', { goal: g, epic: e }, false));
      }
    }
    if (!plan.goals.length) {
      body.append(h('div', { class: 'g-empty', text: o.editable ? 'No goals yet. Add one with “+ Goal”.' : 'This plan has no goals yet.' }));
    }
    inner.append(body);
    container.replaceChildren(scroller);

    if (o.fit && o.availWidth == null) {
      const real = scroller.clientWidth - labelW - 1;
      if (Math.abs(real - avail) > 0.5) return render(container, plan, Object.assign({}, opts, { availWidth: real, keepScroll: keep || null }));
    }

    if (keep) {
      scroller.scrollLeft = keep.left * (ppd / keep.ppd);
      scroller.scrollTop = keep.top;
    } else if (hasToday) scroller.scrollLeft = Math.max(0, x(now) - 120);
    return pxPerWeek;

    function corner() {
      if (!o.onRenamePlan) return h('div', { class: 'g-corner', text: 'Goals / Epics' });
      const field = h('input', { class: 'g-plan-title', value: plan.title, spellcheck: 'false', title: 'Plan name. Click to rename' });
      field.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') field.blur();
        if (ev.key === 'Escape') { field.value = plan.title; field.blur(); }
      });
      field.addEventListener('change', () => {
        const value = field.value.trim();
        if (value && value !== plan.title) o.onRenamePlan(value); else field.value = plan.title;
      });
      return h('div', { class: 'g-corner g-corner-plan' }, field, h('span', { text: 'Goals / Epics' }));
    }

    function row(item, kind, ctx, open) {
      const goal = ctx.goal;
      const children = kind === 'goal' ? item.epics : kind === 'epic' ? item.tasks : null;
      const caret = children
        ? h('button', {
          class: `g-caret${open ? ' open' : ''}`, title: open ? 'Collapse' : 'Expand', disabled: !children.length,
          onclick: e => { e.stopPropagation(); o.onToggle(item.id); },
        }, '▸')
        : null;
      const scheduled = M.isScheduled(item);
      const label = h('div', { class: 'g-label', title: o.editable ? `${item.title}\nDouble-click to rename. Drag up or down to change the priority` : item.title, dataset: { id: item.id, kind } },
        caret,
        h('span', { class: 'g-dot', vars: { '--c': goal.color } }),
        h('span', { class: 'g-title', text: item.title }),
        h('span', { class: 'g-meta', text: !scheduled ? 'not scheduled' : kind === 'task' ? taskDates(M.parseDate(item.start), M.parseDate(item.end) + 1) : M.spanLabel(tl, item) }));
      label.addEventListener('click', ev => {
        if (suppressClick) return;
        // A click re-renders the chart, so the second click of a double click lands on a new label: use detail.
        if (o.editable && ev.detail === 2 && !ev.target.closest('.g-caret')) rename(item.id);
        else o.onSelect(item.id, kind);
      });
      if (o.editable) labelDrag(label, item, kind);
      const track = h('div', { class: `g-track${scheduled ? '' : ' g-track-empty'}`, style: { width: px(W) } }, scheduled ? bar(item, kind, ctx) : null);
      if (!scheduled && o.editable) {
        track.title = 'Click a sprint to schedule this task';
        track.addEventListener('click', ev => {
          const day = tl.start + Math.floor((ev.clientX - track.getBoundingClientRect().left) / ppd);
          o.onPlace(item.id, day);
        });
      }
      const rowData = { id: item.id, kind, goal: goal.id, epic: kind === 'task' ? ctx.epic.id : kind === 'epic' ? item.id : '' };
      return h('div', { class: `g-row g-row-${kind}${isSel(item.id) ? ' selected' : ''}`, dataset: rowData }, label, track);
    }

    function bar(item, kind, ctx) {
      const goal = ctx.goal;
      const s = M.parseDate(item.start);
      const e = M.parseDate(item.end) + 1;
      const pr = M.progress(item);
      const short = kind !== 'task' && e - s < tl.sprintDays;
      const b = h('div', {
        class: ['g-bar', `g-bar-${kind}`, `st-${item.status}`, short && 'g-short', isSel(item.id) && 'selected'].filter(Boolean).join(' '),
        dataset: { id: item.id, kind, goal: goal.id, epic: ctx.epic ? ctx.epic.id : '', s: String(s), e: String(e) },
        vars: { '--c': goal.color },
        style: { left: px(x(s)), width: px(Math.max(3, (e - s) * ppd)) },
        title: [
          item.title,
          kind === 'task' ? `${M.longDate(s)} – ${M.longDate(e - 1)} (${days(e - s)})` : `${M.longDate(s)} – ${M.longDate(e - 1)} (${M.spanLabel(tl, item)}, ${M.durationLabel(e - s)})`,
          `Status: ${item.status}${pr.total ? ` · ${pr.done}/${pr.total} tasks done` : ''}${item.assignee ? ` · ${item.assignee}` : ''}`,
          short && '⚠ Shorter than one sprint',
        ].filter(Boolean).join('\n'),
      },
      h('div', { class: 'g-fill', style: { width: `${Math.round(pr.ratio * 100)}%` } }),
      h('span', { class: 'g-bar-text', text: item.title + (pr.total ? `  ${pr.done}/${pr.total}` : '') }),
      o.editable && h('div', { class: 'g-h g-h-l' }),
      o.editable && h('div', { class: 'g-h g-h-r' }));
      if (o.editable) barDrag(b, item, kind, ctx, s, e);
      else b.addEventListener('click', () => o.onSelect(item.id, kind));
      return b;
    }

    function barDrag(b, item, kind, ctx, s0, e0) {
      b.addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const cls = ev.target.classList;
        const mode = cls.contains('g-h-l') ? 'l' : cls.contains('g-h-r') ? 'r' : 'm';
        const sd = kind === 'task' ? 1 : tl.sprintDays;
        const snap = kind === 'task' ? d => Math.round(d) : d => M.snap(tl, d);
        const dur = e0 - s0;
        const x0 = ev.clientX;
        const y0 = ev.clientY;
        let reorder = null;
        const bars = [...inner.querySelectorAll('.g-bar')];
        const barOf = id => bars.find(n => n.dataset.id === id);
        const kids = kind === 'goal' ? bars.filter(n => n !== b && n.dataset.goal === item.id)
          : kind === 'epic' ? bars.filter(n => n.dataset.epic === item.id) : [];
        const bound = kind === 'goal' ? item.epics.length > 0 : kind === 'epic' ? item.tasks.some(M.isScheduled) : false;
        const ancestors = [];
        if (kind === 'task') ancestors.push({ bar: barOf(ctx.epic.id), cover: true, others: ctx.epic.tasks.filter(t => t.id !== item.id && M.isScheduled(t)).map(M.span) });
        if (kind !== 'goal') {
          const epicId = kind === 'epic' ? item.id : ctx.epic.id;
          ancestors.push({ bar: barOf(ctx.goal.id), others: ctx.goal.epics.filter(e => e.id !== epicId).map(M.span) });
        }
        let ns = s0, ne = e0, moved = false, tip = null;
        b.setPointerCapture(ev.pointerId);

        const push = mode === 'm' && ev.shiftKey;
        const rows = [...inner.querySelectorAll('.g-row')];
        const below = push ? rows.slice(rows.indexOf(b.closest('.g-row')) + 1).map(r => r.querySelector('.g-bar')).filter(Boolean) : [];
        const restore = () => {
          placeKid(b, [s0, e0]);
          for (const k of below) k.style.transform = '';
          for (const k of kids) { k.style.transform = ''; placeKid(k, [Number(k.dataset.s), Number(k.dataset.e)]); }
          for (const a of ancestors) if (a.bar) placeKid(a.bar, [Number(a.bar.dataset.s), Number(a.bar.dataset.e)]);
        };
        const move = m => {
          const dx = m.clientX - x0;
          const dy = m.clientY - y0;
          if (!moved && !reorder && mode === 'm' && Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx)) reorder = startReorder(item, kind, b.closest('.g-row'));
          if (reorder) { reorder.move(m); return; }
          if (!moved && Math.abs(dx) < 4) return;
          if (!moved) {
            moved = true;
            b.classList.add('dragging');
            tip = document.body.appendChild(h('div', { class: 'g-drag-tip' }));
          }
          const dd = dx / ppd;
          if (mode === 'm') {
            ns = Math.min(Math.max(snap(s0 + dd), Math.min(tl.start, s0)), Math.max(tl.end - dur, s0));
            ne = ns + dur;
          } else if (mode === 'r') {
            ne = Math.max(Math.min(snap(e0 + dd), bound ? e0 : Math.max(tl.end, e0)), s0 + sd);
          } else {
            ns = Math.min(Math.max(snap(s0 + dd), bound ? s0 : Math.min(tl.start, s0)), e0 - sd);
          }
          placeKid(b, [ns, ne]);
          if (push) for (const k of below) k.style.transform = `translateX(${px((ns - s0) * ppd)})`;
          else if (mode === 'm') for (const k of kids) k.style.transform = `translateX(${px((ns - s0) * ppd)})`;
          else for (const k of kids) {
            const ks = Number(k.dataset.s), ke = Number(k.dataset.e);
            placeKid(k, k.dataset.kind === 'task' ? M.clipTaskSpan(ns, ne, ks, ke) : M.clipSpan(tl, ns, ne, ks, ke));
          }
          let cur = [ns, ne];
          for (const a of ancestors) {
            cur = [Math.min(cur[0], ...a.others.map(s => s.start)), Math.max(cur[1], ...a.others.map(s => s.end))];
            if (a.cover) cur = M.coverSprints(tl, cur[0], cur[1]);
            if (a.bar) placeKid(a.bar, cur);
          }
          tip.textContent = `${M.longDate(ns)} – ${M.longDate(ne - 1)} · ${kind === 'task' ? days(ne - ns) : M.durationLabel(ne - ns)}${push ? ' · with everything below' : ''}`;
          tip.style.left = `${m.clientX + 14}px`;
          tip.style.top = `${m.clientY + 18}px`;
        };
        const up = u => {
          b.removeEventListener('pointermove', move);
          b.removeEventListener('pointerup', up);
          b.removeEventListener('pointercancel', up);
          if (tip) tip.remove();
          if (reorder) { reorder.end(u); return; }
          if (!moved) { o.onSelect(item.id, kind); return; }
          b.classList.remove('dragging');
          if (u.type === 'pointercancel' || (ns === s0 && ne === e0)) { restore(); return; }
          if (push) o.onPush(item.id, ns - s0);
          else o.onMove(item.id, M.formatDate(ns), M.formatDate(ne - 1), { shiftChildren: mode === 'm', resized: mode !== 'm' });
        };
        b.addEventListener('pointermove', move);
        b.addEventListener('pointerup', up);
        b.addEventListener('pointercancel', up);
      });
    }

    function placeKid(k, [ks, ke]) {
      k.style.left = px(x(ks));
      k.style.width = px(Math.max(3, (ke - ks) * ppd));
    }

    function rename(id) {
      const label = inner.querySelector(`.g-label[data-id="${CSS.escape(id)}"]`);
      const span = label && label.querySelector('.g-title');
      if (!span) return;
      const old = span.textContent;
      const field = h('input', { class: 'g-title-input', value: old });
      let done = false;
      const finish = save => {
        if (done) return;
        done = true;
        const v = field.value.trim();
        field.replaceWith(span);
        if (save && v && v !== old) o.onRename(id, v);
      };
      field.addEventListener('keydown', ev => {
        ev.stopPropagation();
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); } else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      });
      field.addEventListener('blur', () => finish(true));
      for (const t of ['click', 'dblclick', 'pointerdown']) field.addEventListener(t, ev => ev.stopPropagation());
      span.replaceWith(field);
      field.focus();
      field.select();
    }

    function labelDrag(label, item, kind) {
      label.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || ev.target.closest('.g-caret, .g-title-input')) return;
        const x0 = ev.clientX;
        const y0 = ev.clientY;
        let ctl = null;
        label.setPointerCapture(ev.pointerId);
        const move = m => {
          if (!ctl && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
          if (!ctl) ctl = startReorder(item, kind, label.closest('.g-row'));
          ctl.move(m);
        };
        const up = u => {
          label.removeEventListener('pointermove', move);
          label.removeEventListener('pointerup', up);
          label.removeEventListener('pointercancel', up);
          if (!ctl) return;
          suppressClick = true;
          setTimeout(() => { suppressClick = false; });
          ctl.end(u);
        };
        label.addEventListener('pointermove', move);
        label.addEventListener('pointerup', up);
        label.addEventListener('pointercancel', up);
      });
    }

    function startReorder(item, kind, srcRow) {
      const depth = { goal: 0, epic: 1, task: 2 };
      const info = [...inner.querySelectorAll('.g-row')].map(el => ({ el, id: el.dataset.id, kind: el.dataset.kind, goal: el.dataset.goal, epic: el.dataset.epic }));
      const blockOf = r => info.filter(x => x === r || (r.kind === 'goal' && x.goal === r.id) || (r.kind === 'epic' && x.epic === r.id && x !== r));
      const bounds = r => {
        const rows = blockOf(r);
        return { top: rows[0].el.getBoundingClientRect().top, bottom: rows[rows.length - 1].el.getBoundingClientRect().bottom };
      };
      const self = info.find(x => x.el === srcRow);
      const dimmed = self ? blockOf(self) : [];
      for (const x of dimmed) x.el.classList.add('g-row-dragging');
      const line = h('div', { class: 'g-drop-line' });
      inner.append(line);
      const tip = document.body.appendChild(h('div', { class: 'g-drag-tip', text: `↕ ${item.title}` }));
      let target = null;
      let lastY = 0;
      let lastX = 0;
      let highlighted = null;
      let cancelled = false;
      let frame = 0;

      const resolve = y => {
        if (!info.length) return null;
        let r = info.find(x => { const rb = x.el.getBoundingClientRect(); return y >= rb.top && y < rb.bottom; });
        if (!r) r = y < info[0].el.getBoundingClientRect().top ? info[0] : info[info.length - 1];
        if (depth[r.kind] > depth[kind]) {
          const ancestor = kind === 'goal' ? r.goal : r.epic;
          r = info.find(x => x.id === ancestor);
          if (!r) return null;
          const bb = bounds(r);
          return { r, pos: y < (bb.top + bb.bottom) / 2 ? 'before' : 'after', bb };
        }
        if (depth[r.kind] === depth[kind] - 1) return { r, pos: 'inside', bb: bounds(r) };
        if (r.kind !== kind) return null;
        const rb = r.el.getBoundingClientRect();
        return { r, pos: y < (rb.top + rb.bottom) / 2 ? 'before' : 'after', bb: bounds(r) };
      };
      const show = () => {
        if (highlighted) highlighted.classList.remove('g-drop-inside');
        highlighted = null;
        target = resolve(lastY);
        if (!target || target.r.id === item.id) { target = null; line.style.display = 'none'; return; }
        line.style.display = '';
        line.style.top = px((target.pos === 'before' ? target.bb.top : target.bb.bottom) - inner.getBoundingClientRect().top - 1);
        if (target.pos === 'inside') { highlighted = target.r.el; highlighted.classList.add('g-drop-inside'); }
      };
      const tick = () => {
        const sr = scroller.getBoundingClientRect();
        const head = inner.querySelector('.g-head').getBoundingClientRect().height;
        const step = lastY < sr.top + head + 28 ? -14 : lastY > sr.bottom - 28 ? 14 : 0;
        if (step) { scroller.scrollTop += step; show(); }
        frame = requestAnimationFrame(tick);
      };
      const onKey = e => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        cancelled = true;
        cleanup();
      };
      const cleanup = () => {
        cancelAnimationFrame(frame);
        document.removeEventListener('keydown', onKey, true);
        line.remove();
        tip.remove();
        if (highlighted) highlighted.classList.remove('g-drop-inside');
        for (const x of dimmed) x.el.classList.remove('g-row-dragging');
      };
      document.addEventListener('keydown', onKey, true);
      frame = requestAnimationFrame(tick);
      return {
        move(m) {
          if (cancelled) return;
          lastX = m.clientX;
          lastY = m.clientY;
          tip.style.left = `${lastX + 14}px`;
          tip.style.top = `${lastY + 14}px`;
          show();
        },
        end(u) {
          if (cancelled) return;
          const t = target;
          cleanup();
          if (t && u.type !== 'pointercancel') o.onReorder({ id: item.id, kind }, { id: t.r.id, kind: t.r.kind }, t.pos);
        },
      };
    }
  }

  function panelToggle(main, storageKey) {
    const btn = h('button', { class: 'btn', title: 'Show or hide the side panel (Ctrl+\\)' }, 'Panel');
    const apply = open => {
      main.classList.toggle('no-panel', !open);
      btn.classList.toggle('on', open);
      try { localStorage.setItem(storageKey, open ? '1' : '0'); } catch (_) { }
    };
    let saved = null;
    try { saved = localStorage.getItem(storageKey); } catch (_) { }
    apply(saved !== '0');
    const toggle = () => apply(main.classList.contains('no-panel'));
    btn.addEventListener('click', toggle);
    return { btn, toggle };
  }

  // A− / A+ buttons that scale the chart text, rows and label column; remembered per browser.
  const FONT_STEPS = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
  function fontControl(el, storageKey, onChange) {
    let i = FONT_STEPS.indexOf(1);
    try { const j = FONT_STEPS.indexOf(Number(localStorage.getItem(storageKey))); if (j >= 0) i = j; } catch (_) { }
    const smaller = h('button', { class: 'btn icon', title: 'Smaller text' }, 'A−');
    const larger = h('button', { class: 'btn icon', title: 'Larger text' }, 'A+');
    const apply = () => {
      const v = FONT_STEPS[i];
      el.style.setProperty('--fs', String(v));
      smaller.disabled = i === 0;
      larger.disabled = i === FONT_STEPS.length - 1;
      const tip = ` (now ${Math.round(v * 100)}%)`;
      smaller.title = `Smaller text${tip}`;
      larger.title = `Larger text${tip}`;
      try { localStorage.setItem(storageKey, String(v)); } catch (_) { }
    };
    const step = d => {
      const n = Math.min(FONT_STEPS.length - 1, Math.max(0, i + d));
      if (n === i) return;
      i = n;
      apply();
      if (onChange) onChange(FONT_STEPS[i]);
    };
    smaller.addEventListener('click', () => step(-1));
    larger.addEventListener('click', () => step(1));
    apply();
    return { buttons: [smaller, larger], step, reset: () => step(FONT_STEPS.indexOf(1) - i) };
  }

  return { h, render, panelToggle, fontControl, labelWidth, stepZoom, clampZoom, wheelZoom, watchResize, days, setLevel, levelOf, levelButtons, markLevel };
});
