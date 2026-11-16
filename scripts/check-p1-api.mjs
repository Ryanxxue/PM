const BASE = process.env.BASE || 'http://127.0.0.1:8080';
async function raw(path, options = {}) {
  const res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}
async function ok(path, options = {}) {
  const { res, json } = await raw(path, options);
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json;
}
const results = {};
let projectId = null;
let todoId = null;
try {
  const badDate = await raw('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'bad-date', start: '2026-02-30', end: '2026-03-02' }) });
  results.invalidDateRejected = badDate.res.status === 400;

  const created = await ok('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'P1 校验项目', start: '2026-11-13', end: '2026-11-20', tone: 'blue' }) });
  projectId = created.createdId;
  results.createdProject = Boolean(projectId);

  const outside = await raw('/api/todos', { method: 'POST', body: JSON.stringify({ projectId, title: '越界', start: '2026-11-21T10:00', end: '2026-11-21T11:00' }) });
  results.outsideProjectRejected = outside.res.status === 400;

  const todo = await ok('/api/todos', { method: 'POST', body: JSON.stringify({ projectId, title: '进度恢复', start: '2026-11-14T10:00', end: '2026-11-14T11:00', progress: 40 }) });
  todoId = todo.createdId;
  results.createdProgress = todo.data.todos.find((t) => t.id === todoId)?.progress === 40;

  const done = await ok(`/api/todos/${todoId}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  results.doneProgress = done.data.todos.find((t) => t.id === todoId)?.progress === 100;
  results.doneStoredPrevious = done.data.todos.find((t) => t.id === todoId)?.progressBeforeDone === 40;

  const undone = await ok(`/api/todos/${todoId}`, { method: 'PATCH', body: JSON.stringify({ done: false }) });
  results.restoredProgress = undone.data.todos.find((t) => t.id === todoId)?.progress === 40;

  const shifted = await ok(`/api/projects/${projectId}`, { method: 'PATCH', body: JSON.stringify({ start: '2026-11-14', end: '2026-11-21', shiftTodos: true }) });
  const shiftedProject = shifted.data.projects.find((p) => p.id === projectId);
  const shiftedTodo = shifted.data.todos.find((t) => t.id === todoId);
  results.projectShift = shiftedProject?.start === '2026-11-14' && shiftedTodo?.start.startsWith('2026-11-15');

  const badShift = await raw(`/api/projects/${projectId}`, { method: 'PATCH', body: JSON.stringify({ start: '2026-11-15', end: '2026-11-21', shiftTodos: true }) });
  results.unequalProjectShiftRejected = badShift.res.status === 400;

  const shorten = await raw(`/api/projects/${projectId}`, { method: 'PATCH', body: JSON.stringify({ end: '2026-11-13' }) });
  results.shortenRejected = shorten.res.status === 400;

  const current = await ok('/api/state');
  const staleVersion = current.version;
  const extra = await ok('/api/projects', { method: 'POST', body: JSON.stringify({ name: '并发占位', start: '2026-11-13', end: '2026-11-14' }) });
  const stale = await raw(`/api/projects/${projectId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': String(staleVersion) }, body: JSON.stringify({ name: '不应写入' }) });
  results.staleWriteRejected = stale.res.status === 409;
  results.staleResponseHasState = Boolean(stale.json.data && stale.json.version > staleVersion);
  await ok(`/api/projects/${extra.createdId}`, { method: 'DELETE' });

  const deleted = await ok(`/api/projects/${projectId}`, { method: 'DELETE' });
  results.cascadeDelete = !deleted.data.projects.some((p) => p.id === projectId) && !deleted.data.todos.some((t) => t.id === todoId);
  projectId = null;
  todoId = null;
} finally {
  if (todoId) await raw(`/api/todos/${todoId}`, { method: 'DELETE' });
  if (projectId) await raw(`/api/projects/${projectId}`, { method: 'DELETE' });
}
const final = await ok('/api/state');
results.final = { projects: final.data.projects.length, todos: final.data.todos.length, version: final.version };
console.log(JSON.stringify(results, null, 2));
if (Object.values(results).some((v) => v === false)) process.exitCode = 1;
