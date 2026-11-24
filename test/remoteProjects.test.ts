import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { buildRemoteCreateCommand, readSshHosts, remoteAuthorityForHost } from '../src/remoteProjects.ts';

const run = promisify(execFile);
const shell = process.env.PROJECT_WORKBENCH_TEST_SHELL ?? (process.platform === 'win32' ? 'C:/Program Files/Git/bin/sh.exe' : '/bin/sh');

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'remote project '));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function unixPath(path: string): Promise<string> {
  if (process.platform !== 'win32') { return path; }
  const result = await run(shell, ['-c', 'cygpath -u "$1"', 'sh', path]);
  return result.stdout.trim();
}

test('SSH hosts include aliases and Include files without returning wildcard patterns', async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, 'hosts'));
  await writeFile(join(root, 'config'), 'Include hosts/*.conf\nHost alpha beta *.example !excluded\n User dev\n');
  await writeFile(join(root, 'hosts', 'a.conf'), 'Host gamma alpha\n Include config\n');
  assert.deepEqual(await readSshHosts(join(root, 'config'), root), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(await readSshHosts(join(root, 'missing'), root), []);
});

test('remote creation validates host, root and name before building the SSH command', () => {
  for (const host of ['-oProxyCommand=bad', 'bad host', 'host\nname']) {
    assert.throws(() => buildRemoteCreateCommand({ host, root: '/projects', name: 'notes' }), /服务器/);
  }
  for (const root of ['', 'relative/path', '~/projects', '/projects\nother']) {
    assert.throws(() => buildRemoteCreateCommand({ host: 'dev', root, name: 'notes' }), /绝对路径/);
  }
  assert.throws(() => buildRemoteCreateCommand({ host: 'dev', root: '/projects', name: '../escape' }), /项目名称/);
});

test('remote command creates Git and project files without interpreting user text', async (t) => {
  const root = await fixture(t);
  const remoteRoot = await unixPath(join(root, "server's projects"));
  const name = '我的 notes & tools';
  const description = 'A quote \' and " plus $(touch injected)\nsecond line';
  const command = buildRemoteCreateCommand({ host: 'dev', root: remoteRoot, name, description });
  await run(shell, ['-c', command], { cwd: root });
  assert.deepEqual(await readdir(join(root, "server's projects")), [name]);
  const project = join(root, "server's projects", name);
  assert.equal((await lstat(join(project, '.git'))).isDirectory(), true);
  assert.equal(await readFile(join(project, 'README.md'), 'utf8'), `# ${name}\n\n${description}\n`);
  const config = JSON.parse(await readFile(join(project, '.devcontainer', 'devcontainer.json'), 'utf8'));
  assert.equal(config.remoteUser, 'vscode');
  assert.deepEqual(await readdir(root), ["server's projects"]);
});

test('remote name collisions preserve existing files', async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, 'notes'));
  await writeFile(join(root, 'notes', 'keep.txt'), 'original');
  const command = buildRemoteCreateCommand({ host: 'dev', root: await unixPath(root), name: 'notes' });
  await assert.rejects(run(shell, ['-c', command]));
  assert.deepEqual(await readdir(join(root, 'notes')), ['keep.txt']);
  assert.equal(await readFile(join(root, 'notes', 'keep.txt'), 'utf8'), 'original');
});

test('remote initialization ignores inherited repository locations', async (t) => {
  const root = await fixture(t);
  const external = join(root, 'external');
  await mkdir(external);
  await writeFile(join(external, 'keep.txt'), 'original');
  const command = buildRemoteCreateCommand({ host: 'dev', root: await unixPath(join(root, 'projects')), name: 'notes' });
  await run(shell, ['-c', command], { env: { ...process.env, GIT_DIR: external, GIT_WORK_TREE: external } });
  assert.equal((await lstat(join(root, 'projects', 'notes', '.git'))).isDirectory(), true);
  assert.deepEqual(await readdir(external), ['keep.txt']);
});

test('remote task arguments preserve VS Code variable syntax as literal project text', () => {
  const command = buildRemoteCreateCommand({ host: 'dev', root: '/projects', name: 'notes', description: '${workspaceFolder} ${env:PATH}' });
  assert.equal(command.includes('${'), false);
});

test('remote roots with a trailing slash cannot bypass symbolic link checks', async (t) => {
  const root = await fixture(t);
  const target = join(root, 'target');
  await mkdir(target);
  await symlink(target, join(root, 'link'), 'junction');
  const command = buildRemoteCreateCommand({ host: 'dev', root: await unixPath(join(root, 'link')) + '/', name: 'notes' });
  await assert.rejects(run(shell, ['-c', command]));
  assert.deepEqual(await readdir(target), []);
});

test('SSH authority preserves user names, mixed case and plus signs', () => {
  for (const [host, expected] of [
    ['DevUser@Production', { hostName: 'Production', user: 'DevUser' }],
    ['dev+gpu', { hostName: 'dev+gpu' }],
    ['abcdef', { hostName: 'abcdef' }],
  ] as const) {
    const authority = remoteAuthorityForHost(host);
    assert.ok(authority.startsWith('ssh-remote+'));
    assert.deepEqual(JSON.parse(Buffer.from(authority.slice('ssh-remote+'.length), 'hex').toString('utf8')), expected);
  }
});
