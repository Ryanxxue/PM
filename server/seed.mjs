import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/**
 * 复用浏览器端的演示数据脚本，保证首屏 fallback 与数据库种子完全一致。
 * demo-data.js 只依赖 window 和 Date，在 vm 里执行是安全的。
 */
export function makeSeed() {
  const code = readFileSync(new URL('../shared/demo-data.js', import.meta.url), 'utf8');
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(code, context, { timeout: 2000 });
  return context.window.PM_DATA;
}
