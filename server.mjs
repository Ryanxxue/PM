import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { makeSeed } from './server/seed.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = process.env.PM_DB ? path.resolve(process.env.PM_DB) : path.join(DATA_DIR, 'pm.db');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL DEFAULT '',
    tone TEXT NOT NULL DEFAULT 'blue',
    owner TEXT NOT NULL DEFAULT '',
    team TEXT NOT NULL DEFAULT '',
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS todos (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,
    assignee TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'medium',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_todos_project ON todos(project_id);
  CREATE INDEX IF NOT EXISTS idx_todos_start ON todos(start);
`);

const todoColumns = db.prepare('PRAGMA table_info(todos)').all().map((c) => c.name);
if (!todoColumns.includes('progress_before_done')) {
  db.exec('ALTER TABLE todos ADD COLUMN progress_before_done INTEGER NOT NULL DEFAULT 0;');
}

const hasColumn = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
if (!hasColumn('projects', 'deleted_at')) db.exec('ALTER TABLE projects ADD COLUMN deleted_at TEXT;');
if (!hasColumn('todos', 'deleted_at')) db.exec('ALTER TABLE todos ADD COLUMN deleted_at TEXT;');
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_projects_deleted ON projects(deleted_at);
  CREATE INDEX IF NOT EXISTS idx_todos_deleted ON todos(deleted_at);
`);

const pad = (n) => String(n).padStart(2, '0');
const todayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const weekdayCN = (d = new Date()) => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];

const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?');
const setMetaStmt = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const getMeta = (key) => getMetaStmt.get(key)?.value ?? null;
const setMeta = (key, value) => setMetaStmt.run(key, String(value));

function bumpVersion() {
  const next = Number(getMeta('version') || 0) + 1;
  setMeta('version', next);
  return next;
}

