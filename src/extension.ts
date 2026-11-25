import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import * as vscode from 'vscode';
import { createProject, listProjects, validateProjectName, type Project } from './projects.ts';
import { ProjectTreeProvider } from './projectTree.ts';
import { runRemoteSshCommand, SshActionsProvider } from './ssh.ts';
import { createRemoteProjectCommand, type CreateRemoteProjectOptions } from './remoteCreation.ts';
import { createProjectManagement } from './projectManagement.ts';
import type { ProjectNode } from './projectCatalogTree.ts';

interface CreateProjectOptions {
  name: string;
  description?: string;
  open?: boolean;
}

function projectsRoot(): string {
  if (vscode.env.remoteName === 'dev-container') {
    throw new Error('请回到本机或 SSH 主机的 VS Code 窗口管理项目。');
  }
  const configured = vscode.workspace.getConfiguration('projectWorkbench').get<string>('projectsRoot', '');
  if (!configured) {
    return join(homedir(), 'DevProjects');
  }
  if (configured === '~') {
    return homedir();
  }
  if (/^~[/\\]/u.test(configured)) {
    return join(homedir(), configured.slice(2));
  }
  if (!isAbsolute(configured)) {
    throw new Error('请在设置 projectWorkbench.projectsRoot 中填写绝对路径或 ~/ 开头的路径。');
  }
  return configured;
}

async function openProjectFolder(project: Project): Promise<void> {
  await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(project.path), { forceNewWindow: true });
}

async function createProjectCommand(options: CreateProjectOptions | undefined, onCreated: () => void): Promise<Project | undefined> {
  const root = projectsRoot();
  const name = options?.name ?? await vscode.window.showInputBox({
    title: '创建项目',
    prompt: `项目存放位置 ${root}`,
    placeHolder: '例如 notes-app',
    validateInput: validateProjectName,
    ignoreFocusOut: true,
  });
  if (name === undefined) {
    return undefined;
  }
  const description = options ? options.description ?? '' : await vscode.window.showInputBox({
    title: '项目描述',
    prompt: '描述会保存到项目 README.md，可留空。',
    ignoreFocusOut: true,
  });
  if (description === undefined) {
    return undefined;
  }
  const project = await vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification,
    title: `正在创建 ${name}`,
  }, () => createProject(root, name, description));
  onCreated();
  if (options?.open !== false) {
    void vscode.window.showInformationMessage('项目已创建。进入项目后，执行 Dev Containers: Reopen in Container 开始隔离开发。');
    await openProjectFolder(project);
  }
  return project;
}

async function openProjectCommand(project?: Project): Promise<void> {
  const root = projectsRoot();
  const projects = await listProjects(root);
  if (project) {
    const current = projects.find((candidate) => candidate.path === project.path);
    if (!current) {
      throw new Error('项目已移动或不在当前根目录，请刷新项目列表。');
    }
    await openProjectFolder(current);
    return;
  }
  if (projects.length === 0) {
    void vscode.window.showInformationMessage(`当前主机暂无可打开的项目。项目根目录 ${root}`);
    return;
  }
  const selected = await vscode.window.showQuickPick(projects.map((project) => ({
    label: project.name,
    description: project.path,
    project,
  })), {
    title: '打开项目',
    placeHolder: `选择 ${root} 下的项目`,
    matchOnDescription: true,
  });
  if (selected) {
    await openProjectFolder(selected.project);
  }
}

