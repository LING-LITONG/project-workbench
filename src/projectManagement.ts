import { homedir } from 'node:os';
import { join, posix } from 'node:path';
import * as vscode from 'vscode';
import { ManagedProjectTreeProvider, type HostNode, type ProjectNode } from './projectCatalogTree.ts';
import { ProjectTargetStore, type ManagedProject, type ProjectTarget } from './projectTargets.ts';
import { listRemoteProjects } from './remoteProjectCatalog.ts';
import { readSshHosts, remoteAuthorityForHost, validateRemoteRoot, validateRemoteProjectName, validateSshHost } from './remoteProjects.ts';
import { getSshTransport, sshConfigFile } from './remoteCreation.ts';
import { ensureRemoteSshCommand } from './ssh.ts';

export function createProjectManagement(context: vscode.ExtensionContext, localRoot: () => string) {
  const store = new ProjectTargetStore(context.globalState);
  const configuredHosts = () => readSshHosts(sshConfigFile().file, join(homedir(), '.ssh'));
  async function readRemote(target: Extract<ProjectTarget, { kind: 'ssh' }>, signal?: AbortSignal) {
    const transport = await getSshTransport();
    if (!transport) { throw new Error('SSH 项目读取已取消。'); }
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在读取 ${target.host} 的项目，认证请在任务终端完成`, cancellable: true }, async (_progress, token) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      const subscription = token.onCancellationRequested(cancel);
      if (signal?.aborted || token.isCancellationRequested) { cancel(); }
      try { return await listRemoteProjects(target, transport, controller.signal); }
      finally { signal?.removeEventListener('abort', cancel); subscription.dispose(); }
    });
  }
  const provider = new ManagedProjectTreeProvider({ localRoot, sshHosts: configuredHosts, store, readRemote });
  async function report<T>(operation: () => Promise<T>): Promise<T | undefined> {
    try { return await operation(); }
    catch (error) { console.error('[项目工作台]', error); void vscode.window.showErrorMessage((error as Error).message); return undefined; }
  }
  async function chooseHost(): Promise<string | undefined> {
    const hosts = [...new Set([...(await configuredHosts()), ...store.hosts()])].sort();
    const selected = await vscode.window.showQuickPick([...hosts, '输入其他 SSH 服务器…'], { title: '选择服务器' });
    if (!selected) { return undefined; }
    if (selected !== '输入其他 SSH 服务器…') { return selected; }
    return vscode.window.showInputBox({ title: 'SSH 服务器', validateInput: validateSshHost, ignoreFocusOut: true });
  }
  async function setRoot(node?: { host?: string; root?: string }) {
    const host = node?.host ?? await chooseHost();
    if (!host) { return undefined; }
    const root = node?.root ?? await vscode.window.showInputBox({ title: `${host} 的项目目录`, value: store.getRoot(host) ?? '', prompt: '填写服务器项目所在目录，例如 /home/dev/DevProjects。', validateInput: validateRemoteRoot, ignoreFocusOut: true });
    if (root === undefined) { return undefined; }
    await store.setRoot(host, root);
    provider.invalidateHost(host);
    return { kind: 'ssh' as const, host, root: posix.resolve(root) };
  }
  async function openRemote(input: ManagedProject | ProjectNode) {
    const project = 'project' in input ? input.project : input;
    const target = project?.target;
    if (!target || target.kind !== 'ssh') { throw new Error('请选择服务器项目。'); }
    const invalid = validateSshHost(target.host) ?? validateRemoteRoot(target.root) ?? validateRemoteProjectName(project.name);
    if (invalid) { throw new Error(invalid); }
    if (store.getRoot(target.host) !== posix.resolve(target.root) || project.path !== posix.join(posix.resolve(target.root), project.name)) {
      throw new Error('项目不属于当前服务器项目目录，请刷新列表。');
    }
    await ensureRemoteSshCommand('opensshremotes.openEmptyWindow');
    const projects = await readRemote(target);
    if (store.getRoot(target.host) !== posix.resolve(target.root)) { throw new Error('服务器项目目录已切换，请从刷新后的列表重新打开。'); }
    if (!projects.some((value) => value.path === project.path)) { throw new Error('项目已移动、删除或结构发生变化，请刷新列表。'); }
    const uri = vscode.Uri.from({ scheme: 'vscode-remote', authority: remoteAuthorityForHost(target.host), path: project.path });
    await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
    return { host: target.host, name: project.name, path: project.path };
  }
  context.subscriptions.push(provider,
    vscode.commands.registerCommand('projectWorkbench.refreshTarget', (node?: HostNode) => report(() => node?.kind === 'host' ? provider.refreshTarget(node) : provider.refreshLoaded())),
    vscode.commands.registerCommand('projectWorkbench.setSshProjectRoot', (node?: { host?: string; root?: string }) => report(() => setRoot(node))),
    vscode.commands.registerCommand('projectWorkbench.listRemoteProjects', (target: Extract<ProjectTarget, { kind: 'ssh' }>) => report(async () => {
      if (!target?.host || !target.root) { throw new Error('请提供服务器和项目根目录。'); }
      return readRemote({ kind: 'ssh', host: target.host, root: target.root });
    })),
    vscode.commands.registerCommand('projectWorkbench.openRemoteProject', (project: ManagedProject | ProjectNode) => report(() => openRemote(project))),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('remote.SSH')) { provider.refresh(); }
    }),
  );
  return {
    provider,
    async onCreated(project: { host: string; name: string; path: string }, root: string) {
      // Invalidate first so an older in-flight scan cannot erase a newly created entry.
      provider.invalidateHost(project.host, false);
      await store.recordCreated({ kind: 'ssh', host: project.host, root: posix.resolve(root) }, { name: project.name, path: project.path });
      provider.invalidateHost(project.host);
    },
    async getProjectTargets(): Promise<ProjectTarget[]> {
      const hosts = [...new Set([...(await configuredHosts()), ...store.hosts()])];
      return [{ kind: 'local', root: localRoot() }, ...hosts.flatMap((host) => {
        const root = store.getRoot(host);
        return root ? [{ kind: 'ssh' as const, host, root }] : [];
      })];
    },
    getCachedProjects(host: string) {
      const root = store.getRoot(host);
      return root ? store.readCache({ kind: 'ssh', host, root })?.projects : undefined;
    },
  };
}
