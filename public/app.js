// The Warroom frontend. Renders everything generically from department rows.
// Routes:  #dept/<id>  department board   ·   #item/<id>  item detail page
'use strict';

const PRIORITY = ['None', 'Low', 'Medium', 'High'];
const state = {
  departments: [], pins: [], settings: {},
  view: 'dept', current: null, items: [], query: '', itemId: null,
};
const $ = (sel) => document.querySelector(sel);

// Stage colours come from the stage's position in its department's list — no per-department logic.
const STAGE_COLORS = [
  { c: '#64748b', soft: '#eef1f5', text: '#475569' }, // slate
  { c: '#3b82f6', soft: '#e8f0fe', text: '#1d4ed8' }, // blue
  { c: '#8b5cf6', soft: '#f1ebfe', text: '#6d28d9' }, // violet
  { c: '#f59e0b', soft: '#fef3dc', text: '#b45309' }, // amber
  { c: '#10b981', soft: '#e3f8f0', text: '#047857' }, // emerald
  { c: '#ef4444', soft: '#fdeaea', text: '#b91c1c' }, // red
  { c: '#06b6d4', soft: '#e0f7fb', text: '#0e7490' }, // cyan
  { c: '#ec4899', soft: '#fde8f3', text: '#be185d' }, // pink
];
function stageStyle(stages, stage) {
  const i = stages.indexOf(stage);
  const p = i < 0 ? STAGE_COLORS[0] : STAGE_COLORS[i % STAGE_COLORS.length];
  return `--stage:${p.c};--stage-soft:${p.soft};--stage-text:${p.text}`;
}

// Build DOM without innerHTML so user data is never interpreted as HTML.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function showError(el, err) {
  if (!el) return;
  el.textContent = err ? err.message || String(err) : '';
  el.hidden = !err;
}

