import assert from 'node:assert/strict';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { createProject } from '../../src/projects.ts';
import { ProjectTargetStore, type ProjectTarget } from '../../src/projectTargets.ts';
import { ManagedProjectTreeProvider, type HostNode } from '../../src/projectCatalogTree.ts';

export async function testManagedTree(runRoot: string): Promise<void> {
  const values = new Map<string, unknown>();
  const state = { get<T>(key: string) { return values.get(key) as T | undefined; }, keys() { return [...values.keys()]; }, async update(key: string, value: unknown) { values.set(key, value); } };
  const store = new ProjectTargetStore(state);
  await store.setRoot('alpha', '/projects');
  const root = join(runRoot, 'managed local');
  await createProject(root, 'notes');
  const target = { kind: 'ssh' as const, host: 'alpha', root: '/projects' };
  await store.saveCache(target, [{ name: 'cached', path: '/projects/cached' }]);
  let reads = 0;
  let error = false;
  let remoteRead = async (value: Extract<ProjectTarget, { kind: 'ssh' }>) => {
    reads += 1;
    if (error) { throw new Error('fixture offline'); }
    return [{ name: 'notes', path: value.root + '/notes' }];
  };
  const provider = new ManagedProjectTreeProvider({ localRoot: () => root, sshHosts: async () => ['alpha', 'beta'], store, readRemote: (value) => remoteRead(value) });
  try {
    const hosts = await provider.getChildren() as HostNode[];
    const enumeratedAgain = await provider.getChildren() as HostNode[];
    assert.equal(enumeratedAgain.find((node) => node.host === 'alpha'), hosts.find((node) => node.host === 'alpha'), 'Tree reloads must preserve host object identity during active reads');
    assert.deepEqual(hosts.map((value) => provider.getTreeItem(value).label), ['本机', 'alpha', 'beta']);
    assert.equal(reads, 0, 'Listing hosts must not connect to servers');
    const local = await provider.getChildren(hosts[0]);
    const localItem = provider.getTreeItem(local[0]);
    assert.equal(localItem.label, 'notes');
    assert.equal(localItem.command?.command, 'projectWorkbench.openProject');
    const cached = await provider.getChildren(hosts[1]);
    assert.ok(cached.some((node) => String(provider.getTreeItem(node).label).includes('上次')));
    assert.equal(reads, 0, 'Cached expansion must not prompt for SSH credentials');
    const unset = await provider.getChildren(hosts[2]);
    assert.equal(provider.getTreeItem(unset[0]).command?.command, 'projectWorkbench.setSshProjectRoot');
    await provider.refreshTarget(hosts[1]);
    const remote = await provider.getChildren(hosts[1]);
    const projectNode = remote.find((node) => provider.getTreeItem(node).label === 'notes')!;
    const remoteItem = provider.getTreeItem(projectNode);
    assert.equal(remoteItem.command?.command, 'projectWorkbench.openRemoteProject');
    assert.deepEqual(remoteItem.command?.arguments, [{ target, name: 'notes', path: '/projects/notes' }]);
    assert.notEqual(localItem.id, remoteItem.id);
    error = true;
    await provider.refreshTarget(hosts[1]);
    const failed = await provider.getChildren(hosts[1]);
    assert.ok(failed.some((node) => provider.getTreeItem(node).label === 'notes'));
    assert.ok(failed.some((node) => String(provider.getTreeItem(node).label).includes('读取失败')));
    assert.equal((await provider.getChildren(hosts[0])).length, 1);
    console.log('PASS grouped panel preserves local opening and isolates cached remote projects and failures');

    error = false;
    await store.setRoot('alpha', '/old');
    provider.invalidateHost('alpha');
    let release!: (value: { name: string; path: string }[]) => void;
    remoteRead = async (value) => value.root === '/old' ? new Promise((resolve) => { release = resolve; }) : [{ name: 'fresh', path: '/new/fresh' }];
    const pending = provider.refreshTarget(hosts[1]);
    await store.setRoot('alpha', '/new');
    provider.invalidateHost('alpha');
    await provider.refreshTarget(hosts[1]);
    release([{ name: 'late', path: '/old/late' }]);
    await pending;
    assert.equal(store.readCache({ ...target, root: '/old' }), undefined);
    assert.deepEqual(store.readCache({ ...target, root: '/new' })?.projects, [{ name: 'fresh', path: '/new/fresh' }]);
    console.log('PASS changing a host root prevents late SSH results from replacing the new catalog');
  } finally { provider.dispose(); }

  await store.setRoot('lazy', '/lazy');
  let lazyReads = 0;
  let release!: (projects: []) => void;
  const lazyProvider = new ManagedProjectTreeProvider({ localRoot: () => root, sshHosts: async () => ['lazy'], store,
    readRemote: async () => { lazyReads += 1; return new Promise<[]>((resolve) => { release = resolve; }); } });
  try {
    const hosts = await lazyProvider.getChildren() as HostNode[];
    assert.equal(lazyReads, 0, 'Listing hosts must not connect to them');
    const lazy = hosts.find((node) => node.host === 'lazy')!;
    const rows = await lazyProvider.getChildren(lazy);
    assert.ok(rows.some((node) => String(lazyProvider.getTreeItem(node).label).includes('正在读取')));
    const first = lazyProvider.refreshTarget(lazy);
    const second = lazyProvider.refreshTarget(lazy);
    assert.equal(lazyReads, 1, 'Duplicate refreshes must share one SSH operation');
    release([]);
    await Promise.all([first, second]);
    assert.equal(lazyProvider.getTreeItem((await lazyProvider.getChildren(lazy))[0]).label, '暂无项目');
    console.log('PASS remote expansion is lazy deduplicates concurrent reads and distinguishes successful empty lists');
  } finally { lazyProvider.dispose(); }
}
