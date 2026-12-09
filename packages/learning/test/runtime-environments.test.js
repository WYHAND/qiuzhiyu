import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { probeEnvironment, compilerCandidates, toolEnvironment, missingEnvironmentMessage } from '../src/runtime-environments.js';

test('discovers Dev-C++ toolchain outside PATH through installation metadata', async () => {
  const root = 'D:\\Programs With Spaces\\Dev-Cpp';
  const target = path.win32.join(root, 'MinGW64', 'bin', 'gcc.exe');
  const calls = [];
  const result = await probeEnvironment('gcc', {}, {
    platform: 'win32', discoverRoots: async () => [root], exists: async p => p === target,
    execute: async command => { calls.push(command); if (command === target) return { stdout: 'gcc 4.9.2' }; throw Object.assign(new Error('missing'), { code: 'ENOENT' }); }
  });
  assert.equal(result.available, true);
  assert.equal(result.command, target);
  assert.deepEqual(calls, ['gcc', target]);
  assert(compilerCandidates('g++', { platform: 'win32', installRoots: [root] }).includes(path.win32.join(root, 'MinGW64', 'bin', 'g++.exe')));
});

test('respects explicit paths and does not replace a broken selection silently', async () => {
  let called = false;
  const result = await probeEnvironment('gcc', { gcc: 'D:\\missing\\gcc.exe' }, {
    exists: async () => false, discoverRoots: async () => { called = true; return []; }, execute: async () => { called = true; }
  });
  assert.equal(result.available, false);
  assert.equal(called, false);
  assert.match(missingEnvironmentMessage(result), /选定的运行环境不可用/);
});

test('uses PATH first and adds compiler DLL folder only to the child environment', async () => {
  const result = await probeEnvironment('gcc', {}, { execute: async () => ({ stdout: 'gcc 12' }), discoverRoots: async () => { throw new Error('unnecessary'); } });
  assert.equal(result.command, 'gcc');
  const original = { Path: 'C:\\Windows', OTHER: 'unchanged' };
  const env = toolEnvironment('D:\\VC++\\Dev-Cpp\\MinGW64\\bin\\g++.exe', original);
  assert.equal(env.Path, 'D:\\VC++\\Dev-Cpp\\MinGW64\\bin' + path.delimiter + 'C:\\Windows');
  assert.equal(env.PATH, undefined);
  assert.equal(original.Path, 'C:\\Windows');
});
