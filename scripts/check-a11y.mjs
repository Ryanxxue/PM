import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9342;
const BASE = 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, options = {}) {
  const res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const project = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: `A11y ${Date.now()}`, start: '2026-11-10', end: '2026-11-20', owner: '测试', desc: '可访问性验证' }) });
const todo = await api('/api/todos', { method: 'POST', body: JSON.stringify({ projectId: project.createdId, title: '键盘打开待办', start: '2026-11-13T10:00', end: '2026-11-13T11:00', progress: 30 }) });
const profile = await mkdtemp(join(tmpdir(), 'pm-a11y-'));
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
  await waitFor("!!document.querySelector('.project-bar[role=button]')");

  results.toastLive = await evaluate(`({
    role: document.querySelector('#toast')?.getAttribute('role'),
    live: document.querySelector('#toast')?.getAttribute('aria-live')
  })`);
  results.projectBar = await evaluate(`({
    role: document.querySelector('.project-bar')?.getAttribute('role'),
    tabindex: document.querySelector('.project-bar')?.getAttribute('tabindex'),
    label: document.querySelector('.project-bar')?.getAttribute('aria-label')
  })`);
  results.weekCurrent = await evaluate("document.querySelector('.wd.selected')?.getAttribute('aria-current')");
  results.checkPressed = await evaluate("document.querySelector('.check')?.getAttribute('aria-pressed')");

  await evaluate("document.querySelector('.project-bar')?.focus()");
  await evaluate("document.querySelector('.project-bar')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
  await waitFor("!!document.querySelector('#projectForm')");
  results.dialog = await evaluate(`({
    open: !!document.querySelector('#projectForm'),
    role: document.querySelector('#projectForm')?.getAttribute('role'),
    modal: document.querySelector('#projectForm')?.getAttribute('aria-modal'),
    label: document.querySelector('#projectForm')?.getAttribute('aria-label'),
    focusInside: document.querySelector('#projectForm')?.contains(document.activeElement)
  })`);
  results.focusReturnBefore = await evaluate("document.activeElement?.name || document.activeElement?.className || ''");
  await evaluate(`(() => {
    const form = document.querySelector('#projectForm');
    const items = [...form.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')];
    items[items.length - 1].focus();
    items[items.length - 1].dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
    return document.activeElement?.className || document.activeElement?.name || '';
  })()`);
  results.tabWrapped = await evaluate("document.activeElement?.classList.contains('modal-close') || false");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
  await sleep(200);
  results.escapeClosed = !(await evaluate("!!document.querySelector('#projectForm')"));
  results.focusReturned = await evaluate("document.activeElement?.classList.contains('project-bar') || false");

  await evaluate("document.querySelector('.todo-bar')?.focus()");
  await evaluate("document.querySelector('.todo-bar')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
  await waitFor("!!document.querySelector('#todoDetailForm')");
  results.todoKeyboardOpened = await evaluate("!!document.querySelector('#todoDetailForm')");
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
  await sleep(200);
  results.todoEscapeClosed = !(await evaluate("!!document.querySelector('#todoDetailForm')"));
  results.errors = events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error')).map((e) => e.method === 'Runtime.exceptionThrown' ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text) : e.params.entry.text);
  console.log(JSON.stringify(results, null, 2));
} finally {
  ws.close(); chrome.kill(); await sleep(700); await rm(profile, { recursive: true, force: true }).catch(() => {});
  await api(`/api/projects/${project.createdId}`, { method: 'DELETE' }).catch(() => {});
}
if (Object.values(results).some((v) => v === false)) process.exitCode = 1;
