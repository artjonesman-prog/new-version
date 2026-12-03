// The Warroom JSON API. Catch-all for /api/*.
// Everything is generic over the `departments` table — no per-department logic.
//
//   GET    /api/departments                 (with item_count)
//   GET    /api/items?department_id=N       non-archived items, with task_total / task_done
//   POST   /api/items                       {department_id, title, stage?, priority?, due_date?, fields?}
//   GET    /api/items/:id                   item + tasks + activity + pinned
//   PATCH  /api/items/:id                   {stage}
//   PUT    /api/items/:id/pin               pin to sidebar
//   DELETE /api/items/:id/pin               unpin
//   GET    /api/pins                        pinned items (for the sidebar)
//   POST   /api/items/:id/tasks             {title}            add a step (appended)
//   PATCH  /api/tasks/:id                   {done: bool} | {move: "up"|"down"}
//   DELETE /api/tasks/:id                   remove a step
//   GET    /api/settings                    {key: value}
//   PUT    /api/settings/:key               {value}            only whitelisted keys

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const bad = (msg) => new HttpError(400, msg);
const NOW = `strftime('%Y-%m-%dT%H:%M:%SZ','now')`;
const MAX_TASKS_PER_ITEM = 200;

// ---------- validation helpers ----------

function parseId(value, name) {
  const s = String(value ?? '');
  if (!/^[1-9]\d{0,15}$/.test(s)) throw bad(`${name} must be a positive integer`);
  return Number(s);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validTitle(v, what = 'title') {
  if (typeof v !== 'string') throw bad(`${what} must be a string`);
  const t = v.trim();
  if (!t) throw bad(`${what} is required`);
  if (t.length > 200) throw bad(`${what} must be at most 200 characters`);
  return t;
}

function validPriority(v) {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 3) throw bad('priority must be an integer 0-3');
  return n;
}

function validDueDate(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad('due_date must be YYYY-MM-DD');
  const d = new Date(v + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== v) throw bad('due_date is not a real date');
  return v;
}

function validFields(v) {
  if (v === undefined || v === null) return {};
  if (!isPlainObject(v)) throw bad('fields must be an object');
  const keys = Object.keys(v);
  if (keys.length > 50) throw bad('fields may have at most 50 keys');
  const out = {};
  for (const k of keys) {
    const key = k.trim();
    if (!key || key.length > 50) throw bad('field names must be 1-50 characters');
    const val = v[k];
    if (val !== null && !['string', 'number', 'boolean'].includes(typeof val)) {
      throw bad(`field "${key}" must be a string, number, boolean or null`);
    }
    if (typeof val === 'string' && val.length > 2000) throw bad(`field "${key}" is too long`);
    if (typeof val === 'number' && !Number.isFinite(val)) throw bad(`field "${key}" must be finite`);
    out[key] = val;
  }
  return out;
}

function onlyKeys(body, allowed) {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length) throw bad(`unsupported field(s): ${extra.join(', ')}`);
}

// Resume link must be a public http(s) URL that does not point back into this (Access-protected) app.
function validPublicUrl(v, request) {
  if (typeof v !== 'string') throw bad('value must be a string');
  const s = v.trim();
  if (!s) return '';
  if (s.length > 2000) throw bad('URL is too long');
  let u;
  try {
    u = new URL(s);
  } catch {
    throw bad('value must be a full URL, e.g. https://drive.google.com/...');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad('URL must start with https://');
  const host = new URL(request.url).hostname;
  if (u.hostname === host || u.hostname.endsWith('.' + host)) {
    throw bad('use a public link (e.g. a Drive share), not a page inside this app');
  }
  return u.toString();
}

// Whitelist of settings editable through the API, with their validators.
const EDITABLE_SETTINGS = {
  resume_url: validPublicUrl,
};

async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'content-type must be application/json');
  const text = await request.text();
  if (text.length > 50_000) throw new HttpError(413, 'body too large');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw bad('invalid JSON');
  }
  if (!isPlainObject(body)) throw bad('body must be a JSON object');
  return body;
}