function fmtTime(iso) {
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
function fmtDate(ymd) {
  const d = new Date(ymd + 'T00:00:00');
  return isNaN(d) ? ymd : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
function pct(done, total) {
  return total ? Math.round((done / total) * 100) : 0;
}
function safeHref(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function progressBar(done, total, { small = false } = {}) {
  const p = pct(done, total);
  return h('div', {
    class: `progress${small ? ' small' : ''}`, role: 'progressbar',
    'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(p),
    'aria-label': `${p}% of steps done`,
  }, h('div', { class: 'progress-fill', style: `width:${p}%` }));
}

// ---------- sidebar ----------

function renderSidebar() {
  const activeDept = state.view === 'dept' && state.current ? state.current.id : null;
  $('#departments').replaceChildren(
    ...state.departments.map((d) =>
      h('a', { href: `#dept/${d.id}`, class: d.id === activeDept ? 'active' : null,
               'aria-current': d.id === activeDept ? 'page' : null },
        h('span', { class: 'ico', 'aria-hidden': 'true' }, d.icon),
        h('span', { class: 'name' }, d.name),
        h('span', { class: 'count' }, d.item_count ?? 0)))
  );
  const activeItem = state.view === 'item' ? state.itemId : null;
  $('#pins-block').hidden = !state.pins.length;
  $('#pins').replaceChildren(
    ...state.pins.map((p) =>
      h('a', { href: `#item/${p.id}`, class: p.id === activeItem ? 'active' : null, title: `${p.title} · ${p.department_name}`,
               'aria-current': p.id === activeItem ? 'page' : null },
        h('span', { class: 'ico', 'aria-hidden': 'true' }, p.icon),
        h('span', { class: 'name' }, p.title)))
  );
}

async function refreshSidebar() {
  const [departments, pins] = await Promise.all([api('/departments'), api('/pins')]);
  state.departments = departments;
  state.pins = pins;
  if (state.current) state.current = departments.find((d) => d.id === state.current.id) || state.current;
  renderSidebar();
}

// ---------- shared bits ----------

function stageSelect(stages, value, onchange) {
  return h('select', {
    class: 'stage-select', style: stageStyle(stages, value), 'aria-label': 'Stage',
    onchange, onclick: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation(),
  }, stages.map((s) => h('option', { value: s, selected: s === value }, s)));
}

function itemChips(item) {
  const chips = [];
  if (item.priority) chips.push(h('span', { class: `chip p${item.priority}` }, PRIORITY[item.priority]));
  if (item.due_date) {
    const overdue = item.due_date < todayYmd();
    chips.push(h('span', { class: `chip${overdue ? ' overdue' : ''}` }, `${overdue ? 'Overdue · ' : 'Due '}${fmtDate(item.due_date)}`));
  }
  return chips;
}

// ---------- department board ----------

async function changeStage(item, stage, selectEl) {
  selectEl.disabled = true;
  try {
    await api(`/items/${item.id}`, { method: 'PATCH', body: { stage } });
    await loadItems();
    showError($('#error'), null);
  } catch (err) {
    selectEl.value = item.stage;
    selectEl.disabled = false;
    showError($('#error'), err);
  }
}

function renderCard(item, stages) {
  // Show the first couple of free-form detail values as a subtitle (generic: whatever fields exist).
  const sub = Object.values(item.fields)
    .filter((v) => v !== null && v !== '' && typeof v !== 'boolean')
    .slice(0, 2).join(' · ');
  const chips = itemChips(item);
  if (item.pinned) chips.unshift(h('span', { class: 'chip', title: 'Pinned' }, '📌 Pinned'));
  const open = () => { location.hash = `#item/${item.id}`; };
  return h('article', {
    class: 'card', style: stageStyle(stages, item.stage), tabindex: '0',
    onclick: open, onkeydown: (e) => { if (e.key === 'Enter') open(); },
  },
    h('div', { class: 'card-title' }, item.title),
    sub ? h('div', { class: 'card-sub' }, sub) : null,
    chips.length ? h('div', { class: 'chips' }, chips) : null,
    item.task_total
      ? h('div', { class: 'card-progress' },
          progressBar(item.task_done, item.task_total, { small: true }),
          h('span', {}, `${item.task_done}/${item.task_total} · ${pct(item.task_done, item.task_total)}%`))
      : null,
    h('div', { class: 'card-foot' },
      stageSelect(stages, item.stage, (e) => changeStage(item, e.target.value, e.target))));
}

function renderBoard() {
  const dept = state.current;
  $('#dept-title').textContent = dept ? `${dept.icon} ${dept.name}` : 'The Warroom';
  $('#add-btn').hidden = !dept;
  renderResumeBar();
  if (!dept) {
    $('#dept-sub').textContent = 'No departments configured yet.';
    return $('#board').replaceChildren();
  }

  const q = state.query.trim().toLowerCase();
  const visible = q ? state.items.filter((it) => it.title.toLowerCase().includes(q)) : state.items;
  $('#dept-sub').textContent = q
    ? `${visible.length} of ${plural(state.items.length, 'item')} match “${state.query.trim()}”`
    : `${plural(state.items.length, 'item')} across ${plural(dept.stages.length, 'stage')}`;

  if (q && !visible.length) {
    return $('#board').replaceChildren(h('div', { class: 'no-results' }, 'No items match your search.'));
  }

  const byStage = new Map(dept.stages.map((s) => [s, []]));
  for (const it of visible) {
    if (!byStage.has(it.stage)) byStage.set(it.stage, []); // stage removed from config: still show it
    byStage.get(it.stage).push(it);
  }
  $('#board').replaceChildren(
    ...[...byStage].map(([stage, items]) =>
      h('section', { class: 'column', style: stageStyle(dept.stages, stage), 'aria-label': stage },
        h('div', { class: 'column-head' },
          h('span', { class: 'dot', 'aria-hidden': 'true' }),
          h('h3', {}, stage),
          h('span', { class: 'count' }, items.length)),
        items.length ? items.map((it) => renderCard(it, dept.stages))
                     : h('div', { class: 'empty' }, q ? 'No matches' : 'Nothing here yet')))
  );
}

async function loadItems() {
  if (!state.current) return;
  const deptId = state.current.id;
  const items = await api(`/items?department_id=${deptId}`);
  if (state.view !== 'dept' || !state.current || state.current.id !== deptId) return; // navigated away
  state.items = items;
  renderBoard();
}

// Resume link: a global setting, shown on whichever department `resume_department_id` names.
function renderResumeBar(editing = false, errMsg = null) {
  const bar = $('#resume-bar');
  const showOn = Number(state.settings.resume_department_id);
  if (!state.current || state.current.id !== showOn) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const url = state.settings.resume_url || '';
  const href = safeHref(url);

  if (!editing) {
    bar.replaceChildren(
      h('span', { class: 'resume-label' }, '📄 Resume'),
      href
        ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: 'resume-link' }, url)
        : h('span', { class: 'resume-empty' }, 'No public resume link set'),
      h('button', { type: 'button', class: 'btn small', onclick: () => renderResumeBar(true) }, href ? 'Edit' : 'Set link'));
    return;
  }

  const input = h('input', {
    type: 'url', value: url, placeholder: 'https://drive.google.com/… (public share link)',
    'aria-label': 'Public resume URL', maxlength: 2000,
  });
  const err = h('span', { class: 'resume-error', hidden: !errMsg }, errMsg || '');
  const form = h('form', {
    class: 'resume-form',
    onsubmit: async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const res = await api('/settings/resume_url', { method: 'PUT', body: { value: input.value } });
        state.settings.resume_url = res.value;
        renderResumeBar(false);
      } catch (ex) {
        renderResumeBar(true, ex.message);
        const again = $('#resume-bar input');
        again.value = input.value;
        again.focus();
      }
    },
  },
    h('span', { class: 'resume-label' }, '📄 Resume'),
    input,
    h('button', { type: 'submit', class: 'btn primary small' }, 'Save'),
    h('button', { type: 'button', class: 'btn small', onclick: () => renderResumeBar(false) }, 'Cancel'),
    err);
  bar.replaceChildren(form);
  input.focus();
}

