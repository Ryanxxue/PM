import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = path.join(DATA_DIR, 'pm.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

if (!existsSync(DB_PATH)) {
  console.error(`数据库不存在：${DB_PATH}`);
  process.exit(1);
}
mkdirSync(BACKUP_DIR, { recursive: true });

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
let target = path.join(BACKUP_DIR, `pm-${stamp}.db`);
let counter = 1;
while (existsSync(target)) {
  target = path.join(BACKUP_DIR, `pm-${stamp}-${counter++}.db`);
}

const db = new DatabaseSync(DB_PATH);
try {
  db.exec('PRAGMA wal_checkpoint(FULL);');
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  db.close();
}

const check = new DatabaseSync(target, { readOnly: true });
try {
  const tables = check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  if (!['projects', 'todos', 'meta'].every((name) => tables.includes(name))) {
    throw new Error('备份文件缺少必要的数据表');
  }
  const counts = {
    projects: Number(check.prepare('SELECT COUNT(*) AS n FROM projects').get().n),
    todos: Number(check.prepare('SELECT COUNT(*) AS n FROM todos').get().n)
  };
  console.log(JSON.stringify({ ok: true, file: target, counts }, null, 2));
} finally {
  check.close();
}
