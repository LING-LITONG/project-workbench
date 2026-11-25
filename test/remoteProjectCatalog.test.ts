import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { buildRemoteListCommand, parseRemoteProjectList } from '../src/remoteProjectCatalog.ts';

const run = promisify(execFile);
const shell = process.env.PROJECT_WORKBENCH_TEST_SHELL ?? (process.platform === 'win32' ? 'C:/Program Files/Git/bin/sh.exe' : '/bin/sh');
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'catalog test '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const remoteRoot = process.platform === 'win32'
    ? (await run(shell, ['-c', 'cygpath -u "$1"', 'sh', root])).stdout.trim() : root;
  return { root, remoteRoot };
}
async function project(root: string, name: string) {
  await mkdir(join(root, name, '.git'), { recursive: true });
  await mkdir(join(root, name, '.devcontainer'));
  await writeFile(join(root, name, '.devcontainer', 'devcontainer.json'), '{}');
}

test('remote scan discovers existing projects including hidden and special names without writes', async (t) => {
  const { root, remoteRoot } = await fixture(t);
  const names = ['.hidden', "我的 project's & tools", 'notes'];
  for (const name of names) { await project(root, name); }
  await mkdir(join(root, 'unrelated'));
  await mkdir(join(root, 'partial', '.git'), { recursive: true });
  const before = await readdir(root);
  const { stdout } = await run(shell, ['-c', buildRemoteListCommand(remoteRoot)], { encoding: 'buffer' });
  const projects = parseRemoteProjectList(stdout, remoteRoot);
  assert.deepEqual(projects.map((value) => value.name).sort(), names.sort());
  for (const value of projects) { assert.equal(value.path, posix.join(remoteRoot, value.name)); }
  assert.deepEqual(await readdir(root), before);
});

test('remote scan excludes linked projects, linked metadata and workspace-file names', async (t) => {
  const { root, remoteRoot } = await fixture(t);
  await project(root, 'valid');
  await project(root, 'bad.code-workspace');
  await symlink(join(root, 'valid'), join(root, 'linked'), 'junction');
  await mkdir(join(root, 'linked-metadata'));
  await symlink(join(root, 'valid', '.git'), join(root, 'linked-metadata', '.git'), 'junction');
  await symlink(join(root, 'valid', '.devcontainer'), join(root, 'linked-metadata', '.devcontainer'), 'junction');
  const { stdout } = await run(shell, ['-c', buildRemoteListCommand(remoteRoot)], { encoding: 'buffer' });
  assert.deepEqual(parseRemoteProjectList(stdout, remoteRoot), [{ name: 'valid', path: posix.join(remoteRoot, 'valid') }]);
});

test('remote scan rejects missing and linked roots without creating them', async (t) => {
  const { root, remoteRoot } = await fixture(t);
  await assert.rejects(run(shell, ['-c', buildRemoteListCommand(remoteRoot + '/missing')]));
  await mkdir(join(root, 'target'));
  await symlink(join(root, 'target'), join(root, 'link'), 'junction');
  await assert.rejects(run(shell, ['-c', buildRemoteListCommand(remoteRoot + '/link/')]));
  assert.deepEqual((await readdir(root)).sort(), ['link', 'target']);
});

test('unreadable POSIX roots return the dedicated permission status', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { root, remoteRoot } = await fixture(t);
  await chmod(root, 0o000);
  try { await assert.rejects(run(shell, ['-c', buildRemoteListCommand(remoteRoot)]), (error: unknown) => (error as { code: number }).code === 42); }
  finally { await chmod(root, 0o700); }
});

test('catalog parsing rejects malformed, duplicate, escaping and unframed results', () => {
  for (const output of ['', 'login banner\n', 'PWB1\0notes\0', 'PWB1\0../escape\0/escape\0PWB_END\0\0', 'PWB1\0notes\0/other/notes\0PWB_END\0\0', 'PWB1\0notes\0/projects/notes\0notes\0/projects/notes\0PWB_END\0\0']) {
    assert.throws(() => parseRemoteProjectList(Buffer.from(output), '/projects'), /项目列表/);
  }
  assert.deepEqual(parseRemoteProjectList(Buffer.from('PWB1\0PWB_END\0\0'), '/projects'), []);
  assert.throws(() => buildRemoteListCommand('relative'), /绝对路径/);
  assert.equal(buildRemoteListCommand('/projects/${workspaceFolder}').includes('${'), false);
});

test('catalog accepts POSIX existing directory names and a complete frame surrounded by login text', () => {
  const names = ['aux', 'name:with:colon', 'quoted"project', 'back\\slash', 'trailing.'];
  const records = names.map((name) => `${name}\0/projects/${name}\0`).join('');
  const output = Buffer.from(`Welcome to the server\nPWB1\0${records}PWB_END\0\0logout message\n`);
  assert.deepEqual(parseRemoteProjectList(output, '/projects').map((project) => project.name).sort(), names.sort());
});
