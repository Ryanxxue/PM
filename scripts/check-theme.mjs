import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9337;
const BASE = 'http://127.0.0.1:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = await mkdtemp(join(tmpdir(), 'pm-theme-'));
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
  theme: document.documentElement.dataset.theme,
  toggle: !!document.querySelector('#themeToggle'),
  footer: !!document.querySelector('.side-foot'),
  ambient: !!document.querySelector('.ambient'),
  empty: !!document.querySelector('.empty-state'),
  sidebarBg: getComputedStyle(document.querySelector('.sidebar')).backgroundColor,
  topbarBackdrop: getComputedStyle(document.querySelector('.topbar')).backdropFilter,
  title: document.title
})`);

await evaluate("document.querySelector('#themeToggle')?.click()");
await sleep(400);
const dark = await evaluate(`({
  theme: document.documentElement.dataset.theme,
  stored: localStorage.getItem('pm-theme'),
  sidebarBg: getComputedStyle(document.querySelector('.sidebar')).backgroundColor,
  topbarBg: getComputedStyle(document.querySelector('.topbar')).backgroundColor,
  topbarBackdrop: getComputedStyle(document.querySelector('.topbar')).backdropFilter
})`);

await evaluate("document.querySelector('.empty-state [data-new-project]')?.click()");
await waitFor("!!document.querySelector('#projectForm')");
const modal = await evaluate(`({
  open: !!document.querySelector('#projectForm'),
  modalBg: getComputedStyle(document.querySelector('.modal')).backgroundColor,
  modalBackdrop: getComputedStyle(document.querySelector('.modal')).backdropFilter,
  backdropBg: getComputedStyle(document.querySelector('.modal-backdrop')).backgroundColor
})`);
await evaluate("document.querySelector('#projectForm [data-close]')?.click()");
await sleep(200);

await send('Page.reload');
await waitFor("document.readyState === 'complete'");
await waitFor("!!document.querySelector('.empty-state')", 6000);
await sleep(400);
const afterReload = await evaluate(`({
  theme: document.documentElement.dataset.theme,
  stored: localStorage.getItem('pm-theme'),
  sidebarBg: getComputedStyle(document.querySelector('.sidebar')).backgroundColor
})`);

await evaluate("document.querySelector('#themeToggle')?.click()");
await sleep(300);
const backToLight = await evaluate(`({
  theme: document.documentElement.dataset.theme,
  stored: localStorage.getItem('pm-theme')
})`);


await evaluate("document.querySelector('.empty-state [data-new-project]')?.click()");
await waitFor("!!document.querySelector('#projectForm')");
const darkModal = await evaluate(`({
  open: !!document.querySelector('#projectForm'),
  modalBg: getComputedStyle(document.querySelector('.modal')).backgroundColor,
  modalBackdrop: getComputedStyle(document.querySelector('.modal')).backdropFilter,
  backdropBg: getComputedStyle(document.querySelector('.modal-backdrop')).backgroundColor
})`);
await evaluate("document.querySelector('#projectForm [data-close]')?.click()");

const errors = events
  .filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error'))
  .map((e) => e.method === 'Runtime.exceptionThrown'
    ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text || 'exception')
    : e.params.entry.text);

console.log(JSON.stringify({ initial, dark, modal, afterReload, backToLight, darkModal, errors }, null, 2));

ws.close();
chrome.kill();
await sleep(900);
await rm(profile, { recursive: true, force: true }).catch(() => {});