function seedIfEmpty() {
  if (getMeta('initialized') === '1') return;
  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM projects').get().n);
  if (count > 0) {
    setMeta('initialized', '1');
    return;
  }
  const seed = makeSeed();
  const now = new Date().toISOString();
  const insertProject = db.prepare(`
    INSERT INTO projects (id, name, code, tone, owner, team, start, end, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertTodo = db.prepare(`
    INSERT INTO todos (id, project_id, title, start, end, done, progress, assignee, priority, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.exec('BEGIN');
  try {
    for (const p of seed.projects) {
      insertProject.run(p.id, p.name, p.code || '', p.tone || 'blue', p.owner || '', p.team || '', p.start, p.end, p.desc || '', now, now);
    }
    for (const t of seed.todos) {
      insertTodo.run(t.id, t.projectId, t.title, t.start, t.end, t.done ? 1 : 0, Number(t.progress) || 0, t.assignee || '', t.priority || 'medium', now, now);
    }
    setMeta('seedDate', seed.meta?.today || todayKey());
    setMeta('version', '1');
    setMeta('initialized', '1');
    db.exec('COMMIT');
    console.log(`[db] seeded ${seed.projects.length} projects / ${seed.todos.length} todos`);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

seedIfEmpty();

function readTrash() {
  const projects = db.prepare('SELECT * FROM projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id').all().map((p) => ({
    id: p.id,
    name: p.name,
    code: p.code,
    tone: p.tone,
    owner: p.owner,
    team: p.team,
    start: p.start,
    end: p.end,
    desc: p.description,
    deletedAt: p.deleted_at
  }));
  const todos = db.prepare(`
    SELECT t.*, p.name AS project_name FROM todos t
    LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.deleted_at IS NOT NULL
    ORDER BY t.deleted_at DESC, t.id
  `).all().map((t) => ({
    id: t.id,
    projectId: t.project_id,
    projectName: t.project_name || '（项目已删除）',
    title: t.title,
    start: t.start,
    end: t.end,
    done: Boolean(t.done),
    progress: Number(t.progress),
    assignee: t.assignee,
    priority: t.priority,
    deletedAt: t.deleted_at
  }));
  return { projects, todos };
}

function readState() {
  const projects = db.prepare('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY created_at, id').all().map((p) => ({
    id: p.id,
    name: p.name,
    code: p.code,
    tone: p.tone,
    owner: p.owner,
    team: p.team,
    start: p.start,
    end: p.end,
    desc: p.description
  }));
  const todos = db.prepare('SELECT * FROM todos WHERE deleted_at IS NULL ORDER BY start, id').all().map((t) => ({
    id: t.id,
    projectId: t.project_id,
    title: t.title,
    start: t.start,
    end: t.end,
    done: Boolean(t.done),
    progress: Number(t.progress),
    progressBeforeDone: Number(t.progress_before_done || 0),
    assignee: t.assignee,
    priority: t.priority
  }));
  return {
    version: Number(getMeta('version') || 0),
    data: {
      meta: {
        today: todayKey(),
        weekday: weekdayCN(),
        seedDate: getMeta('seedDate') || todayKey()
      },
      projects,
      todos,
      trash: readTrash()
    }
  };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;
const requireString = (value, name) => {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${name} is required`);
  return value.trim();
};
const optionalString = (value) => (typeof value === 'string' ? value.trim() : '');

function normalizeDate(value, name, dateOnly = false) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${name} is required`);
  const raw = value.trim();
  if (dateOnly) {
    if (!DATE_ONLY_RE.test(raw)) throw new HttpError(400, `${name} must be YYYY-MM-DD`);
    const [y, m, d] = raw.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
      throw new HttpError(400, `${name} is not a valid date`);
    }
    return raw;
  }
  if (!DATE_TIME_RE.test(raw)) throw new HttpError(400, `${name} must be YYYY-MM-DDTHH:mm`);
  const [datePartValue, timePart] = raw.split('T');
  const [y, m, d] = datePartValue.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  const dt = new Date(y, m - 1, d, hh, mm);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d || dt.getHours() !== hh || dt.getMinutes() !== mm) {
    throw new HttpError(400, `${name} is not a valid date/time`);
  }
  return `${datePartValue}T${pad(hh)}:${pad(mm)}`;
}
const requireDate = (value, name, dateOnly = false) => normalizeDate(value, name, dateOnly);
const datePart = (value) => String(value).slice(0, 10);
const timeValue = (value) => {
  const [d, t = '00:00'] = String(value).split('T');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh || 0, mm || 0);
};
const assertRange = (start, end) => {
  if (timeValue(end) < timeValue(start)) throw new HttpError(400, 'end must not be before start');
};
const dayDiff = (a, b) => Math.round((timeValue(a) - timeValue(b)) / 86400000);
function shiftDateValue(value, days) {
  const [datePartValue, timePart] = String(value).split('T');
  const [y, m, d] = datePartValue.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  const next = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  return timePart ? `${next}T${timePart}` : next;
}
function getProjectOrThrow(projectId) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId);
  if (!project) throw new HttpError(400, 'project not found');
  return project;
}
function assertTodoWithinProject(projectId, start, end) {
  const project = getProjectOrThrow(projectId);
  if (datePart(start) < project.start || datePart(end) > project.end) {
    throw new HttpError(400, `待办时段需在项目「${project.name}」的 ${project.start} 至 ${project.end} 内`);
  }
  return project;
}
function assertProjectContainsTodos(projectId, start, end) {
  const bad = db.prepare('SELECT title, start, end FROM todos WHERE project_id = ? AND deleted_at IS NULL').all(projectId)
    .find((t) => datePart(t.start) < start || datePart(t.end) > end);
  if (bad) throw new HttpError(400, `项目时段需包含待办「${bad.title}」`);
}

