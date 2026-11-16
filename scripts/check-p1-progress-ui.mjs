import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9341;
const BASE = 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, options = {}) {
  const res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const project = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: `进度 UI ${Date.now()}`, start: '2026-11-10', end: '2026-11-20' }) });
const todo = await api('/api/todos', { method: 'POST', body: JSON.stringify({ projectId: project.createdId, title: '进度编辑验证', start: '2026-11-13T10:00', end: '2026-11-13T11:00', progress: 40 }) });
const profile = await mkdtemp(join(tmpdir(), 'pm-progress-ui-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
async function waitForDevtools() { for (let i = 0; i < 50; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return; } catch {} await sleep(200); } throw new Error('devtools'); }
await waitForDevtools();
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const target = targets.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let seq = 0; const pending = new Map(); const events = [];
ws.onmessage = (event) => { const msg = JSON.parse(event.data); if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); } else if (msg.method) events.push(msg); };
function send(method, params = {}) { const id = ++seq; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) { const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text); return res.result.value; }
async function waitFor(expression, timeout = 6000) { const start = Date.now(); while (Date.now() - start < timeout) { if (await evaluate(expression)) return true; await sleep(150); } return false; }
const results = {};
try {
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Page.navigate', { url: `${BASE}/p/a/index.html` });
  await waitFor("document.readyState === 'complete'");
  await waitFor("!!document.querySelector('.tname[data-todo-open]')");
  await evaluate("document.querySelector('.tname[data-todo-open]')?.click()");
  await waitFor("!!document.querySelector('#todoDetailForm')");
  await evaluate("document.querySelector('#todoDetailForm [name=progress]').value = '65'");
  await evaluate("document.querySelector('#todoDetailForm').requestSubmit()");
  let state = null;
  for (let i = 0; i < 25; i++) { await sleep(200); state = await api('/api/state'); if (state.data.todos.find((t) => t.id === todo.createdId)?.progress === 65) break; }
  results.progressEdited = state.data.todos.find((t) => t.id === todo.createdId)?.progress === 65;
  await evaluate(`document.querySelector('[data-check="${todo.createdId}"]')?.click()`);
  for (let i = 0; i < 25; i++) { await sleep(200); state = await api('/api/state'); if (state.data.todos.find((t) => t.id === todo.createdId)?.done) break; }
  results.done = state.data.todos.find((t) => t.id === todo.createdId)?.done === true;
  await evaluate(`document.querySelector('[data-check="${todo.createdId}"]')?.click()`);
  for (let i = 0; i < 25; i++) { await sleep(200); state = await api('/api/state'); if (!state.data.todos.find((t) => t.id === todo.createdId)?.done) break; }
  const restored = state.data.todos.find((t) => t.id === todo.createdId);
  results.restored = restored?.done === false && restored?.progress === 65;
  results.errors = events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error')).map((e) => e.method === 'Runtime.exceptionThrown' ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text) : e.params.entry.text);
  console.log(JSON.stringify(results, null, 2));
} finally {
  ws.close(); chrome.kill(); await sleep(700); await rm(profile, { recursive: true, force: true }).catch(() => {});
  await api(`/api/projects/${project.createdId}`, { method: 'DELETE' }).catch(() => {});
}
if (Object.values(results).some((v) => v === false)) process.exitCode = 1;