async function reportErrors<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation();
  } catch (error) {
    console.error('[项目工作台]', error);
    void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

export function activate(context: vscode.ExtensionContext) {
  const getProjects = () => listProjects(projectsRoot());
  const localProvider = new ProjectTreeProvider(getProjects);
  const management = vscode.env.remoteName ? undefined : createProjectManagement(context, projectsRoot);
  const provider = management?.provider ?? localProvider;
  const tree = management
    ? vscode.window.createTreeView('projectWorkbench.projects', { treeDataProvider: management.provider })
    : vscode.window.createTreeView('projectWorkbench.projects', { treeDataProvider: localProvider });
  tree.description = vscode.env.remoteName === 'ssh-remote' ? '当前 SSH 主机' : '本机与服务器';
  function refreshPanel(): void {
    try {
      tree.message = management ? '按主机展开项目；服务器可设置目录并刷新。' : `项目根目录 ${projectsRoot()}`;
    } catch (error) {
      tree.message = error instanceof Error ? error.message : String(error);
    }
    provider.refresh();
  }
  refreshPanel();
  context.subscriptions.push(
    localProvider,
    tree,
    vscode.window.registerTreeDataProvider('projectWorkbench.ssh', new SshActionsProvider()),
    vscode.commands.registerCommand('projectWorkbench.createProject', (options?: CreateProjectOptions) =>
      reportErrors(() => createProjectCommand(options, refreshPanel))),
    vscode.commands.registerCommand('projectWorkbench.createProjectFromPanel', () => reportErrors(async () => {
      if (!vscode.env.remoteName) {
        const target = await vscode.window.showQuickPick([
          { label: '在本机创建项目', remote: false }, { label: '在 SSH 服务器创建项目', remote: true },
        ], { title: '选择项目创建位置' });
        if (!target) { return undefined; }
        if (target.remote) { return createRemoteProjectCommand(context, undefined, management?.onCreated); }
      }
      return createProjectCommand(undefined, refreshPanel);
    })),
    vscode.commands.registerCommand('projectWorkbench.createRemoteProject', (options?: CreateRemoteProjectOptions) =>
      reportErrors(() => createRemoteProjectCommand(context, options, management?.onCreated))),
    vscode.commands.registerCommand('projectWorkbench.createRemoteProjectFromPanel', () =>
      reportErrors(() => createRemoteProjectCommand(context, undefined, management?.onCreated))),
    vscode.commands.registerCommand('projectWorkbench.openProject', (input?: Project | ProjectNode) => reportErrors(() =>
      openProjectCommand(input && 'project' in input ? input.project : input))),
    vscode.commands.registerCommand('projectWorkbench.refreshProjects', () => reportErrors(async () => {
      if (management) { await management.provider.refreshLoaded(); }
      refreshPanel();
    })),
    vscode.commands.registerCommand('projectWorkbench.addSshServer', () =>
      reportErrors(() => runRemoteSshCommand('opensshremotes.addNewSshHost'))),
    vscode.commands.registerCommand('projectWorkbench.connectSshServer', () =>
      reportErrors(() => runRemoteSshCommand('opensshremotes.openEmptyWindow'))),
    vscode.commands.registerCommand('projectWorkbench.editSshConfig', () =>
      reportErrors(() => runRemoteSshCommand('opensshremotes.openConfigFile'))),
    vscode.commands.registerCommand('projectWorkbench.manageSshExtension', () => reportErrors(async () => {
      await vscode.commands.executeCommand('workbench.extensions.search', '@id:ms-vscode-remote.remote-ssh');
    })),
    vscode.commands.registerCommand('projectWorkbench.selectRoot', () => reportErrors(async () => {
      if (vscode.env.remoteName === 'dev-container') {
        throw new Error('请回到本机或 SSH 主机的 VS Code 窗口选择项目根目录。');
      }
      const selected = await vscode.window.showOpenDialog({
        title: '选择项目根目录',
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: vscode.Uri.file(homedir()),
        openLabel: '设为项目根目录',
      });
      if (selected?.[0]) {
        await vscode.workspace.getConfiguration('projectWorkbench').update('projectsRoot', selected[0].fsPath, vscode.ConfigurationTarget.Global);
      }
    })),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('projectWorkbench.projectsRoot')) {
        refreshPanel();
      }
    }),
  );
  return { getProjects, getProjectTargets: management?.getProjectTargets, getCachedProjects: management?.getCachedProjects };
}