// ---------- add item ----------

function addFieldRow(key = '', value = '') {
  const row = h('div', { class: 'field-row' },
    h('input', { placeholder: 'Label (e.g. Company)', value: key, maxlength: 50, class: 'fk', 'aria-label': 'Detail label' }),
    h('input', { placeholder: 'Value', value, maxlength: 2000, class: 'fv', 'aria-label': 'Detail value' }),
    h('button', { type: 'button', class: 'icon-btn', onclick: () => row.remove(), 'aria-label': 'Remove detail' }, '×'));
  $('#field-rows').append(row);
  row.querySelector('.fk').focus();
}

function openAdd() {
  const form = $('#add-form');
  form.reset();
  form.stage.replaceChildren(...state.current.stages.map((s) => h('option', { value: s }, s)));
  $('#field-rows').replaceChildren();
  showError($('#add-error'), null);
  $('#add-dialog').showModal();
  form.title.focus();
}

async function submitAdd(e) {
  e.preventDefault();
  const form = e.target;
  const fields = {};
  for (const row of $('#field-rows').children) {
    const k = row.querySelector('.fk').value.trim();
    const v = row.querySelector('.fv').value;
    if (k) fields[k] = v;
  }
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    await api('/items', {
      method: 'POST',
      body: {
        department_id: state.current.id,
        title: form.title.value,
        stage: form.stage.value,
        priority: Number(form.priority.value),
        due_date: form.due_date.value || null,
        fields,
      },
    });
    $('#add-dialog').close();
    await Promise.all([loadItems(), refreshSidebar()]);
  } catch (err) {
    showError($('#add-error'), err);
  } finally {
    btn.disabled = false;
  }
}

// ---------- item detail page ----------

async function loadItemPage(id, { focusAdd = false } = {}) {
  const view = $('#item-view');
  let item;
  try {
    item = await api(`/items/${id}`);
  } catch (ex) {
    if (state.view !== 'item' || state.itemId !== id) return;
    view.replaceChildren(
      h('div', { class: 'item-page' },
        h('a', { href: '#', class: 'crumb' }, '← Back'),
        h('h1', { class: 'item-title' }, 'Could not load item'),
        h('p', { class: 'banner error' }, ex.message)));
    return;
  }
  if (state.view !== 'item' || state.itemId !== id) return; // navigated away meanwhile
  renderItemPage(item);
  if (focusAdd) view.querySelector('.add-step input')?.focus();
}

