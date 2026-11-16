import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const LOG_PATH = path.join(DATA_DIR, 'supervisor.log');
const LOCK_PATH = path.join(DATA_DIR, 'supervisor.lock');
const SERVER_PID_PATH = path.join(DATA_DIR, 'server.pid');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const RESTART_DELAY_MS = 2000;
const CHECK_INTERVAL_MS = 5000;

mkdirSync(DATA_DIR, { recursive: true });

function log(message) {
  try {
    appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch { /* ignore logging failures */ }
}

function readPid(file) {
  try {
    const value = Number(readFileSync(file, 'utf8').trim());
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock() {
  const existing = readPid(LOCK_PATH);
  if (existing && existing !== process.pid && isAlive(existing)) {
    log(`supervisor already running pid=${existing}`);
    process.exit(0);
  }
  writeFileSync(LOCK_PATH, String(process.pid), 'utf8');
}

function releaseLock() {
  if (readPid(LOCK_PATH) === process.pid) {
    try { unlinkSync(LOCK_PATH); } catch { /* ignore */ }
  }
}

function isPortListening() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port: PORT });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    setTimeout(() => done(false), 800).unref();
  });
}

let child = null;
let stopping = false;
let restartTimer = null;
let lastPortState = null;

async function ensureServer() {
  if (stopping || child) return;
  const listening = await isPortListening();
  if (listening) {
    if (lastPortState !== true) log(`port ${PORT} already listening; monitoring`);
    lastPortState = true;
    return;
  }
  if (lastPortState !== false) log(`port ${PORT} is down; starting server`);
  lastPortState = false;
  const out = openSync(LOG_PATH, 'a');
  const proc = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, HOST, PORT: String(PORT) },
    stdio: ['ignore', out, out],
    windowsHide: true
  });
  closeSync(out);
  child = proc;
  writeFileSync(SERVER_PID_PATH, String(proc.pid), 'utf8');
  log(`server started pid=${proc.pid}`);
  proc.on('exit', (code, signal) => {
    log(`server exited code=${code} signal=${signal}`);
    child = null;
    try { unlinkSync(SERVER_PID_PATH); } catch { /* ignore */ }
    if (!stopping) {
      restartTimer = setTimeout(() => {
        restartTimer = null;
        ensureServer();
      }, RESTART_DELAY_MS);
    }
  });
  proc.on('error', (err) => log(`server spawn error: ${err.message}`));
}

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log(`supervisor stopping (${signal})`);
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (child) {
    const current = child;
    current.kill();
    setTimeout(() => {
      try { current.kill('SIGKILL'); } catch { /* ignore */ }
    }, 3000).unref();
  }
  releaseLock();
  setTimeout(() => process.exit(0), 3500).unref();
}

acquireLock();
log(`supervisor started pid=${process.pid} host=${HOST} port=${PORT}`);
ensureServer();
setInterval(ensureServer, CHECK_INTERVAL_MS);
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('exit', releaseLock);
