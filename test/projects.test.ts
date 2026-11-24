import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

async function temporaryRoot(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'project workbench '));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('createProject prepares a Git project with a development container', async (t) => {
  const root = await temporaryRoot(t);

  const { createProject } = await import('../src/projects.ts');
  await createProject(root, 'notes-app');

  const projectPath = join(root, 'notes-app');
  const gitRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: projectPath,
    encoding: 'utf8',
  }).trim();
  assert.equal(await realpath(gitRoot), await realpath(projectPath));

  const configPath = join(projectPath, '.devcontainer', 'devcontainer.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  assert.ok(typeof config.image === 'string' && config.image.trim(), 'Expected a development container image');
  assert.equal(config.remoteUser, 'vscode');
  assert.equal(config.shutdownAction, 'stopContainer');
});

test('createProject saves the optional description in README', async (t) => {
  const root = await temporaryRoot(t);
  const { createProject } = await import('../src/projects.ts');
  const project = await createProject(root, 'notes-app', '记录我的新想法。');
  assert.deepEqual(project, { name: 'notes-app', path: join(root, 'notes-app') });
  assert.equal(await readFile(join(project.path, 'README.md'), 'utf8'), '# notes-app\n\n记录我的新想法。\n');
});

test('createProject rejects existing directories without changing their files', async (t) => {
  const root = await temporaryRoot(t);
  const existing = join(root, 'notes-app');
  await mkdir(existing);
  await writeFile(join(existing, 'keep.txt'), 'original');
  const { createProject } = await import('../src/projects.ts');
  await assert.rejects(createProject(root, 'notes-app'), /已存在/);
  assert.equal(await readFile(join(existing, 'keep.txt'), 'utf8'), 'original');
  assert.deepEqual(await readdir(existing), ['keep.txt']);
});

