import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { resolveSshExecutable, SshExecutableError } from '../src/sshExecutable.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'workbench ssh '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = join(root, process.platform === 'win32' ? 'ssh.exe' : 'ssh');
  await writeFile(executable, 'test client');
  await chmod(executable, 0o755);
  return { root, executable, environment: { PATH: root } };
}

test('SSH resolution preserves a valid configured path containing spaces', async (t) => {
  const { executable } = await fixture(t);
  assert.equal(await resolveSshExecutable(executable, { PATH: '' }), executable);
});

test('SSH resolution finds the default client on PATH', async (t) => {
  const { executable, environment } = await fixture(t);
  assert.equal(await resolveSshExecutable('', environment), executable);
  assert.equal(await resolveSshExecutable('ssh', environment), executable);
});

test('a stale configured SSH path reports the path and a usable replacement before launch', async (t) => {
  const { root, executable, environment } = await fixture(t);
  const missing = join(root, 'old installation', 'ssh.exe');
  await assert.rejects(resolveSshExecutable(missing, environment), (error: unknown) => {
    assert.ok(error instanceof SshExecutableError);
    assert.equal(error.candidate, executable);
    assert.ok(error.message.includes(missing));
    assert.match(error.message, /remote\.SSH\.path/);
    return true;
  });
});

test('a directory cannot be used as the SSH client', async (t) => {
  const { root, executable, environment } = await fixture(t);
  const directory = join(root, 'directory');
  await mkdir(directory);
  await assert.rejects(resolveSshExecutable(directory, environment), (error: unknown) => {
    assert.ok(error instanceof SshExecutableError);
    assert.equal(error.candidate, executable);
    return true;
  });
});

test('missing default SSH reports installation and configuration guidance', async () => {
  await assert.rejects(resolveSshExecutable('', { PATH: '' }), (error: unknown) => {
    assert.ok(error instanceof SshExecutableError);
    assert.equal(error.candidate, undefined);
    assert.match(error.message, /安装.*OpenSSH/);
    return true;
  });
});

test('Windows can discover system OpenSSH when it is absent from PATH', { skip: process.platform !== 'win32' }, async (t) => {
  const { root } = await fixture(t);
  const directory = join(root, 'System32', 'OpenSSH');
  await mkdir(directory, { recursive: true });
  const executable = join(directory, 'ssh.exe');
  await writeFile(executable, 'system client');
  assert.equal(await resolveSshExecutable('', { PATH: '', SystemRoot: root }), executable);
});

test('Windows accepts a configured absolute SSH path without the exe suffix', { skip: process.platform !== 'win32' }, async (t) => {
  const { executable } = await fixture(t);
  assert.equal(await resolveSshExecutable(executable.slice(0, -4), { PATH: '' }), executable);
});

test('POSIX clients must have executable permission', { skip: process.platform === 'win32' }, async (t) => {
  const { executable } = await fixture(t);
  await chmod(executable, 0o644);
  await assert.rejects(resolveSshExecutable(executable, { PATH: '' }), SshExecutableError);
});
