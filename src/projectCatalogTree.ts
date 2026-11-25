import * as vscode from 'vscode';
import { listProjects, type Project } from './projects.ts';
import { targetKey, type ProjectTargetStore, type ProjectTarget, type ManagedProject } from './projectTargets.ts';
export interface HostNode { kind: 'host'; host?: string; }
export interface ProjectNode { kind: 'project'; project: ManagedProject; }
export type CatalogNode = HostNode | ProjectNode | vscode.TreeItem;
export interface CatalogOptions { localRoot(): string; sshHosts(): Promise<string[]>; store: ProjectTargetStore; readRemote(target: Extract<ProjectTarget, { kind: 'ssh' }>, signal?: AbortSignal): Promise<Project[]>; }
interface LoadState { projects?: Project[]; cached: boolean; error?: string; controller: AbortController; promise?: Promise<void>; }
export class ManagedProjectTreeProvider implements vscode.TreeDataProvider<CatalogNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<CatalogNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly states = new Map<string, LoadState>();
  private readonly hosts = new Map<string, HostNode>();
  private disposed = false;
  constructor(private readonly options: CatalogOptions) {}

  private target(node: HostNode): ProjectTarget | undefined {
    if (!node.host) { return { kind: 'local', root: this.options.localRoot() }; }
    const root = this.options.store.getRoot(node.host);
    return root ? { kind: 'ssh', host: node.host, root } : undefined;
  }
  private message(label: string, node?: HostNode, command = 'projectWorkbench.refreshTarget'): vscode.TreeItem {
    const item = new vscode.TreeItem(label);
    if (node) { item.command = { command, title: label, arguments: [node] }; }
    return item;
  }
  async getChildren(node?: CatalogNode): Promise<CatalogNode[]> {
    if (!node) {
      const names = new Set(this.options.store.hosts());
      let failure: vscode.TreeItem | undefined;
      try { for (const host of await this.options.sshHosts()) { names.add(host); } }
      catch (error) { failure = this.message(`SSH 配置读取失败：${(error as Error).message}`); }
      const nodes = [undefined, ...[...names].sort()].map((host): HostNode => {
        const key = host ?? '';
        let value = this.hosts.get(key);
        if (!value) { value = { kind: 'host', host }; this.hosts.set(key, value); }
        return value;
      });
      return failure ? [...nodes, failure] : nodes;
    }
    if (node instanceof vscode.TreeItem || node.kind !== 'host') { return []; }
    try {
      const target = this.target(node);
      if (!target) { return [this.message('设置服务器项目目录…', node, 'projectWorkbench.setSshProjectRoot')]; }
      if (target.kind === 'local') {
        const projects = await listProjects(target.root);
        return projects.length ? projects.map((project): ProjectNode => ({ kind: 'project', project: { ...project, target } })) : [this.message('暂无项目')];
      }
      const key = targetKey(target);
      let state = this.states.get(key);
      if (!state) {
        const cache = this.options.store.readCache(target);
        state = { projects: cache?.projects, cached: !!cache, controller: new AbortController() };
        this.states.set(key, state);
        if (!cache) { void this.refreshTarget(node); }
      }
      const rows: CatalogNode[] = (state.projects ?? []).map((project) => ({ kind: 'project', project: { ...project, target } }));
      if (state.promise) { rows.push(this.message('正在读取服务器项目…')); }
      else if (state.error) { rows.push(this.message('读取失败：' + state.error, node)); }
      else if (!rows.length) { rows.push(this.message('暂无项目')); }
      if (state.cached) { rows.push(this.message('上次读取结果 · 点击刷新', node)); }
      return rows;
    } catch (error) { return [this.message('读取失败：' + (error as Error).message, node)]; }
  }
  getTreeItem(node: CatalogNode): vscode.TreeItem {
    if (node instanceof vscode.TreeItem) { return node; }
    if (node.kind === 'host') {
      const item = new vscode.TreeItem(node.host ?? '本机', vscode.TreeItemCollapsibleState.Collapsed);
      item.id = JSON.stringify(['host', node.host ?? null]);
      try { item.description = this.target(node)?.root ?? '未设置项目目录'; } catch (error) { item.description = (error as Error).message; }
      item.tooltip = (node.host ? node.host + ':' : '') + item.description;
      item.iconPath = new vscode.ThemeIcon(node.host ? 'remote' : 'device-desktop');
      item.contextValue = node.host ? 'workbenchSshHost' : 'workbenchLocalHost';
      return item;
    }
    const { project } = node;
    const item = new vscode.TreeItem(project.name);
    item.id = JSON.stringify([targetKey(project.target), project.path]);
    item.description = project.path;
    item.tooltip = project.target.kind === 'ssh' ? project.target.host + ':' + project.path : project.path;
    item.iconPath = new vscode.ThemeIcon('folder');
    item.contextValue = project.target.kind === 'ssh' ? 'workbenchRemoteProject' : 'workbenchProject';
    item.command = project.target.kind === 'ssh'
      ? { command: 'projectWorkbench.openRemoteProject', title: '打开服务器项目', arguments: [project] }
      : { command: 'projectWorkbench.openProject', title: '打开项目', arguments: [{ name: project.name, path: project.path }] };
    return item;
  }
  async refreshTarget(node: HostNode): Promise<void> {
    const target = this.target(node);
    if (!target || target.kind === 'local') { this.changed.fire(node); return; }
    const key = targetKey(target);
    let state = this.states.get(key);
    if (state?.promise) { return state.promise; }
    const cached = this.options.store.readCache(target);
    state ??= { projects: cached?.projects, cached: !!cached, controller: new AbortController() };
    state.error = undefined;
    state.controller = new AbortController();
    this.states.set(key, state);
    const current = state;
    const live = () => !this.disposed && !current.controller.signal.aborted && this.states.get(key) === current && this.options.store.getRoot(target.host) === target.root;
    current.promise = (async () => {
      try {
        const projects = await this.options.readRemote(target, current.controller.signal);
        if (!live()) { return; }
        await this.options.store.saveCache(target, projects);
        if (!live()) { return; }
        current.projects = projects;
        current.cached = false;
      } catch (error) {
        if (live()) { current.error = (error as Error).message; current.cached = !!current.projects; }
      } finally {
        current.promise = undefined;
        if (live()) { this.changed.fire(node); }
      }
    })();
    this.changed.fire(node);
    return current.promise;
  }
  invalidateHost(host: string, notify = true): void {
    for (const [key, state] of this.states) {
      if ((JSON.parse(key) as string[])[1] === host) { state.controller.abort(); this.states.delete(key); }
    }
    if (notify) { this.changed.fire(undefined); }
  }
  refresh(): void { this.changed.fire(undefined); }
  async refreshLoaded(): Promise<void> {
    await Promise.all([...this.hosts.values()].filter((node) => {
      const target = this.target(node);
      return target && this.states.has(targetKey(target));
    }).map((node) => this.refreshTarget(node)));
    this.refresh();
  }
  dispose(): void {
    this.disposed = true;
    for (const state of this.states.values()) { state.controller.abort(); }
    this.changed.dispose();
  }
}