// ---------- row mapping ----------

function deptRow(r) {
  let stages = [];
  try {
    stages = JSON.parse(r.stages);
  } catch {}
  return { ...r, stages: Array.isArray(stages) ? stages : [] };
}

function itemRow(r) {
  let fields = {};
  try {
    fields = JSON.parse(r.fields);
  } catch {}
  return { ...r, fields: isPlainObject(fields) ? fields : {}, archived: !!r.archived };
}

const taskRow = (r) => ({ ...r, done: !!r.done });

async function getDepartment(db, id) {
  const r = await db.prepare('SELECT * FROM departments WHERE id = ?').bind(id).first();
  return r ? deptRow(r) : null;
}

async function getItem(db, id) {
  const r = await db.prepare('SELECT * FROM items WHERE id = ?').bind(id).first();
  return r ? itemRow(r) : null;
}

async function requireItem(db, id) {
  const item = await getItem(db, id);
  if (!item) throw new HttpError(404, 'item not found');
  return item;
}

async function requireTask(db, id) {
  const t = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
  if (!t) throw new HttpError(404, 'step not found');
  return t;
}

const logActivity = (db, itemId, type, body) =>
  db.prepare('INSERT INTO activity (item_id, type, body) VALUES (?, ?, ?)').bind(itemId, type, body);
const touchItem = (db, itemId) => db.prepare(`UPDATE items SET updated_at = ${NOW} WHERE id = ?`).bind(itemId);

// ---------- departments / items ----------

async function listDepartments(db) {
  const { results } = await db
    .prepare(
      `SELECT d.*, (SELECT count(*) FROM items i WHERE i.department_id = d.id AND i.archived = 0) AS item_count
       FROM departments d ORDER BY d.sort, d.id`
    )
    .all();
  return json(results.map(deptRow));
}

async function listItems(db, url) {
  const deptId = parseId(url.searchParams.get('department_id'), 'department_id');
  const { results } = await db
    .prepare(
      `SELECT i.*,
              (SELECT count(*) FROM tasks t WHERE t.item_id = i.id) AS task_total,
              (SELECT count(*) FROM tasks t WHERE t.item_id = i.id AND t.done = 1) AS task_done,
              EXISTS (SELECT 1 FROM pins p WHERE p.item_id = i.id) AS pinned
       FROM items i WHERE i.department_id = ? AND i.archived = 0
       ORDER BY i.priority DESC, i.due_date IS NULL, i.due_date, i.id DESC`
    )
    .bind(deptId)
    .all();
  return json(results.map((r) => ({ ...itemRow(r), pinned: !!r.pinned })));
}

