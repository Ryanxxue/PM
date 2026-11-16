import http from 'node:http';

const base = process.env.BASE || 'http://127.0.0.1:8080';

async function request(path, options = {}) {
  const res = await fetch(base + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

const health = await request('/api/health');
console.log('health', health);

let projectId = null;
let todoId = null;

try {
  const project = await request('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'API 测试项目', start: '2026-11-13', end: '2026-11-20', tone: 'aqua' })
  });
  projectId = project.createdId;
  console.log('created project', projectId, 'version', project.version);

  const todo = await request('/api/todos', {
    method: 'POST',
    body: JSON.stringify({
      projectId,
      title: 'API 测试待办',
      start: '2026-11-13T10:00',
      end: '2026-11-13T11:00',
      assignee: '测试'
    })
  });
  todoId = todo.createdId;
  console.log('created todo', todoId, 'version', todo.version);

  const patched = await request(`/api/todos/${todoId}`, {
    method: 'PATCH',
    body: JSON.stringify({ done: true })
  });
  const patchedTodo = patched.data.todos.find((t) => t.id === todoId);
  console.log('patched done', patchedTodo.done, 'progress', patchedTodo.progress, 'version', patched.version);

  const ssePayload = await new Promise((resolve, reject) => {
    const req = http.get(`${base}/api/events`, (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        if (buffer.includes('event: hello') && !buffer.includes('event: state')) {
          request(`/api/todos/${todoId}`, {
            method: 'PATCH',
            body: JSON.stringify({ done: false })
          }).catch(reject);
        }
        if (buffer.includes('event: state')) {
          req.destroy();
          resolve(buffer);
        }
      });
    });
    req.on('error', reject);
    setTimeout(() => { req.destroy(); reject(new Error('SSE timeout')); }, 5000);
  });
  console.log('sse received state', ssePayload.includes('event: state'), 'bytes', ssePayload.length);

  const finalState = await request('/api/state');
  const finalTodo = finalState.data.todos.find((t) => t.id === todoId);
  console.log('persisted after sse', finalTodo.done, finalTodo.progress, 'version', finalState.version);
} finally {
  if (todoId) await request(`/api/todos/${todoId}`, { method: 'DELETE' }).catch(() => {});
  if (projectId) await request(`/api/projects/${projectId}`, { method: 'DELETE' }).catch(() => {});
  const state = await request('/api/state');
  console.log('cleanup', { projects: state.data.projects.length, todos: state.data.todos.length, version: state.version });
}
