import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9340;
const BASE = process.env.BASE || 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, options = {}) {
  const res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const marker = `P1 UI ${Date.now()}`;
const project = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: marker, start: '2026-11-10', end: '2026-11-20', owner: '原负责人', team: '测试团队', desc: '编辑验证', tone: 'blue' }) });
const projectId = project.createdId;
const labelTodo = await api('/api/todos', { method: 'POST', body: JSON.stringify({ projectId, title: '六个汉字测试', start: '2026-11-13T10:00', end: '2026-11-13T11:00', progress: 40 }) });
await api('/api/todos', { method: 'POST', body: JSON.stringify({ projectId, title: '已完成', start: '2026-11-13T12:00', end: '2026-11-13T13:00', done: true }) });

const profile = await mkdtemp(join(tmpdir(), 'pm-p1-ui-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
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
  } else if (msg.method) events.push(msg);
};
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed');
  return res.result.value;
}
async function waitFor(expression, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(expression)) return true;
    await sleep(150);
  }
  return false;
}

const results = {};
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.navigate', { url: `${BASE}/p/a/index.html` });
  await waitFor("document.readyState === 'complete'");
  await waitFor(`document.body.innerText.includes(${JSON.stringify(marker)})`);

  results.initialPrimary = await evaluate("document.querySelector('#primaryAction')?.textContent.trim()");
  results.initialTodayAction = await evaluate("document.querySelector('#todayAction')?.textContent.trim()");
  results.projectProgress = await evaluate("document.querySelector('.grow.project .progress-cell')?.textContent.trim()");
  results.labelTodoId = labelTodo.createdId;
  const labelCheck = await evaluate(`(() => {
    const bar = document.querySelector('.todo-bar[data-todo-open="${labelTodo.createdId}"]');
    const label = bar?.querySelector('.bar-label');
    const day = document.querySelector('.day');
    if (!bar || !label || !day) return { found: false, bar: !!bar, label: !!label, day: !!day, bars: [...document.querySelectorAll('.todo-bar')].map((x) => x.dataset.todoOpen), labels: [...document.querySelectorAll('.bar-label')].map((x) => x.textContent) };
    const br = bar.getBoundingClientRect();
    const lr = label.getBoundingClientRect();
    return {
      found: true,
      text: label.textContent,
      dayWidth: day.getBoundingClientRect().width,
      barWidth: br.width,
      labelWidth: lr.width,
      fits: label.scrollWidth <= label.clientWidth + 1,
      inside: lr.left >= br.left - 1 && lr.right <= br.right + 1
    };
  })()`);
  results.label = labelCheck;
  results.labelText = labelCheck.text;
  results.labelFits = labelCheck.fits;
  results.labelInside = labelCheck.inside;
  results.dayWidth = labelCheck.dayWidth;

  await evaluate("document.querySelector('[data-project-edit]')?.click()");
  await waitFor("!!document.querySelector('#projectForm')");
  results.editModal = await evaluate(`({
    title: document.querySelector('#projectForm .modal-head h3')?.textContent,
    owner: document.querySelector('#projectForm [name=owner]')?.value,
    team: document.querySelector('#projectForm [name=team]')?.value,
    desc: document.querySelector('#projectForm [name=desc]')?.value,
    hasDelete: !!document.querySelector('#projectForm [data-delete-project]')
  })`);
  const editedName = `${marker} 已编辑`;
  await evaluate(`(() => {
    const f = document.querySelector('#projectForm');
    f.querySelector('[name=name]').value = ${JSON.stringify(editedName)};
    f.querySelector('[name=owner]').value = '新负责人';
    f.requestSubmit();
    return true;
  })()`);
  let edited = null;
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    const state = await api('/api/state');
    edited = state.data.projects.find((p) => p.id === projectId);
    if (edited?.name === editedName) break;
  }
  results.editPersisted = edited?.name === editedName && edited?.owner === '新负责人';
  results.editModalClosed = !(await evaluate("!!document.querySelector('#projectForm')"));

  await evaluate("document.querySelector('[data-day-shift=\"7\"]')?.click()");
  await sleep(250);
  results.nextWeekTitle = await evaluate("document.querySelector('#todayTitle')?.innerText");
  results.nextWeekSelected = await evaluate("document.querySelector('.wd.selected')?.dataset.selectDate");
  await evaluate("document.querySelector('[data-day-today]')?.click()");
  await sleep(250);
  results.todayTitle = await evaluate("document.querySelector('#todayTitle')?.innerText");
  await evaluate("document.querySelector('[data-select-date=\"2026-11-14\"]')?.click()");
  await sleep(250);
  results.pickedDateTitle = await evaluate("document.querySelector('#todayTitle')?.innerText");

  await evaluate("window.confirm = () => true");
  await evaluate("document.querySelector('[data-project-edit]')?.click()");
  await waitFor("!!document.querySelector('#projectForm')");
  await evaluate("document.querySelector('#projectForm [data-delete-project]')?.click()");
  await waitFor("!document.querySelector('#projectForm')");
  await sleep(500);
  const finalState = await api('/api/state');
  results.deleteCascade = !finalState.data.projects.some((p) => p.id === projectId) && !finalState.data.todos.some((t) => t.projectId === projectId);
  results.emptyPrimary = await evaluate("document.querySelector('#primaryAction')?.textContent.trim()");
  results.emptyTodayAction = await evaluate("document.querySelector('#todayAction')?.textContent.trim()");
  results.emptyState = await evaluate("!!document.querySelector('.empty-state')");

  results.errors = events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error')).map((e) => e.method === 'Runtime.exceptionThrown' ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text) : e.params.entry.text);
  console.log(JSON.stringify(results, null, 2));
} finally {
  ws.close();
  chrome.kill();
  await sleep(700);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  const state = await api('/api/state').catch(() => null);
  if (state?.data?.projects?.some((p) => p.id === projectId)) await api(`/api/projects/${projectId}`, { method: 'DELETE' }).catch(() => {});
}
if (Object.values(results).some((v) => v === false)) process.exitCode = 1;