async function createItem(db, request) {
  const body = await readBody(request);
  const deptId = parseId(body.department_id, 'department_id');
  const dept = await getDepartment(db, deptId);
  if (!dept) throw bad('department does not exist');
  if (!dept.stages.length) throw bad('department has no stages');

  const title = validTitle(body.title);
  const stage = body.stage === undefined || body.stage === '' ? dept.stages[0] : body.stage;
  if (!dept.stages.includes(stage)) throw bad(`stage must be one of: ${dept.stages.join(', ')}`);
  const priority = validPriority(body.priority);
  const due = validDueDate(body.due_date);
  const fields = validFields(body.fields);

  // Batch runs as one transaction: item + its "created" activity row land together.
  const [ins] = await db.batch([
    db
      .prepare(
        `INSERT INTO items (department_id, title, stage, priority, due_date, fields)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
      )
      .bind(deptId, title, stage, priority, due, JSON.stringify(fields)),
    db
      .prepare(`INSERT INTO activity (item_id, type, body) VALUES (last_insert_rowid(), 'created', ?)`)
      .bind(`Created in ${stage}`),
  ]);
  const item = await getItem(db, ins.results[0].id);
  return json(item, 201);
}

async function showItem(db, id) {
  const item = await requireItem(db, id);
  const [tasks, activity, pin] = await db.batch([
    db.prepare('SELECT * FROM tasks WHERE item_id = ? ORDER BY position, id').bind(id),
    db.prepare('SELECT * FROM activity WHERE item_id = ? ORDER BY id DESC').bind(id),
    db.prepare('SELECT 1 AS p FROM pins WHERE item_id = ?').bind(id),
  ]);
  return json({
    ...item,
    pinned: pin.results.length > 0,
    tasks: tasks.results.map(taskRow),
    activity: activity.results,
  });
}

async function updateItem(db, id, request) {
  const body = await readBody(request);
  onlyKeys(body, ['stage']);
  if (typeof body.stage !== 'string') throw bad('stage is required');

  const item = await requireItem(db, id);
  const dept = await getDepartment(db, item.department_id);
  if (!dept.stages.includes(body.stage)) throw bad(`stage must be one of: ${dept.stages.join(', ')}`);

  if (body.stage !== item.stage) {
    await db.batch([
      db.prepare(`UPDATE items SET stage = ?, updated_at = ${NOW} WHERE id = ?`).bind(body.stage, id),
      logActivity(db, id, 'stage_change', `${item.stage} → ${body.stage}`),
    ]);
  }
  return showItem(db, id);
}

// ---------- pins ----------

async function listPins(db) {
  const { results } = await db
    .prepare(
      `SELECT i.id, i.title, i.stage, i.department_id, d.icon, d.name AS department_name
       FROM pins p JOIN items i ON i.id = p.item_id JOIN departments d ON d.id = i.department_id
       WHERE i.archived = 0 ORDER BY p.created_at, p.item_id`
    )
    .all();
  return json(results);
}

async function setPin(db, id, pinned) {
  await requireItem(db, id);
  if (pinned) await db.prepare('INSERT OR IGNORE INTO pins (item_id) VALUES (?)').bind(id).run();
  else await db.prepare('DELETE FROM pins WHERE item_id = ?').bind(id).run();
  return json({ item_id: id, pinned });
}

// ---------- tasks (steps) ----------

async function addTask(db, itemId, request) {
  const body = await readBody(request);
  onlyKeys(body, ['title']);
  const title = validTitle(body.title, 'step');
  await requireItem(db, itemId);
  const { n } = await db.prepare('SELECT count(*) AS n FROM tasks WHERE item_id = ?').bind(itemId).first();
  if (n >= MAX_TASKS_PER_ITEM) throw bad(`an item can have at most ${MAX_TASKS_PER_ITEM} steps`);

  const [ins] = await db.batch([
    db
      .prepare(
        `INSERT INTO tasks (item_id, title, position)
         VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM tasks WHERE item_id = ?)) RETURNING *`
      )
      .bind(itemId, title, itemId),
    logActivity(db, itemId, 'task_added', `Added step: ${title}`),
    touchItem(db, itemId),
  ]);
  return json(taskRow(ins.results[0]), 201);
}

async function updateTask(db, taskId, request) {
  const body = await readBody(request);
  onlyKeys(body, ['done', 'move']);
  const hasDone = 'done' in body;
  const hasMove = 'move' in body;
  if (hasDone === hasMove) throw bad('send exactly one of: done, move');
  const task = await requireTask(db, taskId);

  if (hasDone) {
    if (typeof body.done !== 'boolean') throw bad('done must be true or false');
    const done = body.done ? 1 : 0;
    if (done !== task.done) {
      // Only flip if still in the old state, so concurrent double-clicks can't log twice.
      const [upd] = await db.batch([
        db.prepare('UPDATE tasks SET done = ? WHERE id = ? AND done = ? RETURNING id').bind(done, taskId, task.done),
      ]);
      if (upd.results.length) {
        await db.batch([
          logActivity(
            db,
            task.item_id,
            done ? 'task_done' : 'task_reopened',
            `${done ? 'Completed' : 'Reopened'} step: ${task.title}`
          ),
          touchItem(db, task.item_id),
        ]);
      }
    }
  } else {
    if (body.move !== 'up' && body.move !== 'down') throw bad('move must be "up" or "down"');
    const neighbour = await db
      .prepare(
        body.move === 'up'
          ? `SELECT * FROM tasks WHERE item_id = ? AND (position < ? OR (position = ? AND id < ?))
             ORDER BY position DESC, id DESC LIMIT 1`
          : `SELECT * FROM tasks WHERE item_id = ? AND (position > ? OR (position = ? AND id > ?))
             ORDER BY position, id LIMIT 1`
      )
      .bind(task.item_id, task.position, task.position, task.id)
      .first();
    if (neighbour) {
      // Swap positions; if they were equal, nudge so the order actually changes.
      const a = neighbour.position === task.position
        ? (body.move === 'up' ? task.position - 1 : task.position + 1)
        : neighbour.position;
      await db.batch([
        db.prepare('UPDATE tasks SET position = ? WHERE id = ?').bind(a, task.id),
        db.prepare('UPDATE tasks SET position = ? WHERE id = ?').bind(task.position, neighbour.id),
      ]);
    }
  }
  const t = await requireTask(db, taskId);
  return json(taskRow(t));
}

async function deleteTask(db, taskId) {
  const task = await requireTask(db, taskId);
  await db.batch([
    db.prepare('DELETE FROM tasks WHERE id = ?').bind(taskId),
    logActivity(db, task.item_id, 'task_removed', `Removed step: ${task.title}`),
    touchItem(db, task.item_id),
  ]);
  return json({ deleted: taskId });
}

// ---------- settings ----------

async function getSettings(db) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all();
  return json(Object.fromEntries(results.map((r) => [r.key, r.value])));
}

async function putSetting(db, key, request) {
  const validate = EDITABLE_SETTINGS[key];
  if (!validate) throw new HttpError(404, 'unknown or read-only setting');
  const body = await readBody(request);
  onlyKeys(body, ['value']);
  const value = validate(body.value, request);
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ${NOW})
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(key, value)
    .run();
  return json({ key, value });
}

// ---------- router ----------

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const method = request.method;
  const db = env.DB;
  const notAllowed = () => {
    throw new HttpError(405, 'method not allowed');
  };

  try {
    const [a, b, c] = parts;
    const n = parts.length;

    if (a === 'departments' && n === 1) {
      if (method === 'GET') return await listDepartments(db);
      notAllowed();
    }
    if (a === 'pins' && n === 1) {
      if (method === 'GET') return await listPins(db);
      notAllowed();
    }
    if (a === 'settings' && n === 1) {
      if (method === 'GET') return await getSettings(db);
      notAllowed();
    }
    if (a === 'settings' && n === 2) {
      if (method === 'PUT') return await putSetting(db, b, request);
      notAllowed();
    }
    if (a === 'items' && n === 1) {
      if (method === 'GET') return await listItems(db, url);
      if (method === 'POST') return await createItem(db, request);
      notAllowed();
    }
    if (a === 'items' && n >= 2) {
      const id = parseId(b, 'item id');
      if (n === 2) {
        if (method === 'GET') return await showItem(db, id);
        if (method === 'PATCH') return await updateItem(db, id, request);
        notAllowed();
      }
      if (n === 3 && c === 'pin') {
        if (method === 'PUT') return await setPin(db, id, true);
        if (method === 'DELETE') return await setPin(db, id, false);
        notAllowed();
      }
      if (n === 3 && c === 'tasks') {
        if (method === 'POST') return await addTask(db, id, request);
        notAllowed();
      }
    }
    if (a === 'tasks' && n === 2) {
      const id = parseId(b, 'step id');
      if (method === 'PATCH') return await updateTask(db, id, request);
      if (method === 'DELETE') return await deleteTask(db, id);
      notAllowed();
    }
    throw new HttpError(404, 'not found');
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}
