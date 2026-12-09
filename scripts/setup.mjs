import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const desktop = resolve('apps/desktop');
const electronInstaller = resolve('node_modules/electron/install.js');

console.log('求知玉依赖准备');
try {
  require.resolve('electron');
} catch {
  console.error('未找到 Electron。请先在项目根目录运行 npm install --ignore-scripts。');
  process.exit(1);
}

const installed = spawnSync(process.execPath, [electronInstaller], { cwd: desktop, stdio: 'inherit' });
if (installed.status !== 0) process.exit(installed.status ?? 1);

for (const name of ['node-pty', '@vscode/ripgrep']) {
  try {
    require.resolve(name, { paths: [desktop] });
    console.log(`已找到 ${name}`);
  } catch {
    console.error(`缺少 ${name}，请检查 npm install 是否完成。`);
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log('准备完成。下一步运行 npm run build。');
