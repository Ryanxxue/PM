import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const BASE = process.env.BASE || 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, options = {}) {
  const res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
  return json;
}

// 先造一条只存在于数据库的数据，用来证明页面读的是 API 而不是静态 fallback
const marker = `API可见性-${Date.now()}`;
const testProject = await api('/api/projects', {
  method: 'POST',
  body: JSON.stringify({ name: marker, start: '2026-11-13', end: '2026-11-13', tone: 'violet' })
});
const testTodo = await api('/api/todos', {
  method: 'POST',
  body: JSON.stringify({
    projectId: testProject.createdId,
    title: `${marker}-待办`,
    start: '2026-11-13T19:00',
    end: '2026-11-13T20:00',
    assignee: 'API'
  })
});

const profile = await mkdtemp(join(tmpdir(), 'pm-a-api-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'
], { stdio: 'ignore' });

async function waitForDevtools() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome DevTools did not start');
}

await waitForDevtools();
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const target = targets.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  } else if (msg.method) {
    events.push(msg);
  }
};
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'Evaluation failed');
  return res.result.value;
}
async function waitFor(expression, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(expression)) return true;
    await sleep(150);
  }
  return false;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Page.navigate', { url: `${BASE}/p/a/index.html` });
await waitFor("document.readyState === 'complete'");
await waitFor("document.querySelectorAll('#projectList .pitem').length >= 2", 6000);
await sleep(600);

const initial = await evaluate(`({
  title: document.title,
  projects: document.querySelectorAll('#projectList .pitem').length,
  rows: document.querySelectorAll('.grow').length,
  tasks: document.querySelectorAll('.task').length,
  hasMarker: document.body.innerText.includes(${JSON.stringify(marker)}),
  hasApiTodo: document.body.innerText.includes(${JSON.stringify(marker + '-待办')}),
  hasModal: !!document.querySelector('#modalRoot .modal')
})`);

const checkId = await evaluate("document.querySelector('.check:not(.done)')?.dataset.check || ''");
await evaluate(`document.querySelector('[data-check="${checkId}"]')?.click()`);
await sleep(700);
const afterToggle = await api('/api/state');
const toggledTodo = afterToggle.data.todos.find((t) => t.id === checkId);
const togglePersisted = Boolean(toggledTodo?.done);
await evaluate(`document.querySelector('[data-check="${checkId}"]')?.click()`);
await sleep(700);
const afterRevert = await api('/api/state');
const revertedTodo = afterRevert.data.todos.find((t) => t.id === checkId);
const revertPersisted = revertedTodo?.done === false;

await evaluate("document.querySelector('#primaryAction')?.click()");
await waitFor("!!document.querySelector('#todoForm')");
const modalOpened = await evaluate("!!document.querySelector('#todoForm')");
const createdTitle = `CDP测试待办-${Date.now()}`;
await evaluate(`(() => {
  const f = document.querySelector('#todoForm');
  f.querySelector('[name=title]').value = ${JSON.stringify(createdTitle)};
  f.querySelector('[name=start]').value = '2026-11-13T19:00';
  f.querySelector('[name=end]').value = '2026-11-13T20:00';
  f.querySelector('[name=assignee]').value = 'CDP';
  f.requestSubmit();
  return true;
})()`);
let createdTodo = null;
for (let i = 0; i < 20; i++) {
  await sleep(200);
  const state = await api('/api/state');
  createdTodo = state.data.todos.find((t) => t.title === createdTitle);
  if (createdTodo) break;
}
const modalClosed = !(await evaluate("!!document.querySelector('#todoForm')"));
await sleep(500);
const createdVisible = await evaluate(`document.body.innerText.includes(${JSON.stringify(createdTitle)})`);

await evaluate("document.querySelector('.tname[data-todo-open]')?.click()");
await waitFor("!!document.querySelector('#todoDetailForm')");
const detail = await evaluate(`({
  open: !!document.querySelector('#todoDetailForm'),
  title: document.querySelector('#todoDetailForm [name=title]')?.value || '',
  hasDelete: !!document.querySelector('#todoDetailForm [data-delete-todo]')
})`);
await evaluate("document.querySelector('#todoDetailForm [data-close]')?.click()");
await sleep(200);
const detailClosed = !(await evaluate("!!document.querySelector('#todoDetailForm')"));


await evaluate("document.querySelector('[data-new-project]')?.click()");
await waitFor("!!document.querySelector('#projectForm')");
const projectModalOpened = await evaluate("!!document.querySelector('#projectForm')");
const createdProjectName = `CDP测试项目-${Date.now()}`;
await evaluate(`(() => {
  const f = document.querySelector('#projectForm');
  f.querySelector('[name=name]').value = ${JSON.stringify(createdProjectName)};
  f.querySelector('[name=start]').value = '2026-11-13';
  f.querySelector('[name=end]').value = '2026-11-20';
  f.querySelector('[name=tone]').value = 'aqua';
  f.requestSubmit();
  return true;
})()`);
let createdProject = null;
for (let i = 0; i < 20; i++) {
  await sleep(200);
  const state = await api('/api/state');
  createdProject = state.data.projects.find((p) => p.name === createdProjectName);
  if (createdProject) break;
}
const projectModalClosed = !(await evaluate("!!document.querySelector('#projectForm')"));
const projectVisible = await evaluate(`document.body.innerText.includes(${JSON.stringify(createdProjectName)})`);
if (createdProject) await api(`/api/projects/${createdProject.id}`, { method: 'DELETE' });
await sleep(600);
const projectGone = !(await evaluate(`document.body.innerText.includes(${JSON.stringify(createdProjectName)})`));

if (createdTodo) await api(`/api/todos/${createdTodo.id}`, { method: 'DELETE' });
await api(`/api/todos/${testTodo.createdId}`, { method: 'DELETE' });
await api(`/api/projects/${testProject.createdId}`, { method: 'DELETE' });
await sleep(600);
const markerGone = !(await evaluate(`document.body.innerText.includes(${JSON.stringify(marker)})`));

const errors = events
  .filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error'))
  .map((e) => e.method === 'Runtime.exceptionThrown'
    ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text || 'exception')
    : e.params.entry.text);

console.log(JSON.stringify({
  initial,
  checkId,
  togglePersisted,
  revertPersisted,
  modalOpened,
  createdTodo: Boolean(createdTodo),
  modalClosed,
  createdVisible,
  detail,
  detailClosed,
  projectModalOpened,
  projectModalClosed,
  projectVisible,
  projectGone,
  markerGone,
  errors
}, null, 2));

ws.close();
chrome.kill();
await sleep(900);
await rm(profile, { recursive: true, force: true }).catch(() => {});