function renderItemPage(item) {
  const view = $('#item-view');
  const dept = state.departments.find((d) => d.id === item.department_id);
  const stages = dept ? dept.stages : [item.stage];
  document.title = `${item.title} · The Warroom`;

  const err = h('p', { class: 'banner error', hidden: true });
  const fail = (ex) => showError(err, ex);
  const reload = (opts) => loadItemPage(item.id, opts);

  // --- actions ---
  async function setStage(e) {
    e.target.disabled = true;
    try {
      await api(`/items/${item.id}`, { method: 'PATCH', body: { stage: e.target.value } });
      await Promise.all([reload(), refreshSidebar()]);
    } catch (ex) {
      e.target.value = item.stage;
      e.target.disabled = false;
      fail(ex);
    }
  }
  async function togglePin(e) {
    e.currentTarget.disabled = true;
    try {
      await api(`/items/${item.id}/pin`, { method: item.pinned ? 'DELETE' : 'PUT' });
      await Promise.all([reload(), refreshSidebar()]);
    } catch (ex) {
      fail(ex);
    }
  }
  async function toggleTask(task, checkbox) {
    checkbox.disabled = true;
    try {
      await api(`/tasks/${task.id}`, { method: 'PATCH', body: { done: checkbox.checked } });
      await reload();
    } catch (ex) {
      checkbox.checked = task.done;
      checkbox.disabled = false;
      fail(ex);
    }
  }
  async function moveTask(task, move) {
    try {
      await api(`/tasks/${task.id}`, { method: 'PATCH', body: { move } });
      await reload();
    } catch (ex) {
      fail(ex);
    }
  }
  async function removeTask(task, btn) {
    // Two-click confirm built into the button (no window.confirm).
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = 'Remove?';
      btn.classList.add('armed');
      setTimeout(() => {
        if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = '×'; btn.classList.remove('armed'); }
      }, 3000);
      return;
    }
    btn.disabled = true;
    try {
      await api(`/tasks/${task.id}`, { method: 'DELETE' });
      await reload();
    } catch (ex) {
      fail(ex);
    }
  }

  // --- pieces ---
  const total = item.tasks.length;
  const done = item.tasks.filter((t) => t.done).length;
  const open = item.tasks.filter((t) => !t.done);

  const checkbox = (task) => {
    const cb = h('input', { type: 'checkbox', checked: task.done, 'aria-label': `Mark “${task.title}” ${task.done ? 'not done' : 'done'}` });
    cb.addEventListener('change', () => toggleTask(task, cb));
    return cb;
  };

  const stepsList = total
    ? h('ol', { class: 'steps' }, item.tasks.map((t, i) =>
        h('li', { class: `step${t.done ? ' done' : ''}` },
          h('span', { class: 'step-num' }, i + 1),
          h('label', { class: 'step-main' }, checkbox(t), h('span', { class: 'step-title' }, t.title)),
          h('span', { class: 'step-actions' },
            h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': 'Move up', disabled: i === 0, onclick: () => moveTask(t, 'up') }, '↑'),
            h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': 'Move down', disabled: i === total - 1, onclick: () => moveTask(t, 'down') }, '↓'),
            h('button', { type: 'button', class: 'icon-btn sm danger', 'aria-label': `Remove step “${t.title}”`, onclick: (e) => removeTask(t, e.currentTarget) }, '×')))))
    : h('p', { class: 'muted' }, 'No steps yet. Break this item down into steps below.');

  const addInput = h('input', { placeholder: 'Add a step…', maxlength: 200, 'aria-label': 'New step' });
  const addForm = h('form', {
    class: 'add-step',
    onsubmit: async (e) => {
      e.preventDefault();
      const title = addInput.value.trim();
      if (!title) return;
      addInput.disabled = true;
      try {
        await api(`/items/${item.id}/tasks`, { method: 'POST', body: { title } });
        await reload({ focusAdd: true });
      } catch (ex) {
        addInput.disabled = false;
        fail(ex);
      }
    },
  }, addInput, h('button', { type: 'submit', class: 'btn primary small' }, 'Add step'));

  const todoList = open.length
    ? h('ul', { class: 'todo' }, open.map((t) =>
        h('li', {}, h('label', { class: 'step-main' }, checkbox(t), h('span', { class: 'step-title' }, t.title)))))
    : h('p', { class: 'muted' }, total ? 'All steps done 🎉' : 'Nothing to do yet.');

  const props = [
    ['Department', dept ? `${dept.icon} ${dept.name}` : '—'],
    ['Priority', PRIORITY[item.priority] || item.priority],
    ['Due', item.due_date ? fmtDate(item.due_date) : '—'],
    ...Object.entries(item.fields).map(([k, v]) => {
      const s = v === null || v === '' ? '—' : String(v);
      const href = typeof v === 'string' ? safeHref(v) : null;
      return [k, href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, s) : s];
    }),
    ['Created', fmtTime(item.created_at)],
    ['Updated', fmtTime(item.updated_at)],
  ];

  view.replaceChildren(
    h('div', { class: 'item-page' },
      h('a', { href: dept ? `#dept/${dept.id}` : '#', class: 'crumb' }, `← ${dept ? dept.name : 'Back'}`),
      h('header', { class: 'item-head' },
        h('h1', { class: 'item-title' }, item.title),
        h('button', { type: 'button', class: `btn${item.pinned ? ' pinned' : ''}`, 'aria-pressed': String(item.pinned), onclick: togglePin },
          item.pinned ? '📌 Pinned' : '📌 Pin to sidebar')),
      h('div', { class: 'detail-meta' }, stageSelect(stages, item.stage, setStage), ...itemChips(item)),
      err,
      h('div', { class: 'item-grid' },
        h('div', { class: 'col' },
          h('section', { class: 'panel' },
            h('div', { class: 'panel-head' },
              h('h3', {}, 'Progress'),
              h('span', { class: 'big-pct' }, `${pct(done, total)}%`)),
            progressBar(done, total),
            h('p', { class: 'muted' }, total ? `${done} of ${plural(total, 'step')} done` : 'Add steps to track progress.')),
          h('section', { class: 'panel' },
            h('div', { class: 'panel-head' }, h('h3', {}, 'To Do'), h('span', { class: 'pill' }, open.length)),
            todoList),
          h('section', { class: 'panel' },
            h('div', { class: 'panel-head' }, h('h3', {}, 'Steps'), h('span', { class: 'pill' }, total)),
            stepsList,
            addForm)),
        h('div', { class: 'col' },
          h('section', { class: 'panel' },
            h('h3', {}, 'Details'),
            h('dl', { class: 'props' }, props.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))),
          h('section', { class: 'panel' },
            h('h3', {}, 'Activity'),
            h('ol', { class: 'timeline' }, item.activity.map((a) =>
              h('li', {},
                h('div', { class: 'what' }, a.body || a.type),
                h('time', { datetime: a.created_at }, fmtTime(a.created_at))))))))));
}

