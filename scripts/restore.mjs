import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = path.join(DATA_DIR, 'pm.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const args = process.argv.slice(2);
const fileArg = args.find((arg) => !arg.startsWith('--'));
const confirmed = args.includes('--yes');

if (!fileArg || !confirmed) {
  console.error('用法：npm run restore -- --file data/backups/pm-YYYYMMDD-HHmmss.db --yes');
  console.error('恢复前请先停止本地服务；脚本会先为当前数据库生成一份 before-restore 备份。');
  process.exit(1);
}

const source = path.resolve(ROOT, fileArg);
if (!source.startsWith(BACKUP_DIR + path.sep)) {
  console.error(`只允许从 ${BACKUP_DIR} 恢复备份。`);
  process.exit(1);
}
if (!existsSync(source)) {
  console.error(`备份不存在：${source}`);
  process.exit(1);
}

const port = Number(process.env.PORT || 8080);
const listening = await new Promise((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port });
  const done = (value) => { socket.destroy(); resolve(value); };
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
  setTimeout(() => done(false), 800).unref();
});
if (listening) {
  console.error(`端口 ${port} 仍在监听，请先停止服务再恢复。`);
  process.exit(1);
}

const check = new DatabaseSync(source, { readOnly: true });
try {
  const tables = check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  if (!['projects', 'todos', 'meta'].every((name) => tables.includes(name))) {
    throw new Error('备份文件缺少必要的数据表');
  }
  check.prepare('SELECT COUNT(*) AS n FROM projects').get();
  check.prepare('SELECT COUNT(*) AS n FROM todos').get();
} finally {
  check.close();
}

mkdirSync(BACKUP_DIR, { recursive: true });
let safety = null;
if (existsSync(DB_PATH)) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  safety = path.join(BACKUP_DIR, `pm-before-restore-${stamp}.db`);
  const current = new DatabaseSync(DB_PATH);
  try {
    current.exec('PRAGMA wal_checkpoint(FULL);');
    current.exec(`VACUUM INTO '${safety.replace(/'/g, "''")}'`);
  } finally {
    current.close();
  }
}

copyFileSync(source, DB_PATH);
for (const suffix of ['-wal', '-shm']) {
  const sidecar = DB_PATH + suffix;
  if (existsSync(sidecar)) unlinkSync(sidecar);
}

const restored = new DatabaseSync(DB_PATH, { readOnly: true });
try {
  const counts = {
    projects: Number(restored.prepare('SELECT COUNT(*) AS n FROM projects').get().n),
    todos: Number(restored.prepare('SELECT COUNT(*) AS n FROM todos').get().n)
  };
  console.log(JSON.stringify({ ok: true, restored: source, safety, counts }, null, 2));
} finally {
  restored.close();
}