test('concurrent creators produce exactly one project', async (t) => {
  const root = await temporaryRoot(t);
  const { createProject } = await import('../src/projects.ts');
  const results = await Promise.allSettled([
    createProject(root, 'notes-app'),
    createProject(root, 'notes-app'),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal((await lstat(join(root, 'notes-app', '.git'))).isDirectory(), true);
});

test('invalid names are rejected before the project root is created', async (t) => {
  const root = join(await temporaryRoot(t), 'not-created');
  const { createProject, validateProjectName } = await import('../src/projects.ts');
  for (const name of ['', '.', '..', '../escape', 'a/b', 'a\\b', 'CON', 'com1.txt', 'NUL', 'a:', 'a?', 'a\n', 'trailing.', 'trailing ']) {
    assert.equal(typeof validateProjectName(name), 'string', `Expected rejection for ${JSON.stringify(name)}`);
    await assert.rejects(createProject(root, name), /项目名称/);
  }
  await assert.rejects(lstat(root), { code: 'ENOENT' });
});

test('valid project names support Unicode and spaces without shell interpretation', async (t) => {
  const root = await temporaryRoot(t);
  const { createProject, validateProjectName } = await import('../src/projects.ts');
  const name = '我的 notes & tools';
  assert.equal(validateProjectName(name), undefined);
  await createProject(root, name);
  assert.equal((await lstat(join(root, name, '.git'))).isDirectory(), true);
});

test('project names that VS Code treats as workspace files are rejected and omitted from the picker', async (t) => {
  const root = await temporaryRoot(t);
  const { createProject, listProjects, validateProjectName } = await import('../src/projects.ts');
  assert.equal(typeof validateProjectName('notes.CODE-WORKSPACE'), 'string');
  await assert.rejects(createProject(root, 'notes.code-workspace'), /项目名称/);

  const existing = join(root, 'existing.code-workspace');
  await mkdir(join(existing, '.git'), { recursive: true });
  await mkdir(join(existing, '.devcontainer'));
  await writeFile(join(existing, '.devcontainer', 'devcontainer.json'), '{}');
  assert.deepEqual(await listProjects(root), []);
});

test('listProjects discovers projects from disk after creation and ignores unrelated folders', async (t) => {
  const root = await temporaryRoot(t);
  const { createProject, listProjects } = await import('../src/projects.ts');
  await createProject(root, 'z-notes');
  await createProject(root, 'a-notes');
  await mkdir(join(root, 'unrelated'));
  assert.deepEqual(await listProjects(root), [
    { name: 'a-notes', path: join(root, 'a-notes') },
    { name: 'z-notes', path: join(root, 'z-notes') },
  ]);
  assert.deepEqual(await listProjects(join(root, 'missing')), []);
});

test('listProjects skips directory links and linked development configurations', async (t) => {
  const root = await temporaryRoot(t);
  const { createProject, listProjects } = await import('../src/projects.ts');
  const projectsRoot = join(root, 'projects');
  const external = await createProject(join(root, 'external'), 'notes-app');
  await mkdir(projectsRoot);
  await symlink(external.path, join(projectsRoot, 'linked-project'), 'junction');
  const linkedConfigProject = join(projectsRoot, 'linked-config');
  await mkdir(join(linkedConfigProject, '.git'), { recursive: true });
  await symlink(join(external.path, '.devcontainer'), join(linkedConfigProject, '.devcontainer'), 'junction');
  assert.deepEqual(await listProjects(projectsRoot), []);
});

test('createProject rejects a linked root and leaves the target untouched', async (t) => {
  const root = await temporaryRoot(t);
  const target = join(root, 'target');
  await mkdir(target);
  const linkedRoot = join(root, 'linked-root');
  await symlink(target, linkedRoot, 'junction');
  const { createProject } = await import('../src/projects.ts');
  await assert.rejects(createProject(linkedRoot, 'notes-app'), /链接/);
  assert.deepEqual(await readdir(target), []);
});

test('createProject rejects linked ancestors before creating a missing root', async (t) => {
  const root = await temporaryRoot(t);
  const target = join(root, 'target');
  const linkedParent = join(root, 'linked-parent');
  await mkdir(target);
  await symlink(target, linkedParent, 'junction');
  const { createProject } = await import('../src/projects.ts');
  await assert.rejects(createProject(join(linkedParent, 'new-root'), 'notes-app'), /链接/);
  await assert.rejects(createProject(linkedParent + sep, 'notes-app'), /链接/);
  assert.deepEqual(await readdir(target), []);
});

test('Windows roots require a drive or UNC share', { skip: process.platform !== 'win32' }, async () => {
  const { createProject, listProjects } = await import('../src/projects.ts');
  for (const root of ['/projects', '\\projects']) {
    await assert.rejects(createProject(root, 'notes-app'), /绝对路径/);
    await assert.rejects(listProjects(root), /绝对路径/);
  }
});

test('Git repository environment variables cannot redirect initialization outside the project', async (t) => {
  const root = await temporaryRoot(t);
  const external = join(root, 'external');
  await mkdir(external);
  await writeFile(join(external, 'keep.txt'), 'original');
  const projectsRoot = join(root, 'projects');
  const moduleUrl = new URL('../src/projects.ts', import.meta.url).href;
  const script = `import { createProject } from ${JSON.stringify(moduleUrl)}; await createProject(process.argv[1], 'notes-app');`;
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, projectsRoot], {
    env: { ...process.env, GIT_DIR: external, GIT_WORK_TREE: external, GIT_COMMON_DIR: external },
  });
  assert.equal((await lstat(join(projectsRoot, 'notes-app', '.git'))).isDirectory(), true);
  assert.deepEqual(await readdir(external), ['keep.txt']);
  assert.equal(await readFile(join(external, 'keep.txt'), 'utf8'), 'original');
});

test('Git failure reports the project path and preserves the created directory', async (t) => {
  const root = await temporaryRoot(t);
  const moduleUrl = new URL('../src/projects.ts', import.meta.url).href;
  const script = `import { createProject } from ${JSON.stringify(moduleUrl)}; await createProject(process.argv[1], 'notes-app');`;
  await assert.rejects(
    promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, root], {
      env: { ...process.env, PATH: '' },
      encoding: 'utf8',
    }),
    (error: Error & { stderr?: string }) => {
      assert.ok(error.stderr?.includes(join(root, 'notes-app')));
      assert.match(error.stderr!, /Git 初始化/);
      return true;
    },
  );
  assert.equal((await lstat(join(root, 'notes-app'))).isDirectory(), true);
});
