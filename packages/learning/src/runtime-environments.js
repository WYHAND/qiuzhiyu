import path from 'node:path';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
let discovery;
let discoveryAt = 0;
// Read existing shortcut/installer metadata; no registry writes, shortcut saves or shell commands from filenames.
const devCppDiscoveryScript = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$found = [System.Collections.Generic.List[string]]::new()
$shell = New-Object -ComObject WScript.Shell
$desktopRoots = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), (Join-Path $env:USERPROFILE 'Desktop')) | Select-Object -Unique
$menuRoots = @([Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu')) | Select-Object -Unique
foreach ($root in $desktopRoots) {
  if (Test-Path -LiteralPath $root) {
    Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File | Where-Object { $_.BaseName -match 'Dev.?C(pp|\\+\\+)|Embarcadero|Orwell' } | ForEach-Object {
      $target = $shell.CreateShortcut($_.FullName).TargetPath
      if ($target -and (Split-Path $target -Leaf) -ieq 'devcpp.exe') { $found.Add((Split-Path $target -Parent)) }
    }
  }
}
foreach ($root in $menuRoots) {
  if (Test-Path -LiteralPath $root) {
    Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File -Recurse | Where-Object { $_.BaseName -match 'Dev.?C(pp|\\+\\+)|Embarcadero|Orwell' } | ForEach-Object {
      $target = $shell.CreateShortcut($_.FullName).TargetPath
      if ($target -and (Split-Path $target -Leaf) -ieq 'devcpp.exe') { $found.Add((Split-Path $target -Parent)) }
    }
  }
}
$keys = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
Get-ItemProperty -Path $keys | Where-Object { $_.DisplayName -match 'Dev-C\\+\\+|DevCpp' } | ForEach-Object {
  if ($_.InstallLocation) { $found.Add($_.InstallLocation) }
}
ConvertTo-Json -InputObject @($found | Select-Object -Unique) -Compress
`;

export async function discoverDevCppRoots() {
  if (process.platform !== 'win32') return [];
  if (!discovery || Date.now() - discoveryAt > 30000) {
    discoveryAt = Date.now();
    discovery = execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', devCppDiscoveryScript], { windowsHide: true, timeout: 10000, maxBuffer: 100000 })
      .then(({ stdout }) => JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || '[]'))
      .then(value => (Array.isArray(value) ? value : [value]).filter(value => typeof value === 'string' && path.isAbsolute(value)))
      .catch(() => []);
  }
  return discovery;
}
const compilerGuide = 'https://code.visualstudio.com/docs/cpp/config-mingw';
export const ENVIRONMENTS = {
  node: { label: 'Node.js', args: ['--version'], url: 'https://nodejs.org/en/download' },
  python: { label: 'Python', args: ['--version'], url: 'https://www.python.org/downloads/' },
  java: { label: 'Java', args: ['-version'], url: 'https://adoptium.net/' },
  javac: { label: 'Java 编译器', args: ['-version'], url: 'https://adoptium.net/' },
  gcc: { label: 'C 编译器（GCC）', args: ['--version'], url: compilerGuide },
  'g++': { label: 'C++ 编译器（G++）', args: ['--version'], url: compilerGuide },
};

export function toolEnvironment(command, environment = process.env) {
  const result = { ...environment };
  for (const key of Object.keys(result)) {
    if (key.toUpperCase() === 'DEEPSEEK_API_KEY') delete result[key];
  }
  if (!path.isAbsolute(command)) return result;
  const key = Object.keys(result).find(key => key.toLowerCase() === 'path') || 'PATH';
  result[key] = path.dirname(command) + path.delimiter + (result[key] || '');
  return result;
}

export function compilerCandidates(key, { platform = process.platform, environment = process.env, tools = {}, installRoots = [] } = {}) {
  if (platform !== 'win32' || !['gcc', 'g++'].includes(key)) return [];
  const candidates = [];
  const peer = tools[key === 'gcc' ? 'g++' : 'gcc'];
  if (peer && path.isAbsolute(peer)) candidates.push(path.join(path.dirname(peer), key + '.exe'));
  const roots = [...installRoots];
  for (const programFiles of [environment.ProgramFiles, environment['ProgramFiles(x86)']].filter(Boolean)) {
    roots.push(path.win32.join(programFiles, 'Dev-Cpp'), path.win32.join(programFiles, 'Embarcadero', 'Dev-Cpp'));
  }
  for (const root of roots) {
    for (const directory of ['MinGW64/bin', 'MinGW32/bin', 'MinGW/bin', 'TDM-GCC-64/bin', 'bin']) candidates.push(path.win32.join(root, directory, key + '.exe'));
  }
  const drives = [...new Set([environment.SystemDrive || 'C:', 'D:'])];
  for (const drive of drives) {
    for (const directory of ['msys64/ucrt64/bin', 'msys64/mingw64/bin', 'mingw64/bin', 'MinGW/bin', 'TDM-GCC-64/bin', 'TDM-GCC-32/bin']) {
      candidates.push(path.win32.join(drive + '\\', directory, key + '.exe'));
    }
  }
  return [...new Set(candidates)];
}

export async function probeEnvironment(key, tools = {}, options = {}) {
  const spec = ENVIRONMENTS[key];
  if (!spec) throw new Error('未知运行环境。');
  const run = options.execute || execute;
  const exists = options.exists || (async file => fs.access(file).then(() => true, () => false));
  // An explicitly selected executable is authoritative; never silently substitute another one.
  const commands = tools[key] ? [tools[key]] : [key];
  let expanded = false;
  let reason = '';
  for (let index = 0; index < commands.length; index++) {
    const command = commands[index];
    if (command !== key && !await exists(command)) { reason = '选定的可执行文件不存在'; continue; }
    try {
      const result = await run(command, spec.args, { windowsHide: true, timeout: 8000, maxBuffer: 50000, env: toolEnvironment(command, options.environment) });
      return { key, ...spec, command, available: true, version: (result.stdout || result.stderr || '').trim().split(/\r?\n/)[0] };
    } catch (error) {
      reason = error.code === 'ENOENT' ? '未找到可执行文件' : '可执行文件无法正常启动，请检查工具链是否完整';
    }
    if (!tools[key] && !expanded && ['gcc', 'g++'].includes(key)) {
      expanded = true;
      const roots = await (options.discoverRoots || discoverDevCppRoots)();
      commands.push(...compilerCandidates(key, { ...options, tools, installRoots: roots }));
    }
  }
  return { key, ...spec, command: tools[key] || key, available: false, reason };
}

export function missingEnvironmentMessage(tool) {
  const configured = path.isAbsolute(tool.command);
  const guidance = ['gcc', 'g++'].includes(tool.key)
    ? '如果已经安装 Dev-C++，可在“配置运行环境”中选择其 MinGW64/bin 或 MinGW/bin 目录里的 gcc.exe（C）或 g++.exe（C++）。确实没有编译器时，再安装 MinGW-w64 工具链。'
    : `请先安装 ${tool.label}，或选择已经安装的可执行文件。`;
  return `${configured ? '选定的运行环境不可用' : '未检测到所需运行环境'}：${tool.label}。\n尚未开始编译或执行代码。\n\n${guidance}\n安装后点击“配置运行环境”选择路径，再重新运行。`;
}
