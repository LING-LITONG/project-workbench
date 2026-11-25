import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';
import * as vscode from 'vscode';
import { buildRemoteCreateCommand, readSshHosts, remoteAuthorityForHost, validateRemoteRoot, validateSshHost, type RemoteProjectRequest } from './remoteProjects.ts';
import { validateProjectName } from './projects.ts';
import { ensureRemoteSshCommand } from './ssh.ts';
import { resolveSshExecutable, SshExecutableError } from './sshExecutable.ts';

export interface SshTransport {
  executable: string;
  configFile?: string;
}

export async function executeRemoteCreation(request: RemoteProjectRequest, transport: SshTransport): Promise<void> {
  const command = buildRemoteCreateCommand(request);
  const executable = await resolveSshExecutable(transport.executable);
  const operation = randomUUID();
  const args = transport.configFile ? ['-F', transport.configFile] : [];
  args.push('-T', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '--', request.host, command);
  const task = new vscode.Task(
    { type: 'projectWorkbenchSsh', operation }, vscode.TaskScope.Global,
    `创建远程项目 ${request.host}/${request.name}`, '项目工作台',
    new vscode.ProcessExecution(executable, args), [],
  );
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, focus: true, echo: false, panel: vscode.TaskPanelKind.Dedicated, showReuseMessage: false };
  await new Promise<void>((resolve, reject) => {
    const subscriptions: vscode.Disposable[] = [];
    let completed = false;
    function finish(error?: Error): void {
      if (completed) { return; }
      completed = true;
      for (const subscription of subscriptions) { subscription.dispose(); }
      if (error) { reject(error); } else { resolve(); }
    }
    subscriptions.push(vscode.tasks.onDidEndTaskProcess((event) => {
      if (event.execution.task.definition.operation !== operation) { return; }
      if (event.exitCode === 0) { finish(); }
      else { finish(new Error(`远程创建失败（退出码 ${event.exitCode ?? '未知'}）。请查看 SSH 任务终端并检查 ${request.host}:${posix.join(request.root, request.name)}。`)); }
    }));
    subscriptions.push(vscode.tasks.onDidEndTask((event) => {
      if (event.execution.task.definition.operation === operation) {
        finish(new Error('远程创建任务已结束，未收到成功结果。请查看任务终端。'));
      }
    }));
    void vscode.tasks.executeTask(task).then(undefined, (error) => finish(error instanceof Error ? error : new Error(String(error))));
  });
}

export interface CreateRemoteProjectOptions extends RemoteProjectRequest {
  open?: boolean;
}

function localPath(value: string): string {
  return value.startsWith('~/') || value.startsWith('~\\') ? join(homedir(), value.slice(2)) : value;
}

export function sshConfigFile(): { file: string; custom: boolean } {
  const configured = vscode.workspace.getConfiguration('remote.SSH').get<string>('configFile', '');
  return { file: configured ? localPath(configured) : join(homedir(), '.ssh', 'config'), custom: !!configured };
}

export async function getSshTransport(): Promise<SshTransport | undefined> {
  const settings = vscode.workspace.getConfiguration('remote.SSH');
  let executable: string;
  try { executable = await resolveSshExecutable(localPath(settings.get<string>('path', ''))); }
  catch (error) {
    if (!(error instanceof SshExecutableError)) { throw error; }
    const repair = '使用检测到的 SSH 并更新设置';
    const openSettings = '打开 SSH 路径设置';
    const selected = await vscode.window.showWarningMessage(error.message, ...(error.candidate ? [repair, openSettings] : [openSettings]));
    if (selected !== repair || !error.candidate) {
      if (selected === openSettings) { await vscode.commands.executeCommand('workbench.action.openSettings', 'remote.SSH.path'); }
      return undefined;
    }
    await settings.update('path', error.candidate, vscode.ConfigurationTarget.Global);
    executable = await resolveSshExecutable(localPath(vscode.workspace.getConfiguration('remote.SSH').get<string>('path', '')));
  }
  const config = sshConfigFile();
  return { executable, configFile: config.custom ? config.file : undefined };
}

export async function createRemoteProjectCommand(context: vscode.ExtensionContext, options?: CreateRemoteProjectOptions,
  onCreated?: (project: { host: string; name: string; path: string }, root: string) => Promise<void>) {
  if (vscode.env.remoteName) { throw new Error('请在本机窗口选择服务器并创建远程项目。'); }
  if (options?.open !== false) { await ensureRemoteSshCommand('opensshremotes.openEmptyWindow'); }
  const configFile = sshConfigFile().file;
  let host = options?.host;
  if (!host) {
    const hosts = await readSshHosts(configFile, join(homedir(), '.ssh'));
    const previous = context.globalState.get<string>('lastSshProjectHost');
    const choices = [...new Set([...hosts, ...(previous ? [previous] : [])])].sort().map((value) => ({ label: value, host: value }));
    const selected = await vscode.window.showQuickPick([...choices, { label: '输入其他 SSH 服务器…', host: '' }], { title: '选择创建项目的服务器' });
    if (!selected) { return undefined; }
    host = selected.host || await vscode.window.showInputBox({ title: 'SSH 服务器', prompt: '使用 SSH 配置中的 Host 别名或 user@hostname。', validateInput: validateSshHost, ignoreFocusOut: true });
    if (!host) { return undefined; }
  }
  const root = options?.root ?? await vscode.window.showInputBox({
    title: `服务器项目根目录 · ${host}`,
    prompt: '输入 Linux 服务器上有写入权限的绝对路径。',
    placeHolder: '/home/dev/DevProjects',
    value: context.globalState.get<string>('sshProjectRoot.' + host, ''),
    validateInput: validateRemoteRoot, ignoreFocusOut: true,
  });
  if (root === undefined) { return undefined; }
  const name = options?.name ?? await vscode.window.showInputBox({ title: '远程项目名称', validateInput: validateProjectName, ignoreFocusOut: true });
  if (name === undefined) { return undefined; }
  const description = options ? options.description ?? '' : await vscode.window.showInputBox({ title: '远程项目描述', prompt: '保存到项目 README.md，可留空。', ignoreFocusOut: true });
  if (description === undefined) { return undefined; }
  const request = { host, root, name, description };
  const transport = await getSshTransport();
  if (!transport) { return undefined; }
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在 ${host} 创建项目，SSH 认证请在任务终端完成` },
    () => executeRemoteCreation(request, transport));
  const project = { host, name, path: posix.join(root, name) };
  try {
    await context.globalState.update('sshProjectRoot.' + host, root);
    await context.globalState.update('lastSshProjectHost', host);
    await onCreated?.(project, root);
  } catch (error) {
    void vscode.window.showWarningMessage(`项目已在 ${host}:${project.path} 创建，更新列表记录失败：${(error as Error).message}`);
  }
  if (options?.open !== false) {
    void vscode.window.showInformationMessage(`已在 ${host} 创建项目 ${project.path}`);
    const uri = vscode.Uri.from({ scheme: 'vscode-remote', authority: remoteAuthorityForHost(host), path: project.path });
    try {
      await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
    } catch (error) {
      throw new Error(`项目已在 ${host}:${project.path} 创建，打开远程窗口失败。${(error as Error).message}`, { cause: error });
    }
  }
  return project;
}
