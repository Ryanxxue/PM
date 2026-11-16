import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9336;
const BASE = 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, options = {}) {
  const res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const profile = await mkdtemp(join(tmpdir(), 'pm-empty-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'
], { stdio: 'ignore' });

async function waitForDevtools() {
  for (let i = 0; i < 50; i++) {
    try { const res = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (res.ok) return; } catch {}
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
await waitFor("!!document.querySelector('.empty-state')", 6000);
await sleep(400);

const initial = await evaluate(`({
  empty: !!document.querySelector('.empty-state'),
  emptyText: document.querySelector('.empty-state')?.innerText || '',
  projects: document.querySelectorAll('#projectList .pitem').length,
  stats: document.querySelector('#stats')?.innerText.replace(/\\n/g, ' ') || '',
  tasks: document.querySelectorAll('.task').length,
  rows: document.querySelectorAll('.grow').length
})`);

await evaluate("document.querySelector('.empty-state [data-new-project]')?.click()");
await waitFor("!!document.querySelector('#projectForm')");
const modalOpened = await evaluate("!!document.querySelector('#projectForm')");
const projectName = `空库测试项目-${Date.now()}`;
await evaluate(`(() => {
  const f = document.querySelector('#projectForm');
  f.querySelector('[name=name]').value = ${JSON.stringify(projectName)};
  f.querySelector('[name=start]').value = '2026-11-13';
  f.querySelector('[name=end]').value = '2026-11-20';
  f.querySelector('[name=tone]').value = 'blue';
  f.requestSubmit();
  return true;
})()`);

let createdProject = null;
for (let i = 0; i < 20; i++) {
  await sleep(200);
  const state = await api('/api/state');
  createdProject = state.data.projects.find((p) => p.name === projectName);
  if (createdProject) break;
}
const afterCreate = await evaluate(`({
  empty: !!document.querySelector('.empty-state'),
  visible: document.body.innerText.includes(${JSON.stringify(projectName)}),
  projects: document.querySelectorAll('#projectList .pitem').length,
  rows: document.querySelectorAll('.grow').length
})`);

if (createdProject) await api(`/api/projects/${createdProject.id}`, { method: 'DELETE' });
await waitFor("!!document.querySelector('.empty-state')", 5000);
const afterDelete = await evaluate(`({
  empty: !!document.querySelector('.empty-state'),
  visible: document.body.innerText.includes(${JSON.stringify(projectName)})
})`);
const finalState = await api('/api/state');

const errors = events
  .filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error'))
  .map((e) => e.method === 'Runtime.exceptionThrown'
    ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text || 'exception')
    : e.params.entry.text);

console.log(JSON.stringify({
  initial,
  modalOpened,
  createdProject: Boolean(createdProject),
  afterCreate,
  afterDelete,
  final: { projects: finalState.data.projects.length, todos: finalState.data.todos.length, version: finalState.version },
  errors
}, null, 2));

ws.close();
chrome.kill();
await sleep(900);
await rm(profile, { recursive: true, force: true }).catch(() => {});
