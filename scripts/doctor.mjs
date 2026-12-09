import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const desktop = resolve('apps/desktop');
console.log(`Node.js: ${process.version}`);
for (const name of ['electron', 'node-pty', '@vscode/ripgrep', 'drivelist']) {
  try {
    const path = require.resolve(name, { paths: [desktop] });
    console.log(`${name}: ${path}`);
    if (name === 'node-pty') {
      try { require(name).spawn(process.env.ComSpec || 'cmd.exe', [], { cols: 80, rows: 24 }).kill(); console.log('  PTY 启动: 正常'); }
      catch (error) { console.log(`  PTY 启动: 失败 (${error.message})`); }
    }
  } catch { console.log(`${name}: 未找到`); }
}
for (const path of ['apps/desktop/lib/backend/electron-main.js', 'apps/desktop/lib/frontend'])
  console.log(`${path}: ${existsSync(resolve(path)) ? '存在' : '尚未构建'}`);
console.log('诊断不会读取或输出任何密钥。');