// ---------- routing / init ----------

function parseHash() {
  const s = location.hash.replace(/^#\/?/, '');
  let m;
  if ((m = s.match(/^item\/(\d+)$/))) return { view: 'item', id: Number(m[1]) };
  if ((m = s.match(/^dept\/(\d+)$/))) return { view: 'dept', id: Number(m[1]) };
  if ((m = s.match(/^(\d+)$/))) return { view: 'dept', id: Number(m[1]) }; // legacy #<id>
  return { view: 'dept', id: null };
}

async function route() {
  const r = parseHash();
  if (r.view === 'item') {
    state.view = 'item';
    state.itemId = r.id;
    $('#dept-view').hidden = true;
    $('#item-view').hidden = false;
    $('#item-view').replaceChildren(h('div', { class: 'loading' }, 'Loading…'));
    renderSidebar();
    window.scrollTo(0, 0);
    await loadItemPage(r.id);
    return;
  }

  const next = state.departments.find((d) => d.id === r.id) || state.departments[0] || null;
  const switched = state.view !== 'dept' || !state.current || !next || state.current.id !== next.id;
  state.view = 'dept';
  state.itemId = null;
  state.current = next;
  $('#dept-view').hidden = false;
  $('#item-view').hidden = true;
  if (switched) {
    state.items = [];
    state.query = '';
    $('#search').value = '';
  }
  document.title = next ? `${next.name} · The Warroom` : 'The Warroom';
  renderSidebar();
  renderBoard();
  try {
    await Promise.all([loadItems(), refreshSidebar()]);
    showError($('#error'), null);
  } catch (err) {
    showError($('#error'), err);
  }
}

async function init() {
  $('#add-btn').addEventListener('click', openAdd);
  $('#add-cancel').addEventListener('click', () => $('#add-dialog').close());
  $('#add-x').addEventListener('click', () => $('#add-dialog').close());
  $('#add-field').addEventListener('click', () => addFieldRow());
  $('#add-form').addEventListener('submit', submitAdd);
  $('#search').addEventListener('input', (e) => { state.query = e.target.value; renderBoard(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && state.view === 'dept' && !e.target.closest('input, select, textarea, dialog')) {
      e.preventDefault();
      $('#search').focus();
    }
  });
  window.addEventListener('hashchange', route);
  try {
    const [departments, pins, settings] = await Promise.all([api('/departments'), api('/pins'), api('/settings')]);
    state.departments = departments;
    state.pins = pins;
    state.settings = settings;
  } catch (err) {
    return showError($('#error'), err);
  }
  await route();
}

init();
