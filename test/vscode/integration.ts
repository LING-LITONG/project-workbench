import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Project } from '../../src/projects.ts';

interface WorkbenchApi {
  getProjects(): Promise<Project[]>;
}

export async function run(): Promise<void> {
  const runRoot = process.env.PROJECT_WORKBENCH_TEST_ROOT;
  assert.ok(runRoot, 'The runner must supply an isolated test directory');
  const extension = vscode.extensions.getExtension<WorkbenchApi>('personal-workbench.project-workbench');
  assert.ok(extension, 'The extension must be loaded by VS Code');
  const api = await extension.activate();
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('projectWorkbench.createProject'), 'Create command must be registered');
  assert.ok(commands.includes('projectWorkbench.openProject'), 'Open command must be registered');
  assert.ok(commands.includes('projectWorkbench.refreshProjects'), 'Panel refresh command must be registered');
  assert.ok(commands.includes('projectWorkbench.selectRoot'), 'Panel directory command must be registered');
  assert.ok(commands.includes('projectWorkbench.createRemoteProject'), 'Direct remote creation command must be registered');
  assert.ok(commands.includes('projectWorkbench.createRemoteProjectFromPanel'), 'Remote creation panel action must be registered');
  for (const command of ['refreshTarget', 'setSshProjectRoot', 'openRemoteProject', 'listRemoteProjects']) {
    assert.ok(commands.includes(`projectWorkbench.${command}`), `Project management command must be registered: ${command}`);
  }
  for (const command of ['addSshServer', 'connectSshServer', 'editSshConfig', 'manageSshExtension']) {
    assert.ok(commands.includes(`projectWorkbench.${command}`), `SSH command must be registered: ${command}`);
  }
  const panelCreateAction = extension.packageJSON.contributes.menus['view/title'].find(
    (action: { command: string }) => action.command.includes('createProject'),
  );
  assert.equal(panelCreateAction.command, 'projectWorkbench.createProjectFromPanel',
    'Panel creation needs its own interactive command so a focused project is never treated as creation options');
  assert.ok(commands.includes(panelCreateAction.command));
  console.log('PASS extension activation and commands');

  const configuration = vscode.workspace.getConfiguration('projectWorkbench');
  const root = join(runRoot, 'projects with spaces');
  await configuration.update('projectsRoot', root, vscode.ConfigurationTarget.Global);
  const created = await vscode.commands.executeCommand<Project>('projectWorkbench.createProject', {
    name: 'notes-app', description: '来自 VS Code 命令。', open: false,
  });
  assert.deepEqual(created, { name: 'notes-app', path: join(root, 'notes-app') });
  assert.equal(await readFile(join(root, 'notes-app', 'README.md'), 'utf8'), '# notes-app\n\n来自 VS Code 命令。\n');
  assert.deepEqual(await api.getProjects(), [created]);
  await vscode.commands.executeCommand('projectWorkbench.projects.focus');
  console.log('PASS command creates a project in the configured directory');

  const { ProjectTreeProvider } = await import('../../src/projectTree.ts');
  const provider = new ProjectTreeProvider(() => api.getProjects());
  try {
    const rows = await provider.getChildren();
    assert.equal(rows.length, 1);
    const item = provider.getTreeItem(rows[0]);
    assert.equal(item.label, 'notes-app');
    assert.equal(item.description, join(root, 'notes-app'));
    assert.equal(item.command?.command, 'projectWorkbench.openProject');
    assert.deepEqual(item.command?.arguments, [created]);
    console.log('PASS panel shows the project path and its open action');

    const newRoot = join(runRoot, 'another-root');
    await configuration.update('projectsRoot', newRoot, vscode.ConfigurationTarget.Global);
    assert.deepEqual(await api.getProjects(), []);
    const emptyRows = await provider.getChildren();
    assert.equal(emptyRows.length, 1);
    assert.equal(provider.getTreeItem(emptyRows[0]).label, '暂无项目');
    const second = await vscode.commands.executeCommand<Project>('projectWorkbench.createProject', {
      name: 'notes-app', open: false,
    });
    assert.equal(second?.path, join(newRoot, 'notes-app'));
    assert.deepEqual(await readdir(root), ['notes-app']);
    await vscode.commands.executeCommand('projectWorkbench.refreshProjects');
    const newRows = await provider.getChildren();
    assert.equal(provider.getTreeItem(newRows[0]).description, join(newRoot, 'notes-app'));
    console.log('PASS configuration changes and refresh show projects from the new root');
  } finally {
    provider.dispose();
  }

  const errorProvider = new ProjectTreeProvider(async () => { throw new Error('项目根目录不可访问'); });
  try {
    const rows = await errorProvider.getChildren();
    assert.equal(errorProvider.getTreeItem(rows[0]).label, '无法读取项目');
    assert.equal(errorProvider.getTreeItem(rows[0]).tooltip, '项目根目录不可访问');
    assert.equal(errorProvider.getTreeItem(rows[0]).command, undefined);
    console.log('PASS panel displays directory errors');
  } finally {
    errorProvider.dispose();
  }

  const { runRemoteSshCommand, SshActionsProvider } = await import('../../src/ssh.ts');
  const sshProvider = new SshActionsProvider();
  const sshItems = sshProvider.getChildren();
  assert.deepEqual(sshItems.map((item) => item.label), ['在 SSH 服务器创建项目', '添加 SSH 服务器', '连接 SSH 服务器', '编辑 SSH 配置', '管理 Remote - SSH 扩展']);
  assert.deepEqual(sshItems.map((item) => item.command?.command), [
    'projectWorkbench.createRemoteProjectFromPanel',
    'projectWorkbench.addSshServer', 'projectWorkbench.connectSshServer',
    'projectWorkbench.editSshConfig', 'projectWorkbench.manageSshExtension',
  ]);
  await vscode.commands.executeCommand('projectWorkbench.ssh.focus');
  console.log('PASS SSH panel exposes configuration and connection actions');

  await assert.rejects(runRemoteSshCommand('opensshremotes.openEmptyWindow'), /安装或启用.*Remote - SSH/);
  const missingDependency = await vscode.commands.executeCommand('projectWorkbench.connectSshServer');
  assert.equal(missingDependency, undefined);
  console.log('PASS missing Remote - SSH dependency returns without attempting a connection');

  const forwarded: { command: string; args: unknown[] }[] = [];
  const forwardingCases = [
    ['projectWorkbench.addSshServer', 'opensshremotes.addNewSshHost'],
    ['projectWorkbench.connectSshServer', 'opensshremotes.openEmptyWindow'],
    ['projectWorkbench.editSshConfig', 'opensshremotes.openConfigFile'],
  ];
  const registrations = forwardingCases.map(([, command]) =>
    vscode.commands.registerCommand(command, (...args: unknown[]) => { forwarded.push({ command, args }); }));
  try {
    for (const [command] of forwardingCases) {
      await vscode.commands.executeCommand(command, { label: 'a focused tree item', name: 'ignored-host' });
    }
    assert.deepEqual(forwarded, forwardingCases.map(([, command]) => ({ command, args: [] })));
    console.log('PASS SSH actions delegate to the correct Remote - SSH commands without tree arguments');
  } finally {
    for (const registration of registrations) {
      registration.dispose();
    }
  }
  const { testManagedTree } = await import('./catalog.ts');
  const failures: unknown[] = [];
  try { await testManagedTree(runRoot); } catch (error) { failures.push(error); console.error(error); }
  const { testCatalogPublication } = await import('./catalogPublication.ts');
  try { await testCatalogPublication(); } catch (error) { failures.push(error); console.error(error); }
  const { testRemoteCreation } = await import('./remote.ts');
  try { await testRemoteCreation(runRoot); } catch (error) { failures.push(error); console.error(error); }
  if (failures.length) { throw new AggregateError(failures, 'Project management integration checks failed'); }
}