function createProject(body) {
  const name = requireString(body.name, 'name');
  const start = requireDate(body.start, 'start', true);
  const end = requireDate(body.end, 'end', true);
  assertRange(start, end);
  const tone = ['blue', 'orange', 'aqua', 'violet'].includes(body.tone) ? body.tone : 'blue';
  const id = `p_${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO projects (id, name, code, tone, owner, team, start, end, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, 'NEW', tone, optionalString(body.owner), optionalString(body.team), start, end, optionalString(body.desc), now, now);
  bumpVersion();
  return id;
}

function updateProject(id, body) {
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  if (!existing) throw new HttpError(404, 'project not found');
  const shiftTodos = body.shiftTodos === true;
  if (shiftTodos && (!('start' in body) || !('end' in body))) {
    throw new HttpError(400, 'shiftTodos requires both start and end');
  }
  const nextStart = 'start' in body ? requireDate(body.start, 'start', true) : existing.start;
  const nextEnd = 'end' in body ? requireDate(body.end, 'end', true) : existing.end;
  assertRange(nextStart, nextEnd);
  let delta = 0;
  let todosToShift = [];
  if (shiftTodos) {
    delta = dayDiff(nextStart, existing.start);
    if (dayDiff(nextEnd, existing.end) !== delta) {
      throw new HttpError(400, 'shiftTodos requires start and end to move by the same number of days');
    }
    todosToShift = db.prepare('SELECT id, title, start, end FROM todos WHERE project_id = ? AND deleted_at IS NULL').all(id);
    for (const todo of todosToShift) {
      const shiftedStart = shiftDateValue(todo.start, delta);
      const shiftedEnd = shiftDateValue(todo.end, delta);
      if (datePart(shiftedStart) < nextStart || datePart(shiftedEnd) > nextEnd) {
        throw new HttpError(400, `项目时段需包含待办「${todo.title}」`);
      }
    }
  } else if ('start' in body || 'end' in body) {
    assertProjectContainsTodos(id, nextStart, nextEnd);
  }
  const fields = [];
  const values = [];
  const set = (column, value) => { fields.push(`${column} = ?`); values.push(value); };
  if ('name' in body) set('name', requireString(body.name, 'name'));
  if ('start' in body) set('start', nextStart);
  if ('end' in body) set('end', nextEnd);
  if ('tone' in body) set('tone', ['blue', 'orange', 'aqua', 'violet'].includes(body.tone) ? body.tone : 'blue');
  if ('owner' in body) set('owner', optionalString(body.owner));
  if ('team' in body) set('team', optionalString(body.team));
  if ('desc' in body) set('description', optionalString(body.desc));
  if (!fields.length) return;
  const now = new Date().toISOString();
  set('updated_at', now);
  values.push(id);
  if (shiftTodos) {
    db.exec('BEGIN');
    try {
      db.prepare(`UPDATE projects SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      const updateTodo = db.prepare('UPDATE todos SET start = ?, end = ?, updated_at = ? WHERE id = ?');
      for (const todo of todosToShift) {
        updateTodo.run(shiftDateValue(todo.start, delta), shiftDateValue(todo.end, delta), now, todo.id);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } else {
    db.prepare(`UPDATE projects SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  }
  bumpVersion();
}

function trashProject(id) {
  const existing = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing) throw new HttpError(404, 'project not found');
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
    db.prepare('UPDATE todos SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL').run(now, now, id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  bumpVersion();
}

function createTodo(body) {
  const title = requireString(body.title, 'title');
  const projectId = requireString(body.projectId, 'projectId');
  const start = requireDate(body.start, 'start');
  const end = requireDate(body.end, 'end');
  assertRange(start, end);
  assertTodoWithinProject(projectId, start, end);
  const id = `t_${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const priority = ['high', 'medium', 'low'].includes(body.priority) ? body.priority : 'medium';
  const progress = Math.max(0, Math.min(100, Number(body.progress) || 0));
  const done = body.done === true || progress >= 100;
  db.prepare(`
    INSERT INTO todos (id, project_id, title, start, end, done, progress, progress_before_done, assignee, priority, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, projectId, title, start, end, done ? 1 : 0, done ? 100 : progress, 0, optionalString(body.assignee), priority, now, now);
  bumpVersion();
  return id;
}

function updateTodo(id, body) {
  const existing = db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
  if (!existing) throw new HttpError(404, 'todo not found');
  const nextProjectId = 'projectId' in body ? requireString(body.projectId, 'projectId') : existing.project_id;
  const nextStart = 'start' in body ? requireDate(body.start, 'start') : existing.start;
  const nextEnd = 'end' in body ? requireDate(body.end, 'end') : existing.end;
  assertRange(nextStart, nextEnd);
  assertTodoWithinProject(nextProjectId, nextStart, nextEnd);
  const fields = [];
  const values = [];
  const set = (column, value) => { fields.push(`${column} = ?`); values.push(value); };
  if ('title' in body) set('title', requireString(body.title, 'title'));
  if ('projectId' in body) set('project_id', nextProjectId);
  if ('start' in body) set('start', nextStart);
  if ('end' in body) set('end', nextEnd);
  if ('assignee' in body) set('assignee', optionalString(body.assignee));
  if ('priority' in body) set('priority', ['high', 'medium', 'low'].includes(body.priority) ? body.priority : 'medium');
  if ('done' in body) {
    const done = Boolean(body.done);
    const progress = done ? 100 : (existing.done ? Number(existing.progress_before_done) || 0 : Number(existing.progress) || 0);
    set('done', done ? 1 : 0);
    set('progress', progress);
    if (done && !existing.done) set('progress_before_done', Number(existing.progress) || 0);
    if (!done && existing.done) set('progress_before_done', 0);
  } else if ('progress' in body) {
    const progress = Math.max(0, Math.min(100, Number(body.progress) || 0));
    set('progress', progress);
    set('done', progress >= 100 ? 1 : 0);
    if (progress >= 100 && !existing.done) set('progress_before_done', Number(existing.progress) || 0);
  }
  if (!fields.length) return;
  set('updated_at', new Date().toISOString());
  values.push(id);
  db.prepare(`UPDATE todos SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  bumpVersion();
}

function trashTodo(id) {
  const existing = db.prepare('SELECT id FROM todos WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing) throw new HttpError(404, 'todo not found');
  const now = new Date().toISOString();
  db.prepare('UPDATE todos SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
  bumpVersion();
}

function restoreFromTrash(body) {
  const type = body.type;
  const id = requireString(body.id, 'id');
  const now = new Date().toISOString();
  if (type === 'project') {
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NOT NULL').get(id);
    if (!project) throw new HttpError(404, '回收站里没有这个项目');
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE projects SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, id);
      db.prepare('UPDATE todos SET deleted_at = NULL, updated_at = ? WHERE project_id = ? AND deleted_at = ?').run(now, id, project.deleted_at);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } else if (type === 'todo') {
    const todo = db.prepare('SELECT * FROM todos WHERE id = ? AND deleted_at IS NOT NULL').get(id);
    if (!todo) throw new HttpError(404, '回收站里没有这条待办');
    const owner = db.prepare('SELECT name, deleted_at FROM projects WHERE id = ?').get(todo.project_id);
    if (!owner) throw new HttpError(400, '所属项目已被彻底删除，无法恢复');
    if (owner.deleted_at) throw new HttpError(400, `所属项目「${owner.name}」还在回收站，请先恢复项目`);
    db.prepare('UPDATE todos SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, id);
  } else {
    throw new HttpError(400, 'type must be project or todo');
  }
  bumpVersion();
}

function purgeFromTrash(body) {
  if (body.all === true) {
    db.prepare('DELETE FROM projects WHERE deleted_at IS NOT NULL').run();
    db.prepare('DELETE FROM todos WHERE deleted_at IS NOT NULL').run();
    bumpVersion();
    return;
  }
  const type = body.type;
  const id = requireString(body.id, 'id');
  const result = type === 'project'
    ? db.prepare('DELETE FROM projects WHERE id = ? AND deleted_at IS NOT NULL').run(id)
    : type === 'todo'
      ? db.prepare('DELETE FROM todos WHERE id = ? AND deleted_at IS NOT NULL').run(id)
      : null;
  if (!result) throw new HttpError(400, 'type must be project or todo');
  if (!result.changes) throw new HttpError(404, '回收站里没有这条记录');
  bumpVersion();
}

function requireVersion(req) {
  const raw = req.headers['if-match'];
  if (raw == null) return;
  const expected = Number(String(raw).replace(/^W\//, '').replace(/^"|"$/g, ''));
  if (!Number.isInteger(expected) || expected < 0) throw new HttpError(400, 'invalid If-Match');
  const current = Number(getMeta('version') || 0);
  if (expected !== current) {
    const err = new HttpError(409, '数据已被其他页面更新，请刷新后重试');
    err.state = readState();
    throw err;
  }
}

const clients = new Set();
function broadcast(state) {
  const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch { clients.delete(res); }
  }
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new HttpError(413, 'body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new HttpError(400, 'invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function handleEvents(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(`event: hello\ndata: ${JSON.stringify({ version: Number(getMeta('version') || 0) })}\n\n`);
  clients.add(res);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* ignore */ }
  }, 25000);
  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function serveFile(filePath, req, res) {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(filePath).pipe(res);
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end('Method Not Allowed');
  }
  if (pathname === '/') {
    res.writeHead(302, { Location: '/p/a/index.html' });
    return res.end();
  }
  let rel = pathname;
  if (rel.endsWith('/')) rel += 'index.html';
  if (rel.startsWith('/data/') || rel.startsWith('/server/') || rel.startsWith('/scripts/') || rel.startsWith('/public/') || rel === '/server.mjs' || rel === '/package.json') {
    res.writeHead(404);
    return res.end('Not Found');
  }
  const filePath = path.resolve(ROOT, `.${rel}`);
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  let stat;
  try { stat = statSync(filePath); } catch {
    res.writeHead(404);
    return res.end('Not Found');
  }
  if (stat.isDirectory()) {
    const indexPath = path.join(filePath, 'index.html');
    if (existsSync(indexPath)) return serveFile(indexPath, req, res);
    res.writeHead(404);
    return res.end('Not Found');
  }
  return serveFile(filePath, req, res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);
  try {
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    if (pathname === '/api/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, db: 'sqlite', version: Number(getMeta('version') || 0) });
    }
    if (pathname === '/api/state' && req.method === 'GET') {
      return json(res, 200, readState());
    }
    if (pathname === '/api/trash' && req.method === 'GET') {
      return json(res, 200, { version: Number(getMeta('version') || 0), trash: readTrash() });
    }
    if (pathname === '/api/trash/restore' && req.method === 'POST') {
      const body = await readBody(req);
      restoreFromTrash(body);
      const state = readState();
      broadcast(state);
      return json(res, 200, state);
    }
    if (pathname === '/api/trash/purge' && req.method === 'POST') {
      const body = await readBody(req);
      purgeFromTrash(body);
      const state = readState();
      broadcast(state);
      return json(res, 200, state);
    }
    if (pathname === '/api/events' && req.method === 'GET') {
      return handleEvents(req, res);
    }
    if (pathname === '/api/projects' && req.method === 'POST') {
      const body = await readBody(req);
      const createdId = createProject(body);
      const state = readState();
      broadcast(state);
      return json(res, 201, { ...state, createdId });
    }
    const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (projectMatch) {
      const id = projectMatch[1];
      if (req.method === 'PATCH') {
        const body = await readBody(req);
        requireVersion(req);
        updateProject(id, body);
        const state = readState();
        broadcast(state);
        return json(res, 200, state);
      }
      if (req.method === 'DELETE') {
        requireVersion(req);
        trashProject(id);
        const state = readState();
        broadcast(state);
        return json(res, 200, state);
      }
    }
    if (pathname === '/api/todos' && req.method === 'POST') {
      const body = await readBody(req);
      const createdId = createTodo(body);
      const state = readState();
      broadcast(state);
      return json(res, 201, { ...state, createdId });
    }
    const todoMatch = pathname.match(/^\/api\/todos\/([^/]+)$/);
    if (todoMatch) {
      const id = todoMatch[1];
      if (req.method === 'PATCH') {
        const body = await readBody(req);
        requireVersion(req);
        updateTodo(id, body);
        const state = readState();
        broadcast(state);
        return json(res, 200, state);
      }
      if (req.method === 'DELETE') {
        requireVersion(req);
        trashTodo(id);
        const state = readState();
        broadcast(state);
        return json(res, 200, state);
      }
    }
    if (pathname.startsWith('/api/')) {
      return json(res, 404, { error: 'Not found' });
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    if (!res.headersSent) json(res, status, err.status === 409 && err.state ? { error: err.message, ...err.state } : { error: err.message || 'Server error' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[pm] running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`[pm] sqlite: ${DB_PATH}`);
});

const shutdown = () => {
  try { db.close(); } catch { /* ignore */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
